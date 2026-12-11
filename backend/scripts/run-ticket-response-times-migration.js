/**
 * Agrega tickets.assigned_at y tickets.first_response_at (con índices)
 * y hace backfill de first_response_at desde comments.
 *
 * node scripts/run-ticket-response-times-migration.js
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

    try {
        const sql = fs.readFileSync(
            path.join(__dirname, '..', 'migrations', 'add_ticket_response_times.sql'),
            'utf8'
        );
        await conn.query(sql);

        const [cols] = await conn.query(
            `SELECT COLUMN_NAME, IS_NULLABLE, COLUMN_TYPE
             FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME = 'tickets'
               AND COLUMN_NAME IN ('assigned_at', 'first_response_at')
             ORDER BY COLUMN_NAME`
        );
        if (cols.length !== 2) {
            throw new Error('Faltan columnas assigned_at y/o first_response_at en tickets.');
        }

        const [idxs] = await conn.query(
            `SELECT DISTINCT INDEX_NAME
             FROM information_schema.STATISTICS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME = 'tickets'
               AND INDEX_NAME IN ('idx_tickets_assigned_at', 'idx_tickets_first_response_at')
             ORDER BY INDEX_NAME`
        );
        if (idxs.length !== 2) {
            throw new Error('Faltan índices idx_tickets_assigned_at y/o idx_tickets_first_response_at.');
        }

        cols.forEach((c) => {
            console.log('OK tickets.' + c.COLUMN_NAME, c.COLUMN_TYPE, 'null=' + c.IS_NULLABLE);
        });
        idxs.forEach((i) => console.log('OK índice', i.INDEX_NAME));
        console.log('Migración ticket response times aplicada.');
    } finally {
        await conn.end();
    }
}

run().catch((err) => {
    console.error('Migración falló:', err.message);
    process.exit(1);
});
