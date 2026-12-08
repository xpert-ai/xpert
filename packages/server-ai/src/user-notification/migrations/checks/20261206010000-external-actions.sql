SELECT 'action_notification_delivery' AS missing WHERE to_regclass('action_notification_delivery') IS NULL
UNION ALL SELECT 'plugin_application_installation.notifications' WHERE NOT EXISTS (
SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('plugin_application_installation') AND attname = 'notifications' AND NOT attisdropped);
