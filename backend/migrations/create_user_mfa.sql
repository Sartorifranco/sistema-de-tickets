-- Doble factor (TOTP) por usuario. Solo aplica a quien tiene Operaciones de Red.
-- Idempotente: CREATE TABLE IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS user_mfa (
  user_id INT NOT NULL,
  secret_enc TEXT NOT NULL,
  enabled_at DATETIME NULL COMMENT 'NULL = alta pendiente (setup sin confirmar)',
  recovery_codes JSON NULL COMMENT 'Array de hashes SHA-256 de códigos de respaldo',
  last_step BIGINT NULL COMMENT 'Último paso TOTP usado (anti-replay)',
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  CONSTRAINT fk_user_mfa_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
