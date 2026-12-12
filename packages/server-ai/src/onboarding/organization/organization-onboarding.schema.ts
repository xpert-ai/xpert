import { z } from 'zod/v3'
import { bosiCapabilitySchema } from '../../assistant-binding/bosi/bosi-bootstrap.schema'

export const onboardingApplicationSchema = z
    .object({
        pluginName: z.string().trim().min(1).max(214),
        appName: z.string().trim().min(1).max(128)
    })
    .strict()
    .transform((value) => ({ pluginName: value.pluginName, appName: value.appName }))
const status = z.enum(['not_started', 'in_progress', 'completed'])
const organizationProgressObject = z
    .object({
        status,
        revision: z.number().int().nonnegative(),
        selectedApplications: z.array(onboardingApplicationSchema).max(100),
        currentApplication: onboardingApplicationSchema.nullable()
    })
    .strict()
export const organizationOnboardingProgressSchema = organizationProgressObject.transform((value) => ({
    status: value.status,
    revision: value.revision,
    selectedApplications: value.selectedApplications,
    currentApplication: value.currentApplication
}))
export const saveOrganizationOnboardingSchema = organizationProgressObject
    .omit({ status: true })
    .superRefine((value, context) => {
        const identities = value.selectedApplications.map((app) => JSON.stringify([app.pluginName, app.appName]))
        if (new Set(identities).size !== identities.length)
            context.addIssue({ code: 'custom', message: 'Duplicate application identities' })
    })
    .transform((value) => ({
        revision: value.revision,
        selectedApplications: value.selectedApplications,
        currentApplication: value.currentApplication
    }))
export const personalBosiProgressSchema = z
    .object({
        step: z.enum(['intro', 'services', 'capabilities']),
        capabilities: z
            .array(bosiCapabilitySchema)
            .max(32)
            .transform((keys) => [...new Set(keys)]),
        modelId: z.string().min(1).max(1000).nullable(),
        deferred: z.boolean()
    })
    .strict()
    .transform((value) => ({
        step: value.step,
        capabilities: value.capabilities,
        modelId: value.modelId,
        deferred: value.deferred
    }))
export const menuProgressSchema = z
    .object({
        status,
        currentStep: z.string().min(1).max(128).nullable(),
        deferred: z.boolean()
    })
    .strict()
    .transform((value) => ({ status: value.status, currentStep: value.currentStep, deferred: value.deferred }))
export const personalOnboardingProgressSchema = z
    .object({
        revision: z.number().int().nonnegative(),
        applicationsDeferred: z.boolean(),
        bosi: personalBosiProgressSchema,
        menu: menuProgressSchema
    })
    .strict()
    .transform((value) => ({
        revision: value.revision,
        applicationsDeferred: value.applicationsDeferred,
        bosi: value.bosi,
        menu: value.menu
    }))
export const savePersonalOnboardingSchema = z
    .discriminatedUnion('task', [
        z
            .object({
                task: z.literal('bosi'),
                revision: z.number().int().nonnegative(),
                progress: personalBosiProgressSchema
            })
            .strict(),
        z
            .object({ task: z.literal('menu'), revision: z.number().int().nonnegative(), progress: menuProgressSchema })
            .strict()
    ])
    .transform((value) =>
        value.task === 'bosi'
            ? { task: value.task, revision: value.revision, progress: value.progress }
            : { task: value.task, revision: value.revision, progress: value.progress }
    )
export const onboardingRevisionSchema = z.object({ revision: z.number().int().nonnegative() }).strict()
export const deferOnboardingSchema = z
    .object({
        task: z.enum(['applications', 'bosi', 'menu']),
        deferred: z.boolean().default(true)
    })
    .strict()

export function initialPersonalOnboarding() {
    return personalOnboardingProgressSchema.parse({
        revision: 0,
        applicationsDeferred: false,
        bosi: { step: 'intro', capabilities: [], modelId: null, deferred: false },
        menu: { status: 'not_started', currentStep: null, deferred: false }
    })
}
