/**
 * Tests de la lista restante al quitar un agente asignado.
 * Sin base real: config/db se reemplaza por un doble antes de cargar el módulo.
 * Uso: npm run test:quitar-agente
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

const { removeAssigneeFromList } = require('../src/utils/ticketAssignees');

function sameIds(actual, expected) {
    return Array.isArray(actual)
        && actual.length === expected.length
        && actual.every((id, i) => id === expected[i]);
}

function main() {
    section('Quitar acompañante');
    const afterCompanion = removeAssigneeFromList([10, 20, 30], 20);
    assert(sameIds(afterCompanion, [10, 30]), 'quitar acompañante conserva primario y orden');
    console.log('OK quitar acompañante');

    section('Quitar primario');
    const afterPrimary = removeAssigneeFromList([10, 20, 30], 10);
    assert(sameIds(afterPrimary, [20, 30]), 'quitar primario deja al siguiente primero');
    console.log('OK quitar primario');

    section('Quitar el único');
    const afterOnly = removeAssigneeFromList([10], 10);
    assert(sameIds(afterOnly, []), 'quitar el único deja lista vacía');
    console.log('OK quitar el único');

    section('Quitar uno que no está');
    const missing = removeAssigneeFromList([10, 20], 99);
    assert(missing === null, 'si no está asignado devuelve null');
    const empty = removeAssigneeFromList([], 10);
    assert(empty === null, 'lista vacía también devuelve null');
    console.log('OK usuario ausente');

    console.log('\nTodos los tests de quitar agente pasaron.');
}

main();
