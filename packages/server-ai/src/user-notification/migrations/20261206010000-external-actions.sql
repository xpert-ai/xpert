ALTER TABLE plugin_application_installation ADD COLUMN IF NOT EXISTS notifications jsonb;
CREATE TABLE IF NOT EXISTS action_notification_delivery (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "tenantId" uuid NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now(),
 "notificationId" uuid NOT NULL, "organizationId" uuid NOT NULL, "userId" uuid NOT NULL, "installationId" uuid NOT NULL,
 channel varchar NOT NULL, "settingsRevision" int NOT NULL, state varchar NOT NULL,
 "attemptId" uuid, "attemptedAt" timestamptz, "targetDigest" varchar, "integrationId" uuid,
 "providerMessageId" varchar, "chatDigest" varchar, decision jsonb, "decisionVersion" varchar, reason varchar
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_action_notification_channel ON action_notification_delivery ("notificationId", channel);
CREATE INDEX IF NOT EXISTS ix_action_notification_receipt ON action_notification_delivery ("tenantId", "organizationId", "integrationId", "providerMessageId");
