-- Tiempos de asignación y primera respuesta en tickets.
-- Idempotente: verifica columnas e índices en information_schema antes de ALTER.
-- assigned_at: sin backfill (no hay dato confiable para tickets ya asignados).
-- first_response_at: backfill desde el primer comentario público de admin/agent ≠ creador.

SET @col_assigned_at := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'tickets'
      AND COLUMN_NAME = 'assigned_at'
);
SET @sql := IF(
    @col_assigned_at = 0,
    'ALTER TABLE tickets ADD COLUMN assigned_at DATETIME NULL DEFAULT NULL',
    'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @col_first_response_at := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'tickets'
      AND COLUMN_NAME = 'first_response_at'
);
SET @sql := IF(
    @col_first_response_at = 0,
    'ALTER TABLE tickets ADD COLUMN first_response_at DATETIME NULL DEFAULT NULL',
    'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @idx_assigned_at := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'tickets'
      AND INDEX_NAME = 'idx_tickets_assigned_at'
);
SET @sql := IF(
    @idx_assigned_at = 0,
    'ALTER TABLE tickets ADD INDEX idx_tickets_assigned_at (assigned_at)',
    'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @idx_first_response_at := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'tickets'
      AND INDEX_NAME = 'idx_tickets_first_response_at'
);
SET @sql := IF(
    @idx_first_response_at = 0,
    'ALTER TABLE tickets ADD INDEX idx_tickets_first_response_at (first_response_at)',
    'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Backfill: primera respuesta = MIN(created_at) de comentarios no internos
-- de admin/agent que no son el creador del ticket. Solo donde aún es NULL.
UPDATE tickets t
INNER JOIN (
    SELECT c.ticket_id, MIN(c.created_at) AS first_at
    FROM comments c
    INNER JOIN users u ON u.id = c.user_id
    INNER JOIN tickets t2 ON t2.id = c.ticket_id
    WHERE c.is_internal = 0
      AND c.user_id <> t2.user_id
      AND u.role IN ('admin', 'agent')
    GROUP BY c.ticket_id
) fr ON fr.ticket_id = t.id
SET t.first_response_at = fr.first_at
WHERE t.first_response_at IS NULL;
