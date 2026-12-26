import { HttpException, Inject, Injectable, Logger, forwardRef } from '@nestjs/common'
import { tool } from '@langchain/core/tools'
import { isGraphInterrupt } from '@langchain/langgraph'
import { TaskControlRejected } from '@xpert-ai/server-core'
import { z } from 'zod/v3'
import { t } from 'i18next'
import {
    agentPipelineTemplateReferenceSchema,
    agentPluginFilePathSchema,
    agentPluginPublicationInputSchema,
    agentPluginAuthoringIssueSchema,
    projectPipelineCatalogConfigureSchema,
    type TAgentMiddlewareMeta
} from '@xpert-ai/contracts'
import {
    AgentMiddlewareStrategy,
    type AgentMiddleware,
    type IAgentMiddlewareContext,
    type IAgentMiddlewareStrategy
} from '@xpert-ai/plugin-sdk'
import { AgentPluginPublicationService } from '../../../agent-plugin/publication/publication.service'
import {
    PipelinePublicationWorkarea,
    type PipelineAuthoringScope
} from '../../../agent-plugin/publication/publication-workarea.service'
import { AgentPipelineTemplateResources } from '../../../agent-plugin/pipeline-templates/template-resources.service'
import { AgentPipelineTemplateValidation } from '../../../agent-plugin/pipeline-templates/template-validation.service'
import { ProjectPipelineCatalogService } from '../../pipeline/configuration/pipeline-catalog.service'
import { PROJECT_TASKS_ICON } from '../project-tasks/constants'

export const PIPELINE_AUTHORING = 'pipeline-authoring'
export const PIPELINE_AUTHORING_TOOLS = [
    'project_pipeline_catalog',
    'project_pipeline_capabilities',
    'project_pipeline_validate',
    'project_pipeline_publish',
    'project_pipeline_publication',
    'project_pipeline_configure'
] as const
const options = z.object({}).strict()
const summary = {
    changeSummary: z.string().min(1).max(240).describe('Brief operation summary in the user’s language.')
}

/** Adds planning tools only. The Agent chooses calls; domain services enforce authority and durability. */
@Injectable()
@AgentMiddlewareStrategy(PIPELINE_AUTHORING)
export class PipelineAuthoringMiddleware implements IAgentMiddlewareStrategy<z.output<typeof options>> {
    readonly meta: TAgentMiddlewareMeta = {
        name: PIPELINE_AUTHORING,
        features: ['project.pipeline.authoring'],
        featureLabels: { 'project.pipeline.authoring': { en_US: 'Pipeline authoring', zh_Hans: '流水线编写' } },
        label: { en_US: 'Pipeline authoring', zh_Hans: '流水线编写' },
        description: {
            en_US: 'Discover, validate and publish workarea declarations, then configure project pipelines. Use Project Tasks for starting and reading runs.',
            zh_Hans: '发现能力、校验和发布 workarea 声明，并配置项目流水线。通过项目任务能力启动和查询运行。'
        },
        icon: PROJECT_TASKS_ICON,
        configSchema: { type: 'object', properties: {}, additionalProperties: false }
    }
    private readonly logger = new Logger(PipelineAuthoringMiddleware.name)
    constructor(
        @Inject(forwardRef(() => AgentPluginPublicationService))
        private readonly publications: AgentPluginPublicationService,
        @Inject(forwardRef(() => PipelinePublicationWorkarea)) private readonly workarea: PipelinePublicationWorkarea,
        @Inject(forwardRef(() => AgentPipelineTemplateResources))
        private readonly resources: AgentPipelineTemplateResources,
        @Inject(forwardRef(() => AgentPipelineTemplateValidation))
        private readonly validation: AgentPipelineTemplateValidation,
        @Inject(forwardRef(() => ProjectPipelineCatalogService)) private readonly catalog: ProjectPipelineCatalogService
    ) {}
    getToolNames() {
        return [...PIPELINE_AUTHORING_TOOLS]
    }

