const asyncHandler = require('express-async-handler');
const pool = require('../config/db');

const TOP_TITLES_LIMIT = 3;

/**
 * Agrupa filas { agentId, title, count } en top N títulos + resto por agente.
 * @returns {Map<number, { items: { title: string, count: number }[], othersCount: number, label: string | null }>}
 */
function buildTitleBreakdownByAgent(rows) {
    const byAgent = new Map();
    for (const row of rows) {
        const agentId = row.agentId;
        if (!byAgent.has(agentId)) byAgent.set(agentId, []);
        byAgent.get(agentId).push({
            title: String(row.title || 'Sin título').trim() || 'Sin título',
            count: Number(row.count) || 0,
        });
    }

    const result = new Map();
    for (const [agentId, titles] of byAgent.entries()) {
        titles.sort(
            (a, b) =>
                b.count - a.count ||
                a.title.localeCompare(b.title, 'es', { sensitivity: 'base' })
        );
        const top = titles.slice(0, TOP_TITLES_LIMIT);
        const othersCount = titles.slice(TOP_TITLES_LIMIT).reduce((sum, t) => sum + t.count, 0);
        // Solo mostrar desglose si hay más de un tipo de título (evita repetir el total)
        const label =
            titles.length > 1
                ? [
                      ...top.map((t) => `${t.title} ${t.count}`),
                      ...(othersCount > 0 ? [`Resto de títulos ${othersCount}`] : []),
                  ].join(' · ')
                : null;
        result.set(agentId, { items: top, othersCount, label });
    }
    return result;
}

function agentTicketFilters({ agentId, companyId, departmentId, categoryId, clientId }) {
    return `
        ${agentId ? 'AND t.assigned_to_user_id = ?' : ''}
        ${companyId ? 'AND u_client.company_id = ?' : ''}
        ${departmentId ? 'AND t.department_id = ?' : ''}
        ${categoryId ? 'AND t.category_id = ?' : ''}
        ${clientId ? 'AND t.user_id = ?' : ''}
    `;
}

