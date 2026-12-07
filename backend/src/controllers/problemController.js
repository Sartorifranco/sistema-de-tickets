const asyncHandler = require('express-async-handler');
const pool = require('../config/db');
const { canChooseCompany, resolveScopedCompanyId } = require('../utils/companyScope');

/**
 * @desc    Obtener categorías de problemas por company_id
 * @route   GET /api/problems/categories/:companyId
 * @access  Private
 */
const getCategoriesByCompany = asyncHandler(async (req, res) => {
    const companyId = resolveScopedCompanyId(req.user, req.params.companyId);
    
    // ✅ CORRECCIÓN FINAL: Esta consulta es más inteligente.
    // Si existen categorías para el companyId específico, devuelve solo esas.
    // Si no existen, entonces devuelve las categorías genéricas (company_id IS NULL).
    const query = `
        SELECT id, name FROM ticket_categories
        WHERE 
            CASE
                WHEN (SELECT COUNT(*) FROM ticket_categories WHERE company_id = ?) > 0
                THEN company_id = ?
                ELSE company_id IS NULL
            END
        ORDER BY name ASC;
    `;
    
    // El companyId se pasa dos veces: una para la sub-consulta y otra para la consulta principal.
    const [categories] = await pool.execute(query, [companyId, companyId]);

    res.status(200).json({ success: true, data: categories });
});

/**
 * @desc    Obtener problemas predefinidos por category_id
 * @route   GET /api/problems/predefined/:categoryId
 * @access  Private
 */
const getPredefinedProblemsByCategory = asyncHandler(async (req, res) => {
    const { categoryId } = req.params;
    
    let query = 'SELECT id, title, description, department_id FROM predefined_problems WHERE category_id = ? ORDER BY title ASC';
    const params = [categoryId];
    if (!canChooseCompany(req.user)) {
        query = `SELECT p.id, p.title, p.description, p.department_id
                 FROM predefined_problems p
                 INNER JOIN ticket_categories c ON c.id = p.category_id
                 WHERE p.category_id = ? AND (c.company_id IS NULL OR c.company_id = ?)
                 ORDER BY p.title ASC`;
        params.push(resolveScopedCompanyId(req.user));
    }
    const [problems] = await pool.execute(query, params);
    
    res.status(200).json({ success: true, data: problems });
});

module.exports = {
    getCategoriesByCompany,
    getPredefinedProblemsByCategory,
};