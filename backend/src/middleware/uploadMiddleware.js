const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Ruta donde se guardarán los archivos.
const uploadDir = 'uploads/';

// Asegurarse de que el directorio de subida exista.
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir);
}

// Configuración de almacenamiento de Multer (sin cambios).
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + path.extname(file.originalname));
    }
});

// ✅ MODIFICACIÓN: Límite aumentado a 50MB para soportar videos.
// Ajusta este valor si necesitas más (ej. 100MB = 1024 * 1024 * 100).
const MAX_FILE_SIZE = 1024 * 1024 * 50;
// Tope de archivos por request para todo lo que se guarda en disco, aunque la ruta no pase maxCount.
const MAX_FILES_PER_REQUEST = 5;
// Margen para los campos de texto y los separadores del multipart.
const MAX_MULTIPART_OVERHEAD = 1024 * 1024 * 10;
const MAX_UPLOAD_REQUEST_BYTES = MAX_FILE_SIZE * MAX_FILES_PER_REQUEST + MAX_MULTIPART_OVERHEAD;

const positiveNumberFromEnv = (name, fallback) => {
    const value = Number(process.env[name]);
    return Number.isFinite(value) && value > 0 ? value : fallback;
};

// Configuración de Multer.
const upload = multer({
    storage: storage,
    limits: {
        fileSize: MAX_FILE_SIZE,
        files: MAX_FILES_PER_REQUEST,
    },
    fileFilter: (req, file, cb) => {
        // ✅ MODIFICACIÓN: Lógica de filtro mejorada y se añaden tipos de video.

        // 1. Definir extensiones permitidas (incluyendo el punto)
        const allowedExts = [
            '.jpeg', '.jpg', '.png', '.gif',
            '.webp', '.heic', '.heif', '.avif', // Capturas de pantalla y fotos de iPhone
            '.pdf', '.doc', '.docx', '.xls', '.xlsx',
            '.mp4', '.mov', '.avi', '.wmv', '.mkv' // Extensiones de video
        ];
        
        // 2. Definir MIME types permitidos
        const allowedMimeTypes = [
            'image/jpeg',
            'image/png',
            'image/gif',
            'image/webp',
            'image/heic',
            'image/heif',
            'image/avif',
            'application/pdf',
            'application/msword', // .doc
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // .docx
            'application/vnd.ms-excel', // .xls
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', // .xlsx
            'video/mp4',
            'video/quicktime', // .mov
            'video/x-msvideo', // .avi
            'video/x-matroska', // .mkv
            'video/x-ms-wmv' // .wmv
        ];

        // 3. Chequear extensión y MIME type
        const ext = path.extname(file.originalname).toLowerCase();
        const extMatch = allowedExts.includes(ext);
        const mimeMatch = allowedMimeTypes.includes(file.mimetype);

        // Algunos navegadores no reportan MIME para HEIC/HEIF: alcanza la extensión.
        const genericMime = !file.mimetype || file.mimetype === 'application/octet-stream';

        if (extMatch && (mimeMatch || genericMime)) {
            // Archivo aceptado
            return cb(null, true);
        }
        
        // Archivo rechazado
        cb(new Error(`El archivo "${file.originalname}" no tiene un formato soportado (${file.mimetype || 'desconocido'}).`));
    }
});

/**
 * Traduce los errores de multer a un mensaje entendible para el usuario.
 */
const describeUploadError = (err, maxFiles) => {
    if (err instanceof multer.MulterError) {
        switch (err.code) {
            case 'LIMIT_FILE_SIZE':
                return 'Cada archivo puede pesar hasta 50 MB.';
            case 'LIMIT_FILE_COUNT':
            case 'LIMIT_UNEXPECTED_FILE':
                return maxFiles
                    ? `Se pueden adjuntar hasta ${maxFiles} archivos por vez.`
                    : 'Se adjuntaron más archivos de los permitidos.';
            case 'LIMIT_FIELD_VALUE':
                return 'El texto es demasiado largo. Probá con menos contenido pegado.';
            default:
                return `No se pudo procesar el adjunto (${err.code}).`;
        }
    }
    return err.message || 'No se pudo procesar el adjunto.';
};

const uploadedFilesOf = (req) => {
    if (Array.isArray(req.files)) return req.files;
    if (req.files && typeof req.files === 'object') return Object.values(req.files).flat();
    return req.file ? [req.file] : [];
};

/**
 * Borra del disco los adjuntos de un request que terminó en 4xx: los controladores
 * validan antes de registrar los adjuntos, así que esos archivos no quedan referenciados.
 */
