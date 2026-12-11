-- Asistente de configuración de alertas (tarea 06).
-- Idempotente: en producción ya existe (corrida de 001_modulos_y_alertas.sql).
-- Columnas en prod: user_id, email_verified_at, email_code_hash, email_code_expires.

CREATE TABLE IF NOT EXISTS user_alert_setup (
  user_id INT NOT NULL,
  email_verified_at DATETIME NULL,
  email_code_hash VARCHAR(100) NULL,
  email_code_expires DATETIME NULL,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_user_alert_setup_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
