import { applyOrchestration } from './orchestration/operations'
import { BadRequestException, Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import {
    genXpertMiddlewareKey,
    getEnabledTools,
    isMiddlewareToolEnabled,
    letterStartSUID,
    SKILLS_MIDDLEWARE_NAME,
    type JsonSchemaObjectType,
    type TXpertTeamDraft,
    type IWFNTrigger,
    WorkflowNodeTypeEnum
} from '@xpert-ai/contracts'
import { WorkflowTriggerRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import Ajv from 'ajv'
import { isEqual } from 'lodash'
import { z } from 'zod'
import { XpertAgentService } from '../../xpert-agent/xpert-agent.service'
import { ListWorkspaceSkillsQuery } from '../../xpert-agent/queries/index'
import { XpertService } from '../xpert.service'
import { connectionTrigger, triggerConfig, patchConnectionGraph } from '../shared/index'
import { XpertTriggerConnectionService } from '../trigger-connection/index'
import {
    attachExternalExpert,
    delegationAgents,
    detachExternalExpert,
    updateSubAgent
} from './settings-delegation.utils'
import { assignedMiddlewares, removeMiddleware, saveMiddleware, withMiddlewareOrder } from './settings-middleware.utils'
import { type GraphChange, fields } from './settings.schema'
import { simpleDelegation } from './orchestration/agent-operations'
import { publicAgentAvatar, publicIcon, publicModel } from './projection'

export type AssistantSettingsErrorPath = Array<string | number>

/** A safe, user-facing validation failure for the assistant settings view. */
export class AssistantSettingsInvalidException extends BadRequestException {
    constructor(
        readonly settingsPath?: AssistantSettingsErrorPath,
        readonly settingsReason?: string
    ) {
        super(t('server-ai:AssistantSettingsInvalid'))
    }
}

export function invalid(path?: AssistantSettingsErrorPath, reason?: string): never {
    throw new AssistantSettingsInvalidException(path, reason)
}

type Field = {
    properties?: { [key: string]: Field }
    items?: Field | Field[]
    format?: string
    writeOnly?: boolean
    'x-ui'?: { component?: string }
}
const fieldSchema: z.ZodType<Field> = z.lazy(() =>
    z.object({
        properties: z.record(fieldSchema).optional(),
        items: z.union([fieldSchema, z.array(fieldSchema)]).optional(),
        format: z.string().optional(),
        writeOnly: z.boolean().optional(),
        'x-ui': z.object({ component: z.string().optional() }).optional()
    })
)

function selectFields(schema: Field, stored: unknown): z.output<typeof fields> {
    const values = fields.parse(stored ?? {})
    const safe: z.output<typeof fields> = {}
    for (const [key, field] of Object.entries(schema.properties ?? {})) {
        const value = values[key]
        if (
            value === undefined ||
            field.writeOnly ||
            field.format === 'password' ||
            field['x-ui']?.component === 'password'
        )
            continue
        const item = field.items
        if (field.properties && value) safe[key] = selectFields(field, value)
        else if (item && !Array.isArray(item) && item.properties && Array.isArray(value)) {
            safe[key] = value.map((entry) => selectFields(item, entry))
        } else safe[key] = value
    }
    return safe
}

export function visibleOptions(schema: JsonSchemaObjectType | undefined, stored: unknown) {
    return selectFields(fieldSchema.parse(schema ?? {}), stored)
}

// A form can only replace visible leaves. Retired fields and secret values stay server-side.
function mergeNestedOptions(
    field: Field,
    stored: unknown,
    patch: unknown,
    errorPath?: AssistantSettingsErrorPath
): z.output<typeof fields> {
    const before = fields.parse(stored ?? {})
    const visible = selectFields(field, before)
    const after = fields.parse(patch)
    const updated = { ...before }
    for (const [key, value] of Object.entries(after)) {
        if (isEqual(visible[key], value)) continue
        const nested = field.properties?.[key]
        if (nested?.properties && value !== null) {
            updated[key] = mergeNestedOptions(nested, before[key], value, errorPath)
        } else {
            // Array indexes cannot identify which hidden credentials belong to a reordered item.
            if (!isEqual(visible[key], before[key])) invalid(errorPath)
            updated[key] = value
        }
    }
    return updated
}

export function mergeOptions(
    schema: JsonSchemaObjectType | undefined,
    stored: unknown,
    patch: z.output<typeof fields>,
    errorPath?: AssistantSettingsErrorPath
) {
    const field = fieldSchema.parse(schema ?? {})
    if (!isEqual(selectFields(field, patch), patch)) invalid(errorPath)
    const updated = mergeNestedOptions(field, stored, patch, errorPath)
    if (
        schema &&
        !new Ajv({ strict: false, validateSchema: false, formats: { password: true } }).compile(schema)(updated)
    )
        invalid(errorPath)
    return updated
}

@Injectable()
export class SettingsGraphService {
    constructor(
        private readonly agents: XpertAgentService,
        private readonly xperts: XpertService,
        private readonly registry: WorkflowTriggerRegistry,
        private readonly connections: XpertTriggerConnectionService,
        private readonly queries: QueryBus
    ) {}

    providers() {
        return this.agents.getMiddlewareStrategies().map(({ meta }) => ({
            name: meta.name,
            label: meta.label,
            description: meta.description,
            schema: meta.configSchema,
            skills: meta.name === SKILLS_MIDDLEWARE_NAME
        }))
    }

    private triggers() {
        return this.registry.list().filter(({ meta }) => meta.name !== 'chat' && !meta.deprecated)
    }

    async triggerData(draft: TXpertTeamDraft) {
        const statuses = await this.connections.statuses(draft.team.id)
        return {
            providers: this.triggers().map(({ meta }) => {
                const node = connectionTrigger(draft, meta.name)
                const config = triggerConfig(draft, meta.name)
                return {
                    name: meta.name,
                    label: meta.label,
                    schema: meta.configSchema,
                    icon: publicIcon(meta.icon),
                    quick: meta.quickConnect,
                    title: node?.entity.title,
                    exists: !!node,
                    enabled: !!node && config?.enabled !== false,
                    status: statuses.find((s) => s.provider === meta.name),
                    config: visibleOptions(meta.configSchema, config),
                    instructions: config?.additionalInstructions ?? ''
                }
            })
        }
    }

    async data(draft: TXpertTeamDraft, section: string) {
        const providers = this.providers()
        const agents = delegationAgents(draft).map(({ key, entity, readonly, parentId }) => {
            const primary = key === draft.team.agent?.key
            const parent = draft.connections.find((c) => c.type === 'agent' && c.to === key)
            const toolsets = new Set(
                draft.connections
                    .filter((c) => c.type === 'toolset' && c.from.split('/')[0] === key)
                    .map((c) => c.to.split('/')[0])
            )
            const toolNames = draft.nodes.flatMap((node) =>
                node.type === 'toolset' && toolsets.has(node.key)
                    ? (getEnabledTools(node.entity) ?? []).map((tool) => tool.name)
                    : []
            )
            return {
                key,
                toolNames,
                readonly: !!readonly,
                group: parentId || '',
                relationLocked: !simpleDelegation(draft, key),
                title: entity.title || entity.name || key,
                description: entity.description ?? '',
                prompt: entity.prompt ?? '',
                parentKey: parent?.from ?? entity.leaderKey,
                required: !!parent?.required,
                disableMessageHistory: !!entity.options?.disableMessageHistory,
                defaultModelRole: entity.options?.defaultModelRole,
                copilotModel: publicModel(entity.copilotModel),
                primary,
                avatar: publicAgentAvatar(entity.avatar ?? (primary ? draft.team.agent?.avatar : undefined)),
                middlewares: assignedMiddlewares(draft, key).map(({ key: nodeKey, entity: m }) => ({
                    key: nodeKey,
                    title: m.title,
                    provider: m.provider,
                    required: !!m.required,
                    shared:
                        draft.connections.filter(
                            (edge) => edge.type === 'workflow' && edge.to.split('/')[0] === nodeKey
                        ).length > 1,
                    options: visibleOptions(providers.find((p) => p.name === m.provider)?.schema, m.options),
                    tools: Object.fromEntries(
                        Object.entries(m.tools ?? {}).map(([name, config]) => [name, isMiddlewareToolEnabled(config)])
                    )
                }))
            }
        })
        const attached = draft.nodes.flatMap((n) =>
            n.type === 'xpert'
                ? [
                      {
                          key: n.key,
                          title: n.entity.title || n.entity.name || n.key,
                          parentKey: draft.connections.find((c) => c.type === 'xpert' && c.to === n.key)?.from
                      }
                  ]
                : []
        )
        const workspaceId = draft.team.workspaceId
        const skills =
            workspaceId && (section === 'skills' || section === 'middleware')
                ? (await this.queries.execute(new ListWorkspaceSkillsQuery(workspaceId))).map((skill) => ({
                      id: skill.id,
                      name: skill.name
                  }))
                : []
        const experts =
            workspaceId && section === 'externalExperts'
                ? (
                      await this.xperts.getAllByWorkspace(
                          workspaceId,
                          {
                              where: { active: true, latest: true },
                              take: undefined,
                              skip: 0,
                              order: {},
                              withDeleted: false,
                              select: ['id', 'title', 'name', 'version', 'publishAt', 'businessAreaId']
                          },
                          true,
                          RequestContext.currentUser()
                      )
                  ).items
                      .filter(
                          (x) =>
                              x.publishAt &&
                              x.version &&
                              x.id !== draft.team.id &&
                              x.name !== draft.team.name &&
                              !attached.some((a) => a.key === x.id)
                      )
                      .map(({ id, title, name }) => ({ id, title: title || name }))
                : []
        return { agents, providers, skills, experts, attached }
    }

    async tools(id: string, provider: string, options: z.output<typeof fields>) {
        const info = this.providers().find((p) => p.name === provider)
        if (!info) invalid(['middleware', 'provider'], 'middlewareProviderUnavailable')
        const result = await this.agents.getMiddlewareTools(provider, {
            xpertId: id,
            options: mergeOptions(info.schema, {}, options, ['middleware', 'options'])
        })
        return {
            tools: result.tools.map(({ name, title }) => ({ name, title })),
            variables: Object.keys(result.stateSchema?.properties ?? {})
        }
    }

    async apply(draft: TXpertTeamDraft, change: GraphChange): Promise<TXpertTeamDraft> {
        const section =
            change.kind === 'orchestration'
                ? 'orchestration'
                : change.kind === 'attach' || change.kind === 'detach'
                  ? 'externalExperts'
                  : change.kind === 'subagent'
                    ? 'subagents'
                    : change.kind === 'middleware' || change.kind === 'remove' || change.kind === 'order'
                      ? 'middleware'
                      : 'assistant'
        try {
            switch (change.kind) {
                case 'orchestration':
                    return applyOrchestration(draft, change.operations)
                case 'attach': {
                    const expert = await this.xperts.getTeam(change.expertId, {
                        relations: ['agent', 'copilotModel'],
                        order: {},
                        where: {},
                        withDeleted: false
                    })
                    if (
                        !draft.team.workspaceId ||
                        expert.workspaceId !== draft.team.workspaceId ||
                        expert.active === false ||
                        !expert.latest ||
                        !expert.publishAt ||
                        !expert.version ||
                        expert.organizationId !== RequestContext.getOrganizationId()
                    )
                        invalid()
                    const { draft: otherDraft, ...published } = expert
                    return attachExternalExpert(draft, published, change.parentKey)
                }
                case 'detach':
                    return detachExternalExpert(draft, change.key)
                case 'subagent': {
                    if (change.key && !delegationAgents(draft).some((a) => a.key === change.key)) invalid()
                    const v = change.value
                    return updateSubAgent(draft, change.key ?? letterStartSUID('Agent_'), {
                        title: v.title,
                        description: v.description,
                        prompt: v.prompt,
                        disableMessageHistory: v.disableMessageHistory,
                        required: v.required,
                        parentKey: v.parentKey,
                        defaultModelRole: v.defaultModelRole,
                        copilotModel: v.copilotModel
                    })
                }
                case 'remove':
                    return removeMiddleware(draft, change.agentKey, change.key)
                case 'order': {
                    const attached = assignedMiddlewares(draft, change.agentKey)
                    if (change.order.length !== attached.length || !attached.every((n) => change.order.includes(n.key)))
                        invalid()
                    return withMiddlewareOrder(draft, change.agentKey, change.order)
                }
                case 'middleware': {
                    const info = this.providers().find((p) => p.name === change.provider)
                    const existing = assignedMiddlewares(draft, change.agentKey).find((n) => n.key === change.key)
                    if (!info || (change.key && !existing)) invalid()
                    const options = mergeOptions(info.schema, existing?.entity.options, change.options, [
                        'middleware',
                        'options'
                    ])
                    return saveMiddleware(draft, change.agentKey, change.key ?? genXpertMiddlewareKey(), {
                        provider: change.provider,
                        title: change.title,
                        required: change.required,
                        options,
                        tools: {
                            ...existing?.entity.tools,
                            ...Object.fromEntries(
                                Object.entries(change.tools).map(([key, enabled]) => [key, { enabled }])
                            )
                        }
                    })
                }
                case 'trigger':
                case 'remove-trigger': {
                    const strategy = this.triggers().find((s) => s.meta.name === change.provider)
                    if (!strategy || strategy.meta.quickConnect) invalid()
                    const existing = connectionTrigger(draft, change.provider)
                    const key = existing?.key ?? letterStartSUID('Trigger_')
                    if (change.kind === 'remove-trigger')
                        return {
                            ...draft,
                            nodes: draft.nodes.filter((n) => n.key !== key),
                            connections: draft.connections.filter((e) => e.from !== key && e.to !== key)
                        }
                    const { additionalInstructions, enabled: ignored, ...patch } = change.config
                    const {
                        additionalInstructions: previous,
                        enabled: previousEnabled,
                        ...stored
                    } = triggerConfig(draft, change.provider) ?? {}
                    const config: IWFNTrigger['config'] = {
                        ...mergeOptions(strategy.meta.configSchema, stored, patch, ['assistant', 'config']),
                        enabled: change.enabled,
                        additionalInstructions:
                            typeof additionalInstructions === 'string' ? additionalInstructions : previous
                    }
                    if (change.enabled) {
                        const errors = await strategy.validate({
                            xpertId: draft.team.id,
                            scope: {
                                tenantId: RequestContext.currentTenantId(),
                                userId: RequestContext.currentUserId(),
                                organizationId: RequestContext.getOrganizationId(),
                                workspaceId: draft.team.workspaceId
                            },
                            config
                        })
                        if (errors?.some((e) => e.level !== 'warning')) invalid()
                    }
                    const patched = patchConnectionGraph(draft, change.provider, key, draft.team.agent.key, config)
                    return {
                        ...draft,
                        ...patched,
                        nodes: patched.nodes.map((n) =>
                            n.type === 'workflow' && n.entity.type === WorkflowNodeTypeEnum.TRIGGER && n.key === key
                                ? { ...n, entity: { ...n.entity, title: change.title } }
                                : n
                        )
                    }
                }
            }
        } catch (error) {
            if (error instanceof AssistantSettingsInvalidException) {
                if (!error.settingsPath?.length) invalid([section])
                throw error
            }
            if (error instanceof BadRequestException) invalid([section])
            throw error
        }
    }
}
