-- Emergency use only if the application container is unavailable.
START TRANSACTION;
SELECT enabled INTO @was_on FROM fp_control WHERE id=1 FOR UPDATE;
UPDATE fp_control SET enabled=0,changed_at=UTC_TIMESTAMP(6) WHERE id=1 AND enabled=1;
INSERT INTO fp_switches(at,enabled,revision)
 SELECT changed_at,0,COALESCE((SELECT revision FROM (SELECT revision FROM fp_switches ORDER BY id DESC LIMIT 1) last_build),REPEAT('0',40))
 FROM fp_control WHERE id=1 AND @was_on=1;
COMMIT;
