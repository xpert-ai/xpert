import { ObservationAccessService } from '../../xpert-agent-execution/observability/observation-access.service'
import { ForbiddenException, Injectable, Logger } from '@nestjs/common'
import {
    AIPermissionsEnum,
    AssistantBindingScope,
    AssistantCode,
    RolesEnum,
    WorkflowNodeTypeEnum,
    SecretTokenBindingType
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DataSource } from 'typeorm'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { AssistantBindingService } from '../assistant-binding.service'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { canProjectAction } from '../../xpert-project/services/project-action.policy'
import { PublishedXpertAccessService } from '../../xpert/published-access'
import { observeActivity } from './activity.observation'
import { ActivityQuery, selectedExecution } from './activity.schema'
import { activitySources, ActivityRow, scanLimit, Source, Step, pipelineSteps } from './activity.sources'
import { AssistantLabel, projectActivity, publicWork, selectActivity } from './activity.projection'

// The Cloud drawer uses the user's session. ChatKit uses that user's direct Assistant binding.
// Neither a project delegation nor a public share grants personal activity discovery.
export function isActivityActor(hostId: string) {
    const actor = RequestContext.currentApiPrincipal()
    return (
        !actor ||
        (actor.principalType === 'client_secret' &&
            actor.clientSecretBindingType === SecretTokenBindingType.USER_XPERT &&
            actor.grantSource?.kind === 'assistant' &&
            actor.resourceScope?.kind === 'assistant' &&
            actor.resourceScope.xpertId === hostId &&
            actor.id === RequestContext.currentUserId() &&
            actor.tenantId === RequestContext.currentTenantId())
    )
}
export const analyticsProvider = 'execution_observability.analytics'
const activityId = z.string().uuid()
const denied = () => new ForbiddenException(t('server-ai:ActivityCenter.Denied'))

@Injectable()
export class AssistantActivityService {
    private readonly logger = new Logger(AssistantActivityService.name)
    constructor(
        private readonly db: DataSource,
        private readonly bindings: AssistantBindingService,
        private readonly projects: XpertProjectAccessService,
        private readonly published: PublishedXpertAccessService,
        private readonly observationAccess: ObservationAccessService
    ) {}

    // Only the signed-in Cloud host may resolve a different Assistant. The graph
    // narrows the authorized catalog; the target View still has to be active.
    async analyticsCandidates(hostId: string) {
        if (RequestContext.currentApiPrincipal() || !RequestContext.hasRoles([RolesEnum.ADMIN, RolesEnum.SUPER_ADMIN]))
            return null
        const scope = this.observationAccess.bind({ xpertId: hostId })
        await this.observationAccess.assert(scope)
        const catalog = await this.bindings.getAvailableXperts(AssistantBindingScope.USER, AssistantCode.BOSI)
        if (!catalog.some((x) => x.id === hostId)) return null
        return this.db.query<{ id: string; slug: string | null }[]>(
            `SELECT x.id, x.slug FROM xpert x
             WHERE x."tenantId"=$1 AND x."organizationId"=$2 AND x.id = ANY($3::uuid[])
               AND x.active AND x.latest AND x."deletedAt" IS NULL
               AND EXISTS (
                 SELECT 1 FROM json_array_elements(CASE WHEN json_typeof(x.graph->'nodes')='array'
                    THEN x.graph->'nodes' ELSE '[]'::json END) n
                 WHERE n->>'type'='workflow' AND n#>>'{entity,type}'=$4 AND n#>>'{entity,provider}'=$5
               )
             ORDER BY (x.id=$6) DESC, x."createdAt" DESC, x.id`,
            [
                scope.tenantId,
                scope.organizationId,
                catalog.map((x) => x.id),
                WorkflowNodeTypeEnum.MIDDLEWARE,
                analyticsProvider,
                hostId
            ]
        )
    }

