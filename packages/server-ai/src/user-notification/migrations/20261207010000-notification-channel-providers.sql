-- Run with external workers paused. No provider requests or recipient identities are modified.
-- The previous installation configuration is retained for a coordinated binary/config rollback.
CREATE TABLE IF NOT EXISTS notification_channel_upgrade_archive (
 kind varchar NOT NULL, id uuid NOT NULL, "tenantId" uuid NOT NULL, value jsonb NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (kind, id)
);
INSERT INTO notification_channel_upgrade_archive (kind, id, "tenantId", value)
SELECT 'application', id, "tenantId", notifications FROM plugin_application_installation
WHERE notifications IS NOT NULL AND notifications->>'schemaVersion' IS DISTINCT FROM '2'
ON CONFLICT DO NOTHING;

UPDATE plugin_application_installation SET notifications = jsonb_build_object(
 'schemaVersion', 2, 'revision', COALESCE((notifications->>'revision')::int, 0), 'channels',
 (CASE WHEN notifications ? 'lark' THEN jsonb_build_object('lark', jsonb_build_object(
   'enabled', COALESCE((notifications->'lark'->>'enabled')::boolean, false), 'configVersion', 1,
   'config', jsonb_build_object('integrationId', COALESCE(notifications->'lark'->>'integrationId',''),
     'mode', COALESCE(notifications->'lark'->>'mode','link')))) ELSE '{}'::jsonb END) ||
 (CASE WHEN notifications ? 'email' THEN jsonb_build_object('email', jsonb_build_object(
   'enabled', COALESCE((notifications->'email'->>'enabled')::boolean, false), 'configVersion', 1,
   'config', jsonb_build_object('smtpId', COALESCE(notifications->'email'->>'smtpId','')))) ELSE '{}'::jsonb END)
) WHERE notifications IS NOT NULL AND notifications->>'schemaVersion' IS DISTINCT FROM '2';

ALTER TABLE agent_output_preference ADD COLUMN IF NOT EXISTS delivery jsonb;
INSERT INTO notification_channel_upgrade_archive (kind, id, "tenantId", value)
SELECT 'preference', id, "tenantId", to_jsonb(p) FROM agent_output_preference p
WHERE channel = 'lark' AND "integrationId" IS NOT NULL AND delivery IS NULL ON CONFLICT DO NOTHING;
UPDATE agent_output_preference p SET delivery = jsonb_build_object(
 'enabled', p.enabled, 'configVersion', 1, 'config',
 CASE WHEN p.channel = 'lark' THEN jsonb_build_object('integrationId', COALESCE(p."integrationId"::text,''), 'mode','decision')
 ELSE jsonb_build_object('smtpId','') END
), revision = revision + 1, "targetDigest" = NULL
WHERE p.channel = 'lark' AND p."integrationId" IS NOT NULL AND p.delivery IS NULL;
-- Existing user policies require saving once to resolve the new provider fingerprint. Never redirect queued outputs.
UPDATE agent_output_delivery SET state = CASE WHEN "attemptId" IS NULL THEN 'cancelled' ELSE 'unknown' END,
 reason = 'notification_provider_upgrade' WHERE state = 'pending' AND channel <> 'in_app' AND EXISTS (
 SELECT 1 FROM notification_channel_upgrade_archive a WHERE a.kind='preference' AND a."tenantId"=agent_output_delivery."tenantId"
 AND a.value->>'organizationId'=agent_output_delivery."organizationId"::text
 AND a.value->>'userId'=agent_output_delivery."userId"::text AND a.value->>'kind'=agent_output_delivery.kind
 AND a.value->>'channel'=agent_output_delivery.channel
 AND (a.value->>'revision')::int=agent_output_delivery."preferenceRevision"
);
UPDATE action_notification_delivery d SET state = CASE WHEN d."attemptId" IS NULL THEN 'cancelled' ELSE 'unknown' END,
 reason = 'notification_provider_upgrade' WHERE d.state='pending' AND EXISTS (
 SELECT 1 FROM notification_channel_upgrade_archive a WHERE a.kind='application' AND a.id=d."installationId"
 AND a."tenantId"=d."tenantId" AND d."createdAt" <= a."createdAt"
);
UPDATE notification_outbox SET state='blocked', "leaseId"=NULL, "leaseUntil"=NULL, "lastError"='notification_provider_upgrade'
WHERE state='pending' AND payload->>'type'='action.decision.submit' AND NOT (payload ? 'channel');
