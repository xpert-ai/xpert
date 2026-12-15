import { t } from 'i18next'
import { isNode, LineCounter, parseDocument } from 'yaml'
import { z } from 'zod/v3'
import type {
    AgentPluginAuthoringIssue,
    ProjectPipelineConfiguration,
    ProjectPipelineConfigurationCheck,
    ProjectPipelineExtensionDescriptor
} from '@xpert-ai/contracts'

export class PipelineTemplateParseError extends Error {
    constructor(readonly issues: AgentPluginAuthoringIssue[]) {
        super('PIPELINE_TEMPLATE_INVALID')
    }
}

/** Report declaration locations and contract metadata, never source excerpts or runtime file paths. */
export function parseTemplateDocument<T extends z.ZodTypeAny>(file: string, source: string, schema: T) {
    const lines = new LineCounter()
    const document = parseDocument(source, { lineCounter: lines, prettyErrors: false })
    const issue = (code: string, fields: Array<string | number>, reason: string): AgentPluginAuthoringIssue => {
        let offset = 0
        for (let length = fields.length; length >= 0; length--) {
            const node: unknown = document.getIn(fields.slice(0, length), true)
            if (isNode(node) && node.range) {
                offset = node.range[0]
                break
            }
        }
        const { line, col } = lines.linePos(offset)
        return {
            code,
            path: [file, ...fields],
            message: t('server-ai:Error.PipelineDeclarationLocation', {
                defaultValue: '{{file}}:{{line}}:{{column}} at {{field}}: {{reason}}',
                file,
                line,
                column: col,
                field: fields.join('.') || '$',
                reason
            })
        }
    }
    if (document.errors.length) {
        throw new PipelineTemplateParseError(
            document.errors.map((error) => {
                const { line, col } = lines.linePos(error.pos[0])
                return {
                    code: `YAML_${error.code}`,
                    path: [file],
                    message: t('server-ai:Error.PipelineDeclarationSyntax', {
                        defaultValue:
                            '{{file}}:{{line}}:{{column}}: YAML/JSON syntax error {{code}}. Check indentation, delimiters and duplicate keys; quote strings containing ": ".',
                        file,
                        line,
                        column: col,
                        code: error.code
                    })
                }
            })
        )
    }
    const check = <V>(parse: () => V): V => {
        try {
            return parse()
        } catch (error) {
            if (error instanceof z.ZodError) {
                throw new PipelineTemplateParseError(
                    error.issues.map((error) => {
                        const code =
                            error.code === 'custom' && /^[A-Z][A-Z0-9_]+$/.test(error.message)
                                ? error.message
                                : error.code
                        const reason =
                            error.code === 'invalid_type'
                                ? t('server-ai:Error.PipelineDeclarationType', {
                                      defaultValue: 'Expected {{expected}}; received {{received}}.',
                                      expected: error.expected,
                                      received: error.received
                                  })
                                : t('server-ai:Error.PipelineDeclarationConstraint', {
                                      defaultValue:
                                          'Declaration constraint {{code}} is not satisfied. Inspect the corresponding template, pipeline or form schema.',
                                      code
                                  })
                        return issue(code, error.path, reason)
                    })
                )
            }
            if (error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message)) {
                throw new PipelineTemplateParseError([
                    issue(
                        error.message,
                        [],
                        t('server-ai:Error.PipelineDeclarationConstraint', {
                            defaultValue:
                                'Declaration constraint {{code}} is not satisfied. Inspect the corresponding template, pipeline or form schema.',
                            code: error.message
                        })
                    )
                ])
            }
            throw error
        }
    }
    const value: z.output<T> = check(() => schema.parse(document.toJS()))
    return { value, issue, check }
}

/** Explain existing checker results without adding a second validation or routing policy. */
export function describePipelineIssue(
    issue: ProjectPipelineConfigurationCheck['issues'][number],
    file: string,
    configuration: ProjectPipelineConfiguration,
    descriptors: readonly ProjectPipelineExtensionDescriptor[]
): AgentPluginAuthoringIssue {
    const { template } = configuration
    const index = issue.path[2]
    const node =
        template.executionAuthority === 'platform' &&
        issue.path[0] === 'template' &&
        issue.path[1] === 'nodes' &&
        typeof index === 'number'
            ? template.nodes[index]
            : undefined
    const port = issue.path[4]
    let reason = issue.code
    let ref = issue.ref
    if (template.executionAuthority === 'platform' && node?.kind === 'work' && typeof port === 'string') {
        const operation = descriptors.find((item) => item.kind === 'operation' && item.ref === node.operationRef)
        if (operation?.kind === 'operation') {
            ref ??= operation.ref
            const expected = operation.inputs[port]
            if (expected && issue.path[3] === 'inputBindings') {
                const input = node.inputBindings?.[port]
                const subject = descriptors.find(
                    (item) => item.kind === 'subject' && item.ref === template.subjectResolverRef
                )
                const output = (nodeKey: string, port: string) =>
                    `${nodeKey}.${port} (${template.nodes.find((item) => item.key === nodeKey)?.outputPorts?.[port] ?? 'unresolved'})`
                const actual = !input
                    ? 'missing'
                    : input.from === 'subject'
                      ? `subject (${subject?.kind === 'subject' ? subject.outputSchemaRef : 'unresolved'})`
                      : input.from === 'node_output'
                        ? output(input.nodeKey, input.port)
                        : input.from === 'collection'
                          ? `collection [${input.items.map((item) => output(item.nodeKey, item.port)).join(', ')}]`
                          : `parameter ${input.key}`
                reason = t('server-ai:Error.PipelineOperationInput', {
                    defaultValue:
                        'Node "{{node}}", operation {{operation}}, input "{{port}}": expected {{cardinality}} {{expected}}; actual {{actual}}. Required inputs: {{required}}. Keep required inputs and bind sources with matching schemas; inspect project_pipeline_capabilities.',
                    node: node.key,
                    operation: operation.ref,
                    port,
                    cardinality: expected.cardinality,
                    expected: expected.schemaRef,
                    actual,
                    required: Object.keys(operation.inputs).join(', ')
                })
            } else if (issue.code === 'OPERATION_INPUT_UNKNOWN') {
                reason = t('server-ai:Error.PipelineOperationUnknownInput', {
                    defaultValue:
                        'Node "{{node}}", operation {{operation}} does not declare input "{{port}}". Declared inputs: {{inputs}}.',
                    node: node.key,
                    operation: operation.ref,
                    port,
                    inputs: Object.keys(operation.inputs).join(', ')
                })
            } else if (issue.code === 'OUTPUT_SCHEMA_MISMATCH') {
                reason = t('server-ai:Error.PipelineOperationOutput', {
                    defaultValue:
                        'Node "{{node}}", operation {{operation}}, output "{{port}}": expected {{expected}}; actual {{actual}}.',
                    node: node.key,
                    operation: operation.ref,
                    port,
                    expected: operation.outputs[port] ?? 'not declared',
                    actual: node.outputPorts?.[port] ?? 'missing'
                })
            }
        }
    }
    return {
        ...issue,
        path: [file, ...issue.path],
        ...(ref ? { ref } : {}),
        message: t('server-ai:Error.PipelineConfigurationLocation', {
            defaultValue: '{{file}} at {{field}}: {{reason}}',
            file,
            field: issue.path.join('.') || '$',
            reason
        })
    }
}