    async privateScope(conversationId?: string | null) {
        if (!conversationId) return true
        const rows = await this.db.query<{ id: string }[]>(
            `SELECT id FROM chat_conversation WHERE id=$1 AND "tenantId"=$2 AND "organizationId"=$3 AND "createdById"=$4 AND purpose='private'`,
            [
                conversationId,
                RequestContext.currentTenantId(),
                RequestContext.getOrganizationId(),
                RequestContext.currentUserId()
            ]
        )
        return rows.length === 1
    }
    async read(hostId: string, input: ActivityQuery, purpose: 'snapshot' | 'resolve' = 'snapshot') {
        const tenant = RequestContext.currentTenantId(),
            org = RequestContext.getOrganizationId(),
            user = RequestContext.currentUserId()
        if (!tenant || !org || !user || !isActivityActor(hostId)) throw denied()
        const canReadProjects = RequestContext.hasPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
        const [catalog, binding] = await Promise.all([
            this.bindings.getAvailableXperts(AssistantBindingScope.USER, AssistantCode.BOSI),
            this.bindings.getBinding(AssistantCode.BOSI, AssistantBindingScope.USER)
        ])
        const assistants = new Map<string, AssistantLabel>()
        for (const x of catalog)
            assistants.set(x.id, { id: x.id, slug: x.slug || x.id, name: x.titleCN || x.title || x.name })
        const bosi =
            binding?.enabled !== false && binding?.assistantId ? assistants.get(binding.assistantId) : undefined
        const host = assistants.get(hostId)
        if (!host || input.assistant) throw denied()
        const global = host.id === bosi?.id
        const query = { ...input, assistant: global ? undefined : host.id }
        if (
            (!global && (query.scope !== 'mine' || query.mode === 'badges')) ||
            (query.scope === 'projects' && !canReadProjects)
        )
            throw denied()
        const family = new Set(
            query.assistant ? await this.published.getAccessiblePublishedXpertFamilyIds(query.assistant) : []
        )
        for (const id of family) if (!assistants.has(id)) assistants.set(id, host)
        const incomplete: string[] = []
        const limited: Source[] = []
        const shared = query.scope !== 'mine'
        const focus = !shared ? selectedExecution(query.selected) : undefined
        const sources = activitySources(query.mode === 'history', shared, !!focus, !global)
        const read = async (key: Source, links?: string[]): Promise<ActivityRow[]> => {
            const project = key === 'task' || key === 'pipeline'
            if ((!canReadProjects && project) || (shared && !project)) return []
            const args: (string | string[])[] = [tenant, org, user]
            if (focus && (key === 'thread' || key === 'task')) args.push(focus)
            if (!global) args.push([...family])
            if (links) args.push([...new Set(links)])
            try {
                const result = await this.db.query<ActivityRow[]>(sources[key], args)
                if (result.length > scanLimit) {
                    limited.push(key)
                    incomplete.push(key)
                }
                return result.slice(0, scanLimit)
            } catch {
                this.logger.warn('Activity source unavailable: ' + key)
                incomplete.push(key)
                return []
            }
        }
        // Reuse exact task links across sources. A delegated CLI can have a different
        // caller and executor. The final projection still checks project and branch access.
        const threads = read('thread')
        const services = read('service')
        const tasks = read('task')
        const calls = global
            ? read('invocation')
            : tasks.then((rows) =>
                  read(
                      'invocation',
                      rows.flatMap((r) => r.linkedInvocation || [])
                  )
              )
        const pipelines = global
            ? read('pipeline')
            : Promise.all([tasks, calls]).then(([attempts, invocations]) =>
                  read(
                      'pipeline',
                      [...attempts, ...invocations].flatMap((r) =>
                          r.round && activityId.safeParse(r.round).success ? r.round : []
                      )
                  )
              )
        const batches = await Promise.all([threads, services, calls, pipelines, tasks])
        const rows = batches.flat()
        const projectIds = [...new Set(rows.flatMap((r) => (r.project ? [r.project] : [])))]
        const allowed = canReadProjects
            ? await this.projects.readableProjects(projectIds.filter((id) => activityId.safeParse(id).success))
            : []
        const projects = new Map(
            allowed
                .filter(
                    ({ role, project }) =>
                        role !== 'assistant' &&
                        canProjectAction({ role, archived: project.status === 'archived' }, 'task.read')
                )
                .map(({ project }) => [project.id, project.name])
        )
        const access = { assistants, projects, family }
        const selection = selectActivity(rows, query, access)
        const observedAt = new Date()
        const observe = async (targets: ActivityRow[], selected = query.selected) => {
            try {
                await observeActivity(
                    this.db,
                    { tenantId: tenant, organizationId: org, userId: user },
                    targets,
                    access,
                    { ...query, selected },
                    observedAt.getTime()
                )
            } catch {
                this.logger.warn('Activity source unavailable: observation')
                incomplete.push('observation')
            }
        }
        // Controls and CLI details reauthorize the exact node, but do not consume
        // the display assessment or the pipeline's step list.
        if (purpose === 'snapshot' && (query.mode !== 'history' || query.selected))
            await observe(selection.branches.flatMap((branch) => branch.related))
        const { records, ...summary } = projectActivity(selection, query, access, observedAt.getTime())
        // An Assistant opens the first history detail immediately. Enrich only that
        // visible node after pagination so the iframe need not request the list twice.
        const first = records[0]
        if (purpose === 'snapshot' && !global && query.mode === 'history' && !query.selected && first) {
            const { primary, raw, nodes, scoped } = first
            const source = [raw, ...nodes].find((r) => r.kind + '/' + r.id === primary.key)
            if (source?.nativeId) {
                await observe([source], primary.key)
                if (source.observation) {
                    for (const node of [primary, ...first.children, ...(scoped ? [] : [first])]) {
                        if (node.key !== primary.key) continue
                        node.observation = source.observation
                        node.progress = source.progress
                    }
                }
            }
        }
        const rounds =
            purpose === 'resolve'
                ? []
                : records.flatMap((r) => (r.raw.kind === 'pipeline' && r.raw.round ? [r.raw.round] : []))
        const steps = rounds.length
            ? await this.db.query<Step[]>(pipelineSteps, [tenant, org, rounds]).catch(() => {
                  incomplete.push('steps')
                  return []
              })
            : []
        return {
            host,
            global,
            bosi: bosi?.id,
            canReadProjects,
            ...summary,
            items: records.map((item) => publicWork(item, steps)),
            incomplete,
            limited,
            scanLimit,
            observedAt
        }
    }
}
