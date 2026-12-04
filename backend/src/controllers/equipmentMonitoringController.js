const asyncHandler = require('express-async-handler');
const { db } = require('../config/firebase');

// Colección donde HWAgente escribe los datos de cada PC
const EQUIPMENT_COLLECTION = 'computadoras';

/**
 * @desc    Inventario de equipos monitoreados por HWAgente (leído con Firebase Admin)
 * @route   GET /api/monitoring/equipos
 * @access  Admin/Agent con permiso monitoring.equipos
 */
const getEquipos = asyncHandler(async (req, res) => {
    if (!db) {
        return res.status(503).json({
            success: false,
            message: 'Firebase Admin no está configurado en el servidor (FIREBASE_CREDENTIALS).',
        });
    }

    const snapshot = await db.collection(EQUIPMENT_COLLECTION).get();
    const data = snapshot.docs.map((doc) => {
        const equipo = doc.data();
        const ts = equipo.ultima_sincronizacion;
        return {
            ...equipo,
            uuid: doc.id,
            ultima_sincronizacion: ts && typeof ts.toMillis === 'function'
                ? { _seconds: ts.seconds, _nanoseconds: ts.nanoseconds }
                : ts,
        };
    });

    res.status(200).json({ success: true, data });
});

module.exports = { getEquipos };