// @desc    Obtener todas las métricas para la página de reportes, filtrado
// @route   GET /api/reports
// @access  Private (Admin)
const getReports = asyncHandler(async (req, res) => {
    const {
        startDate,
        endDate,
        agentId,
        companyId,
        departmentId,
        categoryId,
        clientId,
    } = req.query;

    if (!startDate || !endDate) {
        res.status(400);
        throw new Error('Las fechas de inicio y fin son requeridas.');
    }

    const startOfDay = `${startDate} 00:00:00`;
    const endOfDay = `${endDate} 23:59:59`;

    const whereClauses = ['t.created_at BETWEEN ? AND ?'];
    const params = [startOfDay, endOfDay];

    const agentUserFilter = ["u.role IN ('agent', 'admin')"];
    const agentUserParams = [];

    if (agentId) {
        whereClauses.push('t.assigned_to_user_id = ?');
        params.push(agentId);
        agentUserFilter.push('u.id = ?');
        agentUserParams.push(agentId);
    }
    if (companyId) {
        whereClauses.push('u.company_id = ?');
        params.push(companyId);
    }
    if (departmentId) {
        whereClauses.push('t.department_id = ?');
        params.push(departmentId);
    }
    if (categoryId) {
        whereClauses.push('t.category_id = ?');
        params.push(categoryId);
    }
    if (clientId) {
        whereClauses.push('t.user_id = ?');
        params.push(clientId);
    }

    const baseFrom = `
        FROM tickets t
        LEFT JOIN users u ON t.user_id = u.id
        LEFT JOIN departments d ON t.department_id = d.id
        LEFT JOIN ticket_categories c ON t.category_id = c.id
    `;
    const fullWhereClause = `WHERE ${whereClauses.join(' AND ')}`;
    const subQueryParams = params.slice(2);
    const ticketFiltersSql = agentTicketFilters({
        agentId,
        companyId,
        departmentId,
        categoryId,
        clientId,
    });

    const [
        ticketsByStatusResult,
        ticketsByPriorityResult,
        ticketsByDepartmentResult,
        agentPerformanceResult,
        agentResolutionTimeResult,
        closedTitlesByAgentResult,
        resolvedTitlesByAgentResult,
        ticketsByCategoryResult,
        topClientsResult,
        ticketsByHourResult,
    ] = await Promise.all([
        pool.execute(
            `SELECT t.status, COUNT(t.id) AS count
             ${baseFrom}
             ${fullWhereClause}
             GROUP BY t.status`,
            params
        ),

        pool.execute(
            `SELECT t.priority, COUNT(t.id) AS count
             ${baseFrom}
             ${fullWhereClause}
             GROUP BY t.priority`,
            params
        ),

        pool.execute(
            `
            SELECT d.name AS departmentName, d.id AS departmentId, COUNT(t.id) AS count
            ${baseFrom}
            ${fullWhereClause}
            GROUP BY d.id, d.name
            HAVING departmentName IS NOT NULL
        `,
            params
        ),

        // 4. Rendimiento de Agente
        pool.execute(
            `
            SELECT
                u.id as agentId,
                COALESCE(CONCAT(u.first_name, ' ', u.last_name), u.username) AS agentName,
                COUNT(t_filtered.id) AS assignedTickets,
                SUM(CASE WHEN t_filtered.status IN ('closed', 'resolved') THEN 1 ELSE 0 END) AS closedTickets
            FROM users u
            LEFT JOIN (
                SELECT t.id, t.status, t.assigned_to_user_id
                FROM tickets t
                LEFT JOIN users u_client ON t.user_id = u_client.id
                WHERE t.created_at BETWEEN ? AND ?
                  ${ticketFiltersSql}
            ) t_filtered ON u.id = t_filtered.assigned_to_user_id
            WHERE ${agentUserFilter.join(' AND ')}
            GROUP BY u.id, u.username, u.first_name, u.last_name
            ORDER BY assignedTickets DESC
        `,
            [startOfDay, endOfDay, ...subQueryParams, ...agentUserParams]
        ),

        // 5. Tiempo de Resolución de Agente
        pool.execute(
            `
            SELECT
                u.id as agentId,
                COALESCE(CONCAT(u.first_name, ' ', u.last_name), u.username) AS agentName,
                COUNT(t_filtered.id) AS resolvedTickets,
                AVG(TIMESTAMPDIFF(HOUR, t_filtered.created_at, t_filtered.closed_at)) AS avgResolutionTimeHours
            FROM users u
            LEFT JOIN (
                SELECT t.id, t.created_at, t.closed_at, t.assigned_to_user_id
                FROM tickets t
                LEFT JOIN users u_client ON t.user_id = u_client.id
                WHERE t.status IN ('resolved', 'closed')
                  AND t.closed_at IS NOT NULL
                  AND t.closed_at BETWEEN ? AND ?
                  ${ticketFiltersSql}
            ) t_filtered ON u.id = t_filtered.assigned_to_user_id
            WHERE ${agentUserFilter.join(' AND ')}
            GROUP BY u.id, u.username, u.first_name, u.last_name
            ORDER BY resolvedTickets DESC
        `,
            [startOfDay, endOfDay, ...subQueryParams, ...agentUserParams]
        ),

        // 4b. Títulos de cerrados (misma ventana que rendimiento: created_at)
        pool.execute(
            `
            SELECT t.assigned_to_user_id AS agentId,
                   TRIM(t.title) AS title,
                   COUNT(*) AS count
            FROM tickets t
            LEFT JOIN users u_client ON t.user_id = u_client.id
            WHERE t.created_at BETWEEN ? AND ?
              AND t.status IN ('resolved', 'closed')
              AND t.assigned_to_user_id IS NOT NULL
              ${ticketFiltersSql}
            GROUP BY t.assigned_to_user_id, TRIM(t.title)
        `,
            [startOfDay, endOfDay, ...subQueryParams]
        ),

        // 5b. Títulos de resueltos (misma ventana que resolución: closed_at)
        pool.execute(
            `
            SELECT t.assigned_to_user_id AS agentId,
                   TRIM(t.title) AS title,
                   COUNT(*) AS count
            FROM tickets t
            LEFT JOIN users u_client ON t.user_id = u_client.id
            WHERE t.status IN ('resolved', 'closed')
              AND t.closed_at IS NOT NULL
              AND t.closed_at BETWEEN ? AND ?
              AND t.assigned_to_user_id IS NOT NULL
              ${ticketFiltersSql}
            GROUP BY t.assigned_to_user_id, TRIM(t.title)
        `,
            [startOfDay, endOfDay, ...subQueryParams]
        ),

        pool.execute(
            `
            SELECT c.name AS categoryName, c.id AS categoryId, COUNT(t.id) AS count
            ${baseFrom}
            ${fullWhereClause}
            GROUP BY c.id, c.name
            HAVING categoryName IS NOT NULL
            ORDER BY count DESC
            LIMIT 10
        `,
            params
        ),

        pool.execute(
            `
            SELECT
                u.id as clientId,
                COALESCE(CONCAT(u.first_name, ' ', u.last_name), u.username) as clientName,
                COUNT(t.id) as count
            ${baseFrom}
            ${fullWhereClause}
            AND u.role = 'client'
            GROUP BY t.user_id, u.first_name, u.last_name, u.username
            ORDER BY count DESC
            LIMIT 10
        `,
            params
        ),

        pool.execute(
            `
            SELECT HOUR(t.created_at) as hour, COUNT(t.id) as count
            ${baseFrom}
            ${fullWhereClause}
            GROUP BY HOUR(t.created_at)
            ORDER BY hour ASC
        `,
            params
        ),
    ]);

    const closedBreakdownByAgent = buildTitleBreakdownByAgent(closedTitlesByAgentResult[0] || []);
    const resolvedBreakdownByAgent = buildTitleBreakdownByAgent(resolvedTitlesByAgentResult[0] || []);

    const agentResolutionTimes = agentResolutionTimeResult[0].map((row) => {
        const avgTime = parseFloat(row.avgResolutionTimeHours);
        const formattedAvgTime = !isNaN(avgTime) ? parseFloat(avgTime.toFixed(2)) : null;
        const breakdown = resolvedBreakdownByAgent.get(row.agentId);
        return {
            agentName: row.agentName,
            resolvedTickets: Number(row.resolvedTickets) || 0,
            avgResolutionTimeHours: formattedAvgTime,
            agentId: row.agentId,
            titleBreakdown: breakdown
                ? {
                      items: breakdown.items,
                      othersCount: breakdown.othersCount,
                      label: breakdown.label,
                  }
                : null,
        };
    });

    const agentPerformance = agentPerformanceResult[0].map((row) => {
        const breakdown = closedBreakdownByAgent.get(row.agentId);
        return {
            agentName: row.agentName,
            assignedTickets: Number(row.assignedTickets) || 0,
            closedTickets: Number(row.closedTickets) || 0,
            agentId: row.agentId,
            titleBreakdown: breakdown
                ? {
                      items: breakdown.items,
                      othersCount: breakdown.othersCount,
                      label: breakdown.label,
                  }
                : null,
        };
    });

    res.status(200).json({
        success: true,
        data: {
            ticketsByStatus: ticketsByStatusResult[0] || [],
            ticketsByPriority: ticketsByPriorityResult[0] || [],
            ticketsByDepartment: ticketsByDepartmentResult[0] || [],
            agentPerformance,
            agentResolutionTimes,
            ticketsByCategory: ticketsByCategoryResult[0] || [],
            topClients: topClientsResult[0] || [],
            ticketsByHour: ticketsByHourResult[0] || [],
        },
    });
});

