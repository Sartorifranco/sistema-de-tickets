const asyncHandler = require('express-async-handler');
const pool = require('../config/db');
const { getSchemaFeatures } = require('./problemAdminController');
const { STAFF_ROLES_WITH_PERMISSIONS } = require('../constants/permissions');

// @desc    Obtener categorías disponibles para una empresa (o Globales)
// @route   GET /api/problems/categories/:id (El ID es el companyId)
const getCategoriesForCompany = asyncHandler(async (req, res) => {
    const { id } = req.params; // ID de la empresa seleccionada

    try {
        let query;
        let params;

        // Con la migración de personalización se ocultan las categorías inactivas
        // y se respeta el orden definido por el admin.
        const features = await getSchemaFeatures();
        const activeClause = features.categories ? 'AND is_active = 1' : '';
        const orderClause = features.categories ? 'ORDER BY sort_order ASC, name ASC' : 'ORDER BY name ASC';

        // SENIOR FIX: Validación robusta.
        // Si el ID es inválido, 'undefined', 'null' o 0, traemos SOLO las categorías globales.
        // Esto evita que el desplegable aparezca vacío si falla la carga del perfil.
        if (!id || id === 'undefined' || id === 'null' || id === '0') {
            query = `
                SELECT * FROM ticket_categories 
                WHERE company_id IS NULL ${activeClause}
                ${orderClause}
            `;
            params = [];
        } else {
            // Si hay un ID válido, traemos Globales + Específicas de esa empresa
            query = `
                SELECT * FROM ticket_categories 
                WHERE (company_id IS NULL OR company_id = ?) ${activeClause}
                ${orderClause}
            `;
            params = [id];
        }

        const [rows] = await pool.execute(query, params);
        res.json({ success: true, data: rows });
    } catch (error) {
        console.error("Error buscando categorías:", error);
        res.status(500).json({ success: false, message: 'Error obteniendo categorías' });
    }
});

// @desc    Obtener ubicaciones (Depositarios) de una empresa
// @route   GET /api/locations/:id (El ID es el companyId)
const getLocationsForCompany = asyncHandler(async (req, res) => {
    const { id } = req.params;

    try {
        // SENIOR FIX: Validación similar para ubicaciones
        if (!id || id === 'undefined' || id === 'null' || id === '0') {
             // Si no hay empresa definida, devolvemos array vacío para no romper el front
             return res.json({ success: true, data: [] });
        }
        if (
            !STAFF_ROLES_WITH_PERMISSIONS.includes(req.user?.role) &&
            String(id) !== String(req.user?.company_id)
        ) {
            return res.json({ success: true, data: [] });
        }

        const query = `
            SELECT id, alias, serial_number, address 
            FROM depositarios 
            WHERE company_id = ? AND is_active = 1 
            ORDER BY alias ASC
        `;
        const [rows] = await pool.execute(query, [id]);
        
        res.json({ success: true, data: rows });
    } catch (error) {
        console.error("Error buscando ubicaciones:", error);
        res.status(500).json({ success: false, message: 'Error obteniendo ubicaciones' });
    }
});

// @desc    Obtener problemas predefinidos de una categoría
// @route   GET /api/problems/predefined/:categoryId
const getProblemsByCategory = asyncHandler(async (req, res) => {
    const { categoryId } = req.params;

    try {
        const features = await getSchemaFeatures();
        const query = features.problems
            ? 'SELECT * FROM predefined_problems WHERE category_id = ? AND is_active = 1 ORDER BY sort_order ASC, title ASC'
            : 'SELECT * FROM predefined_problems WHERE category_id = ? ORDER BY title ASC';
        const [rows] = await pool.execute(query, [categoryId]);
        res.json({ success: true, data: rows });
    } catch (error) {
        console.error(error);
        res.status(500).json({ success: false, message: 'Error obteniendo problemas' });
    }
});

module.exports = {
    getCategoriesForCompany,
    getLocationsForCompany,
    getProblemsByCategory
};