const jwt = require('jsonwebtoken');
const { Adapter } = require('socket.io-adapter');
const pool = require('../config/db');

/**
 * Acceso a las salas de Socket.IO (user-*, rol y department-*).
 *
 * El token solo identifica al usuario: rol, departamento e is_active se leen
 * siempre de `users`, igual que en authenticateToken para HTTP. Las salas se
 * vuelven a validar contra la base antes de cada envío a una sala, así un
 * cambio de rol/área o una desactivación (por API o directo en la base) corta
 * los eventos de staff sin esperar a que venza el token.
 */

function isActiveFlag(value) {
    return value === true || Number(value) === 1;
}

async function loadLiveUsers(userIds) {
    const ids = [...new Set(userIds)];
    if (!ids.length) return new Map();
    const placeholders = ids.map(() => '?').join(', ');
    const [rows] = await pool.query(
        `SELECT id, role, department_id, is_active FROM users WHERE id IN (${placeholders})`,
        ids
    );
    return new Map(rows.map((row) => [Number(row.id), row]));
}

function liveRoomsFor(user) {
    if (!user || !isActiveFlag(user.is_active)) return null;
    const rooms = [`user-${user.id}`];
    if (user.role) rooms.push(String(user.role));
    if (user.department_id) rooms.push(`department-${user.department_id}`);
    return rooms;
}

/** Ajusta las salas del socket al estado actual del usuario; desconecta si ya no tiene acceso. */
function applyLiveRooms(socket, user) {
    const current = socket.data.liveRooms || [];
    const next = liveRoomsFor(user);

    if (!next) {
        for (const room of current) socket.leave(room);
        socket.data.liveRooms = [];
        socket.data.liveUserId = undefined;
        socket.disconnect(true);
        return;
    }

    for (const room of current) {
        if (!next.includes(room)) socket.leave(room);
    }
    for (const room of next) {
        if (!current.includes(room)) socket.join(room);
    }
    socket.data.liveRooms = next;
}

function liveSocketsIn(adapter, rooms) {
    const seen = new Set();
    const sockets = [];
    for (const room of rooms) {
        const sids = adapter.rooms.get(room);
        if (!sids) continue;
        for (const sid of sids) {
            if (seen.has(sid)) continue;
            seen.add(sid);
            const socket = adapter.nsp.sockets.get(sid);
            if (socket && socket.data.liveUserId) sockets.push(socket);
        }
    }
    return sockets;
}

async function revalidateSockets(sockets) {
    if (!sockets.length) return;
    const users = await loadLiveUsers(sockets.map((socket) => socket.data.liveUserId));
    for (const socket of sockets) {
        if (socket.data.liveUserId) applyLiveRooms(socket, users.get(socket.data.liveUserId));
    }
}

/**
 * Adapter en memoria que revalida a los miembros de las salas destino antes de
 * entregar cada broadcast. Los envíos se encolan para conservar su orden.
 */
class LiveAccessAdapter extends Adapter {
    constructor(nsp) {
        super(nsp);
        this.liveQueue = Promise.resolve();
    }

    runExclusive(task) {
        const run = this.liveQueue.then(task);
        this.liveQueue = run.catch((err) => {
            console.error('[Socket] Error en la cola de envíos en vivo:', err.message);
        });
        return run;
    }

    deliverAfterRevalidation(opts, deliver, onDenied) {
        this.runExclusive(async () => {
            try {
                if (opts.rooms && opts.rooms.size) {
                    await revalidateSockets(liveSocketsIn(this, opts.rooms));
                }
            } catch (err) {
                console.error('[Socket] No se pudo validar el acceso; se descarta el envío:', err.message);
                onDenied();
                return;
            }
            deliver();
        });
    }

    broadcast(packet, opts) {
        this.deliverAfterRevalidation(opts, () => super.broadcast(packet, opts), () => {});
    }

    broadcastWithAck(packet, opts, clientCountCallback, ack) {
        this.deliverAfterRevalidation(
            opts,
            () => super.broadcastWithAck(packet, opts, clientCountCallback, ack),
            () => clientCountCallback(0)
        );
    }
}

/** Middleware de conexión: identifica al usuario por el token y carga su estado desde la base. */
async function authenticateLiveSocket(socket, next) {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) return next();

    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (error) {
        return next();
    }

    const userId = Number(decoded && decoded.id);
    if (decoded.type === 'refresh' || !Number.isInteger(userId) || userId <= 0) return next();

    try {
        const users = await loadLiveUsers([userId]);
        const user = users.get(userId);
        if (liveRoomsFor(user)) {
            socket.data.liveUserId = userId;
            socket.data.liveRooms = [];
            socket.data.pendingLiveUser = user;
        }
    } catch (err) {
        console.error('[Socket] No se pudo cargar el usuario de la conexión:', err.message);
    }
    return next();
}

/** Se llama en 'connection': une el socket a las salas del estado leído en el middleware. */
function joinLiveRooms(socket) {
    const user = socket.data.pendingLiveUser;
    delete socket.data.pendingLiveUser;
    if (!socket.data.liveUserId) return false;
    applyLiveRooms(socket, user);
    return Boolean(socket.data.liveUserId);
}

/** Reaplica rol/área/estado a los sockets abiertos de un usuario tras modificarlo o eliminarlo. */
async function refreshLiveUser(io, userId) {
    if (!io) return;
    const id = Number(userId);
    const nsp = io.of('/');
    const task = () => revalidateSockets(
        [...nsp.sockets.values()].filter((socket) => socket.data.liveUserId === id)
    );
    try {
        if (typeof nsp.adapter.runExclusive === 'function') {
            await nsp.adapter.runExclusive(task);
        } else {
            await task();
        }
    } catch (err) {
        console.error('[Socket] No se pudo actualizar la sesión en vivo del usuario:', err.message);
    }
}

module.exports = {
    LiveAccessAdapter,
    authenticateLiveSocket,
    joinLiveRooms,
    refreshLiveUser,
};
