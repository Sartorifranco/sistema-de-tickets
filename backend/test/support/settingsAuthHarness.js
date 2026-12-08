/**
 * In-memory stand-in for the MySQL pool used by the module-settings attack path.
 * It executes the statements those controllers and services send, in order,
 * and records every write. It is not a general SQL engine.
 *
 * Statements implemented from:
 * - backend/src/controllers/authController.js (login select, company name)
 * - backend/src/controllers/userController.js (createUser)
 * - backend/src/controllers/permissionController.js
 * - backend/src/services/userPermissionsService.js
 * - backend/src/middleware/authMiddleware.js
 * - backend/src/controllers/systemModuleController.js
 * - backend/src/services/ticketAuthorizationService.js
 * - backend/src/controllers/ticketAuthorizationController.js (department list)
 * - backend/migrations/add_user_permissions_rbac.sql (is_super_admin default 0)
 */
const express = require('express');

const dbModulePath = require.resolve('../../src/config/db');

const users = new Map();
const permissions = new Map();
const companies = new Map();
const modules = new Map();
const settings = new Map();
const mutations = [];

let nextUserId = 1;

function norm(sql) {
    return String(sql).replace(/\s+/g, ' ').trim();
}

function userById(id) {
    return users.get(Number(id)) || null;
}

function userByEmail(email) {
    const wanted = String(email || '').toLowerCase();
    for (const user of users.values()) {
        if (String(user.email).toLowerCase() === wanted) return user;
    }
    return null;
}

function userByUsername(username) {
    for (const user of users.values()) {
        if (user.username === username) return user;
    }
    return null;
}

function logMutation(kind, detail) {
    mutations.push({ kind, detail });
}

function rowsOf(list) {
    return [list];
}

async function execute(sql, params = []) {
    const text = norm(sql);

    if (text.startsWith('SELECT id FROM users WHERE username = ?')) {
        const found = userByUsername(params[0]);
        return rowsOf(found ? [{ id: found.id }] : []);
    }

    if (text.startsWith('SELECT id, username, is_active FROM users WHERE email = ?')) {
        const found = userByEmail(params[0]);
        return rowsOf(found ? [{ id: found.id, username: found.username, is_active: found.is_active }] : []);
    }

    if (text.startsWith('SELECT * FROM users WHERE email = ?')) {
        const found = userByEmail(params[0]);
        return rowsOf(found ? [{ ...found }] : []);
    }

    if (text.startsWith('SELECT name FROM companies WHERE id = ?')) {
        const name = companies.get(Number(params[0]));
        return rowsOf(name === undefined ? [] : [{ name }]);
    }

    if (text.includes('FROM users u') && text.includes('WHERE u.id = ?')) {
        const found = userById(params[0]);
        if (!found) return rowsOf([]);
        return rowsOf([
            {
                id: found.id,
                username: found.username,
                email: found.email,
                role: found.role,
                department_id: found.department_id,
                company_id: found.company_id,
                is_super_admin: found.is_super_admin,
                company_name: companies.get(Number(found.company_id)) || null,
            },
        ]);
    }

    if (text.startsWith('SELECT id, username, role, is_super_admin FROM users WHERE id = ?')) {
        const found = userById(params[0]);
        return rowsOf(
            found
                ? [
                      {
                          id: found.id,
                          username: found.username,
                          role: found.role,
                          is_super_admin: found.is_super_admin,
                      },
                  ]
                : []
        );
    }

    if (text.startsWith('SELECT role, is_super_admin FROM users WHERE id = ?')) {
        const found = userById(params[0]);
        return rowsOf(found ? [{ role: found.role, is_super_admin: found.is_super_admin }] : []);
    }

    if (text.startsWith('SELECT role FROM users WHERE id = ?')) {
        const found = userById(params[0]);
        return rowsOf(found ? [{ role: found.role }] : []);
    }

    if (text.startsWith('SELECT permission_key FROM user_permissions WHERE user_id = ?')) {
        const list = permissions.get(Number(params[0])) || [];
        return rowsOf(list.map((permission_key) => ({ permission_key })));
    }

    if (text.startsWith("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND is_super_admin = 1")) {
        const exclude = text.includes('id != ?') ? Number(params[0]) : null;
        let count = 0;
        for (const user of users.values()) {
            if (user.role === 'admin' && Number(user.is_super_admin) === 1 && user.id !== exclude) count += 1;
        }
        return rowsOf([{ c: count }]);
    }

    if (text.startsWith('INSERT INTO users ')) {
        const id = nextUserId++;
        const user = {
            id,
            username: params[0],
            email: params[1],
            password: params[2],
            role: params[3],
            department_id: params[4],
            company_id: params[5],
            first_name: params[6],
            last_name: params[7],
            is_active: 1,
            // Migration add_user_permissions_rbac.sql: column default 0. createUser does not set the flag.
            is_super_admin: 0,
        };
        users.set(id, user);
        permissions.set(id, []);
        logMutation('insert-user', { id, role: user.role, is_super_admin: 0 });
        return [{ insertId: id, affectedRows: 1 }];
    }

    if (text.startsWith('DELETE FROM user_permissions WHERE user_id = ?')) {
        permissions.set(Number(params[0]), []);
        logMutation('delete-permissions', { userId: Number(params[0]) });
        return [{ affectedRows: 1 }];
    }

    if (text.startsWith('INSERT INTO user_permissions ')) {
        const userId = Number(params[0]);
        const list = permissions.get(userId) || [];
        list.push(params[1]);
        permissions.set(userId, list);
        logMutation('insert-permission', { userId, permission: params[1] });
        return [{ affectedRows: 1 }];
    }

    if (text.startsWith('UPDATE users SET is_super_admin = ? WHERE id = ?')) {
        const user = userById(params[1]);
        if (user) user.is_super_admin = Number(params[0]) ? 1 : 0;
        logMutation('update-super-admin', { id: Number(params[1]), is_super_admin: user && user.is_super_admin });
        return [{ affectedRows: user ? 1 : 0 }];
    }

    if (text.startsWith('INSERT INTO system_module_settings') && text.includes('UPDATE module_key = module_key')) {
        const key = params[0];
        if (!modules.has(key)) {
            modules.set(key, 1);
            logMutation('insert-module-default', { key });
        }
        return [{ affectedRows: 1 }];
    }

    if (text.startsWith('INSERT INTO system_module_settings') && text.includes('UPDATE is_enabled = VALUES(is_enabled)')) {
        const key = params[0];
        const enabled = Number(params[1]) ? 1 : 0;
        modules.set(key, enabled);
        logMutation('update-module', { key, enabled });
        return [{ affectedRows: 1 }];
    }

    if (text.startsWith('SELECT module_key, is_enabled FROM system_module_settings')) {
        const list = [];
        for (const [module_key, is_enabled] of modules.entries()) {
            list.push({ module_key, is_enabled });
        }
        return rowsOf(list);
    }

    if (text.startsWith('SELECT setting_value FROM app_settings WHERE setting_key = ?')) {
        const value = settings.get(params[0]);
        return rowsOf(value === undefined ? [] : [{ setting_value: value }]);
    }

    if (text.startsWith('INSERT INTO app_settings ')) {
        settings.set(params[0], params[1]);
        logMutation('upsert-setting', { key: params[0] });
        return [{ affectedRows: 1 }];
    }

    if (text.includes('FROM departments d')) {
        return rowsOf([]);
    }

    const error = new Error(`Unhandled SQL in settings auth harness: ${text}`);
    error.code = 'HARNESS_UNHANDLED_SQL';
    throw error;
}

