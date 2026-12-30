/**
 * Crea la tabla user_mfa (doble factor TOTP). Idempotente.
 * node scripts/run-user-mfa-migration.js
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

    const sqlPath = path.join(__dirname, '../migrations/create_user_mfa.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');

    try {
        await conn.query(sql);
        console.log('Migración user_mfa aplicada (tabla verificada/creada).');
    } catch (err) {
        if (err.code === 'ER_TABLE_EXISTS_ERROR') {
            console.log('Tabla user_mfa ya existe.');
        } else {
            throw err;
        }
    }

    await conn.end();
}

run().catch((err) => {
    console.error('Error:', err.message);
    process.exit(1);
});
