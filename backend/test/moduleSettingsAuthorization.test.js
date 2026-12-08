/**
 * Security spec for company-wide module visibility and the equipment-authorizer
 * settings that share the same role-only gate.
 *
 * These tests fail while any non-super administrator can change those settings.
 * They pass once a caller must be a super administrator, or must hold a settings
 * permission that is not one of the catalog keys listed below.
 *
 * The React configuration page and the field-app screen are not executed here.
 * The field app reads GET /api/system-modules, which these tests do call.
 */
process.env.JWT_SECRET = 'placeholder-jwt-secret';
delete process.env.FIREBASE_CREDENTIALS;
delete process.env.VAPID_PRIVATE_KEY;
delete process.env.EMAIL_HOST;
delete process.env.EMAIL_USER;
delete process.env.EMAIL_PASS;

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { LIMITED_ADMIN_PRESET, PERMISSION_KEYS } = require('../src/constants/permissions');
const { SYSTEM_MODULE_KEYS } = require('../src/constants/systemModules');
const harness = require('./support/settingsAuthHarness');

const PLACEHOLDER_PASSWORD = 'placeholder-password';

/** Keys shipped in backend/src/constants/permissions.js. None of them may authorize this write. */
const CATALOG_KEYS_AT_THIS_COMMIT = [
    'dashboard.view',
    'tickets.view',
    'tickets.create',
    'tickets.edit',
    'tickets.delete',
    'tickets.assign',
    'users.view',
    'users.create',
    'users.edit',
    'users.delete',
    'users.reset_password',
    'companies.view',
    'companies.manage',
    'depositarios.view',
    'depositarios.manage',
    'monitoring.equipos',
    'monitoring.realtime',
    'locations.manage',
    'problems.manage',
    'reports.view',
    'purchases.view',
    'purchases.invoices',
    'bacar_keys.manage',
    'treasury_machines.view',
    'treasury_machines.manage',
    'permissions.manage',
];

const AUTHORIZERS_KEY = 'equipment_authorizers';
const ORIGINAL_AUTHORIZERS = JSON.stringify([{ name: 'Ana', email: 'ana@example.com' }]);
const REPLACEMENT_AUTHORIZERS = [{ name: 'Otro', email: 'otro@example.com' }];

let baseUrl;
let superToken;
const actors = {};

async function api(method, path, { token, body } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json = null;
    if (text) {
        try {
            json = JSON.parse(text);
        } catch {
            json = { raw: text };
        }
    }
    return { status: response.status, json };
}

async function login(email) {
    const response = await api('POST', '/api/auth/login', {
        body: { email, password: PLACEHOLDER_PASSWORD },
    });
    assert.equal(response.status, 200, JSON.stringify(response.json));
    assert.ok(response.json.token);
    return response.json;
}

async function createUser(fields) {
    const response = await api('POST', '/api/users', {
        token: superToken,
        body: {
            firstName: fields.firstName,
            lastName: fields.lastName,
            email: fields.email,
            password: PLACEHOLDER_PASSWORD,
            company_id: 1,
            role: fields.role,
        },
    });
    assert.equal(response.status, 201, JSON.stringify(response.json));
    return response.json.data;
}

async function assignPermissions(userId, permissionList, isSuperAdmin) {
    const response = await api('PUT', `/api/permissions/users/${userId}`, {
        token: superToken,
        body: { permissions: permissionList, is_super_admin: isSuperAdmin },
    });
    assert.equal(response.status, 200, JSON.stringify(response.json));
    return response.json.data;
}

async function assertWriteRejected(token, path, body) {
    const before = harness.snapshot();
    harness.clearMutations();
    const response = await api('PUT', path, { token, body });
    assert.equal(response.status, 403, JSON.stringify(response.json));
    assert.notEqual(response.json && response.json.success, true);
    assert.deepEqual(harness.snapshot(), before);
    assert.deepEqual(harness.mutationLog(), []);
    return response;
}

