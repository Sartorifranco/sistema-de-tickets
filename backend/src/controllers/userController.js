const asyncHandler = require('express-async-handler');
const crypto = require('crypto');
const pool = require('../config/db');
const bcrypt = require('bcryptjs');
const { sendWelcomeEmail } = require('../services/emailService');

const VALID_USER_ROLES = ['admin', 'agent', 'client', 'boss', 'purchasing', 'supplier'];

/** Roles que cada rol de staff puede asignar al crear usuarios. Un agente solo da de alta clientes. */
const ASSIGNABLE_ROLES_BY_ACTOR = {
    admin: VALID_USER_ROLES,
    agent: ['client'],
};

function assignableRolesFor(actor) {
    return (actor && ASSIGNABLE_ROLES_BY_ACTOR[actor.role]) || [];
}

// @desc    Crear nuevo usuario (por Admin)
const createUser = asyncHandler(async (req, res) => {
    const { firstName, lastName, email, password, company_id, department_id, role, isInternal } = req.body;

    const userRole = role === undefined || role === null || role === '' ? 'client' : String(role);
    if (!VALID_USER_ROLES.includes(userRole)) {
        return res.status(400).json({ success: false, message: 'Rol inválido.' });
    }
    if (!assignableRolesFor(req.user).includes(userRole)) {
        return res.status(403).json({
            success: false,
            message: 'No tenés permiso para crear usuarios con ese rol.',
            code: 'FORBIDDEN',
        });
    }

    if (!firstName || !lastName || !company_id) {
        return res.status(400).json({ success: false, message: 'Nombre, Apellido y Empresa son obligatorios.' });
    }

    if (!isInternal && (!email || !password)) {
        return res.status(400).json({
            success: false,
            message: 'Email y Contraseña son obligatorios para usuarios regulares.',
        });
    }

    const baseUsername = (firstName.trim().charAt(0) + lastName.trim()).toLowerCase().replace(/\s+/g, '');
    let username = baseUsername;
    let counter = 1;
    let [existingUser] = await pool.execute('SELECT id FROM users WHERE username = ?', [username]);

    while (existingUser.length > 0) {
        username = `${baseUsername}${counter}`;
        counter++;
        [existingUser] = await pool.execute('SELECT id FROM users WHERE username = ?', [username]);
    }

    const finalEmail = isInternal ? `internal.${Date.now()}@sistema.local` : String(email).trim().toLowerCase();
    const finalPasswordRaw = isInternal ? Math.random().toString(36).slice(-10) : password;
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(finalPasswordRaw, salt);

    if (!isInternal) {
        const [existingEmailRows] = await pool.execute(
            'SELECT id, username, role, is_active FROM users WHERE email = ?',
            [finalEmail]
        );
        if (existingEmailRows.length > 0) {
            const existing = existingEmailRows[0];
            if (!existing.is_active) {
                if (!assignableRolesFor(req.user).includes(existing.role)) {
                    return res.status(403).json({
                        success: false,
                        message: 'No tenés permiso para reactivar ese usuario.',
                        code: 'FORBIDDEN',
                    });
                }
                const [reactivated] = await pool.execute(
                    `UPDATE users SET password = ?, role = ?, department_id = ?, company_id = ?,
                     first_name = ?, last_name = ?, is_active = 1,
                     activation_token = NULL, activation_token_expires = NULL
                     WHERE id = ? AND is_active = 0 AND role = ?`,
                    [
                        hashedPassword,
                        userRole,
                        department_id || null,
                        company_id,
                        firstName,
                        lastName,
                        existing.id,
                        existing.role,
                    ]
                );
                if (reactivated.affectedRows !== 1) {
                    return res.status(409).json({
                        success: false,
                        message: 'El usuario cambió mientras se procesaba la solicitud. Intentá de nuevo.',
                    });
                }
                await sendWelcomeEmail(finalEmail, existing.username);
                return res.status(200).json({
                    success: true,
                    message:
                        'Ese email tenía un registro pendiente (sin activar). El usuario fue activado con los datos ingresados.',
                    data: {
                        id: existing.id,
                        username: existing.username,
                        email: finalEmail,
                        role: userRole,
                        recovered: true,
                    },
                });
            }
            return res.status(409).json({
                success: false,
                message: 'El email ya está en uso por un usuario activo.',
                code: 'EMAIL_IN_USE',
            });
        }
    }

    const [result] = await pool.execute(
        `INSERT INTO users (username, email, password, role, department_id, company_id, first_name, last_name, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [username, finalEmail, hashedPassword, userRole, department_id || null, company_id, firstName, lastName]
    );

    if (!isInternal) {
        await sendWelcomeEmail(finalEmail, username);
    }

    return res.status(201).json({
        success: true,
        message: 'Usuario creado exitosamente. Ya puede iniciar sesión.',
        data: {
            id: result.insertId,
            username,
            email: finalEmail,
            role: userRole,
            first_name: firstName,
            last_name: lastName,
        },
    });
});

// @desc    Activar cuenta pendiente (admin; ya no depende de correo)
const resendUserActivation = asyncHandler(async (req, res) => {
    const email = String(req.body.email || '')
        .trim()
        .toLowerCase();
    if (!email) {
        return res.status(400).json({ success: false, message: 'Indicá el email del usuario.' });
    }

    const [rows] = await pool.execute('SELECT id, is_active FROM users WHERE email = ?', [email]);
    if (!rows.length) {
        return res.status(404).json({ success: false, message: 'No hay usuario con ese email.' });
    }
    const user = rows[0];
    if (user.is_active) {
        return res.status(400).json({
            success: false,
            message: 'El usuario ya está activo. Puede iniciar sesión.',
        });
    }

    await pool.execute(
        'UPDATE users SET is_active = 1, activation_token = NULL, activation_token_expires = NULL WHERE id = ?',
        [user.id]
    );

    return res.status(200).json({
        success: true,
        message: `Cuenta activada para ${email}. Ya puede iniciar sesión.`,
    });
});

// @desc    Obtener todos los usuarios
// @query   search, role, companyId, departmentId, status (active|inactive)
const getAllUsers = asyncHandler(async (req, res) => {
    const { search, role, companyId, departmentId, status } = req.query;
    const conditions = [];
    const params = [];

    if (status === 'active') conditions.push('u.is_active = 1');
    if (status === 'inactive') conditions.push('u.is_active = 0');

    if (search && String(search).trim()) {
        const term = `%${String(search).trim()}%`;
        conditions.push(
            `(u.username LIKE ? OR u.email LIKE ? OR u.first_name LIKE ? OR u.last_name LIKE ?
              OR CONCAT(u.first_name, ' ', u.last_name) LIKE ?)`
        );
        params.push(term, term, term, term, term);
    }
    if (role && VALID_USER_ROLES.includes(String(role))) {
        conditions.push('u.role = ?');
        params.push(role);
    }
    const company = parseInt(String(companyId || ''), 10);
    if (!Number.isNaN(company) && company > 0) {
        conditions.push('u.company_id = ?');
        params.push(company);
    }
    const department = parseInt(String(departmentId || ''), 10);
    if (!Number.isNaN(department) && department > 0) {
        conditions.push('u.department_id = ?');
        params.push(department);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [users] = await pool.execute(
        `SELECT 
            u.id, u.username, u.email, u.role, u.department_id, u.company_id, u.created_at, 
            u.first_name, u.last_name, u.is_active, u.is_super_admin,
            c.name AS company_name, 
            d.name AS department_name,
            (SELECT COUNT(*) FROM tickets t WHERE t.user_id = u.id) AS tickets_created,
            (SELECT COUNT(*) FROM tickets t
              WHERE t.status IN ('open', 'in-progress')
                AND (t.assigned_to_user_id = u.id
                     OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id = t.id AND ta.user_id = u.id))) AS assigned_active,
            GREATEST(
                COALESCE((SELECT MAX(t.created_at) FROM tickets t WHERE t.user_id = u.id), '1970-01-01'),
                COALESCE((SELECT MAX(t.updated_at) FROM tickets t WHERE t.assigned_to_user_id = u.id), '1970-01-01'),
                COALESCE((SELECT MAX(cm.created_at) FROM comments cm WHERE cm.user_id = u.id), '1970-01-01')
            ) AS last_activity_at
         FROM users u 
         LEFT JOIN companies c ON u.company_id = c.id 
         LEFT JOIN departments d ON u.department_id = d.id 
         ${where}
         ORDER BY u.first_name, u.last_name ASC`,
        params
    );
    const data = users.map((u) => ({
        ...u,
        is_active: Number(u.is_active) === 1,
        is_super_admin: Number(u.is_super_admin) === 1,
        tickets_created: Number(u.tickets_created) || 0,
        assigned_active: Number(u.assigned_active) || 0,
        // GREATEST con el centinela 1970 => sin actividad
        last_activity_at:
            u.last_activity_at && new Date(u.last_activity_at).getFullYear() > 1970 ? u.last_activity_at : null,
    }));

    res.status(200).json({
        success: true,
        count: data.length,
        data,
    });
});

// @desc    Obtener un solo usuario por ID
const getUserById = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const [userRows] = await pool.execute(
        'SELECT id, username, email, role, department_id, company_id, created_at, first_name, last_name FROM users WHERE id = ?', 
        [id]
    );

    if (userRows.length === 0) {
        res.status(404);
        throw new Error('Usuario no encontrado.');
    }

    res.status(200).json({ success: true, data: userRows[0] });
});

// @desc    Actualizar usuario
const updateUser = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { username, email, role, department_id, company_id, password, first_name, last_name, is_active } = req.body;

    const [user] = await pool.execute('SELECT * FROM users WHERE id = ?', [id]);
    if (user.length === 0) {
        res.status(404);
        throw new Error('Usuario no encontrado.');
    }

    if (role && !VALID_USER_ROLES.includes(String(role))) {
        res.status(400);
        throw new Error('Rol inválido.');
    }

    if (is_active !== undefined && Number(id) === Number(req.user.id) && !is_active) {
        res.status(400);
        throw new Error('No podés desactivar tu propio usuario.');
    }

    const usernameTrimmed = username != null && String(username).trim() !== '' ? String(username).trim() : null;
    if (usernameTrimmed && usernameTrimmed !== user[0].username) {
        const [dupUser] = await pool.execute('SELECT id FROM users WHERE username = ? AND id != ?', [usernameTrimmed, id]);
        if (dupUser.length > 0) {
            res.status(409);
            throw new Error('El nombre de usuario ya está en uso.');
        }
    }

    const updateFields = [];
    const updateValues = [];

    if (usernameTrimmed) {
        updateFields.push('username = ?');
        updateValues.push(usernameTrimmed);
    }
    if (email) { updateFields.push('email = ?'); updateValues.push(email); }
    if (role) { updateFields.push('role = ?'); updateValues.push(role); }
    if (department_id) { updateFields.push('department_id = ?'); updateValues.push(department_id); }
    if (company_id) { updateFields.push('company_id = ?'); updateValues.push(company_id); }
    if (first_name) { updateFields.push('first_name = ?'); updateValues.push(first_name); }
    if (last_name) { updateFields.push('last_name = ?'); updateValues.push(last_name); }
    if (is_active !== undefined) {
        const active = is_active === true || is_active === 1 || is_active === '1' || is_active === 'true';
        updateFields.push('is_active = ?');
        updateValues.push(active ? 1 : 0);
        if (active) {
            updateFields.push('activation_token = NULL');
            updateFields.push('activation_token_expires = NULL');
        }
    }

    if (password) {
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);
        updateFields.push('password = ?');
        updateValues.push(hashedPassword);
        // Si un admin restablece la contraseña, activar la cuenta pendiente de email
        if (!user[0].is_active && is_active === undefined) {
            updateFields.push('is_active = ?');
            updateValues.push(1);
            updateFields.push('activation_token = NULL');
            updateFields.push('activation_token_expires = NULL');
        }
    }

    if (updateFields.length === 0) {
        return res.status(200).json({ success: true, message: 'No se proporcionaron campos para actualizar.' });
    }

    const query = `UPDATE users SET ${updateFields.join(', ')} WHERE id = ?`;
    updateValues.push(id);

    await pool.execute(query, updateValues);

    res.status(200).json({ success: true, message: 'Usuario actualizado exitosamente.' });
});

// @desc    Eliminar usuario
const deleteUser = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const [user] = await pool.execute('SELECT * FROM users WHERE id = ?', [id]);
    if (user.length === 0) {
        res.status(404);
        throw new Error('Usuario no encontrado.');
    }
    
    try {
        await pool.execute('DELETE FROM users WHERE id = ?', [id]);
        res.status(200).json({ success: true, message: 'Usuario eliminado exitosamente.' });
    } catch (error) {
        if (error.code === 'ER_ROW_IS_REFERENCED_2') {
            res.status(409);
            throw new Error('No se puede eliminar el usuario porque tiene tickets o registros asociados.');
        }
        throw error;
    }
});

// @desc    Obtener estadísticas de un agente
const getAgentStats = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { id: authenticatedUserId, role: authenticatedUserRole } = req.user;

    if (authenticatedUserRole === 'agent' && parseInt(id, 10) !== authenticatedUserId) {
        res.status(403);
        throw new Error('No autorizado.');
    }

    const [ticketCounts] = await pool.execute(
        `SELECT status, COUNT(*) AS count FROM tickets WHERE assigned_to_user_id = ? GROUP BY status`,
        [id]
    );

    const stats = {
        totalTicketsAssigned: 0,
        openTickets: 0,
        inProgressTickets: 0,
        resolvedTickets: 0,
        closedTickets: 0,
    };

    ticketCounts.forEach((row) => {
        stats.totalTicketsAssigned += row.count;
        if (row.status === 'open') stats.openTickets = row.count;
        if (row.status === 'in-progress') stats.inProgressTickets = row.count;
        if (row.status === 'resolved') stats.resolvedTickets = row.count;
        if (row.status === 'closed') stats.closedTickets = row.count;
    });

    res.status(200).json(stats);
});

// @desc    Cambiar contraseña propio usuario
const changePassword = asyncHandler(async (req, res) => {
    const { currentPassword, newPassword, confirmPassword } = req.body;
    const userId = req.user.id;

    if (!currentPassword || !newPassword || !confirmPassword) {
        res.status(400).json({ message: 'Complete todos los campos.' });
        return;
    }
    if (newPassword !== confirmPassword) {
        res.status(400).json({ message: 'Las contraseñas no coinciden.' });
        return;
    }
    if (newPassword.length < 6) {
        res.status(400).json({ message: 'Mínimo 6 caracteres.' });
        return;
    }

    const [userRows] = await pool.execute('SELECT password FROM users WHERE id = ?', [userId]);
    const user = userRows[0];
    if (!user) {
        res.status(404).json({ message: 'Usuario no encontrado.' });
        return;
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
        res.status(401).json({ message: 'Contraseña actual incorrecta.' });
        return;
    }

    const salt = await bcrypt.genSalt(10);
    const hashedNewPassword = await bcrypt.hash(newPassword, salt);

    await pool.execute('UPDATE users SET password = ? WHERE id = ?', [hashedNewPassword, userId]);

    res.status(200).json({ success: true, message: 'Contraseña actualizada.' });
});

// @desc    Admin resetea password
const adminResetPassword = asyncHandler(async (req, res) => {
    const { id: userId } = req.params;
    const { newPassword } = req.body;

    if (!newPassword || newPassword.length < 6) {
        res.status(400).json({ message: 'Mínimo 6 caracteres.' });
        return;
    }

    const [userRows] = await pool.execute('SELECT id FROM users WHERE id = ?', [userId]);
    if (userRows.length === 0) {
        res.status(404).json({ message: 'Usuario no encontrado.' });
        return;
    }

    const salt = await bcrypt.genSalt(10);
    const hashedNewPassword = await bcrypt.hash(newPassword, salt);

    await pool.execute(
        'UPDATE users SET password = ?, is_active = 1, activation_token = NULL, activation_token_expires = NULL WHERE id = ?',
        [hashedNewPassword, userId]
    );

    res.status(200).json({ success: true, message: 'Contraseña actualizada y cuenta activada.' });
});

// @desc    Obtener mis preferencias de notificación
const getMyNotificationPreferences = asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const [rows] = await pool.execute(
        'SELECT notification_email, whatsapp_number, push_enabled FROM users WHERE id = ?',
        [userId]
    );
    if (rows.length === 0) {
        res.status(404);
        throw new Error('Usuario no encontrado.');
    }
    const u = rows[0];
    res.status(200).json({
        success: true,
        data: {
            notification_email: u.notification_email || null,
            whatsapp_number: u.whatsapp_number || null,
            push_enabled: Boolean(u.push_enabled),
        }
    });
});

// @desc    Actualizar mis preferencias de notificación
const updateMyNotificationPreferences = asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const { notification_email, whatsapp_number, push_enabled } = req.body;

    const updates = [];
    const values = [];

    if (notification_email !== undefined) {
        updates.push('notification_email = ?');
        values.push(notification_email && String(notification_email).trim() ? String(notification_email).trim() : null);
    }
    if (whatsapp_number !== undefined) {
        updates.push('whatsapp_number = ?');
        values.push(whatsapp_number && String(whatsapp_number).trim() ? String(whatsapp_number).trim() : null);
    }
    if (push_enabled !== undefined) {
        updates.push('push_enabled = ?');
        values.push(Boolean(push_enabled) ? 1 : 0);
    }

    if (updates.length === 0) {
        return res.status(400).json({ success: false, message: 'No se proporcionaron campos para actualizar.' });
    }

    values.push(userId);
    await pool.execute(
        `UPDATE users SET ${updates.join(', ')} WHERE id = ?`,
        values
    );

    res.status(200).json({
        success: true,
        message: 'Preferencias de notificación actualizadas.',
    });
});

// @desc    Obtener usuarios asignables a tickets (agentes, admin, boss, purchasing)
const getAgents = asyncHandler(async (req, res) => {
    const [agents] = await pool.execute(
        `SELECT id, username, first_name, last_name, role
         FROM users 
         WHERE role IN ('agent', 'admin', 'boss', 'purchasing') 
         ORDER BY role, first_name, last_name ASC`
    );
    res.status(200).json({ success: true, data: agents });
});

// @desc    Tickets activos de agente
const getAgentActiveTickets = asyncHandler(async (req, res) => {
    const { id: agentId } = req.params;
    
    const [tickets] = await pool.execute(
        `SELECT id, title, status, created_at 
         FROM tickets 
         WHERE assigned_to_user_id = ? AND status IN ('open', 'in-progress')
         ORDER BY created_at DESC`,
        [agentId]
    );

    res.status(200).json({ success: true, data: tickets });
});

module.exports = {
    createUser,
    resendUserActivation,
    getAllUsers,
    getUserById,
    updateUser,
    deleteUser,
    getAgentStats,
    changePassword,
    adminResetPassword,
    getAgents,
    getAgentActiveTickets,
    getMyNotificationPreferences,
    updateMyNotificationPreferences
};