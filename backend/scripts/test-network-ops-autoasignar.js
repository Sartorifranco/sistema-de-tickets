/**
 * Tests de auto-asignación del ticket de una alerta (Network Ops → alerta-estado).
 * Sin base real: config/db se reemplaza por un doble antes de cargar el servicio.
 * Uso: npm run test:network-ops-autoasignar
 */
const path = require('path');

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function section(name) {
    console.log(`\n--- ${name} ---`);
}

const dbPath = path.resolve(__dirname, '../src/config/db.js');
require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
        execute: async () => {
            throw new Error('No se debe usar el pool real en este test');
        },
    },
};

const { _setIsVictorBravoTicketForTests } = require('../src/services/victorBravoWebhookService');
const { parseTicketId, autoAsignarTicketDeAlerta } = require('../src/services/networkOpsAutoAsignar');

/**
 * db falso: un ticket en memoria, sus assignees y los comentarios.
 * @param {{ assignedTo?: number|null, assignees?: number[], exists?: boolean, failOn?: RegExp }} opts
 */
function createFakeDb(opts = {}) {
    const state = {
        exists: opts.exists !== false,
        assignedTo: opts.assignedTo ?? null,
        assignedAt: null,
        assignees: [...(opts.assignees || [])],
        comments: [],
        queries: [],
    };
    const users = {
        5: { first_name: 'Ana', last_name: 'García', username: 'agarcia' },
        6: { first_name: '', last_name: '', username: 'soloUser' },
    };
    return {
        state,
        async execute(sql, params = []) {
            const q = sql.replace(/\s+/g, ' ').trim();
            state.queries.push(q);
            if (opts.failOn && opts.failOn.test(q)) throw new Error('fallo simulado de base');

            if (q.startsWith('SELECT assigned_to_user_id FROM tickets')) {
                return [state.exists ? [{ assigned_to_user_id: state.assignedTo }] : []];
            }
            if (q.startsWith('SELECT 1 FROM ticket_assignees')) {
                return [state.assignees.length ? [{ 1: 1 }] : []];
            }
            if (q.startsWith('UPDATE tickets SET assigned_to_user_id = ?, assigned_at = NOW()')) {
                assert(q.includes('AND assigned_to_user_id IS NULL'), 'UPDATE debe ser condicional');
                if (state.exists && state.assignedTo == null) {
                    state.assignedTo = params[0];
                    state.assignedAt = 'now';
                    return [{ affectedRows: 1 }];
                }
                return [{ affectedRows: 0 }];
            }
            if (q.startsWith('DELETE FROM ticket_assignees')) {
                state.assignees = [];
                return [{ affectedRows: 1 }];
            }
            if (q.startsWith('INSERT INTO ticket_assignees')) {
                state.assignees.push(params[1]);
                return [{ affectedRows: 1 }];
            }
            if (q.startsWith('UPDATE tickets SET assigned_at = IF(')) {
                state.assignedTo = params[1];
                return [{ affectedRows: 1 }];
            }
            if (q.startsWith('SELECT first_name, last_name, username FROM users')) {
                const u = users[params[0]];
                return [u ? [u] : []];
            }
            if (q.startsWith('INSERT INTO comments')) {
                state.comments.push({
                    ticket_id: params[0],
                    user_id: params[1],
                    text: params[2],
                    is_internal: params[3],
                });
                return [{ insertId: state.comments.length }];
            }
            if (/^UPDATE tickets SET status/i.test(q)) {
                throw new Error('No debe cambiar el estado del ticket');
            }
            throw new Error(`Consulta no esperada: ${q}`);
        },
    };
}

function createFakeIo() {
    const emitted = [];
    const chain = {
        rooms: [],
        to(room) {
            this.rooms.push(room);
            return this;
        },
        emit(event, payload) {
            emitted.push({ rooms: [...this.rooms], event, payload });
            this.rooms = [];
        },
    };
    return { io: chain, emitted };
}