/**
 * Criterio de atribución agente↔ticket (reportes por agente):
 * un ticket cuenta para un agente si es `assigned_to_user_id` O está en `ticket_assignees`.
 * (Misma regla que dashboard/métricas del agente; el GET /api/reports histórico solo mira assigned_to_user_id.)
 */
const AGENT_TICKET_MAP_SQL = `
    SELECT t0.id AS ticket_id, t0.assigned_to_user_id AS agent_id
    FROM tickets t0
    WHERE t0.assigned_to_user_id IS NOT NULL
    UNION
    SELECT ta.ticket_id, ta.user_id AS agent_id
    FROM ticket_assignees ta
`;

const OPEN_STATUSES_SQL = `('open', 'in-progress', 'reopened')`;
const CLOSED_STATUSES_SQL = `('resolved', 'closed')`;

function medianMinutes(values) {
    const nums = values
        .map((v) => Number(v))
        .filter((n) => Number.isFinite(n))
        .sort((a, b) => a - b);
    if (nums.length === 0) return null;
    const mid = Math.floor(nums.length / 2);
    if (nums.length % 2 === 0) {
        return Math.round((nums[mid - 1] + nums[mid]) / 2);
    }
    return Math.round(nums[mid]);
}

function roundNullable(value, digits = 2) {
    if (value === null || value === undefined) return null;
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    const f = 10 ** digits;
    return Math.round(n * f) / f;
}

