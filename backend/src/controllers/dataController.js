const asyncHandler = require('express-async-handler');
const pool = require('../config/db');
const { getSchemaFeatures } = require('./problemAdminController');
const { canChooseCompany, resolveScopedCompanyId } = require('../utils/companyScope');

// @desc    Obtener categorías disponibles para una empresa (o Globales)
// @route   GET /api/problems/categories/:id (El ID es el companyId; solo admin/agente pueden elegirlo)
const getCategoriesForCompany = asyncHandler(async (req, res) => {
    const id = resolveScopedCompanyId(req.user, req.params.id);

    try {
        let query;
        let params;

        // Con la migración de personalización se ocultan las categorías inactivas
        // y se respeta el orden definido por el admin.
        const features = await getSchemaFeatures();
        const activeClause = features.categories ? 'AND is_active = 1' : '';
        const orderClause = features.categories ? 'ORDER BY sort_order ASC, name ASC' : 'ORDER BY name ASC';

        // Sin empresa válida traemos SOLO las categorías globales.
        // Esto evita que el desplegable aparezca vacío si falla la carga del perfil.
        if (!id) {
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
// @route   GET /api/locations/:id (El ID es el companyId; solo admin/agente pueden elegirlo)
const getLocationsForCompany = asyncHandler(async (req, res) => {
    const id = resolveScopedCompanyId(req.user, req.params.id);

    try {
        if (!id) {
             // Si no hay empresa definida, devolvemos array vacío para no romper el front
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
        const activeClause = features.problems ? 'AND p.is_active = 1' : '';
        const orderClause = features.problems ? 'ORDER BY p.sort_order ASC, p.title ASC' : 'ORDER BY p.title ASC';

        // La pertenencia de la categoría se filtra en la misma consulta que lee los problemas:
        // fuera de admin/agente solo se devuelven categorías globales o de la empresa del usuario.
        let ownerJoin = '';
        let ownerClause = '';
        const params = [categoryId];
        if (!canChooseCompany(req.user)) {
            ownerJoin = 'INNER JOIN ticket_categories c ON c.id = p.category_id';
            ownerClause = 'AND (c.company_id IS NULL OR c.company_id = ?)';
            params.push(resolveScopedCompanyId(req.user));
        }

        const query = `
            SELECT p.* FROM predefined_problems p
            ${ownerJoin}
            WHERE p.category_id = ? ${ownerClause} ${activeClause}
            ${orderClause}
        `;
        const [rows] = await pool.execute(query, params);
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