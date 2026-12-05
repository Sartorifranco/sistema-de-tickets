const path = require('path');

const READ_URL_TTL_MS = 60 * 60 * 1000;
// A stored link is handed out again only while it still has this much life left.
const READ_URL_MIN_REMAINING_MS = 10 * 60 * 1000;

const startsWith = (buf, bytes, offset = 0) =>
    buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);

const DOCUMENT_TYPES = {
    pdf: {
        contentType: 'application/pdf',
        extensions: ['.pdf'],
        matches: (buf) => buf.subarray(0, 1024).includes('%PDF-'),
    },
    png: {
        contentType: 'image/png',
        extensions: ['.png'],
        matches: (buf) => startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    },
    jpeg: {
        contentType: 'image/jpeg',
        extensions: ['.jpg', '.jpeg'],
        matches: (buf) => startsWith(buf, [0xff, 0xd8, 0xff]),
    },
    gif: {
        contentType: 'image/gif',
        extensions: ['.gif'],
        matches: (buf) => startsWith(buf, [0x47, 0x49, 0x46, 0x38]) && (buf[4] === 0x37 || buf[4] === 0x39) && buf[5] === 0x61,
    },
    webp: {
        contentType: 'image/webp',
        extensions: ['.webp'],
        matches: (buf) => startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8),
    },
};

const typeForExtension = (ext) =>
    Object.values(DOCUMENT_TYPES).find((t) => t.extensions.includes(ext)) || null;

const extensionOf = (name) => path.extname(String(name || '')).toLowerCase();

const safeBaseName = (originalname, fallbackBase) => {
    const base = path.basename(String(originalname || ''), path.extname(String(originalname || '')));
    const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 80);
    return cleaned || fallbackBase;
};

/**
 * Validates an uploaded document against the formats allowed for it.
 * The stored media type comes from the extension and must match the file's
 * signature; the client-declared multipart content type is never used.
 * Returns null when the file is not an allowed document.
 */
const inspectDocument = (file, allowedKinds, fallbackBase) => {
    if (!file || !Buffer.isBuffer(file.buffer)) return null;
    const ext = extensionOf(file.originalname);
    const type = typeForExtension(ext);
    if (!type || !allowedKinds.some((kind) => DOCUMENT_TYPES[kind] === type)) return null;
    if (!type.matches(file.buffer)) return null;
    return {
        contentType: type.contentType,
        fileName: `${safeBaseName(file.originalname, fallbackBase)}${ext}`,
    };
};

const attachmentDisposition = (fileName) =>
    `attachment; filename="${String(fileName || 'documento').replace(/[^A-Za-z0-9._-]+/g, '_')}"`;

const signReadUrl = async (bucket, objectPath) => {
    const fileName = path.posix.basename(objectPath);
    const type = typeForExtension(extensionOf(fileName));
    const expiresAt = Date.now() + READ_URL_TTL_MS;
    const [url] = await bucket.file(objectPath).getSignedUrl({
        version: 'v4',
        action: 'read',
        expires: expiresAt,
        responseType: type ? type.contentType : 'application/octet-stream',
        responseDisposition: attachmentDisposition(fileName),
    });
    return { url, expiresAt };
};

/**
 * Stores a validated document so the object itself is served as a download
 * with its extension's media type, and returns a short-lived read link.
 */
const storeDocument = async (bucket, objectPath, buffer, { contentType, fileName }) => {
    await bucket.file(objectPath).save(buffer, {
        metadata: {
            contentType,
            contentDisposition: attachmentDisposition(fileName),
        },
    });
    const { url, expiresAt } = await signReadUrl(bucket, objectPath);
    return { path: objectPath, url, expiresAt };
};

// Documents stored before object paths were recorded only kept their signed URL.
const objectPathFromSignedUrl = (bucket, signedUrl) => {
    const bucketName = bucket && bucket.name;
    if (!bucketName || typeof signedUrl !== 'string') return null;
    let parsed;
    try {
        parsed = new URL(signedUrl);
    } catch {
        return null;
    }
    if (parsed.protocol !== 'https:') return null;
    let encodedPath = null;
    if (parsed.hostname === 'storage.googleapis.com') {
        const prefix = `/${bucketName}/`;
        if (parsed.pathname.startsWith(prefix)) encodedPath = parsed.pathname.slice(prefix.length);
    } else if (parsed.hostname === `${bucketName}.storage.googleapis.com`) {
        encodedPath = parsed.pathname.slice(1);
    }
    if (!encodedPath) return null;
    try {
        return decodeURIComponent(encodedPath);
    } catch {
        return null;
    }
};

const STORED_DOCUMENT_FIELDS = {
    invoice: { url: 'invoiceFileUrl', path: 'invoiceFilePath', expiresAt: 'invoiceFileUrlExpiresAt' },
    budget: { url: 'budgetPdfUrl', path: 'budgetPdfPath', expiresAt: 'budgetPdfUrlExpiresAt' },
    paymentReceipt: { url: 'payment_receipt_url', path: 'payment_receipt_path', expiresAt: 'payment_receipt_url_expires_at' },
};

const documentFieldsUpdate = (kind, stored) => {
    const fields = STORED_DOCUMENT_FIELDS[kind];
    return {
        [fields.url]: stored.url,
        [fields.path]: stored.path,
        [fields.expiresAt]: stored.expiresAt,
    };
};

/**
 * Returns a read link for a stored document that is a short-lived download,
 * or null when the record has no document in the company bucket.
 */
const readUrlFor = async (bucket, record, kind) => {
    const fields = STORED_DOCUMENT_FIELDS[kind];
    if (!record || !record[fields.url] || !bucket) return null;
    const objectPath = record[fields.path] || objectPathFromSignedUrl(bucket, record[fields.url]);
    if (!objectPath) return null;
    const expiresAt = Number(record[fields.expiresAt]);
    if (record[fields.path] && expiresAt - Date.now() > READ_URL_MIN_REMAINING_MS) {
        return record[fields.url];
    }
    try {
        const { url } = await signReadUrl(bucket, objectPath);
        return url;
    } catch (err) {
        console.error(`[StoredDocument] No se pudo firmar ${objectPath}:`, err.message);
        return null;
    }
};

module.exports = {
    inspectDocument,
    storeDocument,
    readUrlFor,
    documentFieldsUpdate,
    STORED_DOCUMENT_FIELDS,
    READ_URL_TTL_MS,
};
