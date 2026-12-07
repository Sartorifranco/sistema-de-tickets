const pool = require('../config/db');
const asyncHandler = require('express-async-handler');
const { logActivity } = require('../services/activityLogService');
const { userHasAnyPermission } = require('../services/userPermissionsService');
const { PERMISSION_KEYS: P } = require('../constants/permissions');

// Roles cuyo department_id lo asigna un admin; el de un cliente lo elige él mismo al registrarse.
const ROLES_WITH_ASSIGNED_DEPARTMENT = new Set(['admin', 'agent', 'boss', 'purchasing', 'supplier']);
const ROLES_WITHOUT_DESCRIPTION = new Set(['client', 'supplier']);

/**
 * Departamentos que el usuario puede ver: todos (admin/agente con permiso de empresas)
 * o los de su empresa más el departamento que tiene asignado.
 */
function getDepartmentScope(user) {
    const isStaff = user.role === 'admin' || user.role === 'agent';
    if (isStaff && userHasAnyPermission(user, [P.COMPANIES_VIEW, P.COMPANIES_MANAGE])) {
        return { all: true, includeDescription: true };
    }
    const companyId = user.company_id ? Number(user.company_id) : null;
    const departmentId = ROLES_WITH_ASSIGNED_DEPARTMENT.has(user.role) && user.department_id
        ? Number(user.department_id)
        : null;
    return {
        all: false,
        companyId,
        departmentId,
        includeDescription: !ROLES_WITHOUT_DESCRIPTION.has(user.role),
    };
}

function scopeAllowsDepartment(scope, department) {
    if (scope.all) return true;
    if (scope.companyId !== null && Number(department.company_id) === scope.companyId) return true;
    return scope.departmentId !== null && Number(department.id) === scope.departmentId;
}

// @desc    Get departments visible to the current user
const getAllDepartments = asyncHandler(async (req, res) => {
    const scope = getDepartmentScope(req.user);
    const columns = scope.includeDescription
        ? 'd.id, d.name, d.description, d.company_id, c.name as company_name'
        : 'd.id, d.name, d.company_id, c.name as company_name';

    const conditions = [];
    const params = [];
    if (!scope.all) {
        if (scope.companyId !== null) {
            conditions.push('d.company_id = ?');
            params.push(scope.companyId);
        }
        if (scope.departmentId !== null) {
            conditions.push('d.id = ?');
            params.push(scope.departmentId);
        }
        if (conditions.length === 0) {
            return res.status(200).json({ success: true, count: 0, data: [] });
        }
    }

    const where = conditions.length ? `WHERE ${conditions.join(' OR ')}` : '';
    const [departments] = await pool.execute(
        `SELECT ${columns} FROM departments d LEFT JOIN companies c ON d.company_id = c.id ${where} ORDER BY d.name ASC`,
        params
    );
    res.status(200).json({ success: true, count: departments.length, data: departments });
});

// @desc    Get single department by ID with authorization logic
const getDepartmentById = asyncHandler(async (req, res) => {
    const { id } = req.params;

    const [rows] = await pool.execute('SELECT * FROM departments WHERE id = ?', [id]);
    if (rows.length === 0) {
        res.status(404);
        throw new Error('Departamento no encontrado');
    }
    const department = rows[0];

    if (!scopeAllowsDepartment(getDepartmentScope(req.user), department)) {
        res.status(403);
        throw new Error('No tienes permiso para ver la información de este departamento.');
    }
    
    res.status(200).json({ success: true, data: department });
});

// @desc    Create new department
const createDepartment = asyncHandler(async (req, res) => {
    const { name, description, company_id } = req.body;
    const { id: userId, username, role: userRole } = req.user;
    if (!name || !company_id) {
        res.status(400);
        throw new Error('El nombre y el ID de la empresa son requeridos.');
    }
    try {
        const [result] = await pool.execute(
            'INSERT INTO departments (name, description, company_id) VALUES (?, ?, ?)',
            [name, description || null, company_id]
        );
        const newDepartmentId = result.insertId;
        await logActivity(userId, username, userRole, 'department_created', `Departamento "${name}" (ID: ${newDepartmentId}) creado.`, 'department', newDepartmentId, null, { name, description, company_id });
        res.status(201).json({ success: true, message: 'Departamento creado exitosamente', data: { id: newDepartmentId, name, description, company_id } });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            res.status(409);
            throw new Error('Ya existe un departamento con ese nombre en esta empresa.');
        }
        res.status(500);
        throw new Error('Error del servidor al crear el departamento.');
    }
});

// @desc    Update department
const updateDepartment = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { name, description } = req.body;
    const [existing] = await pool.execute('SELECT * FROM departments WHERE id = ?', [id]);
    if (existing.length === 0) {
        res.status(404);
        throw new Error('Departamento no encontrado.');
    }
    await pool.execute(
        'UPDATE departments SET name = ?, description = ? WHERE id = ?',
        [name || existing[0].name, description || existing[0].description, id]
    );
    res.status(200).json({ success: true, message: 'Departamento actualizado exitosamente.' });
});

// @desc    Delete department
const deleteDepartment = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const [existing] = await pool.execute('SELECT * FROM departments WHERE id = ?', [id]);
    if (existing.length === 0) {
        res.status(404);
        throw new Error('Departamento no encontrado.');
    }
    await pool.execute('DELETE FROM departments WHERE id = ?', [id]);
    res.status(200).json({ success: true, message: 'Departamento eliminado exitosamente.' });
});

// @desc    Get all departments for a specific company (for admin)
const getDepartmentsByCompany = asyncHandler(async (req, res) => {
    const { companyId } = req.params;
    if (!companyId) {
        res.status(400);
        throw new Error('No se proporcionó un ID de empresa.');
    }
    const [departments] = await pool.execute(
        'SELECT * FROM departments WHERE company_id = ? ORDER BY name ASC',
        [companyId]
    );
    res.status(200).json({ success: true, count: departments.length, data: departments });
});

// @desc    Get departments for a company (Public Access)
const getPublicDepartmentsByCompany = asyncHandler(async (req, res) => {
    const { company_id } = req.query;
    if (!company_id) {
        res.status(400);
        throw new Error('No se proporcionó un ID de empresa.');
    }
    const [departments] = await pool.execute(
        'SELECT id, name FROM departments WHERE company_id = ? ORDER BY name ASC',
        [company_id]
    );
    res.status(200).json({ success: true, count: departments.length, data: departments });
});

module.exports = {
    getAllDepartments,
    getDepartmentById,
    createDepartment,
    updateDepartment,
    deleteDepartment,
    getDepartmentsByCompany,
    getPublicDepartmentsByCompany,
};