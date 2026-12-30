const asyncHandler = require('express-async-handler');
const pool = require('../config/db');
const { sendPushToUsers } = require('../services/pushNotificationService');
const { sendWebPushToUsers } = require('../services/webPushService');
const {
    ASSIGNABLE_ROLES,
    parseAssigneeIdList,
    resolveAssignableUserIds,
    removeAssigneeFromList,
    syncTicketAssignees,
    getTicketAssignees,
    enrichTicketsWithAssignees,
} = require('../utils/ticketAssignees');
const { notifyBacarnetTicketStatusChangeSafe } = require('../services/bacarnetWebhookService');
const { applyTicketStatusChange } = require('../services/ticketStatusChangeService');
const {
    parseEquipmentRequest,
    requestAuthorization,
    hasAuthorizationTable,
    AUTHORIZATION_STATUS_SQL,
} = require('../services/ticketAuthorizationService');
const {
    parseCreateBool,
    isDesarrolloDepartmentName,
    realHoursBlockReason,
} = require('../utils/ticketClosureRules');
const {
    getNewTicketRecipients,
    getReplyRecipients,
} = require('../utils/alertRecipients');
const { sendNewTicketEmail, sendTicketReplyEmail } = require('../services/ticketEmailService');

function parseOptionalDecimal(value) {
    if (value === undefined || value === null || value === '') return null;
    const n = parseFloat(String(value).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
}

/** Teléfono opcional: vacío → null, máx. 64 caracteres */
function parseOptionalPhone(value) {
    if (value === undefined || value === null) return null;
    const s = String(value).trim();
    if (s === '') return null;
    return s.length > 64 ? s.slice(0, 64) : s;
}

function parseOptionalGithubRepo(value) {
    if (value === undefined || value === null) return null;
    const s = String(value).trim();
    if (s === '') return null;
    return s.length > 255 ? s.slice(0, 255) : s;
}

// @desc    Crear un nuevo ticket y notificar a los admins/agentes
// @route   POST /api/tickets
// @access  Private
// @desc    Crear un nuevo ticket y notificar
const createTicket = asyncHandler(async (req, res) => {
    // 1. Agregamos depositario_id a la desestructuración
    const {
        title,
        description,
        priority,
        category_id,
        department_id,
        user_id: clientUserId,
        location_id,
        depositario_id,
        subcategoria,
        es_tarea_interna,
        horas_estimadas,
        horas_reales,
        telefono_contacto,
        github_repo,
        assigned_to_user_id: assignedToBody,
        assigned_to_user_ids: assignedToIdsBody,
        equipment_request: equipmentRequestBody,
    } = req.body;
    const loggedInUser = req.user;

    let equipmentRequest = null;
    try {
        equipmentRequest = parseEquipmentRequest(equipmentRequestBody);
    } catch (err) {
        res.status(err.statusCode || 400);
        throw err;
    }

    let finalUserId;
    if ((loggedInUser.role === 'admin' || loggedInUser.role === 'agent') && clientUserId) {
        finalUserId = clientUserId;
    } else {
        finalUserId = loggedInUser.id;
    }

    if (!title || !description || !priority || !category_id || !department_id) {
        res.status(400);
        throw new Error('Por favor, completa todos los campos requeridos.');
    }

    let finalCategoryId = parseInt(String(category_id), 10);
    if (Number.isNaN(finalCategoryId)) {
        res.status(400);
        throw new Error('Categoría inválida.');
    }

    const [[deptRow]] = await pool.execute('SELECT name FROM departments WHERE id = ?', [department_id]);
    if (deptRow && isDesarrolloDepartmentName(deptRow.name)) {
        const [[clientCo]] = await pool.execute('SELECT company_id FROM users WHERE id = ?', [finalUserId]);
        const co = clientCo?.company_id;
        const hasCompanyCo = co !== undefined && co !== null && co !== '';
        let hasCompanyCats = false;
        if (hasCompanyCo) {
            const [cntRows] = await pool.execute(
                'SELECT COUNT(*) AS c FROM ticket_categories WHERE company_id = ?',
                [co]
            );
            hasCompanyCats = cntRows[0].c > 0;
        }
        let devCatRows;
        if (hasCompanyCo && hasCompanyCats) {
            [devCatRows] = await pool.execute(
                `SELECT id FROM ticket_categories
                 WHERE company_id = ? AND UPPER(TRIM(name)) = 'DESARROLLO'
                 LIMIT 1`,
                [co]
            );
        } else {
            [devCatRows] = await pool.execute(
                `SELECT id FROM ticket_categories
                 WHERE company_id IS NULL AND UPPER(TRIM(name)) = 'DESARROLLO'
                 LIMIT 1`
            );
        }
        if (devCatRows.length > 0) {
            finalCategoryId = devCatRows[0].id;
        }
    }

    const creatorName = (loggedInUser.first_name && loggedInUser.last_name) 
        ? `${loggedInUser.first_name} ${loggedInUser.last_name}` 
        : loggedInUser.username;

    // 2. Modificamos el INSERT para incluir depositario_id
    // Nota: Convertimos a null si viene vacío o undefined
    const finalDepositarioId = depositario_id ? parseInt(depositario_id) : null;
    const finalLocationId = location_id ? parseInt(location_id) : null;
    const finalSubcategoria = subcategoria != null && String(subcategoria).trim() !== '' ? String(subcategoria).trim() : null;
    const finalEsTareaInterna = parseCreateBool(es_tarea_interna, false) ? 1 : 0;
    const finalHorasEstimadas = parseOptionalDecimal(horas_estimadas);
    const finalHorasReales = parseOptionalDecimal(horas_reales);
    const finalTelefonoContacto = parseOptionalPhone(telefono_contacto);
    const finalGithubRepo = parseOptionalGithubRepo(github_repo);

    let assigneeIds = parseAssigneeIdList(assignedToIdsBody);
    if (assigneeIds.length === 0 && assignedToBody !== undefined && assignedToBody !== null && assignedToBody !== '') {
        assigneeIds = parseAssigneeIdList([assignedToBody]);
    }
    assigneeIds = await resolveAssignableUserIds(assigneeIds, ASSIGNABLE_ROLES);
    const finalAssignedTo = assigneeIds.length > 0 ? assigneeIds[0] : null;

    const initialStatus = finalAssignedTo ? 'in-progress' : 'open';

    const [result] = await pool.execute(
        `INSERT INTO tickets (
            user_id, title, description, priority, category_id, department_id, status,
            location_id, depositario_id,
            subcategoria, es_tarea_interna, horas_estimadas, horas_reales,
            telefono_contacto,
            github_repo,
            assigned_to_user_id,
            assigned_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${finalAssignedTo ? 'NOW()' : 'NULL'})`,
        [
            finalUserId,
            title,
            description,
            priority,
            finalCategoryId,
            department_id,
            initialStatus,
            finalLocationId,
            finalDepositarioId,
            finalSubcategoria,
            finalEsTareaInterna,
            finalHorasEstimadas,
            finalHorasReales,
            finalTelefonoContacto,
            finalGithubRepo,
            finalAssignedTo,
        ]
    );
    
    const newTicketId = result.insertId;

    if (assigneeIds.length > 0) {
        await syncTicketAssignees(newTicketId, assigneeIds);
    }

    // ... (El resto de la lógica de adjuntos y notificaciones se mantiene IGUAL) ...
    if (req.files && req.files.length > 0) {
        const attachmentPromises = req.files.map(file => {
            const query = 'INSERT INTO ticket_attachments (ticket_id, file_path, file_name, file_type) VALUES (?, ?, ?, ?)';
            return pool.execute(query, [newTicketId, file.path, file.originalname, file.mimetype]);
        });
        await Promise.all(attachmentPromises);
    }

    req.io.to('admin').to('agent').emit('dashboard_update', { message: `Nuevo ticket creado #${newTicketId}` });

    const message = `Nuevo ticket #${newTicketId} creado por ${creatorName}: "${title}"`;
    const { users: alertUsers } = await getNewTicketRecipients(
        { department_id, id: newTicketId },
        loggedInUser.id,
        { equipmentRequest: !!equipmentRequest }
    );

    for (const user of alertUsers) {
        const [notificationResult] = await pool.execute(
            'INSERT INTO notifications (user_id, message, type, related_id, related_type) VALUES (?, ?, ?, ?, ?)',
            [user.id, message, 'ticket_created', newTicketId, 'ticket']
        );
        const [[newNotification]] = await pool.execute('SELECT * FROM notifications WHERE id = ?', [notificationResult.insertId]);
        if (newNotification) {
            req.io.to(`user-${user.id}`).emit('new_notification', newNotification);
        }
    }

    const pushUserIds = alertUsers
        .filter((u) => u.push_enabled !== 0 && u.push_enabled !== false)
        .map((u) => u.id);
    if (pushUserIds.length > 0) {
        sendPushToUsers(pushUserIds, 'Nuevo Ticket Creado', `Nuevo Ticket Creado: ${title}`, {
            ticketId: String(newTicketId),
            kind: 'ticket',
        }).catch(() => {});
        sendWebPushToUsers(pushUserIds, 'Nuevo Ticket Creado', `Nuevo Ticket Creado: ${title}`, {
            ticketId: String(newTicketId),
            kind: 'ticket',
        }).catch(() => {});
    }

    sendNewTicketEmail(
        {
            id: newTicketId,
            title,
            description,
            priority,
            department_id,
            department_name: deptRow?.name || null,
            category_id: finalCategoryId,
            created_by: creatorName,
        },
        { authorId: loggedInUser.id, equipmentRequest: !!equipmentRequest }
    ).catch((err) => console.error('[TicketEmail] Nuevo ticket:', err.message));

    let authorization = null;
    if (equipmentRequest) {
        try {
            authorization = await requestAuthorization(newTicketId, equipmentRequest);
        } catch (err) {
            console.error(`[Authorization] Ticket #${newTicketId}:`, err.message);
            authorization = { sent: 0, total: 0, error: true };
        }
    }

    const [[createdTicket]] = await pool.execute('SELECT * FROM tickets WHERE id = ?', [newTicketId]);
    const assignees = await getTicketAssignees(newTicketId);
    let responseMessage = 'Ticket creado exitosamente.';
    if (authorization) {
        responseMessage =
            authorization.sent > 0
                ? 'Ticket creado. Se envió el pedido de autorización por correo.'
                : 'Ticket creado. Queda pendiente de autorización: el correo no se pudo enviar todavía, el equipo de sistemas lo va a reenviar.';
    }
    res.status(201).json({
        success: true,
        message: responseMessage,
        data: { id: newTicketId, ...createdTicket, assignees },
        authorization,
    });
});

// @desc    Obtener tickets
// @route   GET /api/tickets
// @access  Private
const getTickets = asyncHandler(async (req, res) => {
    const { role, id: currentUserId } = req.user;
    
    // ✅ CORRECCIÓN 1 Y 2: Añadimos departmentId y clientId a la desestructuración.
    const { 
        view, 
        companyId, 
        agentId, 
        status, 
        startDate, 
        endDate, 
        departmentName, 
        unassigned, 
        priority,
        categoryId,
        departmentId, // <-- CORRECCIÓN 2
        clientId,     // <-- CORRECCIÓN 1
        search,       // Búsqueda libre por título (y #id si es numérico)
        clientName    // Búsqueda libre por nombre/usuario/email del cliente
    } = req.query;

    const authorizationColumn = (await hasAuthorizationTable())
        ? `${AUTHORIZATION_STATUS_SQL} AS authorization_status`
        : 'NULL AS authorization_status';

    let query = `
        SELECT t.*, u.company_id,
                COALESCE(CONCAT(u.first_name, ' ', u.last_name), u.username, 'Usuario Eliminado') as client_name,
                c.name as category_name,
                d.name as department_name,
                COALESCE(CONCAT(a.first_name, ' ', a.last_name), a.username, 'No asignado') as agent_name,
                ${authorizationColumn}
        FROM tickets t
        LEFT JOIN users u ON t.user_id = u.id
        LEFT JOIN ticket_categories c ON t.category_id = c.id
        LEFT JOIN departments d ON t.department_id = d.id
        LEFT JOIN users a ON t.assigned_to_user_id = a.id
    `;
    const params = [];
    const whereClauses = [];

    // --- Lógica de permisos por rol y filtros de Cliente/Agente ---
    if (['client', 'boss', 'purchasing'].includes(role)) {
        // Cliente, Jefe y Compras solo ven sus propios tickets
        whereClauses.push('t.user_id = ?');
        params.push(currentUserId);
    } 
    else { // Admin o Agente
        // ✅ CORRECCIÓN 1: Si el filtro de reporte envía el ID de un cliente
        if (clientId) {
            whereClauses.push('t.user_id = ?');
            params.push(clientId);
        } else if (role === 'agent') {
            // Lógica de vista por defecto para el agente (si no hay filtros de reporte)
            if (view === 'unassigned') {
                whereClauses.push('t.assigned_to_user_id IS NULL');
                whereClauses.push('NOT EXISTS (SELECT 1 FROM ticket_assignees ta0 WHERE ta0.ticket_id = t.id)');
            } else if (view === 'resolved') {
                whereClauses.push(`(
                    t.assigned_to_user_id = ?
                    OR EXISTS (SELECT 1 FROM ticket_assignees ta1 WHERE ta1.ticket_id = t.id AND ta1.user_id = ?)
                )`);
                params.push(currentUserId, currentUserId);
                whereClauses.push("t.status IN ('resolved', 'closed')");
            } else if (view !== 'all') {
                whereClauses.push(`(
                    t.assigned_to_user_id = ?
                    OR EXISTS (SELECT 1 FROM ticket_assignees ta2 WHERE ta2.ticket_id = t.id AND ta2.user_id = ?)
                )`);
                params.push(currentUserId, currentUserId);
            }
        }
    }
    
    // --- Filtros Adicionales (Reportes) ---
    if (companyId) { whereClauses.push('u.company_id = ?'); params.push(companyId); }

    if (unassigned === 'true') {
        whereClauses.push('t.assigned_to_user_id IS NULL');
        whereClauses.push('NOT EXISTS (SELECT 1 FROM ticket_assignees ta3 WHERE ta3.ticket_id = t.id)');
    } else if (agentId) { 
        whereClauses.push(`(
            t.assigned_to_user_id = ?
            OR EXISTS (SELECT 1 FROM ticket_assignees ta4 WHERE ta4.ticket_id = t.id AND ta4.user_id = ?)
        )`);
        params.push(agentId, agentId);
    }

    // ✅ FILTRO DE DEPARTAMENTO: Acepta nombre o ID (t.department_id)
    if (departmentName) { 
        whereClauses.push('d.name = ?'); 
        params.push(departmentName); 
    } else if (departmentId) {
        whereClauses.push('t.department_id = ?'); 
        params.push(departmentId); 
    }
    
    // FILTRO DE PRIORIDAD
    if (priority) {
        whereClauses.push('t.priority = ?');
        params.push(priority);
    }
    
    // FILTRO DE CATEGORÍA
    if (categoryId) {
        whereClauses.push('t.category_id = ?');
        params.push(categoryId);
    }

    if (startDate && endDate) { whereClauses.push('DATE(t.created_at) BETWEEN ? AND ?'); params.push(startDate, endDate); }

    // BÚSQUEDA POR TÍTULO (acepta "#123" o "123" para buscar por ID exacto además del título)
    const searchTerm = typeof search === 'string' ? search.trim() : '';
    if (searchTerm) {
        const like = `%${searchTerm}%`;
        const numeric = searchTerm.replace(/^#/, '');
        if (/^\d+$/.test(numeric)) {
            whereClauses.push('(t.title LIKE ? OR t.id = ?)');
            params.push(like, parseInt(numeric, 10));
        } else {
            whereClauses.push('t.title LIKE ?');
            params.push(like);
        }
    }

    // BÚSQUEDA POR CLIENTE (nombre completo, usuario o email)
    const clientTerm = typeof clientName === 'string' ? clientName.trim() : '';
    if (clientTerm) {
        const like = `%${clientTerm}%`;
        whereClauses.push(`(
            CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, '')) LIKE ?
            OR u.username LIKE ?
            OR u.email LIKE ?
        )`);
        params.push(like, like, like);
    }

    if (status) {
        if (Array.isArray(status)) {
            const placeholders = status.map(() => '?').join(',');
            whereClauses.push(`t.status IN (${placeholders})`);
            params.push(...status);
        } else {
            const viewImpliesStatus = (role === 'agent' && (view === 'resolved'));
            if (!viewImpliesStatus) {
                whereClauses.push('t.status = ?');
                params.push(status);
            }
        }
    }

    if (whereClauses.length > 0) {
        query += ` WHERE ${whereClauses.join(' AND ')}`;
    }
    
    query += ' ORDER BY t.created_at DESC';

    const [tickets] = await pool.execute(query, params);
    let enriched = tickets;
    try {
        enriched = await enrichTicketsWithAssignees(tickets);
    } catch (err) {
        // Si la tabla aún no existe (migración pendiente), devolver listado sin enriquecer
        console.warn('ticket_assignees no disponible:', err.message);
    }
    res.status(200).json({ success: true, count: enriched.length, data: enriched });
});

// @desc    Obtener un ticket por ID
// @route   GET /api/tickets/:id
// @access  Private
const getTicketById = asyncHandler(async (req, res) => {
    const { id: ticketId } = req.params;
    const { role, id: userId } = req.user;

    const ticketQuery = `
        SELECT t.*, t.closure_reason,
                COALESCE(CONCAT(u_client.first_name, ' ', u_client.last_name), u_client.username, 'Usuario Eliminado') AS client_name,
                COALESCE(CONCAT(u_agent.first_name, ' ', u_agent.last_name), u_agent.username, 'No asignado') AS agent_name,
                c.name as ticket_category_name,
                d.name as ticket_department_name
        FROM tickets t
        LEFT JOIN users u_client ON t.user_id = u_client.id
        LEFT JOIN users u_agent ON t.assigned_to_user_id = u_agent.id
        LEFT JOIN ticket_categories c ON t.category_id = c.id
        LEFT JOIN departments d ON t.department_id = d.id
        WHERE t.id = ?`;
        
    const [tickets] = await pool.execute(ticketQuery, [ticketId]);
    if (tickets.length === 0) { res.status(404); throw new Error('Ticket no encontrado'); }
    
    const ticket = tickets[0];
    if (['client', 'boss', 'purchasing'].includes(role) && ticket.user_id !== userId) { res.status(403); throw new Error('No tienes permiso para ver este ticket.'); }
    
    let commentsQuery = `
        SELECT c.*, CASE WHEN c.user_id IS NULL THEN 'Sistema'
                    ELSE COALESCE(CONCAT(u.first_name, ' ', u.last_name), u.username, 'Usuario Eliminado') END as username
        FROM comments c
        LEFT JOIN users u ON c.user_id = u.id
        WHERE c.ticket_id = ?
        ${['client', 'boss', 'purchasing'].includes(role) ? ' AND c.is_internal = false' : ''}
        ORDER BY c.created_at ASC`;
        
    const [comments] = await pool.execute(commentsQuery, [ticketId]);
    
    const [attachments] = await pool.execute(
        'SELECT * FROM ticket_attachments WHERE ticket_id = ? ORDER BY created_at ASC',
        [ticketId]
    );

    let assignees = [];
    try {
        assignees = await getTicketAssignees(ticketId);
    } catch (err) {
        console.warn('ticket_assignees no disponible:', err.message);
    }
    const agentNames = assignees.length
        ? assignees.map((a) => (a.first_name && a.last_name ? `${a.first_name} ${a.last_name}` : a.username)).join(', ')
        : ticket.agent_name;

    const responseData = {
        ...ticket,
        comments,
        attachments,
        assignees,
        agent_names: agentNames,
    };
    res.status(200).json({ success: true, data: responseData });
});

// (El resto de las funciones se mantienen sin cambios)

const getCategories = asyncHandler(async (req, res) => {
    const [categories] = await pool.execute('SELECT id, name FROM ticket_categories ORDER BY name ASC');
    res.status(200).json({ success: true, data: categories });
});

const getDepartments = asyncHandler(async (req, res) => {
    const [departments] = await pool.execute('SELECT id, name FROM departments ORDER BY name ASC');
    res.status(200).json({ success: true, data: departments });
});

const updateTicket = asyncHandler(async (req, res) => {
    const { id: ticketId } = req.params;
    const {
        title,
        description,
        priority,
        category_id,
        subcategoria,
        es_tarea_interna,
        horas_estimadas,
        horas_reales,
        telefono_contacto,
        github_repo,
        assigned_to_user_id,
        assigned_to_user_ids,
    } = req.body;
    const fieldsToUpdate = [];
    const params = [];
    if (title) { fieldsToUpdate.push('title = ?'); params.push(title); }
    if (description) { fieldsToUpdate.push('description = ?'); params.push(description); }
    if (priority) { fieldsToUpdate.push('priority = ?'); params.push(priority); }
    if (category_id) { fieldsToUpdate.push('category_id = ?'); params.push(category_id); }
    if (subcategoria !== undefined) {
        fieldsToUpdate.push('subcategoria = ?');
        params.push(subcategoria != null && String(subcategoria).trim() !== '' ? String(subcategoria).trim() : null);
    }
    if (es_tarea_interna !== undefined) {
        fieldsToUpdate.push('es_tarea_interna = ?');
        params.push(parseCreateBool(es_tarea_interna, false) ? 1 : 0);
    }
    if (horas_estimadas !== undefined) {
        fieldsToUpdate.push('horas_estimadas = ?');
        params.push(parseOptionalDecimal(horas_estimadas));
    }
    if (horas_reales !== undefined) {
        fieldsToUpdate.push('horas_reales = ?');
        params.push(parseOptionalDecimal(horas_reales));
    }
    if (telefono_contacto !== undefined) {
        fieldsToUpdate.push('telefono_contacto = ?');
        params.push(parseOptionalPhone(telefono_contacto));
    }
    if (github_repo !== undefined) {
        fieldsToUpdate.push('github_repo = ?');
        params.push(parseOptionalGithubRepo(github_repo));
    }

    let syncedAssignees = null;
    if (assigned_to_user_ids !== undefined) {
        let ids = parseAssigneeIdList(assigned_to_user_ids);
        ids = await resolveAssignableUserIds(ids, ASSIGNABLE_ROLES);
        syncedAssignees = await syncTicketAssignees(ticketId, ids);
    } else if (assigned_to_user_id !== undefined) {
        const raw = assigned_to_user_id;
        if (raw === null || raw === '') {
            syncedAssignees = await syncTicketAssignees(ticketId, []);
        } else {
            const aid = parseInt(raw, 10);
            if (!Number.isNaN(aid)) {
                const validated = await resolveAssignableUserIds([aid], ASSIGNABLE_ROLES);
                if (validated.length > 0) {
                    syncedAssignees = await syncTicketAssignees(ticketId, validated);
                }
            }
        }
    }

    if (fieldsToUpdate.length === 0 && syncedAssignees === null) {
        res.status(400);
        throw new Error('Debes proporcionar al menos un campo para actualizar.');
    }
    if (fieldsToUpdate.length > 0) {
        params.push(ticketId);
        const query = `UPDATE tickets SET ${fieldsToUpdate.join(', ')} WHERE id = ?`;
        await pool.execute(query, params);
    }
    const [[updatedTicket]] = await pool.execute('SELECT * FROM tickets WHERE id = ?', [ticketId]);
    const assignees = await getTicketAssignees(ticketId);
    res.status(200).json({
        success: true,
        message: 'Ticket actualizado correctamente.',
        data: { ...updatedTicket, assignees },
    });
});

const deleteTicket = asyncHandler(async (req, res) => {
    const { id: ticketId } = req.params;
    
    await pool.execute('DELETE FROM comments WHERE ticket_id = ?', [ticketId]);
    try {
        await pool.execute('DELETE FROM ticket_assignees WHERE ticket_id = ?', [ticketId]);
    } catch (err) {
        // tabla puede no existir aún
    }
    const [result] = await pool.execute('DELETE FROM tickets WHERE id = ?', [ticketId]);
    
    if (result.affectedRows === 0) { res.status(404); throw new Error('Ticket no encontrado'); }
    res.status(200).json({ success: true, message: 'Ticket eliminado permanentemente.' });
});

const updateTicketStatus = asyncHandler(async (req, res) => {
    const { id: ticketId } = req.params;
    const { status: newStatus } = req.body;
    const { role: userRole, id: currentUserId } = req.user;

    if (!newStatus) {
        res.status(400);
        throw new Error('No se proporcionó un nuevo estado.');
    }

    const [tickets] = await pool.execute(
        `SELECT t.user_id, t.assigned_to_user_id, t.title, t.status, t.horas_reales, t.es_tarea_interna,
                d.name AS department_name,
                u.email AS requester_email
         FROM tickets t
         LEFT JOIN departments d ON t.department_id = d.id
         LEFT JOIN users u ON t.user_id = u.id
         WHERE t.id = ?`,
        [ticketId]
    );
    if (tickets.length === 0) {
        res.status(404);
        throw new Error('Ticket no encontrado');
    }
    const ticket = tickets[0];

    if (newStatus === 'resolved' || newStatus === 'closed') {
        const hoursBlock = realHoursBlockReason(ticket);
        if (hoursBlock) {
            res.status(400);
            throw new Error(hoursBlock);
        }
    }

    if (['client', 'boss', 'purchasing'].includes(userRole)) {
        const canReopen = ticket.status === 'resolved' && newStatus === 'open';
        const canClose = ticket.status === 'resolved' && newStatus === 'closed';
        if (!canReopen && !canClose) {
            res.status(403); 
            throw new Error('No tienes permiso para realizar este cambio de estado.');
        }
    }

    const webhookSource = ['client', 'boss', 'purchasing'].includes(userRole) ? 'client' : 'agent';
    await applyTicketStatusChange({
        ticketId,
        newStatus,
        ticket,
        actorUserId: currentUserId,
        io: req.io,
        webhookSource,
    });

    res.status(200).json({ success: true, message: `El estado del ticket se actualizó a '${newStatus}'.` });
});

const assignTicketToSelf = asyncHandler(async (req, res) => {
    const { id: ticketId } = req.params;
    const { id: agentId, first_name, last_name, username } = req.user;
    const agentName = (first_name && last_name) ? `${first_name} ${last_name}` : username;

    const [result] = await pool.execute(
        "UPDATE tickets SET assigned_to_user_id = ?, assigned_at = NOW(), status = 'in-progress' WHERE id = ? AND status = 'open'",
        [agentId, ticketId]
    );
    
    if (result.affectedRows > 0) {
        try {
            await syncTicketAssignees(ticketId, [agentId]);
        } catch (err) {
            console.warn('No se pudo sincronizar ticket_assignees:', err.message);
        }
        const [[ticket]] = await pool.execute('SELECT user_id, title FROM tickets WHERE id = ?', [ticketId]);
        
        const messageToClient = `El agente ${agentName} ha tomado tu ticket #${ticketId}: "${ticket.title}"`;
        const [notificationResult] = await pool.execute('INSERT INTO notifications (user_id, message, type, related_id, related_type) VALUES (?, ?, ?, ?, ?)', [ticket.user_id, messageToClient, 'ticket_assigned', ticketId, 'ticket']);
        const [[newNotification]] = await pool.execute('SELECT * FROM notifications WHERE id = ?', [notificationResult.insertId]);
        
        if (newNotification) {
            req.io.to(`user-${ticket.user_id}`).emit('new_notification', newNotification);
        }
        sendPushToUsers([ticket.user_id], 'Ticket asignado', messageToClient, { ticketId }).catch(() => {});
        sendWebPushToUsers([ticket.user_id], 'Ticket asignado', messageToClient, { ticketId }).catch(() => {});

        req.io.to('admin').to('agent').emit('dashboard_update', { message: `Ticket #${ticketId} auto-asignado por ${agentName}` });

        notifyBacarnetTicketStatusChangeSafe({
            stTicketId: ticketId,
            status: 'in-progress',
            previousStatus: 'open',
            title: ticket.title,
            assignedToUserId: agentId,
            source: 'agent',
        });

        res.status(200).json({ success: true, message: `Ticket #${ticketId} asignado a tu usuario.` });
    } else {
        res.status(400).json({ success: false, message: 'No se pudo asignar el ticket.' });
    }
});

const reassignTicket = asyncHandler(async (req, res) => {
    const { id: ticketId } = req.params;
    const { newAgentId } = req.body;

    if (!newAgentId) { res.status(400); throw new Error('No se especificó el ID del nuevo agente.'); }
    const [users] = await pool.execute('SELECT role, username, first_name, last_name FROM users WHERE id = ?', [newAgentId]);
    const assignableRoles = ['agent', 'admin', 'boss', 'purchasing'];
    if (users.length === 0 || !assignableRoles.includes(users[0].role)) { res.status(400); throw new Error('El usuario especificado no puede recibir tickets. Solo agentes, admin, jefes y encargados de compras.'); }
    
    // Reasignación: el nuevo agente queda como primario; se conservan acompañantes previos si existen
    let nextAssignees = [parseInt(newAgentId, 10)];
    try {
        const current = await getTicketAssignees(ticketId);
        const others = current.map((a) => a.id).filter((id) => id !== parseInt(newAgentId, 10));
        nextAssignees = [parseInt(newAgentId, 10), ...others];
        await syncTicketAssignees(ticketId, nextAssignees);
    } catch (err) {
        await pool.execute(
            'UPDATE tickets SET assigned_to_user_id = ?, assigned_at = NOW() WHERE id = ?',
            [newAgentId, ticketId]
        );
        console.warn('No se pudo sincronizar ticket_assignees en reassign:', err.message);
    }

    const [[ticket]] = await pool.execute('SELECT user_id, title FROM tickets WHERE id = ?', [ticketId]);
    const newAgent = users[0];
    const newAgentName = (newAgent.first_name && newAgent.last_name) ? `${newAgent.first_name} ${newAgent.last_name}` : newAgent.username;

    const messageToAgent = `Se te ha asignado el ticket #${ticketId}: "${ticket.title}"`;
    const [notifToAgentRes] = await pool.execute('INSERT INTO notifications (user_id, message, type, related_id, related_type) VALUES (?, ?, ?, ?, ?)', [newAgentId, messageToAgent, 'ticket_assigned', ticketId, 'ticket']);
    const [[newNotifForAgent]] = await pool.execute('SELECT * FROM notifications WHERE id = ?', [notifToAgentRes.insertId]);
    if (newNotifForAgent) {
        req.io.to(`user-${newAgentId}`).emit('new_notification', newNotifForAgent);
    }
    
    const messageToClient = `Tu ticket #${ticketId} ha sido reasignado al agente ${newAgentName}.`;
    const [notifToClientRes] = await pool.execute('INSERT INTO notifications (user_id, message, type, related_id, related_type) VALUES (?, ?, ?, ?, ?)', [ticket.user_id, messageToClient, 'ticket_assigned', ticketId, 'ticket']);
    const [[newNotifForClient]] = await pool.execute('SELECT * FROM notifications WHERE id = ?', [notifToClientRes.insertId]);
    if (newNotifForClient) {
        req.io.to(`user-${ticket.user_id}`).emit('new_notification', newNotifForClient);
    }
    sendPushToUsers([newAgentId, ticket.user_id], 'Ticket reasignado', `Ticket #${ticketId}: "${ticket.title}"`, { ticketId }).catch(() => {});
    sendWebPushToUsers([newAgentId, ticket.user_id], 'Ticket reasignado', `Ticket #${ticketId}: "${ticket.title}"`, { ticketId }).catch(() => {});

    req.io.to('admin').to('agent').emit('dashboard_update', { message: `Ticket #${ticketId} reasignado` });
    res.status(200).json({ success: true, message: `Ticket #${ticketId} reasignado exitosamente.` });
});

// @desc    Quitar un agente asignado a un ticket (no cambia el estado)
// @route   DELETE /api/tickets/:id/assignees/:userId
// @access  Private (Admin, Agent)
const removeTicketAssignee = asyncHandler(async (req, res) => {
    const { id: ticketId, userId: userIdParam } = req.params;
    const userId = parseInt(userIdParam, 10);

    const [tickets] = await pool.execute(
        'SELECT id, title, status, assigned_to_user_id FROM tickets WHERE id = ?',
        [ticketId]
    );
    if (tickets.length === 0) {
        res.status(404);
        throw new Error('Ticket no encontrado');
    }
    const ticket = tickets[0];
    if (ticket.status === 'closed') {
        res.status(400);
        throw new Error('No se puede modificar un ticket cerrado.');
    }

    let assignees = [];
    try {
        assignees = await getTicketAssignees(ticketId);
    } catch (err) {
        console.warn('ticket_assignees no disponible:', err.message);
    }

    const currentIds = assignees.map((a) => a.id);
    if (ticket.assigned_to_user_id != null) {
        const legacyId = Number(ticket.assigned_to_user_id);
        if (!currentIds.some((id) => Number(id) === legacyId)) {
            currentIds.unshift(legacyId);
        }
    }

    const restantes = removeAssigneeFromList(currentIds, userId);
    if (restantes === null) {
        res.status(404);
        throw new Error('Ese usuario no está asignado a este ticket.');
    }

    await syncTicketAssignees(ticketId, restantes);

    try {
        const messageToAgent = `Se te quitó del ticket #${ticketId}: "${ticket.title}"`;
        const [notifRes] = await pool.execute(
            'INSERT INTO notifications (user_id, message, type, related_id, related_type) VALUES (?, ?, ?, ?, ?)',
            [userId, messageToAgent, 'ticket_unassigned', ticketId, 'ticket']
        );
        const [[newNotif]] = await pool.execute('SELECT * FROM notifications WHERE id = ?', [notifRes.insertId]);
        if (newNotif) {
            req.io.to(`user-${userId}`).emit('new_notification', newNotif);
        }
        req.io.to('admin').to('agent').emit('dashboard_update', {
            message: `Se quitó un agente del ticket #${ticketId}`,
        });
    } catch (err) {
        console.warn('No se pudo notificar al quitar un asignado:', err.message);
    }

    const remainingAssignees = await getTicketAssignees(ticketId);
    const message = remainingAssignees.length === 0
        ? `Se quitó al agente del ticket #${ticketId}. Quedó sin asignar.`
        : `Se quitó al agente del ticket #${ticketId}.`;
    res.status(200).json({
        success: true,
        message,
        data: { assignees: remainingAssignees },
    });
});

const { sanitizeCommentHtml } = require('../utils/sanitizeCommentHtml');

const addCommentToTicket = asyncHandler(async (req, res) => {
    const { id: ticketId } = req.params;
    const { comment_text, is_internal } = req.body;
    const { id: commenterId, role: commenterRole, first_name, last_name, username } = req.user;
    const commenterName =
        first_name && last_name ? `${first_name} ${last_name}` : username || 'Usuario';

    const [accessRows] = await pool.execute('SELECT user_id FROM tickets WHERE id = ?', [ticketId]);
    if (accessRows.length === 0) { res.status(404); throw new Error('Ticket no encontrado'); }
    if (['client', 'boss', 'purchasing'].includes(commenterRole) && accessRows[0].user_id !== commenterId) {
        res.status(403);
        throw new Error('No tienes permiso para comentar en este ticket.');
    }

    let safeHtml = sanitizeCommentHtml(comment_text || '');
    const uploadedImages = Array.isArray(req.files) ? req.files : [];
    for (const file of uploadedImages) {
        const url = `/uploads/${file.filename}`;
        const alt = (file.originalname || 'Imagen').replace(/"/g, '');
        safeHtml += `${safeHtml ? '<br>' : ''}<p><img src="${url}" alt="${alt}" class="comment-inline-img" loading="lazy" /></p>`;
    }

    const plainFallback = (comment_text || '').replace(/<[^>]+>/g, '').trim();
    if (!safeHtml && !plainFallback && uploadedImages.length === 0) {
        res.status(400);
        throw new Error('El comentario no puede estar vacío.');
    }

    const finalIsInternal = !['client', 'boss', 'purchasing'].includes(commenterRole) && (is_internal === true || is_internal === 'true' || is_internal === 1);

    await pool.execute('INSERT INTO comments (ticket_id, user_id, comment_text, is_internal) VALUES (?, ?, ?, ?)', [ticketId, commenterId, safeHtml, finalIsInternal]);

    const ticketCreatorId = accessRows[0].user_id;
    const isStaffFirstResponse =
        !finalIsInternal &&
        ['admin', 'agent'].includes(commenterRole) &&
        commenterId !== ticketCreatorId;
    if (isStaffFirstResponse) {
        await pool.execute(
            'UPDATE tickets SET first_response_at = COALESCE(first_response_at, NOW()) WHERE id = ?',
            [ticketId]
        );
    }

    if (!finalIsInternal) {
        const [ticketRows] = await pool.execute(
            'SELECT id, user_id, assigned_to_user_id, department_id, title FROM tickets WHERE id = ?',
            [ticketId]
        );
        const ticket = ticketRows[0];
        const isClientSide = ['client', 'boss', 'purchasing'].includes(commenterRole);
        const message = isClientSide
            ? `Nuevo comentario del cliente en el ticket #${ticketId}: "${ticket.title}"`
            : `Un agente ha respondido a tu ticket #${ticketId}: "${ticket.title}"`;

        const { users: alertUsers } = await getReplyRecipients(ticket, commenterId, commenterRole);

        for (const user of alertUsers) {
            const [result] = await pool.execute(
                'INSERT INTO notifications (user_id, message, type, related_id, related_type) VALUES (?, ?, ?, ?, ?)',
                [user.id, message, 'comment', ticketId, 'ticket']
            );
            const [[newNotification]] = await pool.execute('SELECT * FROM notifications WHERE id = ?', [result.insertId]);
            if (newNotification) {
                req.io.to(`user-${user.id}`).emit('new_notification', newNotification);
            }
        }

        const pushUserIds = alertUsers
            .filter((u) => u.push_enabled !== 0 && u.push_enabled !== false)
            .map((u) => u.id);
        if (pushUserIds.length > 0) {
            sendPushToUsers(pushUserIds, 'Actualización en Ticket', `Actualización en Ticket #${ticketId}`, {
                ticketId: String(ticketId),
                kind: 'ticket',
            }).catch(() => {});
            sendWebPushToUsers(pushUserIds, 'Actualización en Ticket', `Actualización en Ticket #${ticketId}`, {
                ticketId: String(ticketId),
                kind: 'ticket',
            }).catch(() => {});
        }

        sendTicketReplyEmail(
            ticket,
            { text: safeHtml, authorName: commenterName },
            { authorId: commenterId, authorRole: commenterRole }
        ).catch((err) => console.error('[TicketEmail] Respuesta:', err.message));
    }
    
    req.io.to('admin').to('agent').emit('dashboard_update', { message: `Nuevo comentario en ticket #${ticketId}` });
    res.status(201).json({ success: true, message: 'Comentario añadido exitosamente.' });
});

/**
 * Commits de GitHub que referencian este ticket (usa el token del usuario actual).
 * @route GET /api/tickets/:id/github-commits
 */
const getTicketGithubCommits = asyncHandler(async (req, res) => {
    const { id: ticketId } = req.params;
    const { role, id: userId } = req.user;

    const [tickets] = await pool.execute(
        'SELECT t.id, t.user_id, t.github_repo FROM tickets t WHERE t.id = ?',
        [ticketId]
    );
    if (tickets.length === 0) {
        res.status(404);
        throw new Error('Ticket no encontrado');
    }
    const ticket = tickets[0];
    if (['client', 'boss', 'purchasing'].includes(role) && ticket.user_id !== userId) {
        res.status(403);
        throw new Error('No tienes permiso para ver este ticket.');
    }

    const repo = ticket.github_repo && String(ticket.github_repo).trim();
    if (!repo) {
        return res.status(200).json({ success: true, data: { commits: [] } });
    }

    const { getLatestCommits } = require('../services/githubService');
    try {
        const commits = await getLatestCommits(repo, ticket.id, userId);
        return res.status(200).json({ success: true, data: { commits } });
    } catch (err) {
        const status =
            err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 502;
        return res.status(status).json({
            success: false,
            message: err.message || 'Error al consultar la API de GitHub.',
        });
    }
});

const getTicketComments = asyncHandler(async (req, res) => {
    const { id: ticketId } = req.params;
    const { role, id: userId } = req.user;
    const [ticket] = await pool.execute('SELECT user_id FROM tickets WHERE id = ?', [ticketId]);
    if (ticket.length === 0) { res.status(404); throw new Error('Ticket no encontrado'); }
    if (['client', 'boss', 'purchasing'].includes(role) && ticket[0].user_id !== userId) { res.status(403); throw new Error('No tienes permiso para ver los comentarios de este ticket.'); }
    
    let query = `SELECT c.*, CASE WHEN c.user_id IS NULL THEN 'Sistema'
                    ELSE COALESCE(CONCAT(u.first_name, ' ', u.last_name), u.username, 'Usuario Eliminado') END as username 
                  FROM comments c 
                  LEFT JOIN users u ON c.user_id = u.id 
                  WHERE c.ticket_id = ?`;

    if (['client', 'boss', 'purchasing'].includes(role)) { query += ' AND c.is_internal = false'; }
    query += ' ORDER BY c.created_at ASC';
    const [comments] = await pool.execute(query, [ticketId]);
    res.status(200).json({ success: true, count: comments.length, data: comments });
});

module.exports = {
    createTicket,
    getTickets,
    getTicketById,
    updateTicket,
    deleteTicket,
    updateTicketStatus,
    assignTicketToSelf,
    addCommentToTicket,
    getTicketComments,
    getTicketGithubCommits,
    reassignTicket,
    removeTicketAssignee,
    getCategories,
    getDepartments,
};