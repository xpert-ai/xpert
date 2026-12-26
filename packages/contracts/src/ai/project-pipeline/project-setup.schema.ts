// Keep Zod's strict declaration pass independent of the legacy Agent graph type imports.
import { z } from 'zod/v3'
import { projectPipelineCatalogConfigureSchema, projectPipelineConfigurationFormSchema } from './configuration-form'
import {
  projectPipelineLocaleMapSchema,
  projectPipelineKeySchema as key,
  projectPipelineRefSchema as ref
} from './primitives.schema'

const id = z.string().uuid().toLowerCase()
const text = z.string().trim().min(1).max(255)
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const projectType = z.object({ applicationKey: text, projectTypeKey: key }).strict()
const sopKey = ref.refine((value) => /@[1-9][0-9]*$/.test(value))
const target = z.object({ contributionKey: key, templateRef: ref }).strict()
const choice = target.extend({ sopKey })
const appointmentIds = z.record(key, id)
const settings = projectPipelineCatalogConfigureSchema.pick({
  parameters: true,
  runtimes: true,
  nativeModelBudget: true
})
const assistant = z.object({ xpertId: id, title: text }).strict()
const label = projectPipelineLocaleMapSchema(200)
const scenario = z
  .object({
    sopKey,
    title: label,
    launchAssistant: z
      .union([
        z.object({ primary: z.literal(true), viewKey: key.optional() }).strict(),
        z.object({ memberKey: key, viewKey: key.optional() }).strict()
      ])
      .optional(),
    targets: z.array(target).max(32)
  })
  .strict()
const issue = z
  .object({ code: key, slot: key.optional(), sopKey: sopKey.optional(), target: target.optional() })
  .strict()

export const projectSetupPreviewInputSchema = z
  .object({
    projectType,
    entryXpertId: id.optional(),
    choice: choice.optional(),
    appointmentIds: appointmentIds.optional()
  })
  .strict()
export const projectSetupNewPreviewInputSchema = projectSetupPreviewInputSchema.extend({
  requestId: id,
  entryXpertId: id,
  name: z.string().trim().max(255).optional(),
  initialSettings: settings.optional()
})
const confirm = z.object({ projectType, entryXpertId: id, choice, appointmentIds, previewDigest: digest }).strict()
export const projectSetupCreateInputSchema = confirm.extend({
  requestId: id,
  name: text,
  initialSettings: settings
})
export const projectSetupApplyInputSchema = confirm.extend({
  confirmInstallationLink: z.boolean()
})
export const projectSetupPreviewSchema = z
  .object({
    projectId: id,
    entries: z.array(assistant),
    installationLabel: text.optional(),
    launchAssistant: assistant.optional(),
    requiresInstallationLink: z.boolean(),
    scenarios: z.array(scenario).max(100),
    slots: z
      .array(
        z
          .object({
            slot: key,
            roleKey: key,
            label,
            candidates: z.array(assistant.extend({ appointmentId: id, alreadyLinked: z.boolean() }))
          })
          .strict()
      )
      .max(100),
    appointmentIds,
    existing: z.array(assistant),
    additions: z.array(assistant),
    issues: z.array(issue),
    initialPipeline: z
      .object({
        form: projectPipelineConfigurationFormSchema,
        settings,
        expectedBindingId: id,
        expectedConfigurationDigest: digest.optional()
      })
      .strict()
      .optional(),
    previewDigest: digest.optional()
  })
  .strict()
export const projectSetupResultSchema = z
  .object({ projectId: id, addedCount: z.number().int().nonnegative(), installationLinked: z.boolean() })
  .strict()
export const projectSetupCreateResultSchema = projectSetupResultSchema.extend({
  initializationPending: z.boolean(),
  pipeline: z.discriminatedUnion('status', [
    z
      .object({
        status: z.literal('configured'),
        bindingId: id,
        revision: z.number().int().nonnegative(),
        definitionDigest: digest
      })
      .strict(),
    z.object({ status: z.literal('not_attempted'), issue }).strict(),
    z.object({ status: z.literal('rejected'), issue }).strict(),
    z.object({ status: z.literal('unknown'), issue }).strict()
  ])
})
