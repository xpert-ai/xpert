import { z } from 'zod'
import type { SchemaFormField, SchemaFormValues } from '@xpert-ai/shadcn-ui'
import { identity, label, model } from './model'

const condition = z.object({
    name: z.string(),
    source: z.string().optional(),
    value: z.unknown(),
    values: z.array(z.unknown()).optional(),
    not: z.boolean().optional(),
    exists: z.boolean().optional()
})
const ui = z.object({
    component: z.string().optional(),
    title: label,
    label,
    placeholder: label,
    description: label,
    help: label,
    span: z.number().optional(),
    cols: z.number().optional(),
    inputs: z.record(z.unknown()).optional(),
    styles: z.record(z.string()).optional(),
    multiple: z.boolean().optional(),
    selectUrl: z.string().optional(),
    enumLabels: z.record(label).optional(),
    variable: z.boolean().optional(),
    revealable: z.boolean().optional(),
    persist: z.boolean().optional(),
    visibleWhen: z.union([condition, z.array(condition)]).optional(),
    depends: z
        .array(
            z.union([
                z.string(),
                z.object({
                    name: z.string(),
                    alias: z.string().optional(),
                    source: z.string().optional()
                })
            ])
        )
        .optional()
})

const field: z.ZodType<SchemaFormField> = z.lazy(() =>
    z
        .object({
            type: z.union([z.string(), z.array(z.string())]).optional(),
            title: label,
            description: label,
            format: z.string().optional(),
            writeOnly: z.boolean().optional(),
            readOnly: z.boolean().optional(),
            minimum: z.number().optional(),
            maximum: z.number().optional(),
            multipleOf: z.number().optional(),
            minItems: z.number().optional(),
            maxItems: z.number().optional(),
            minLength: z.number().optional(),
            maxLength: z.number().optional(),
            default: z.unknown(),
            const: z.unknown(),
            enum: z.array(z.unknown()).optional(),
            required: z.array(z.string()).optional(),
            properties: z.record(field).optional(),
            items: field.optional(),
            anyOf: z.array(field).optional(),
            oneOf: z.array(field).optional(),
            'x-ui': ui.optional()
        })
        .transform((node) => {
            if (node['x-ui']?.component === 'ai-model-select') {
                return { ...node, isEmpty: (value: unknown) => !identity(model.safeParse(value).data) }
            }
            // Only expose leaves the settings graph accepts in a draft patch.
            if (!node.properties) return node
            const properties = Object.fromEntries(
                Object.entries(node.properties).filter(([, child]) => {
                    const widget = child['x-ui']
                    return (
                        !child.writeOnly &&
                        child.format !== 'password' &&
                        widget?.component !== 'password' &&
                        widget?.persist !== false
                    )
                })
            )
            return { ...node, properties }
        })
)

// A malformed provider must not prevent the other providers from opening.
export const schema = z.unknown().transform((raw) => (raw == null ? undefined : (field.safeParse(raw).data ?? null)))
export const items = z.array(z.object({ id: z.string(), name: z.string() }))
export const strings = z.array(z.string())
export function selectedSkillIds(definition: z.output<typeof schema>, values: SchemaFormValues) {
    const selected = new Set<string>()
    for (const [name, property] of Object.entries(definition?.properties ?? {})) {
        if (property['x-ui']?.component !== 'skills-select') continue
        for (const id of strings.safeParse(values[name] ?? property.default).data ?? []) selected.add(id)
    }
    return selected
}
