-- Keep activation history. Deduplicate payment notifications, not customers.
-- Old rows with NULL payment_id remain valid.
SET @ddl = IF(EXISTS(
    SELECT 1 FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'promo_activations'
      AND index_name = 'uq_promo_user'
), 'ALTER TABLE promo_activations DROP INDEX uq_promo_user, ADD UNIQUE KEY uq_promo_payment (payment_id)',
IF(EXISTS(
    SELECT 1 FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = 'promo_activations'
      AND index_name = 'uq_promo_payment' AND non_unique = 0 AND column_name = 'payment_id'
), 'SELECT 1', 'ALTER TABLE promo_activations ADD UNIQUE KEY uq_promo_payment (payment_id)'));
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
INSERT IGNORE INTO schema_version(version) VALUES (48);
