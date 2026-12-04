/**
 * Unauthenticated equipment-inventory reads.
 *
 * These tests fail while the vulnerability is present and pass once an
 * unauthenticated caller can no longer read the computadoras documents
 * (host name, public IP, AnyDesk id, signed-in users).
 *
 * The rules under test are the Firestore rules this repository publishes for
 * that collection (docs/MONITOREO_EQUIPOS.md, plus any *.rules file). The
 * reads use the same Firebase JS SDK the frontend depends on (firebase
 * 12.8.0 / @firebase/firestore 4.10.0): getDocs on the equipment collection,
 * and onSnapshot on one document. No Firebase user is signed in.
 *
 * Run from this directory:
 *   npm install
 *   npm test
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { initializeApp } from 'firebase/app';
import {
  connectFirestoreEmulator,
  collection,
  doc,
  getDoc,
  getDocs,
  getDocFromServer,
  getDocsFromServer,
  getFirestore,
  onSnapshot,
  setDoc,
  terminate,
} from 'firebase/firestore';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const PROJECT_ID = 'demo-equipos';
const DOC_ID = 'equipo-1';
const EMULATOR_PORT = 8765;
const PLACEHOLDER_API_KEY = 'placeholder';

const INVENTORY = {
  hostname: 'pc-tesoreria-01',
  ip_publica: '203.0.113.10',
  anydesk_id: '900000001',
  usuarios: {
    usuario_actual: 'jdoe',
    usuarios_activos: ['jdoe'],
  },
};

const SENSITIVE_FIELDS = ['hostname', 'ip_publica', 'anydesk_id', 'usuarios'];

const SEED_RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if true;
    }
  }
}
`;

let emulator;
let workDir;

function walk(dir, found = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'security-tests') continue;
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, found);
    else found.push(full);
  }
  return found;
}

function publishedRulesets() {
  const rulesets = [];
  const docPath = path.join(REPO, 'docs', 'MONITOREO_EQUIPOS.md');
  const markdown = readFileSync(docPath, 'utf8');
  const fences = markdown.matchAll(/```[^\n]*\n([\s\S]*?)```/g);
  for (const fence of fences) {
    const body = fence[1];
    if (body.includes('rules_version') && body.includes('cloud.firestore')) {
      rulesets.push({ source: 'docs/MONITOREO_EQUIPOS.md', content: body.trim() });
    }
  }
  for (const file of walk(REPO)) {
    if (!file.endsWith('.rules')) continue;
    rulesets.push({
      source: path.relative(REPO, file),
      content: readFileSync(file, 'utf8'),
    });
  }
  return rulesets;
}

function equipmentCollectionName() {
  const config = readFileSync(path.join(REPO, 'frontend/src/config/firebaseConfig.ts'), 'utf8');
  const match = config.match(/EQUIPMENT_COLLECTION\s*=\s*["']([^"']+)["']/);
  assert.ok(match, 'EQUIPMENT_COLLECTION is missing from firebaseConfig.ts');
  const viewer = readFileSync(
    path.join(REPO, 'frontend/src/components/Hardware/DynamicSpecsViewer.tsx'),
    'utf8'
  );
  const viewerMatch = viewer.match(/doc\(\s*db\s*,\s*["']([^"']+)["']/);
  assert.ok(viewerMatch, 'DynamicSpecsViewer does not listen to a collection');
  assert.equal(
    match[1],
    viewerMatch[1],
    'the page and DynamicSpecsViewer must be tested against the same collection'
  );
  return match[1];
}

function assertLocal(db) {
  const host = db._settings?.host ?? db._delegate?._settings?.host;
  assert.equal(host, `127.0.0.1:${EMULATOR_PORT}`);
}

function client(name) {
  const app = initializeApp(
    { apiKey: PLACEHOLDER_API_KEY, projectId: PROJECT_ID },
    name
  );
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', EMULATOR_PORT);
  assertLocal(db);
  return { app, db };
}

async function setRules(content) {
  const response = await fetch(
    `http://127.0.0.1:${EMULATOR_PORT}/emulator/v1/projects/${PROJECT_ID}:securityRules`,
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ignore_errors: false,
        rules: { files: [{ name: 'security.rules', content }] },
      }),
    }
  );
  const bodyText = await response.text();
  assert.equal(response.ok, true, `emulator rejected rules (${response.status})`);
  const body = bodyText ? JSON.parse(bodyText) : {};
  const errors = (body.issues || []).filter((issue) => issue.severity === 'ERROR');
  assert.deepEqual(errors, []);
}

async function waitForEmulator(child) {
  const started = Date.now();
  let log = '';
  child.stdout.on('data', (chunk) => {
    log += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    log += chunk.toString();
  });
  while (Date.now() - started < 120000) {
    if (child.exitCode !== null) {
      throw new Error(`firestore emulator exited early\n${log}`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${EMULATOR_PORT}/`);
      if (response.ok || response.status === 404) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`firestore emulator did not start\n${log}`);
}

async function readWith(operation, run) {
  try {
    return { operation, ...(await run()) };
  } catch (error) {
    return { operation, ok: false, code: error.code || null, rows: [], data: undefined };
  }
}

function readList(db, collectionName, operation, getDocsImpl) {
  return readWith(operation, async () => {
    const snapshot = await getDocsImpl(collection(db, collectionName));
    return { ok: true, code: null, rows: snapshot.docs.map((item) => item.data()) };
  });
}

function readDocument(db, collectionName, operation, getDocImpl) {
  return readWith(operation, async () => {
    const snapshot = await getDocImpl(doc(db, collectionName, DOC_ID));
    return {
      ok: true,
      code: null,
      data: snapshot.exists() ? snapshot.data() : undefined,
    };
  });
}

function listenDocument(db, collectionName) {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      unsub();
      resolve({ ok: false, code: 'timeout', data: undefined });
    }, 10000);
    const unsub = onSnapshot(
      doc(db, collectionName, DOC_ID),
      (snapshot) => {
        if (snapshot.metadata.fromCache && !snapshot.exists()) return;
        clearTimeout(timeout);
        unsub();
        resolve({
          ok: true,
          code: null,
          data: snapshot.exists() ? snapshot.data() : undefined,
        });
      },
      (error) => {
        clearTimeout(timeout);
        unsub();
        resolve({ ok: false, code: error.code || null, data: undefined });
      }
    );
  });
}

function leakedFields(read) {
  const rows = read.rows || (read.data ? [read.data] : []);
  const leaked = new Set();
  for (const row of rows) {
    for (const field of SENSITIVE_FIELDS) {
      if (row[field] !== undefined) leaked.add(field);
    }
  }
  return [...leaked];
}

function assertDenied(read, label) {
  const leaked = leakedFields(read);
  assert.equal(
    read.ok,
    false,
    `${label} succeeded without a Firebase user and returned ${leaked.join(', ') || 'document data'}`
  );
  assert.equal(read.code, 'permission-denied', `${label} was not denied by rules`);
  assert.deepEqual(leaked, [], `${label} returned sensitive fields`);
}

before(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), 'equipment-rules-'));
  await writeFile(
    path.join(workDir, 'firebase.json'),
    JSON.stringify({
      firestore: { rules: 'firestore.rules' },
      emulators: {
        firestore: { host: '127.0.0.1', port: EMULATOR_PORT },
        ui: { enabled: false },
        singleProjectMode: true,
      },
    })
  );
  await writeFile(path.join(workDir, 'firestore.rules'), SEED_RULES);
  const firebaseBin = path.join(HERE, 'node_modules', '.bin', 'firebase');
  emulator = spawn(
    firebaseBin,
    [
      'emulators:start',
      '--only',
      'firestore',
      '--project',
      PROJECT_ID,
    ],
    { cwd: workDir, env: { ...process.env, CI: '1' } }
  );
  await waitForEmulator(emulator);

  const { db } = client('seed');
  await setDoc(doc(db, equipmentCollectionName(), DOC_ID), INVENTORY);
  const seeded = await readList(db, equipmentCollectionName(), 'seed', getDocsFromServer);
  assert.equal(seeded.ok, true, 'harness could not write the inventory fixture');
  assert.equal(seeded.rows[0].hostname, INVENTORY.hostname);
  await terminate(db);
});

after(async () => {
  if (emulator && emulator.exitCode === null) {
    emulator.kill('SIGTERM');
    await new Promise((resolve) => emulator.once('exit', resolve));
  }
  if (workDir) await rm(workDir, { recursive: true, force: true });
});

test('published rules deny an unauthenticated list and document read of the equipment collection', async () => {
  const rulesets = publishedRulesets();
  assert.ok(rulesets.length > 0, 'the repository publishes no Firestore rules to evaluate');
  const collectionName = equipmentCollectionName();

  for (const ruleset of rulesets) {
    await setRules(ruleset.content);
    const { db } = client(`reader-${rulesets.indexOf(ruleset)}`);
    try {
      const write = await readWith('setDoc', async () => {
        await setDoc(doc(db, collectionName, 'not-seeded'), { hostname: 'should-not-write' });
        return { ok: true, code: null };
      });
      assert.equal(
        write.ok,
        false,
        `${ruleset.source} still allows writes, so it is not the ruleset under test`
      );

      const reads = [
        await readList(db, collectionName, 'getDocs', getDocs),
        await readList(db, collectionName, 'getDocsFromServer', getDocsFromServer),
        await readDocument(db, collectionName, 'getDoc', getDoc),
        await readDocument(db, collectionName, 'getDocFromServer', getDocFromServer),
        await listenDocument(db, collectionName),
      ];
      reads[4].operation = 'onSnapshot';
      const failures = [];
      for (const read of reads) {
        try {
          assertDenied(read, `${read.operation} (${ruleset.source})`);
        } catch (error) {
          failures.push(error.message);
        }
      }
      assert.deepEqual(failures, []);
    } finally {
      await terminate(db);
    }
  }
});

test('the equipment screen does not tell operators to publish an open read rule', () => {
  const page = readFileSync(
    path.join(REPO, 'frontend/src/pages/EquipmentMonitoringPage.tsx'),
    'utf8'
  );
  assert.equal(
    /allow\s+read\s*:\s*if\s+true/.test(page),
    false,
    'EquipmentMonitoringPage tells operators to deploy an open read rule'
  );
});
