-- 009_spin_features.sql — features ported from the Spin-to-Win app:
--   customer OTP sign-in + persistent device tokens, admin mobile-OTP login,
--   festival skins, WhatsApp delivery status per reward, opt-outs/templates.
-- migrate.php re-runs every file, so every ALTER below is guarded.

-- ---------- Customer OTP sessions ----------
CREATE TABLE IF NOT EXISTS otp_sessions (
  id               CHAR(36) NOT NULL,
  name             VARCHAR(160) NULL,
  mobile           CHAR(10) NOT NULL,
  marketing_opt_in TINYINT(1) NOT NULL DEFAULT 1,
  campaign_id      INT UNSIGNED NULL,
  otp              CHAR(4) NOT NULL,
  attempts         TINYINT UNSIGNED NOT NULL DEFAULT 0,
  verified         TINYINT(1) NOT NULL DEFAULT 0,
  expires_at       DATETIME NOT NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_otp_mobile (mobile)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- Admin OTP sessions (code requests; tokens live in admin_sessions) ----------
CREATE TABLE IF NOT EXISTS admin_otp_sessions (
  id         CHAR(36) NOT NULL,
  mobile     CHAR(10) NOT NULL,
  otp        CHAR(4) NOT NULL,
  attempts   TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- users: mobile, marketing opt-in, device token ----------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'mobile');
SET @s := IF(@c = 0, 'ALTER TABLE users ADD COLUMN mobile CHAR(10) NULL AFTER identifier, ADD KEY idx_users_mobile (mobile)', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'marketing_opt_in');
SET @s := IF(@c = 0, 'ALTER TABLE users ADD COLUMN marketing_opt_in TINYINT(1) NOT NULL DEFAULT 0 AFTER mobile', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'token');
SET @s := IF(@c = 0, 'ALTER TABLE users ADD COLUMN token CHAR(64) NULL AFTER marketing_opt_in, ADD UNIQUE KEY uq_users_token (token)', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- Backfill mobile for identifiers that are phone numbers (e.g. "+919876543210").
UPDATE users
   SET mobile = RIGHT(REGEXP_REPLACE(identifier, '[^0-9]', ''), 10)
 WHERE mobile IS NULL AND identifier REGEXP '^[+]?[0-9 ]{10,}$';

-- ---------- admin_users: sign in by mobile OTP ----------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_users' AND COLUMN_NAME = 'mobile');
SET @s := IF(@c = 0, 'ALTER TABLE admin_users ADD COLUMN mobile CHAR(10) NULL AFTER email, ADD UNIQUE KEY uq_admin_mobile (mobile)', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- Mobile-only admins have no password; let the column be empty.
ALTER TABLE admin_users MODIFY password_hash VARCHAR(255) NOT NULL DEFAULT '';

-- ---------- brand_profile: logo text + festival skins ----------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'brand_profile' AND COLUMN_NAME = 'logo_text');
SET @s := IF(@c = 0, 'ALTER TABLE brand_profile ADD COLUMN logo_text VARCHAR(12) NULL AFTER logo', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'brand_profile' AND COLUMN_NAME = 'festivals');
SET @s := IF(@c = 0, 'ALTER TABLE brand_profile ADD COLUMN festivals MEDIUMTEXT NULL', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'brand_profile' AND COLUMN_NAME = 'active_festival_id');
SET @s := IF(@c = 0, 'ALTER TABLE brand_profile ADD COLUMN active_festival_id VARCHAR(40) NULL', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- reward_issues: WhatsApp delivery status ----------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'reward_issues' AND COLUMN_NAME = 'wa_status');
SET @s := IF(@c = 0, 'ALTER TABLE reward_issues ADD COLUMN wa_status VARCHAR(20) NULL, ADD COLUMN wa_sent_at DATETIME NULL', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- whatsapp_settings: on/off switch + reward template ----------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'whatsapp_settings' AND COLUMN_NAME = 'enabled');
SET @s := IF(@c = 0, 'ALTER TABLE whatsapp_settings ADD COLUMN enabled TINYINT(1) NOT NULL DEFAULT 1, ADD COLUMN reward_template_name VARCHAR(120) NOT NULL DEFAULT ''dropzone_reward''', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- Default reward template (sent after a box reveals a reward).
INSERT IGNORE INTO whatsapp_templates (name, language, category, body, status) VALUES
  ('dropzone_reward', 'en', 'UTILITY',
   'Hey [Name]! 🎉 You opened today''s box at [Business Name] and won: [Prize]. Use code [CODE] at the counter. Valid for [Days] days. Reply STOP to unsubscribe.',
   'approved'),
  ('come_back_tomorrow', 'en', 'MARKETING',
   'Hi [Name], a new box drops every day at [Business Name] — don''t miss tomorrow''s reward! Reply STOP to unsubscribe.',
   'approved');