function buildTicketScopeFilters({ departmentId, companyId }) {
    const clauses = [];
    const params = [];
    if (departmentId) {
        clauses.push('t.department_id = ?');
        params.push(departmentId);
    }
    if (companyId) {
        clauses.push('u_client.company_id = ?');
        params.push(companyId);
    }
    return {
        sql: clauses.length ? ` AND ${clauses.join(' AND ')}` : '',
        params,
    };
}

/**
 * @desc    Reporte de rendimiento por agente (volumen, tiempos, satisfacción, serie)
 * @route   GET /api/reports/agents
 * @access  Private (Admin con reports.view; Agent solo ve sus datos)
 */
const getAgentReports = asyncHandler(async (req, res) => {
    const { startDate, endDate, departmentId, companyId, groupBy: groupByRaw } = req.query;
    let agentId = req.query.agentId;

    if (!startDate || !endDate) {
        res.status(400);
        throw new Error('Las fechas de inicio y fin son requeridas.');
    }

    const isoDate = /^\d{4}-\d{2}-\d{2}$/;
    if (!isoDate.test(String(startDate)) || !isoDate.test(String(endDate))) {
        res.status(400);
        throw new Error('Las fechas deben tener el formato AAAA-MM-DD.');
    }

    // Un agent nunca puede pedir datos de otro.
    if (req.user.role === 'agent') {
        agentId = String(req.user.id);
    }

    const groupBy = groupByRaw === 'month' ? 'month' : 'week';
    const startOfDay = `${startDate} 00:00:00`;
    const endOfDay = `${endDate} 23:59:59`;

    const scope = buildTicketScopeFilters({ departmentId, companyId });
    // Join al cliente siempre: permite filtrar por companyId sin concatenar SQL distinto.
    const clientJoin = 'LEFT JOIN users u_client ON u_client.id = t.user_id';

    const agentFilterSql = agentId ? 'AND u.id = ?' : '';
    const agentFilterParams = agentId ? [agentId] : [];

    const periodKeySql =
        groupBy === 'month'
            ? `DATE_FORMAT(t.closed_at, '%Y-%m')`
            : `DATE_FORMAT(t.closed_at, '%x-W%v')`;

    const [
        [agentRows],
        [volumeRows],
        [resolutionRows],
        [firstResponseRows],
        [satisfactionRows],
        [hoursRows],
        [seriesRows],
        [teamVolumeRows],
        [teamResolutionRows],
        [teamFirstResponseRows],
        [teamSatisfactionRows],
        [teamHoursRows],
    ] = await Promise.all([
        // Agentes del listado
        pool.execute(
            `
            SELECT
                u.id AS id,
                CONVERT(
                    COALESCE(
                        NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), ''),
                        u.username
                    ) USING utf8mb4
                ) AS name,
                u.department_id AS departmentId,
                CONVERT(d.name USING utf8mb4) AS departmentName
            FROM users u
            LEFT JOIN departments d ON d.id = u.department_id
            WHERE u.role IN ('agent', 'admin')
              AND u.is_active != 0
              ${agentFilterSql}
            ORDER BY name ASC
            `,
            agentFilterParams
        ),

        // Volumen por agente
        pool.execute(
            `
            SELECT
                map.agent_id AS agentId,
                COUNT(DISTINCT CASE
                    WHEN COALESCE(t.assigned_at, t.created_at) BETWEEN ? AND ? THEN t.id
                END) AS assigned,
                COUNT(DISTINCT CASE
                    WHEN t.status IN ${CLOSED_STATUSES_SQL}
                     AND t.closed_at IS NOT NULL
                     AND t.closed_at BETWEEN ? AND ? THEN t.id
                END) AS resolved,
                COUNT(DISTINCT CASE
                    WHEN t.status IN ${OPEN_STATUSES_SQL} THEN t.id
                END) AS openNow,
                COUNT(DISTINCT CASE
                    WHEN t.status IN ${OPEN_STATUSES_SQL}
                     AND t.updated_at < DATE_SUB(NOW(), INTERVAL 3 DAY) THEN t.id
                END) AS overdueNow,
                COUNT(DISTINCT CASE
                    WHEN t.status = 'reopened'
                     AND t.updated_at BETWEEN ? AND ? THEN t.id
                END) AS reopened
            FROM (${AGENT_TICKET_MAP_SQL}) map
            INNER JOIN tickets t ON t.id = map.ticket_id
            ${clientJoin}
            WHERE 1 = 1
              ${scope.sql}
              ${agentId ? 'AND map.agent_id = ?' : ''}
            GROUP BY map.agent_id
            `,
            [
                startOfDay,
                endOfDay,
                startOfDay,
                endOfDay,
                startOfDay,
                endOfDay,
                ...scope.params,
                ...(agentId ? [agentId] : []),
            ]
        ),

        // Tiempos de resolución (filas crudas para mediana en Node)
        pool.execute(
            `
            SELECT
                map.agent_id AS agentId,
                TIMESTAMPDIFF(MINUTE, t.created_at, t.closed_at) AS minutes
            FROM (${AGENT_TICKET_MAP_SQL}) map
            INNER JOIN tickets t ON t.id = map.ticket_id
            ${clientJoin}
            WHERE t.status IN ${CLOSED_STATUSES_SQL}
              AND t.closed_at IS NOT NULL
              AND t.closed_at BETWEEN ? AND ?
              AND t.closed_at >= t.created_at
              ${scope.sql}
              ${agentId ? 'AND map.agent_id = ?' : ''}
            `,
            [startOfDay, endOfDay, ...scope.params, ...(agentId ? [agentId] : [])]
        ),

        // Tiempos de primera respuesta (filas crudas para mediana en Node)
        pool.execute(
            `
            SELECT
                map.agent_id AS agentId,
                TIMESTAMPDIFF(MINUTE, t.created_at, t.first_response_at) AS minutes
            FROM (${AGENT_TICKET_MAP_SQL}) map
            INNER JOIN tickets t ON t.id = map.ticket_id
            ${clientJoin}
            WHERE t.first_response_at IS NOT NULL
              AND t.first_response_at BETWEEN ? AND ?
              AND t.first_response_at >= t.created_at
              ${scope.sql}
              ${agentId ? 'AND map.agent_id = ?' : ''}
            `,
            [startOfDay, endOfDay, ...scope.params, ...(agentId ? [agentId] : [])]
        ),

        // Satisfacción de tickets cerrados en el período
        pool.execute(
            `
            SELECT
                map.agent_id AS agentId,
                AVG(tf.rating) AS satisfactionAvg,
                COUNT(tf.rating) AS satisfactionCount
            FROM (${AGENT_TICKET_MAP_SQL}) map
            INNER JOIN tickets t ON t.id = map.ticket_id
            INNER JOIN ticket_feedback tf ON tf.ticket_id = t.id
            ${clientJoin}
            WHERE t.status IN ${CLOSED_STATUSES_SQL}
              AND t.closed_at IS NOT NULL
              AND t.closed_at BETWEEN ? AND ?
              ${scope.sql}
              ${agentId ? 'AND map.agent_id = ?' : ''}
            GROUP BY map.agent_id
            `,
            [startOfDay, endOfDay, ...scope.params, ...(agentId ? [agentId] : [])]
        ),

        // Horas cargadas en tickets resueltos del período
        pool.execute(
            `
            SELECT
                map.agent_id AS agentId,
                COALESCE(SUM(t.horas_reales), 0) AS hoursLogged
            FROM (${AGENT_TICKET_MAP_SQL}) map
            INNER JOIN tickets t ON t.id = map.ticket_id
            ${clientJoin}
            WHERE t.status IN ${CLOSED_STATUSES_SQL}
              AND t.closed_at IS NOT NULL
              AND t.closed_at BETWEEN ? AND ?
              ${scope.sql}
              ${agentId ? 'AND map.agent_id = ?' : ''}
            GROUP BY map.agent_id
            `,
            [startOfDay, endOfDay, ...scope.params, ...(agentId ? [agentId] : [])]
        ),

        // Serie temporal por agente
        pool.execute(
            `
            SELECT
                map.agent_id AS agentId,
                ${periodKeySql} AS period,
                COUNT(*) AS resolved,
                AVG(TIMESTAMPDIFF(MINUTE, t.created_at, t.closed_at)) AS avgResolutionMinutes
            FROM (${AGENT_TICKET_MAP_SQL}) map
            INNER JOIN tickets t ON t.id = map.ticket_id
            ${clientJoin}
            WHERE t.status IN ${CLOSED_STATUSES_SQL}
              AND t.closed_at IS NOT NULL
              AND t.closed_at BETWEEN ? AND ?
              AND t.closed_at >= t.created_at
              ${scope.sql}
              ${agentId ? 'AND map.agent_id = ?' : ''}
            GROUP BY map.agent_id, ${periodKeySql}
            ORDER BY period ASC, map.agent_id ASC
            `,
            [startOfDay, endOfDay, ...scope.params, ...(agentId ? [agentId] : [])]
        ),

        // Team: volumen sobre tickets distintos (sin doble conteo por co-asignados)
        // El team NO filtra por agentId: sirve de baseline aunque se pida un agente.
        pool.execute(
            `
            SELECT
                COUNT(DISTINCT CASE
                    WHEN COALESCE(t.assigned_at, t.created_at) BETWEEN ? AND ? THEN t.id
                END) AS assigned,
                COUNT(DISTINCT CASE
                    WHEN t.status IN ${CLOSED_STATUSES_SQL}
                     AND t.closed_at IS NOT NULL
                     AND t.closed_at BETWEEN ? AND ? THEN t.id
                END) AS resolved,
                COUNT(DISTINCT CASE
                    WHEN t.status IN ${OPEN_STATUSES_SQL} THEN t.id
                END) AS openNow,
                COUNT(DISTINCT CASE
                    WHEN t.status IN ${OPEN_STATUSES_SQL}
                     AND t.updated_at < DATE_SUB(NOW(), INTERVAL 3 DAY) THEN t.id
                END) AS overdueNow,
                COUNT(DISTINCT CASE
                    WHEN t.status = 'reopened'
                     AND t.updated_at BETWEEN ? AND ? THEN t.id
                END) AS reopened
            FROM tickets t
            ${clientJoin}
            WHERE (
                t.assigned_to_user_id IS NOT NULL
                OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id = t.id)
              )
              ${scope.sql}
            `,
            [startOfDay, endOfDay, startOfDay, endOfDay, startOfDay, endOfDay, ...scope.params]
        ),

        pool.execute(
            `
            SELECT TIMESTAMPDIFF(MINUTE, t.created_at, t.closed_at) AS minutes
            FROM tickets t
            ${clientJoin}
            WHERE t.status IN ${CLOSED_STATUSES_SQL}
              AND t.closed_at IS NOT NULL
              AND t.closed_at BETWEEN ? AND ?
              AND t.closed_at >= t.created_at
              AND (
                t.assigned_to_user_id IS NOT NULL
                OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id = t.id)
              )
              ${scope.sql}
            `,
            [startOfDay, endOfDay, ...scope.params]
        ),

        pool.execute(
            `
            SELECT TIMESTAMPDIFF(MINUTE, t.created_at, t.first_response_at) AS minutes
            FROM tickets t
            ${clientJoin}
            WHERE t.first_response_at IS NOT NULL
              AND t.first_response_at BETWEEN ? AND ?
              AND t.first_response_at >= t.created_at
              AND (
                t.assigned_to_user_id IS NOT NULL
                OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id = t.id)
              )
              ${scope.sql}
            `,
            [startOfDay, endOfDay, ...scope.params]
        ),

        pool.execute(
            `
            SELECT
                AVG(tf.rating) AS satisfactionAvg,
                COUNT(tf.rating) AS satisfactionCount
            FROM tickets t
            INNER JOIN ticket_feedback tf ON tf.ticket_id = t.id
            ${clientJoin}
            WHERE t.status IN ${CLOSED_STATUSES_SQL}
              AND t.closed_at IS NOT NULL
              AND t.closed_at BETWEEN ? AND ?
              AND (
                t.assigned_to_user_id IS NOT NULL
                OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id = t.id)
              )
              ${scope.sql}
            `,
            [startOfDay, endOfDay, ...scope.params]
        ),

        pool.execute(
            `
            SELECT COALESCE(SUM(t.horas_reales), 0) AS hoursLogged
            FROM tickets t
            ${clientJoin}
            WHERE t.status IN ${CLOSED_STATUSES_SQL}
              AND t.closed_at IS NOT NULL
              AND t.closed_at BETWEEN ? AND ?
              AND (
                t.assigned_to_user_id IS NOT NULL
                OR EXISTS (SELECT 1 FROM ticket_assignees ta WHERE ta.ticket_id = t.id)
              )
              ${scope.sql}
            `,
            [startOfDay, endOfDay, ...scope.params]
        ),
    ]);

    const num = (v) => Number(v) || 0;

    const volumeByAgent = new Map(volumeRows.map((r) => [Number(r.agentId), r]));
    const satisfactionByAgent = new Map(satisfactionRows.map((r) => [Number(r.agentId), r]));
    const hoursByAgent = new Map(hoursRows.map((r) => [Number(r.agentId), r]));

    const resolutionByAgent = new Map();
    for (const row of resolutionRows) {
        const id = Number(row.agentId);
        if (!resolutionByAgent.has(id)) resolutionByAgent.set(id, []);
        resolutionByAgent.get(id).push(row.minutes);
    }

    const firstResponseByAgent = new Map();
    for (const row of firstResponseRows) {
        const id = Number(row.agentId);
        if (!firstResponseByAgent.has(id)) firstResponseByAgent.set(id, []);
        firstResponseByAgent.get(id).push(row.minutes);
    }

    const buildTimingStats = (minutesList) => {
        const list = minutesList || [];
        if (list.length === 0) {
            return {
                avgMinutes: null,
                medianMinutes: null,
                within24hRate: null,
                count: 0,
            };
        }
        const sum = list.reduce((acc, m) => acc + Number(m), 0);
        const within24h = list.filter((m) => Number(m) < 1440).length;
        return {
            avgMinutes: roundNullable(sum / list.length, 1),
            medianMinutes: medianMinutes(list),
            within24hRate: roundNullable((within24h / list.length) * 100, 1),
            count: list.length,
        };
    };

    const agents = agentRows.map((agent) => {
        const id = Number(agent.id);
        const vol = volumeByAgent.get(id);
        const sat = satisfactionByAgent.get(id);
        const hrs = hoursByAgent.get(id);
        const resolutionStats = buildTimingStats(resolutionByAgent.get(id));
        const firstResponseStats = buildTimingStats(firstResponseByAgent.get(id));

        return {
            id,
            name: agent.name,
            departmentId: agent.departmentId != null ? Number(agent.departmentId) : null,
            departmentName: agent.departmentName || null,
            assigned: vol ? num(vol.assigned) : 0,
            resolved: vol ? num(vol.resolved) : 0,
            open: vol ? num(vol.openNow) : 0,
            overdue: vol ? num(vol.overdueNow) : 0,
            // Best-effort: solo tickets con status='reopened' actualizado en el período
            // (muchos reabiertos vuelven a 'open' y no quedan registrados como evento).
            reopened: vol ? num(vol.reopened) : 0,
            avgFirstResponseMinutes: firstResponseStats.avgMinutes,
            medianFirstResponseMinutes: firstResponseStats.medianMinutes,
            avgResolutionMinutes: resolutionStats.avgMinutes,
            medianResolutionMinutes: resolutionStats.medianMinutes,
            resolvedWithin24hRate: resolutionStats.within24hRate,
            satisfactionAvg: sat ? roundNullable(sat.satisfactionAvg, 2) : null,
            satisfactionCount: sat ? num(sat.satisfactionCount) : 0,
            hoursLogged: hrs ? roundNullable(hrs.hoursLogged, 2) : 0,
        };
    });

    const series = seriesRows.map((row) => ({
        agentId: Number(row.agentId),
        period: String(row.period),
        resolved: num(row.resolved),
        avgResolutionMinutes: roundNullable(row.avgResolutionMinutes, 1),
    }));

    const teamVol = teamVolumeRows[0] || {};
    const teamResolutionStats = buildTimingStats(teamResolutionRows.map((r) => r.minutes));
    const teamFirstResponseStats = buildTimingStats(teamFirstResponseRows.map((r) => r.minutes));
    const teamSat = teamSatisfactionRows[0] || {};
    const teamHrs = teamHoursRows[0] || {};

    const team = {
        assigned: num(teamVol.assigned),
        resolved: num(teamVol.resolved),
        open: num(teamVol.openNow),
        overdue: num(teamVol.overdueNow),
        reopened: num(teamVol.reopened),
        avgFirstResponseMinutes: teamFirstResponseStats.avgMinutes,
        medianFirstResponseMinutes: teamFirstResponseStats.medianMinutes,
        avgResolutionMinutes: teamResolutionStats.avgMinutes,
        medianResolutionMinutes: teamResolutionStats.medianMinutes,
        resolvedWithin24hRate: teamResolutionStats.within24hRate,
        satisfactionAvg: teamSat.satisfactionAvg != null ? roundNullable(teamSat.satisfactionAvg, 2) : null,
        satisfactionCount: num(teamSat.satisfactionCount),
        hoursLogged: roundNullable(teamHrs.hoursLogged, 2) || 0,
        agentCount: agents.length,
    };

    res.status(200).json({
        success: true,
        data: {
            agents,
            series,
            team,
        },
    });
});

module.exports = {
    getReports,
    getAgentReports,
};
