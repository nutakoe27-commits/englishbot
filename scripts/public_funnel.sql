-- Read-only. MySQL 8 or SQLite. Aggregate locally, never export account keys.
-- Recompute the whole history before filtering the reporting window.
WITH full_history AS (
  SELECT user_id, updated_at, recurring_subscription_id,
         ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY updated_at, id) AS n
    FROM payments
   WHERE status = 'succeeded' AND amount_rub > 0
     AND plan IN ('monthly', 'yearly', 'twoyear')
), events AS (
  SELECT 'registration' AS event, created_at AS occurred_at FROM users
  UNION ALL
  SELECT 'install_linked', MIN(created_at) FROM mytracker_installs GROUP BY instance_id
  UNION ALL
  SELECT 'trial_started', MIN(updated_at) FROM payments
   WHERE status = 'succeeded' AND plan = 'trial7' AND amount_rub > 0 GROUP BY user_id
  UNION ALL
  SELECT CASE WHEN n = 1 THEN 'first_full_payment'
              WHEN recurring_subscription_id IS NOT NULL THEN 'renewal'
              ELSE 'repeat_purchase' END, updated_at FROM full_history
)
SELECT DATE(occurred_at) AS day_utc, event, COUNT(*) AS events
  FROM events GROUP BY DATE(occurred_at), event ORDER BY day_utc, event;
