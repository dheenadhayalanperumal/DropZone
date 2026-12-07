-- 010_reward_pool.sql — DropZone V1 spec: probability-weighted daily reward
-- pool, "Rare Drop 🔥" flag, reward expiry in hours, more reward types,
-- WhatsApp-on-rare-drop setting, and daily visit tracking.
-- migrate.php re-runs every file, so every ALTER below is guarded.

-- ---------- Weighted reward pool per campaign ----------
-- reward_id NULL = the "No reward" (empty box) slice of the pool.
CREATE TABLE IF NOT EXISTS campaign_pool (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  campaign_id INT UNSIGNED NOT NULL,
  reward_id   INT UNSIGNED NULL,
  weight      DECIMAL(7,3) NOT NULL DEFAULT 1,
  position    INT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_pool_campaign (campaign_id),
  CONSTRAINT fk_pool_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns (id) ON DELETE CASCADE,
  CONSTRAINT fk_pool_reward FOREIGN KEY (reward_id) REFERENCES vouchers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------- vouchers: rare flag, hourly expiry, more types ----------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vouchers' AND COLUMN_NAME = 'is_rare');
SET @s := IF(@c = 0, 'ALTER TABLE vouchers ADD COLUMN is_rare TINYINT(1) NOT NULL DEFAULT 0 AFTER active', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vouchers' AND COLUMN_NAME = 'validity_hours');
SET @s := IF(@c = 0, 'ALTER TABLE vouchers ADD COLUMN validity_hours INT UNSIGNED NULL AFTER validity_days', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

ALTER TABLE vouchers MODIFY type ENUM('coupon','free_item','points','cashback','badge','custom','empty') NOT NULL DEFAULT 'coupon';

-- ---------- reward_issues: remember if it was a rare drop ----------
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'reward_issues' AND COLUMN_NAME = 'is_rare');
SET @s := IF(@c = 0, 'ALTER TABLE reward_issues ADD COLUMN is_rare TINYINT(1) NOT NULL DEFAULT 0', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- whatsapp_settings: which rewards trigger a WhatsApp ----------
-- all = every reward, rare = only Rare Drops, off = never (promotions still work)
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'whatsapp_settings' AND COLUMN_NAME = 'reward_notify');
SET @s := IF(@c = 0, 'ALTER TABLE whatsapp_settings ADD COLUMN reward_notify VARCHAR(10) NOT NULL DEFAULT ''rare''', 'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- Daily visits (unique opens vs. repeat visit rate) ----------
CREATE TABLE IF NOT EXISTS daily_visits (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     INT UNSIGNED NOT NULL,
  campaign_id INT UNSIGNED NOT NULL,
  visit_date  DATE NOT NULL,          -- in the campaign timezone
  hits        INT UNSIGNED NOT NULL DEFAULT 1,
  first_at    DATETIME NOT NULL,
  last_at     DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_visit (user_id, campaign_id, visit_date),
  KEY idx_visit_campaign_date (campaign_id, visit_date),
  CONSTRAINT fk_visit_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_visit_campaign FOREIGN KEY (campaign_id) REFERENCES campaigns (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