const pool = {
    execute,
    query: execute,
    async getConnection() {
        return {
            execute,
            query: execute,
            async beginTransaction() {},
            async commit() {},
            async rollback() {},
            release() {},
        };
    },
};

require.cache[dbModulePath] = {
    id: dbModulePath,
    filename: dbModulePath,
    loaded: true,
    exports: pool,
};

const systemModuleRoutes = require('../../src/routes/systemModuleRoutes');
const authRoutes = require('../../src/routes/authRoutes');
const userRoutes = require('../../src/routes/userRoutes');
const permissionRoutes = require('../../src/routes/permissionRoutes');
const ticketAuthorizationRoutes = require('../../src/routes/ticketAuthorizationRoutes');

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/permissions', permissionRoutes);
app.use('/api/system-modules', systemModuleRoutes);
app.use('/api/authorizations', ticketAuthorizationRoutes);
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
    const message = err.message || 'Error interno del servidor.';
    return res.status(statusCode).json({ success: false, message });
});

let server;

async function start() {
    companies.set(1, 'Bacar');
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address();
    return `http://127.0.0.1:${port}`;
}

async function stop() {
    if (!server) return;
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    server = null;
}

function seedSuperAdmin(passwordHash) {
    const id = nextUserId++;
    users.set(id, {
        id,
        username: 'super',
        email: 'super-admin@example.com',
        password: passwordHash,
        role: 'admin',
        department_id: null,
        company_id: 1,
        first_name: 'Super',
        last_name: 'Admin',
        is_active: 1,
        is_super_admin: 1,
    });
    permissions.set(id, []);
    return id;
}

function resetModules(keys) {
    modules.clear();
    keys.forEach((key) => modules.set(key, 1));
}

function moduleValue(key) {
    return modules.has(key) ? modules.get(key) : null;
}

function deleteModule(key) {
    modules.delete(key);
}

function snapshot() {
    return {
        modules: Object.fromEntries(modules.entries()),
        settings: Object.fromEntries(settings.entries()),
    };
}

function clearMutations() {
    mutations.length = 0;
}

function mutationLog() {
    return mutations.map((entry) => ({ ...entry }));
}

function setSetting(key, jsonValue) {
    settings.set(key, jsonValue);
}

module.exports = {
    start,
    stop,
    seedSuperAdmin,
    resetModules,
    moduleValue,
    deleteModule,
    snapshot,
    clearMutations,
    mutationLog,
    setSetting,
};
