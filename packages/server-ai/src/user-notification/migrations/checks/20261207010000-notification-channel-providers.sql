SELECT 'agent_output_preference.delivery' AS missing WHERE NOT EXISTS (
 SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('agent_output_preference') AND attname='delivery' AND NOT attisdropped
) UNION ALL SELECT 'notification_channel_upgrade_archive' WHERE to_regclass('notification_channel_upgrade_archive') IS NULL
UNION ALL SELECT 'legacy_application_notification_settings' WHERE EXISTS (
 SELECT 1 FROM plugin_application_installation WHERE notifications IS NOT NULL AND notifications->>'schemaVersion' IS DISTINCT FROM '2'
);
