-- MySQL >= 8.0.29. Expand first. No backfill of users or past payments.
-- A single lockable switch, never infer the deployment time from a process start.
CREATE TABLE IF NOT EXISTS fp_control (
 id TINYINT UNSIGNED PRIMARY KEY, enabled BOOLEAN NOT NULL DEFAULT FALSE,
 launched_at DATETIME(6) NULL, changed_at DATETIME(6) NOT NULL
) ENGINE=InnoDB;
INSERT IGNORE INTO fp_control(id,changed_at) VALUES (1, UTC_TIMESTAMP(6));
CREATE TABLE IF NOT EXISTS fp_switches (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, at DATETIME(6) NOT NULL,
 enabled BOOLEAN NOT NULL, revision CHAR(40) NOT NULL
) ENGINE=InnoDB;

-- Only explicit service and QA exceptions. No percentage or experiment buckets.
CREATE TABLE IF NOT EXISTS fp_exclusions (
 kind VARCHAR(12) NOT NULL, subject BIGINT NOT NULL,
 PRIMARY KEY(kind,subject)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS fp_members (
 user_id BIGINT UNSIGNED PRIMARY KEY,
 registered DATETIME(6) NOT NULL, version VARCHAR(24) NOT NULL,
 reason VARCHAR(24) NOT NULL, platform VARCHAR(20) NOT NULL,
 channel VARCHAR(16) NOT NULL DEFAULT 'unknown', entry_kind VARCHAR(24) NOT NULL DEFAULT 'unknown',
 observed DATETIME(6) NULL, access_change VARCHAR(24) NULL, changed_at DATETIME(6) NULL,
 KEY fp_cohort(registered,version),
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS fp_dialogs (
 user_id BIGINT UNSIGNED PRIMARY KEY, scene VARCHAR(24) NULL, difficulty VARCHAR(3) NOT NULL,
 destination JSON NULL, started DATETIME(6), completed DATETIME(6), paused DATETIME(6),
 n TINYINT UNSIGNED NOT NULL DEFAULT 0, revision INT UNSIGNED NOT NULL DEFAULT 0,
 lease CHAR(36), lease_until DATETIME(6), result_offer CHAR(36),
 CHECK (n<=5), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- The only private text column is content. Keep the immutable accounting after erasure.
CREATE TABLE IF NOT EXISTS fp_turns (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id BIGINT UNSIGNED NOT NULL,
 slot TINYINT UNSIGNED NULL, request_key CHAR(36) NOT NULL, at DATETIME(6) NOT NULL,
 scene VARCHAR(24) NOT NULL, difficulty VARCHAR(3) NOT NULL, method VARCHAR(8) NOT NULL,
 hinted BOOLEAN NOT NULL, duration_ms INT UNSIGNED NOT NULL, content JSON NULL, expires DATETIME(6) NULL,
 UNIQUE KEY fp_slot(user_id,slot), UNIQUE KEY fp_request(user_id,request_key),
 KEY fp_expiry(expires), CHECK(slot BETWEEN 1 AND 5),
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS fp_events (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, user_id BIGINT UNSIGNED NOT NULL,
 dedup VARCHAR(120) NOT NULL, kind VARCHAR(40) NOT NULL, at DATETIME(6) NOT NULL,
 step TINYINT UNSIGNED NOT NULL DEFAULT 0, scene VARCHAR(24), difficulty VARCHAR(3), method VARCHAR(12),
 place VARCHAR(24), impression CHAR(36), code VARCHAR(32), elapsed_ms INT UNSIGNED,
 audio_ms INT UNSIGNED, input_tokens INT UNSIGNED, output_tokens INT UNSIGNED,
 calls TINYINT UNSIGNED, hinted BOOLEAN,
 UNIQUE KEY fp_once(user_id,dedup), KEY fp_throttle(user_id,kind,at), KEY fp_at(at),
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Snapshot immutable transitions. Join back to payments for the current canonical owner.
CREATE TABLE IF NOT EXISTS fp_money (
 payment_id BIGINT UNSIGNED NOT NULL, state VARCHAR(24) NOT NULL, at DATETIME(6) NOT NULL,
 amount DECIMAL(10,2) NOT NULL, PRIMARY KEY(payment_id,state), KEY fp_paid_at(at),
 FOREIGN KEY(payment_id) REFERENCES payments(id) ON DELETE CASCADE
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS fp_checkout (
 payment_id BIGINT UNSIGNED PRIMARY KEY, impression CHAR(36), place VARCHAR(24) NOT NULL,
 created DATETIME(6), failed DATETIME(6), code VARCHAR(24),
 FOREIGN KEY(payment_id) REFERENCES payments(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Covers direct INSERT by the independent Telegram poller as well as every API provider.
CREATE TRIGGER IF NOT EXISTS fp_signup AFTER INSERT ON users FOR EACH ROW
 INSERT INTO fp_members(user_id,registered,version,reason,platform)
 SELECT NEW.id, UTC_TIMESTAMP(6),
 CASE WHEN c.enabled=1 AND UTC_TIMESTAMP(6)>=c.launched_at THEN 'first_practice_v1'
 WHEN c.launched_at IS NULL THEN 'immediate' ELSE 'rollback' END,
 CASE WHEN NEW.is_blocked THEN 'blocked'
 WHEN NEW.subscription_until IS NOT NULL THEN 'access'
 WHEN EXISTS(SELECT 1 FROM fp_exclusions x WHERE (x.kind='telegram' AND x.subject=NEW.tg_id)
 OR (x.kind='account' AND x.subject=NEW.id)) THEN 'service'
 WHEN LOWER(NEW.email) LIKE '%@example.invalid' THEN 'test'
 ELSE 'eligible' END,
 IF(NEW.tg_id IS NULL,'unknown','telegram')
 FROM fp_control c WHERE c.id=1 FOR SHARE;

CREATE TRIGGER IF NOT EXISTS fp_access AFTER UPDATE ON users FOR EACH ROW
 UPDATE fp_members SET access_change=IF(NEW.is_blocked,'blocked','access'), changed_at=UTC_TIMESTAMP(6)
 WHERE user_id=NEW.id AND access_change IS NULL AND
 ((NEW.is_blocked AND NOT OLD.is_blocked) OR
 (NEW.subscription_until IS NOT NULL AND NOT (NEW.subscription_until <=> OLD.subscription_until)));
CREATE TRIGGER IF NOT EXISTS fp_school AFTER INSERT ON org_members FOR EACH ROW
 UPDATE fp_members SET access_change='school', changed_at=UTC_TIMESTAMP(6)
 WHERE user_id=NEW.user_id AND access_change IS NULL;

CREATE TRIGGER IF NOT EXISTS fp_paid_insert AFTER INSERT ON payments FOR EACH ROW
 INSERT IGNORE INTO fp_money(payment_id,state,at,amount)
 SELECT NEW.id,NEW.status,UTC_TIMESTAMP(6),NEW.amount_rub
 WHERE NEW.status IN ('succeeded','canceled','refunded');
CREATE TRIGGER IF NOT EXISTS fp_paid_update AFTER UPDATE ON payments FOR EACH ROW
 INSERT IGNORE INTO fp_money(payment_id,state,at,amount)
 SELECT NEW.id,NEW.status,UTC_TIMESTAMP(6),NEW.amount_rub
 WHERE OLD.status<>NEW.status AND NEW.status IN ('succeeded','canceled','refunded');
CREATE TRIGGER IF NOT EXISTS fp_unsubscribe AFTER UPDATE ON recurring_subscriptions FOR EACH ROW
 INSERT IGNORE INTO fp_events(user_id,kind,dedup,at)
 SELECT NEW.user_id,'canceled',CONCAT('cancel:',NEW.id,':',UTC_TIMESTAMP(6)),UTC_TIMESTAMP(6)
 WHERE OLD.status<>'canceled' AND NEW.status='canceled';

INSERT IGNORE INTO schema_version(version) VALUES(49);