const removeFilesOnClientError = (req, res) => {
    res.once('finish', () => {
        if (res.statusCode < 400 || res.statusCode >= 500) return;
        for (const file of uploadedFilesOf(req)) {
            if (!file || !file.path) continue;
            fs.unlink(file.path, (err) => {
                if (err && err.code !== 'ENOENT') {
                    console.error(`[Upload] No se pudo borrar ${file.path}:`, err.message);
                }
            });
        }
    });
};

/**
 * Envuelve un middleware de multer para responder 400 con el motivo real
 * en lugar de un 500 sin información.
 */
const withUploadErrors = (middleware, maxFiles = MAX_FILES_PER_REQUEST) => (req, res, next) => {
    middleware(req, res, (err) => {
        if (!err) {
            removeFilesOnClientError(req, res);
            return next();
        }
        console.error(`[Upload] ${req.method} ${req.originalUrl} rechazado:`, err.message);
        res.status(400);
        next(new Error(describeUploadError(err, maxFiles)));
    });
};

/**
 * Cupo de bytes subidos por usuario en una ventana de tiempo. Va antes de multer:
 * cobra el Content-Length declarado (o el máximo por request si no viene) y
 * rechaza sin leer el cuerpo cuando no alcanza. Si el request termina en 4xx
 * se devuelve lo cobrado, porque esos archivos se borran.
 */
const createUploadQuota = (options = {}) => {
    const maxBytes = options.maxBytes
        || positiveNumberFromEnv('UPLOAD_USER_QUOTA_MB', 500) * 1024 * 1024;
    const windowMs = options.windowMs
        || positiveNumberFromEnv('UPLOAD_USER_QUOTA_WINDOW_MINUTES', 60) * 60 * 1000;
    const maxRequestBytes = options.maxRequestBytes || MAX_UPLOAD_REQUEST_BYTES;
    const buckets = new Map();

    return function uploadQuota(req, res, next) {
        const declared = Number(req.headers['content-length']);
        const cost = Number.isFinite(declared) && declared >= 0 ? declared : maxRequestBytes;

        if (cost > maxRequestBytes) {
            res.status(413);
            return next(new Error(
                `Se pueden adjuntar hasta ${MAX_FILES_PER_REQUEST} archivos de hasta 50 MB cada uno por vez.`
            ));
        }

        const now = Date.now();
        const key = req.user && req.user.id != null
            ? `user:${req.user.id}`
            : `ip:${req.ip || (req.socket && req.socket.remoteAddress) || 'unknown'}`;
        let bucket = buckets.get(key);
        if (!bucket || now - bucket.start >= windowMs) {
            bucket = { start: now, bytes: 0 };
            buckets.set(key, bucket);
        }

        if (buckets.size > 5000) {
            for (const [k, value] of buckets) {
                if (now - value.start >= windowMs) buckets.delete(k);
            }
        }

        if (bucket.bytes + cost > maxBytes) {
            const retryAfterSec = Math.max(1, Math.ceil((bucket.start + windowMs - now) / 1000));
            res.set('Retry-After', String(retryAfterSec));
            res.status(429);
            return next(new Error(
                'Alcanzaste el límite de archivos subidos por ahora. Probá de nuevo más tarde.'
            ));
        }

        bucket.bytes += cost;
        res.once('finish', () => {
            if (res.statusCode >= 400 && res.statusCode < 500) {
                bucket.bytes = Math.max(0, bucket.bytes - cost);
            }
        });
        return next();
    };
};

const uploadQuota = createUploadQuota();

// Multer en memoria para Firebase Storage (facturas de proveedores)
const memoryStorage = multer.memoryStorage();
const uploadToMemory = multer({
    storage: memoryStorage,
    limits: { fileSize: 1024 * 1024 * 10 }, // 10MB para facturas
    fileFilter: (req, file, cb) => {
        const allowed = ['.pdf', '.jpg', '.jpeg', '.png', '.gif', '.webp'];
        const ext = path.extname(file.originalname || '').toLowerCase();
        if (allowed.includes(ext)) return cb(null, true);
        cb(new Error('Solo se permiten PDF, JPG, JPEG, PNG, GIF o WEBP para el comprobante.'));
    }
});

const uploadBudgetPdf = multer({
    storage: memoryStorage,
    limits: { fileSize: 1024 * 1024 * 10 },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase();
        if (ext === '.pdf') return cb(null, true);
        cb(new Error('Solo se permite PDF para el presupuesto oficial.'));
    }
});

module.exports = upload;
module.exports.uploadToMemory = uploadToMemory;
module.exports.uploadBudgetPdf = uploadBudgetPdf;
module.exports.withUploadErrors = withUploadErrors;
module.exports.createUploadQuota = createUploadQuota;
module.exports.uploadQuota = uploadQuota;
module.exports.MAX_FILES_PER_REQUEST = MAX_FILES_PER_REQUEST;