async function main() {
    const user = { id: 5, username: 'agarcia', email: 'agarcia@bacarsa.com.ar', role: 'agent' };
    const origWarn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args.join(' '));

    try {
        section('parseTicketId');
        assert(parseTicketId(12) === 12, 'número');
        assert(parseTicketId('34') === 34, 'string');
        assert(parseTicketId(' 7 ') === 7, 'con espacios');
        assert(parseTicketId(0) === null, '0');
        assert(parseTicketId(-1) === null, 'negativo');
        assert(parseTicketId(1.5) === null, 'decimal');
        assert(parseTicketId('1e2') === null, 'exponente');
        assert(parseTicketId('abc') === null, 'texto');
        assert(parseTicketId(true) === null, 'booleano');
        assert(parseTicketId(null) === null && parseTicketId(undefined) === null, 'vacío');
        console.log('OK parseTicketId');

        section('Sin agente → asigna y comenta');
        _setIsVictorBravoTicketForTests(async (id) => id === 100);
        {
            const db = createFakeDb();
            const { io, emitted } = createFakeIo();
            const r = await autoAsignarTicketDeAlerta({
                ticketId: 100, user, alertaId: 15, estado: 'En revisión', io, db,
            });
            assert(r.ticket_id === 100 && r.asignado === true && r.motivo === undefined, 'resultado asignado');
            assert(db.state.assignedTo === 5, 'assigned_to_user_id = usuario');
            assert(db.state.assignees.length === 1 && db.state.assignees[0] === 5, 'ticket_assignees sincronizado');
            assert(db.state.comments.length === 1, 'un comentario');
            const c = db.state.comments[0];
            assert(c.is_internal === true && c.user_id === 5 && c.ticket_id === 100, 'comentario interno del usuario');
            assert(
                c.text === 'Asignado automáticamente a Ana García al cambiar la alerta #15 a "En revisión" desde Operaciones de Red.',
                `texto asignado: ${c.text}`
            );
            assert(emitted.length === 1 && emitted[0].event === 'dashboard_update', 'emite dashboard_update');
            assert(emitted[0].rooms.join(',') === 'admin,agent', 'a admin y agent');
            assert(typeof emitted[0].payload.message === 'string', 'con message');
        }
        {
            const db = createFakeDb();
            const r = await autoAsignarTicketDeAlerta({
                ticketId: 100, user: { id: 6, username: 'soloUser' }, alertaId: 3, estado: 'Resuelta', io: undefined, db,
            });
            assert(r.asignado === true, 'asigna sin io');
            assert(db.state.comments[0].text.startsWith('Asignado automáticamente a soloUser '), 'usa username');
        }
        console.log('OK asigna y comenta');

        section('Ya asignado → no reasigna y comenta');
        {
            const db = createFakeDb({ assignedTo: 9 });
            const { io, emitted } = createFakeIo();
            const r = await autoAsignarTicketDeAlerta({
                ticketId: 100, user, alertaId: 15, estado: 'Resuelta', io, db,
            });
            assert(r.asignado === false && r.motivo === 'ya_asignado', 'motivo ya_asignado');
            assert(db.state.assignedTo === 9, 'no reasigna');
            assert(!db.state.queries.some((q) => q.startsWith('UPDATE tickets')), 'sin UPDATE');
            assert(
                db.state.comments.length === 1 &&
                    db.state.comments[0].text === 'Ana García cambió la alerta #15 a "Resuelta" desde Operaciones de Red.',
                'comentario de cambio'
            );
            assert(db.state.comments[0].is_internal === true, 'comentario interno');
            assert(emitted.length === 0, 'no emite');
        }
        {
            const db = createFakeDb({ assignees: [9] });
            const r = await autoAsignarTicketDeAlerta({
                ticketId: 100, user, alertaId: 15, estado: 'Resuelta', db,
            });
            assert(r.asignado === false && r.motivo === 'ya_asignado', 'con fila en ticket_assignees');
            assert(db.state.assignees.join(',') === '9', 'assignees intactos');
        }
        {
            // Carrera: el UPDATE condicional no afecta filas.
            const db = createFakeDb();
            const origExecute = db.execute.bind(db);
            db.execute = async (sql, params) => {
                if (/^UPDATE tickets SET assigned_to_user_id/.test(sql.trim())) {
                    db.state.assignedTo = 9;
                    return [{ affectedRows: 0 }];
                }
                return origExecute(sql, params);
            };
            const r = await autoAsignarTicketDeAlerta({
                ticketId: 100, user, alertaId: 15, estado: 'Resuelta', db,
            });
            assert(r.asignado === false && r.motivo === 'ya_asignado', 'carrera → ya_asignado');
            assert(!db.state.queries.some((q) => q.startsWith('DELETE FROM ticket_assignees')), 'sin sync');
            assert(db.state.comments[0].text.includes('cambió la alerta'), 'comentario de cambio en carrera');
        }
        console.log('OK ya asignado');

        section('No es ticket de alerta → nada');
        {
            const db = createFakeDb();
            const { io, emitted } = createFakeIo();
            const r = await autoAsignarTicketDeAlerta({
                ticketId: 200, user, alertaId: 15, estado: 'Resuelta', io, db,
            });
            assert(r.asignado === false && r.motivo === 'no_es_ticket_de_alerta', 'motivo');
            assert(db.state.queries.length === 0, 'sin consultas');
            assert(emitted.length === 0, 'no emite');
        }
        console.log('OK no es ticket de alerta');

        section('Error de base → no lanza');
        {
            warnings.length = 0;
            const db = createFakeDb({ failOn: /^SELECT assigned_to_user_id/ });
            const r = await autoAsignarTicketDeAlerta({
                ticketId: 100, user, alertaId: 15, estado: 'Resuelta', db,
            });
            assert(r.asignado === false && r.motivo === 'error', 'motivo error');
            assert(warnings.some((w) => w.includes('[network_ops autoasignar]')), 'loguea warn');
        }
        {
            warnings.length = 0;
            const db = createFakeDb({ failOn: /^INSERT INTO comments/ });
            const r = await autoAsignarTicketDeAlerta({
                ticketId: 100, user, alertaId: 15, estado: 'Resuelta', db,
            });
            assert(r.asignado === true && r.motivo === 'error', 'asignó pero falló el comentario');
            assert(warnings.some((w) => w.includes('[network_ops autoasignar]')), 'loguea warn');
        }
        {
            warnings.length = 0;
            _setIsVictorBravoTicketForTests(async () => {
                throw new Error('boom');
            });
            const r = await autoAsignarTicketDeAlerta({
                ticketId: 100, user, alertaId: 15, estado: 'Resuelta', db: createFakeDb(),
            });
            assert(r.motivo === 'error' && r.asignado === false, 'error en verificación');
        }
        console.log('OK errores');

        console.log('\nTodos los tests de network-ops-autoasignar pasaron.');
    } finally {
        console.warn = origWarn;
        _setIsVictorBravoTicketForTests(null);
    }
}

main().catch((err) => {
    console.error('\nFAIL:', err.message);
    process.exitCode = 1;
});
