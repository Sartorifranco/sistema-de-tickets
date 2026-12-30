/**
 * Crea la sección "Ciber Seguridad" (departamento + categoría) para Bacar. Idempotente.
 * Muestra los IDs que la integración tiene que mandar como department_id y category_id.
 * node scripts/run-ciberseguridad-migration.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

async function run() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || 'localhost',
        port: parseInt(process.env.DB_PORT, 10) || 3306,
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'ticket_system',
        multipleStatements: true,
    });

    const sqlPath = path.join(__dirname, '../migrations/add_ciberseguridad_department.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    const [results] = await conn.query(sql);
    const ids = Array.isArray(results) ? results[results.length - 1][0] : null;
    console.log('Sección "Ciber Seguridad" verificada/creada.');
    if (ids) {
        console.log(`department_id = ${ids.department_id}`);
        console.log(`category_id   = ${ids.category_id}`);
    }
    await conn.end();
}

run().catch((err) => {
    console.error('Error:', err.message);
    process.exit(1);
});
