import { z } from 'zod/v3'
import {
    projectPipelineKeySchema as key,
    projectPipelineLocaleMapSchema,
    projectPipelineRefSchema as ref,
    type ProjectPipelineEntryAssistant,
    type ProjectPipelineLaunchAssistant
} from '@xpert-ai/contracts'

const entry = z.union([z.object({ primary: z.literal(true) }).strict(), z.object({ memberKey: key }).strict()])
const launchEntry = z.union([
    z.object({ primary: z.literal(true), viewKey: key.optional() }).strict(),
    z.object({ memberKey: key, viewKey: key.optional() }).strict()
])
const sop = ref.refine((value) => /@[1-9][0-9]*$/.test(value))
const directory = z
    .object({
        scenarios: z
            .array(
                z
                    .object({
                        sopKey: sop,
                        title: projectPipelineLocaleMapSchema(200),
                        launchAssistant: launchEntry.optional(),
                        targets: z
                            .array(z.object({ contributionKey: key, templateRef: ref }).strict())
                            .min(1)
                            .max(32)
                    })
                    .strict()
            )
            .min(1)
            .max(100),
        entrypoints: z
            .array(z.object({ assistant: entry, projectTypeKey: key, sopKeys: z.array(sop).min(1).max(100) }).strict())
            .min(1)
            .max(100)
    })
    .strict()
const members = z.array(z.object({ key }))
const configuration = z.object({
    assistantSuite: z.object({ roles: members.optional(), standaloneAssistants: members.optional() }).optional()
})
function assistant(item: z.output<typeof entry>): ProjectPipelineEntryAssistant {
    if ('primary' in item) return { primary: true }
    if ('memberKey' in item) return { memberKey: item.memberKey }
    throw new Error('Invalid projectPipelines assistant')
}
function launchAssistantValue(item: z.output<typeof launchEntry>): ProjectPipelineLaunchAssistant {
    const ref = assistant(item)
    return 'viewKey' in item && item.viewKey ? { ...ref, viewKey: item.viewKey } : ref
}
function identity(item: z.output<typeof entry>) {
    const ref = assistant(item)
    return 'primary' in ref ? 'primary' : 'role:' + ref.memberKey
}

/** Validate portable metadata before consulting any installation-specific identity. */
export function projectDirectory(value: unknown, config: unknown, types: string[]) {
    const suite = configuration.parse(config ?? {}).assistantSuite
    const keys = [...(suite?.roles ?? []), ...(suite?.standaloneAssistants ?? [])].map((item) => item.key)
    const result = directory
        .superRefine(({ scenarios, entrypoints }, ctx) => {
            const issue = (path: (string | number)[]) =>
                ctx.addIssue({
                    code: 'custom',
                    path: ['projectPipelines', ...path],
                    message: 'Invalid or duplicate project setup reference'
                })
            const valid = (item: z.output<typeof launchEntry>) =>
                'primary' in item || ('memberKey' in item && keys.filter((key) => key === item.memberKey).length === 1)
            const names = new Set<string>()
            for (const [i, item] of scenarios.entries()) {
                if (names.has(item.sopKey)) issue(['scenarios', i, 'sopKey'])
                names.add(item.sopKey)
                if (
                    new Set(item.targets.map((t) => t.contributionKey + '@' + t.templateRef)).size !==
                    item.targets.length
                )
                    issue(['scenarios', i, 'targets'])
                if (item.launchAssistant && !valid(item.launchAssistant)) issue(['scenarios', i, 'launchAssistant'])
                if (!entrypoints.some((e) => e.sopKeys.includes(item.sopKey))) issue(['scenarios', i])
            }
            const seen = new Set<string>()
            for (const [i, row] of entrypoints.entries()) {
                const id = identity(row.assistant) + '/' + row.projectTypeKey
                if (
                    !types.includes(row.projectTypeKey) ||
                    !valid(row.assistant) ||
                    seen.has(id) ||
                    new Set(row.sopKeys).size !== row.sopKeys.length
                )
                    issue(['entrypoints', i])
                seen.add(id)
                for (const key of row.sopKeys) {
                    const launcher = scenarios.find((s) => s.sopKey === key)?.launchAssistant
                    if (
                        !names.has(key) ||
                        (launcher &&
                            !entrypoints.some(
                                (e) =>
                                    e.projectTypeKey === row.projectTypeKey &&
                                    identity(e.assistant) === identity(launcher) &&
                                    e.sopKeys.includes(key)
                            ))
                    )
                        issue(['entrypoints', i, 'sopKeys'])
                }
            }
        })
        .parse(value)
    return {
        scenarios: result.scenarios.map(({ sopKey, title, targets, launchAssistant }) => ({
            sopKey,
            title: { ...title, en_US: title.en_US },
            targets: targets.map(({ contributionKey, templateRef }) => ({ contributionKey, templateRef })),
            ...(launchAssistant ? { launchAssistant: launchAssistantValue(launchAssistant) } : {})
        })),
        entrypoints: result.entrypoints.map(({ assistant: entry, projectTypeKey, sopKeys }) => ({
            assistant: assistant(entry),
            projectTypeKey,
            sopKeys
        }))
    }
}
