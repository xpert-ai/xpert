import { z } from 'zod/v3'

/** Stable plugin channel identifier. in_app is reserved for the host. */
export const notificationChannelSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_.-]{0,63}$/)
  .refine((v) => !['in_app', 'constructor', 'prototype'].includes(v))
export type NotificationChannel = string
export const applicationNotificationDeclarationSchema = z
  .object({
    channels: z
      .array(notificationChannelSchema)
      .min(1)
      .max(32)
      .refine((v) => new Set(v).size === v.length)
  })
  .strict()
export type ApplicationNotificationDeclaration = z.infer<typeof applicationNotificationDeclarationSchema>

/** Transport configuration holds references and choices, never credentials or recipient addresses. */
export const notificationConfigurationSchema = z
  .record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/), z.string().max(2048))
  .refine((value) => Object.keys(value).length <= 32)
export type NotificationConfiguration = { [key: string]: string }
export interface NotificationChannelSettings {
  enabled: boolean
  configVersion: number
  config: NotificationConfiguration
}
export const notificationChannelSettingsSchema = z
  .object({
    enabled: z.boolean(),
    configVersion: z.number().int().positive(),
    config: notificationConfigurationSchema
  })
  .strict()
export interface ApplicationNotificationSettings {
  schemaVersion: 2
  revision: number
  channels: { [channel: string]: NotificationChannelSettings }
}
export const applicationNotificationSettingsSchema = z
  .object({
    schemaVersion: z.literal(2),
    revision: z.number().int().nonnegative(),
    channels: z.record(notificationChannelSchema, notificationChannelSettingsSchema)
  })
  .strict()
  .transform(
    (value): ApplicationNotificationSettings => ({
      schemaVersion: 2,
      revision: value.revision,
      channels: Object.fromEntries(
        Object.entries(value.channels).map(([key, entry]) => [
          key,
          {
            enabled: entry.enabled,
            configVersion: entry.configVersion,
            config: entry.config
          }
        ])
      )
    })
  )
export type NotificationLabel = { en_US: string; zh_Hans: string }
/** Portable, data-only schema; complex integration setup stays in the integration plugin. */
export interface NotificationConfigurationField {
  key: string
  label: NotificationLabel
  options: Array<{ value: string; label: NotificationLabel }>
}
export interface NotificationChannelForm {
  channel: string
  label: NotificationLabel
  available: boolean
  configVersion: number
  defaults: NotificationConfiguration
  fields: NotificationConfigurationField[]
}
export interface ApplicationNotificationForm {
  settings: ApplicationNotificationSettings
  channels: NotificationChannelForm[]
}

/** Compare semantic configuration, independent of labels, ordering and omitted defaults. */
export function notificationSettingsValue(settings: ApplicationNotificationSettings, forms: NotificationChannelForm[]) {
  return forms.map((form) => {
    const entry = settings.channels[form.channel]
    const config = { ...form.defaults, ...entry?.config }
    return [
      form.channel,
      !!entry?.enabled,
      ...Object.keys(config)
        .sort()
        .map((key) => [key, config[key]])
    ]
  })
}