    createMiddleware(configuration: z.output<typeof options>, context: IAgentMiddlewareContext): AgentMiddleware {
        options.parse(configuration ?? {})
        const scope: PipelineAuthoringScope = {
            xpertId: context.xpertId,
            context: {
                projectId: context.projectId,
                actor: {
                    tenantId: context.tenantId,
                    organizationId: context.organizationId,
                    userId: context.userId
                }
            }
        }
        const invoke = async (
            write: boolean,
            action: (project: Awaited<ReturnType<PipelinePublicationWorkarea['authorize']>>) => Promise<unknown>
        ) => {
            let authorized = false
            try {
                const project = await this.workarea.authorize(scope)
                authorized = true
                return await action(project)
            } catch (error) {
                if (
                    isGraphInterrupt(error) ||
                    error instanceof TaskControlRejected ||
                    (error instanceof Error && ['AbortError', 'ExecutionCancelledError'].includes(error.name))
                )
                    throw error
                this.logger.warn(error)
                const response = error instanceof HttpException ? error.getResponse() : undefined
                const diagnostic = z
                    .object({
                        code: z.string(),
                        outcome: z.enum(['not_applied', 'not_confirmed']).optional(),
                        message: z.string().optional(),
                        issues: z.array(agentPluginAuthoringIssueSchema).optional()
                    })
                    .safeParse(response)
                const publicMessage = z.object({ message: z.string() }).safeParse(response)
                const issues =
                    error instanceof z.ZodError
                        ? error.issues.map(({ code, path, message }) => ({
                              code: code === 'custom' && /^[A-Z_]+$/.test(message) ? message : code,
                              path,
                              message
                          }))
                        : undefined
                return {
                    success: false,
                    outcome:
                        !authorized || !write
                            ? 'not_applied'
                            : diagnostic.success
                              ? (diagnostic.data.outcome ?? 'not_confirmed')
                              : 'not_confirmed',
                    code: diagnostic.success
                        ? diagnostic.data.code
                        : error instanceof HttpException
                          ? `HTTP_${error.getStatus()}`
                          : issues
                            ? 'PIPELINE_DECLARATION_INVALID'
                            : 'PIPELINE_AUTHORING_UNAVAILABLE',
                    ...(diagnostic.success && diagnostic.data.issues
                        ? { issues: diagnostic.data.issues }
                        : issues
                          ? { issues }
                          : {}),
                    message:
                        (publicMessage.success ? publicMessage.data.message : undefined) ??
                        t('server-ai:Error.PipelineAuthoringFailed', {
                            defaultValue:
                                'The operation could not complete. Correct the reported fields or inspect the existing request receipt before retrying.'
                        })
                }
            }
        }
        const tools = [
            tool(
                ({ reference, path }) =>
                    invoke(false, async (project) => {
                        if (!reference) return { ...(await this.catalog.list(scope.context, { protocol: 3 })), project }
                        const resolved = await this.resources.resolve(reference)
                        if (path) {
                            const content = await this.resources.read(reference, path)
                            if (Buffer.byteLength(content) > 64000)
                                return { code: 'PIPELINE_RESOURCE_READ_LIMIT', path }
                            return { reference, path, content }
                        }
                        return {
                            reference,
                            packageName: resolved.packageName,
                            ...resolved.template,
                            files: ['plugin.json', ...resolved.template.files]
                        }
                    }),
                {
                    name: 'project_pipeline_catalog',
                    schema: z
                        .object({
                            ...summary,
                            reference: agentPipelineTemplateReferenceSchema.optional(),
                            path: agentPluginFilePathSchema.optional()
                        })
                        .strict(),
                    description:
                        'List installed templates and configuration forms, plus the authorized current Project identity and type in project. Use its exact applicationKey/projectTypeKey when authoring for this Project. Catalog items are available templates, not saved Project bindings. Copy contributionKey from the selected item, not a package name or component key. Inspect an exact published reference and read its declared files by path. Copy and edit ordinary workarea files to author a custom package; use its own package identity and explicit version.'
                }
            ),
            tool(
                ({ schema }) =>
                    invoke(false, async (project) => {
                        const capabilities = await this.validation.capabilities(scope.context, schema)
                        const catalog = await this.catalog.list(scope.context, { protocol: 3 })
                        return {
                            ...capabilities,
                            project,
                            templates: catalog.items.map(({ configuration, assistants }) => ({
                                templateRef: configuration.binding.templateRef,
                                assistants
                            })),
                            runtimeBindings: catalog.runtimeBindings
                        }
                    }),
                {
                    name: 'project_pipeline_capabilities',
                    schema: z
                        .object({ ...summary, schema: z.enum(['template', 'pipeline', 'form']).optional() })
                        .strict(),
                    description:
                        'Discover installed adapter contracts, node types and real Assistant/runtime choices. Request one schema when needed. Declared adapter refs alone do not imply execution readiness. Never invent capability refs or register handlers in a file package.'
                }
            ),
            tool(({ directory }) => invoke(false, () => this.publications.validate(scope, directory)), {
                name: 'project_pipeline_validate',
                schema: z.object({ ...summary, directory: agentPluginFilePathSchema }).strict(),
                description:
                    'Optionally validate a complete Agent Plugin package directory relative to the current workarea. Returns a digest, component diagnostics and pipeline preview. Does not publish or start anything. Publication always validates its own snapshot.'
            }),
            tool(({ changeSummary, ...input }) => invoke(true, () => this.publications.publish(scope, input)), {
                name: 'project_pipeline_publish',
                schema: agentPluginPublicationInputSchema.extend(summary).strict(),
                description:
                    'Publish a complete workarea package with plugin.json and all referenced resources. Requires resource administration. Snapshot, validate and persist one immutable version with a durable request receipt. Use a fresh random UUID for every distinct publication request; do not reuse example UUIDs or project/Assistant IDs. Keep that UUID for retries and receipt queries. Use expectedDigest to pin inspected content. Same request and content reuse the receipt; changed content conflicts. Publication is separate from project binding and start.'
            }),
            tool(({ requestId }) => invoke(false, () => this.publications.status(scope, requestId)), {
                name: 'project_pipeline_publication',
                schema: z.object({ ...summary, requestId: z.string().uuid() }).strict(),
                description:
                    'Inspect the original publication request after a lost response or interruption. A pending result is not confirmation of publication. Resume only with the same request and content, or correct a definitive preflight error.'
            }),
            tool(
                ({ changeSummary, reference, ...input }) =>
                    invoke(true, () =>
                        this.catalog.configure(
                            scope.context,
                            {
                                requestId: input.requestId,
                                contributionKey: input.contributionKey,
                                templateRef: input.templateRef,
                                appointmentIds: input.appointmentIds,
                                parameters: input.parameters,
                                ...(input.runtimes ? { runtimes: input.runtimes } : {}),
                                ...(input.nativeModelBudget ? { nativeModelBudget: input.nativeModelBudget } : {})
                            },
                            false,
                            reference
                        )
                    ),
                {
                    name: 'project_pipeline_configure',
                    schema: projectPipelineCatalogConfigureSchema
                        .extend({
                            ...summary,
                            contributionKey: projectPipelineCatalogConfigureSchema.shape.contributionKey.describe(
                                'Copy items[].contributionKey exactly from the matching catalog entry. A package name, component key and resource bindingId are different identities.'
                            ),
                            templateRef: projectPipelineCatalogConfigureSchema.shape.templateRef.describe(
                                'Copy configuration.binding.templateRef or form.templateRef exactly from the selected catalog item; this uses the declared template version, not the package content hash.'
                            ),
                            appointmentIds: projectPipelineCatalogConfigureSchema.shape.appointmentIds.describe(
                                'Map each form.assistantSlots key to the appointmentId explicitly chosen by the administrator from this template’s assistants with the matching roleKey. Use {} when assistantSlots is empty.'
                            ),
                            parameters: projectPipelineCatalogConfigureSchema.shape.parameters.describe(
                                'Supply exactly the form.parameters keys. Use {} when no parameters are declared.'
                            ),
                            reference: agentPipelineTemplateReferenceSchema
                                .optional()
                                .describe(
                                    'Exact immutable resource object from publication receipt or configuration.binding.parameters.pipelineTemplate; separate from the templateRef string.'
                                )
                        })
                        .strict(),
                    description:
                        'Configure a project from a catalog template and its declared form. Pass the exact published resource reference to select an older or newly published file template. Bind real authorized Assistant/runtime choices, parameters and budget. Returns the current Project bindingId/revision/definitionDigest; does not start work. Only this successful configuration receipt supplies the bindingId for project_start_pipeline. A publication reference.bindingId selects a resource version and cannot start a Project pipeline.'
                }
            )
        ]
        for (const entry of tools) entry.verboseParsingErrors = true
        return { name: PIPELINE_AUTHORING, tools }
    }
}
