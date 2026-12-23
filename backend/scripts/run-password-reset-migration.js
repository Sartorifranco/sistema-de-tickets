/**
 * Crea password_reset_tokens y agrega users.password_changed_at si falta.
 * Idempotente. node scripts/run-password-reset-migration.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

async function run() {
    const database = process.env.DB_NAME || 'ticket_system';
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || 'localhost',
        port: parseInt(process.env.DB_PORT, 10) || 3306,
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database,
        multipleStatements: true,
    });

    try {
        const sqlPath = path.join(__dirname, '../migrations/create_password_reset.sql');
        const sql = fs.readFileSync(sqlPath, 'utf8');
        await conn.query(sql);
        console.log('Tabla password_reset_tokens verificada/creada.');

        const [cols] = await conn.query(
            `SELECT COLUMN_NAME
             FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = ?
               AND TABLE_NAME = 'users'
               AND COLUMN_NAME = 'password_changed_at'`,
            [database]
        );

        if (cols.length > 0) {
            console.log('Columna users.password_changed_at ya existe.');
        } else {
            await conn.query(
                'ALTER TABLE users ADD COLUMN password_changed_at DATETIME NULL'
            );
            console.log('Columna users.password_changed_at agregada.');
        }
    } finally {
        await conn.end();
    }
}

run().catch((err) => {
    console.error('Error:', err.message);
    process.exit(1);
});