test.describe('company-wide module and authorizer settings', { concurrency: false }, () => {
    test.before(async () => {
        baseUrl = await harness.start();
        const passwordHash = await bcrypt.hash(PLACEHOLDER_PASSWORD, 4);
        harness.seedSuperAdmin(passwordHash);
        const superLogin = await login('super-admin@example.com');
        superToken = superLogin.token;
        assert.equal(superLogin.user.is_super_admin, true);

        const limited = await createUser({
            firstName: 'Ticket',
            lastName: 'Only',
            email: 'ticket-only@example.com',
            role: 'admin',
        });
        await assignPermissions(limited.id, LIMITED_ADMIN_PRESET, false);
        const limitedLogin = await login('ticket-only@example.com');
        assert.equal(limitedLogin.user.is_super_admin, false);
        assert.deepEqual(limitedLogin.user.permissions, [...LIMITED_ADMIN_PRESET]);
        actors.limited = { id: limited.id, token: limitedLogin.token };

        const bare = await createUser({
            firstName: 'Bare',
            lastName: 'Admin',
            email: 'bare-admin@example.com',
            role: 'admin',
        });
        const bareLogin = await login('bare-admin@example.com');
        assert.equal(bareLogin.user.is_super_admin, false);
        assert.deepEqual(bareLogin.user.permissions, []);
        actors.bare = { id: bare.id, token: bareLogin.token };

        const catalog = await createUser({
            firstName: 'Catalog',
            lastName: 'Admin',
            email: 'catalog-admin@example.com',
            role: 'admin',
        });
        await assignPermissions(catalog.id, CATALOG_KEYS_AT_THIS_COMMIT, false);
        const catalogLogin = await login('catalog-admin@example.com');
        assert.equal(catalogLogin.user.is_super_admin, false);
        actors.catalog = { id: catalog.id, token: catalogLogin.token };

        const technician = await createUser({
            firstName: 'Field',
            lastName: 'Tech',
            email: 'field-tech@example.com',
            role: 'agent',
        });
        await assignPermissions(technician.id, [PERMISSION_KEYS.DEPOSITARIOS_VIEW], false);
        const techLogin = await login('field-tech@example.com');
        actors.technician = { id: technician.id, token: techLogin.token };

        const client = await createUser({
            firstName: 'Client',
            lastName: 'User',
            email: 'client-user@example.com',
            role: 'client',
        });
        const clientLogin = await login('client-user@example.com');
        actors.client = { id: client.id, token: clientLogin.token };
    });

    test.after(async () => {
        await harness.stop();
    });

    test.beforeEach(() => {
        harness.resetModules(SYSTEM_MODULE_KEYS);
        harness.setSetting(AUTHORIZERS_KEY, ORIGINAL_AUTHORIZERS);
    });

    test('ticket-preset administrator cannot hide depositarios for every user', async () => {
        harness.deleteModule('companies');
        await assertWriteRejected(actors.limited.token, '/api/system-modules', {
            modules: { depositarios: false },
        });
        assert.equal(harness.moduleValue('companies'), null);

        const seenByTechnician = await api('GET', '/api/system-modules', { token: actors.technician.token });
        assert.equal(seenByTechnician.status, 200);
        assert.equal(seenByTechnician.json.data.enabledMap.depositarios, true);
        const depositarios = seenByTechnician.json.data.modules.find((mod) => mod.key === 'depositarios');
        assert.equal(depositarios.enabled, true);
    });

    test('new administrator without the super-admin flag cannot hide depositarios', async () => {
        await assertWriteRejected(actors.bare.token, '/api/system-modules', {
            modules: { depositarios: false },
        });
    });

    test('administrator who holds every catalog permission except super-admin cannot hide or restore modules', async () => {
        await assertWriteRejected(actors.catalog.token, '/api/system-modules', {
            modules: { depositarios: false, companies: false },
        });

        const hidden = await api('PUT', '/api/system-modules', {
            token: superToken,
            body: { modules: { depositarios: false } },
        });
        assert.equal(hidden.status, 200, JSON.stringify(hidden.json));
        assert.equal(harness.moduleValue('depositarios'), 0);
        assert.equal(harness.moduleValue('companies'), 1);

        await assertWriteRejected(actors.catalog.token, '/api/system-modules', {
            modules: { depositarios: true },
        });
        assert.equal(harness.moduleValue('depositarios'), 0);
    });

    test('a token whose role claim is not admin still cannot change modules when the account is a restricted admin', async () => {
        const spoofed = jwt.sign(
            { id: actors.limited.id, role: 'client', company_id: 1, department_id: null },
            process.env.JWT_SECRET,
            { expiresIn: '7d' }
        );
        await assertWriteRejected(spoofed, '/api/system-modules', {
            modules: { depositarios: false },
        });
    });

    test('agent, client, and anonymous callers cannot change modules', async () => {
        await assertWriteRejected(actors.technician.token, '/api/system-modules', {
            modules: { depositarios: false },
        });
        await assertWriteRejected(actors.client.token, '/api/system-modules', {
            modules: { depositarios: false },
        });

        const before = harness.snapshot();
        harness.clearMutations();
        const anonymous = await api('PUT', '/api/system-modules', {
            body: { modules: { depositarios: false } },
        });
        assert.equal(anonymous.status, 401);
        assert.deepEqual(harness.snapshot(), before);
        assert.deepEqual(harness.mutationLog(), []);
    });

    test('super administrator can hide one module without changing the others, and a technician then reads it disabled', async () => {
        const preset = await api('PUT', '/api/system-modules', {
            token: superToken,
            body: { modules: { treasury: false } },
        });
        assert.equal(preset.status, 200, JSON.stringify(preset.json));

        const hidden = await api('PUT', '/api/system-modules', {
            token: superToken,
            body: { modules: { depositarios: false } },
        });
        assert.equal(hidden.status, 200, JSON.stringify(hidden.json));
        assert.equal(hidden.json.data.enabledMap.depositarios, false);
        assert.equal(hidden.json.data.enabledMap.treasury, false);
        assert.equal(hidden.json.data.enabledMap.companies, true);
        assert.equal(harness.moduleValue('depositarios'), 0);
        assert.equal(harness.moduleValue('treasury'), 0);
        assert.equal(harness.moduleValue('companies'), 1);

        const seenByTechnician = await api('GET', '/api/system-modules', { token: actors.technician.token });
        assert.equal(seenByTechnician.status, 200);
        assert.equal(seenByTechnician.json.data.enabledMap.depositarios, false);
        const depositarios = seenByTechnician.json.data.modules.find((mod) => mod.key === 'depositarios');
        assert.equal(depositarios.enabled, false);

        await assertWriteRejected(actors.limited.token, '/api/system-modules', {
            modules: { depositarios: true, treasury: true },
        });

        const restored = await api('PUT', '/api/system-modules', {
            token: superToken,
            body: { modules: { depositarios: true, treasury: true } },
        });
        assert.equal(restored.status, 200, JSON.stringify(restored.json));
        assert.equal(harness.moduleValue('depositarios'), 1);
        assert.equal(harness.moduleValue('treasury'), 1);
    });

    test('each module key is rejected for a ticket-preset administrator and applied only for a super administrator', async () => {
        for (const key of SYSTEM_MODULE_KEYS) {
            harness.resetModules(SYSTEM_MODULE_KEYS);
            await assertWriteRejected(actors.limited.token, '/api/system-modules', {
                modules: { [key]: false },
            });

            const hidden = await api('PUT', '/api/system-modules', {
                token: superToken,
                body: { modules: { [key]: false } },
            });
            assert.equal(hidden.status, 200, `${key} ${JSON.stringify(hidden.json)}`);
            for (const other of SYSTEM_MODULE_KEYS) {
                assert.equal(harness.moduleValue(other), other === key ? 0 : 1, other);
            }

            await assertWriteRejected(actors.limited.token, '/api/system-modules', {
                modules: { [key]: true },
            });
            assert.equal(harness.moduleValue(key), 0);

            const restored = await api('PUT', '/api/system-modules', {
                token: superToken,
                body: { modules: { [key]: true } },
            });
            assert.equal(restored.status, 200, JSON.stringify(restored.json));
            assert.equal(harness.moduleValue(key), 1);
        }
    });

    test('the same restricted administrators cannot read or replace equipment authorizer settings', async () => {
        const replacement = { authorizers: REPLACEMENT_AUTHORIZERS };
        await assertWriteRejected(actors.limited.token, '/api/authorizations/settings', replacement);
        await assertWriteRejected(actors.bare.token, '/api/authorizations/settings', replacement);
        await assertWriteRejected(actors.catalog.token, '/api/authorizations/settings', replacement);

        for (const token of [actors.limited.token, actors.bare.token, actors.catalog.token]) {
            const read = await api('GET', '/api/authorizations/settings', { token });
            assert.equal(read.status, 403, JSON.stringify(read.json));
        }

        const saved = await api('PUT', '/api/authorizations/settings', {
            token: superToken,
            body: replacement,
        });
        assert.equal(saved.status, 200, JSON.stringify(saved.json));
        assert.equal(saved.json.data.authorizers[0].email, 'otro@example.com');
        assert.equal(harness.snapshot().settings[AUTHORIZERS_KEY].includes('otro@example.com'), true);

        const readBack = await api('GET', '/api/authorizations/settings', { token: superToken });
        assert.equal(readBack.status, 200, JSON.stringify(readBack.json));
        assert.equal(readBack.json.data.authorizers[0].email, 'otro@example.com');
    });
});
