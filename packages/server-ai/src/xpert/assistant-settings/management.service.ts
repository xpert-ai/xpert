import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common'
import { environment } from '@xpert-ai/server-config'
import { ApiKeyService, IntegrationService } from '@xpert-ai/server-core'
import { hasSettingsSession } from './settings-session'
import { AssistantSettingsAccessPolicy } from './settings-access.policy'
import { CommandBus } from '@nestjs/cqrs'
import { PermissionsEnum, UserType, type IXpert, type XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { instanceToPlain } from 'class-transformer'
import { stringify } from 'yaml'
import { z } from 'zod'
import { parseCapabilityTemplateDraft } from '../../xpert-template/capabilities/template-draft'
import { XpertPrincipalService } from '../assistant-principal/index'
import {
    XpertArchiveCommand,
    XpertDeleteCommand,
    XpertExportCommand,
    XpertImportCommand,
    XpertRestoreArchivedCommand
} from '../commands'
import { XpertDraftDslDTO } from '../dto'
import { checkChatAppRevision, chatAppRevision } from '../chat-app/chat-app-update'
import { checkDraftRevision, draftRevision } from '../shared/draft-revision'
import { XpertService } from '../xpert.service'

const revision = z.string().regex(/^[a-f0-9]{64}$/)
const channel = z.object({ enabled: z.boolean(), integrationId: z.string().uuid().nullable() }).strict()
export const managementStatus = z
    .object({ resource: z.literal('management'), section: z.enum(['web', 'api', 'advanced']) })
    .strict()
const keyId = z.string().uuid()
export const managementRequest = z.discriminatedUnion('op', [
    z.object({ op: z.literal('keys') }).strict(),
    z.object({ op: z.literal('issue') }).strict(),
    z.object({ op: z.literal('revoke'), id: keyId }).strict(),
    z.object({ op: z.literal('copyKey'), id: keyId }).strict(),
    z.object({ op: z.literal('preview') }).strict(),
    z.object({ op: z.literal('docs'), chinese: z.boolean() }).strict(),
    z
        .object({
            op: z.literal('web'),
            revision,
            enabled: z.boolean(),
            public: z.boolean(),
            publicWorkbenchOnly: z.boolean().optional(),
            dingtalk: channel
        })
        .strict(),
    z.object({ op: z.literal('api'), revision, enabled: z.boolean() }).strict(),
    z
        .object({
            op: z.literal('duplicate'),
            revision,
            name: z.string().trim().min(1).max(100),
            title: z.string().trim().min(1).max(100)
        })
        .strict(),
    z.object({ op: z.literal('export'), draft: z.boolean() }).strict(),
    z.object({ op: z.literal('archive') }).strict(),
    z.object({ op: z.literal('restore') }).strict(),
    z.object({ op: z.literal('delete'), confirmation: z.string().trim().min(1).max(200) }).strict(),
    z
        .object({
            op: z.literal('import'),
            revision,
            content: z
                .string()
                .min(1)
                .max(2 * 1024 * 1024)
        })
        .strict()
])
type ManagementRequest = z.infer<typeof managementRequest>

@Injectable()
export class AssistantSettingsManagementService {
    constructor(
        private readonly access: AssistantSettingsAccessPolicy,
        private readonly keys: ApiKeyService,
        private readonly assistants: XpertService,
        private readonly principals: XpertPrincipalService,
        private readonly integrations: IntegrationService,
        private readonly commands: CommandBus
    ) {}

    private async bindings(organizationId: string) {
        const supported = new Set(
            this.integrations
                .getProviders()
                .filter((p) => p.enterpriseH5?.platform === 'dingtalk')
                .map((p) => p.name)
        )
        if (!supported.size) return []
        return (await this.integrations.availableForUsage({ usage: 'bind' }))
            .filter((item) => item.organizationId === organizationId && supported.has(item.provider))
            .map(({ id, label }) => ({ id, label }))
    }

    async status(ctx: XpertResolvedViewHostContext, section: z.infer<typeof managementStatus>['section']) {
        if (!hasSettingsSession(ctx)) throw new ForbiddenException()
        const data = await this.readStatus(ctx, section)
        const api = process.env.PUBLIC_API_BASE_URL || environment.baseUrl
        const web = environment.clientBaseUrl || api
        return { data, webUrl: new URL(web).origin, apiUrl: new URL('/api/ai/', api).href }
    }

    private async readStatus(ctx: XpertResolvedViewHostContext, section: z.infer<typeof managementStatus>['section']) {
        const row = await this.access.loadAuthorizedAssistant(ctx, [], { allowArchived: true })
        const published = !!row.publishAt
        const ding = row.app?.channels?.dingtalk
        const organizationId = row.organizationId
        const common = {
            revision: section === 'web' ? chatAppRevision(row) : draftRevision(row),
            published,
            slug: row.slug,
            name: row.name,
            title: row.title || row.name,
            archived: row.active === false
        }
        if (section === 'web')
            return {
                ...common,
                enabled: !!row.app?.enabled,
                public: !!row.app?.public,
                publicWorkbenchOnly: row.app?.publicWorkbenchOnly === true,
                dingtalk: { enabled: !!ding?.enabled, integrationId: ding?.integrationId ?? null },
                bindings: await this.bindings(organizationId)
            }
        if (section === 'api')
            return {
                ...common,
                enabled: !row.api?.disabled,
                canManageKeys: RequestContext.hasPermission(PermissionsEnum.CHANGE_ROLES_PERMISSIONS, false)
            }
        return { ...common, hasDraft: !!row.draft }
    }

    // Credentials, live changes and file transfers require the signed-in host. A runtime grant alone
    // never authorizes this action, even for an editor with a valid, assistant-bound client secret.
    async execute(ctx: XpertResolvedViewHostContext, input: ManagementRequest) {
        if (RequestContext.currentApiPrincipal()) throw new ForbiddenException()
        const lifecycle = input.op === 'archive' || input.op === 'restore' || input.op === 'delete'
        const row = await this.access.loadAuthorizedAssistant(ctx, [], { allowArchived: lifecycle })
        const { id, organizationId } = row
        const published = !!row.publishAt
        if (input.op === 'keys' || input.op === 'issue' || input.op === 'revoke' || input.op === 'copyKey') {
            if (!RequestContext.hasPermission(PermissionsEnum.CHANGE_ROLES_PERMISSIONS, false))
                throw new ForbiddenException()
            const resourceScope = { kind: 'assistant' as const, xpertId: id }
            if (input.op === 'issue') {
                const user = await this.principals.principalForApiKey(row)
                if (user?.type !== UserType.COMMUNICATION || (row.userId && row.userId !== user.id))
                    throw new ForbiddenException()
                await this.keys.create({ userId: user.id, resourceScope })
                return { saved: true }
            }
            if (input.op === 'revoke') {
                await this.keys.revoke({ resourceScope }, input.id)
                return { saved: true }
            }
            const list = await this.keys.list({ resourceScope })
            if (input.op === 'copyKey') {
                const key = list.find((item) => item.id === input.id)
                if (!key?.token || key.expired || (key.validUntil && key.validUntil.getTime() <= Date.now()))
                    throw new ForbiddenException()
                return { effect: 'clipboard' as const, text: key.token }
            }
            return {
                keys: list.map(({ id, token, createdAt, expired, lastUsedAt }) => ({
                    id,
                    suffix: token.length > 8 ? token.slice(-4) : '',
                    createdAt,
                    expired: !!expired,
                    lastUsedAt
                }))
            }
        }
        if (input.op === 'preview') {
            if (!published || !row.app?.enabled || !row.slug) throw new BadRequestException()
            return { effect: 'open' as const, url: '/x-chatkit/x/' + encodeURIComponent(row.slug) }
        }
        if (input.op === 'docs')
            return {
                effect: 'open' as const,
                url: 'https://docs.xpertai.cn/' + (input.chinese ? 'zh-Hans' : 'en') + '/ai/agent/development-api'
            }
        if (input.op === 'export') {
            if (!input.draft && !published) throw new BadRequestException()
            const dto = await this.commands.execute<XpertExportCommand, XpertDraftDslDTO>(
                new XpertExportCommand(id, input.draft)
            )
            const slug = (row.slug || 'assistant').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 150)
            return {
                effect: 'download' as const,
                content: stringify(instanceToPlain(dto)),
                filename: slug + (input.draft ? '-draft' : '') + '.yaml'
            }
        }
        if (input.op === 'archive') {
            if (row.active === false) throw new ConflictException()
            return this.commands.execute(new XpertArchiveCommand(id))
        }
        if (input.op === 'restore') {
            if (row.active !== false) return { restored: true as const }
            return this.commands.execute(new XpertRestoreArchivedCommand(id))
        }
        if (input.op === 'delete') {
            const name = row.title || row.name
            if (input.confirmation !== name) throw new BadRequestException()
            await this.commands.execute(new XpertDeleteCommand(id))
            return { deleted: true as const }
        }
        if (input.op === 'web') checkChatAppRevision(row, input.revision)
        else checkDraftRevision(row, input.revision)
        if (row.options?.pendingPublication) throw new ConflictException()
        if (input.op === 'duplicate') {
            const dto = await this.commands.execute<XpertExportCommand, XpertDraftDslDTO>(
                new XpertExportCommand(id, true)
            )
            const draft = parseCapabilityTemplateDraft(stringify(instanceToPlain(dto)))
            const copy = await this.commands.execute<XpertImportCommand, IXpert>(
                new XpertImportCommand(
                    {
                        nodes: draft.nodes,
                        connections: draft.connections,
                        team: { ...draft.team, workspaceId: row.workspaceId, name: input.name, title: input.title }
                    },
                    { workspaceDataScope: row.workspaceDataScope }
                )
            )
            return { id: copy.id }
        }
        if (input.op === 'import') {
            const draft = parseCapabilityTemplateDraft(input.content)
            if (
                draft.team.type !== row.type ||
                !draft.team.agent?.key ||
                !draft.nodes.some((n) => n.type === 'agent' && n.key === draft.team.agent.key)
            )
                throw new BadRequestException()
            // Use the portable fields only. Do not install embedded template dependencies or replace access settings.
            const portable = instanceToPlain(new XpertDraftDslDTO(draft))
            const definition = parseCapabilityTemplateDraft(stringify(portable))
            await this.commands.execute(
                new XpertImportCommand(
                    {
                        nodes: definition.nodes,
                        connections: definition.connections,
                        team: { ...definition.team, name: row.name, workspaceId: row.workspaceId }
                    },
                    { targetXpertId: id, normalizeCopilotModels: true, expectedRevision: input.revision }
                )
            )
            return { saved: true }
        }
        if (input.op === 'web') {
            const { enabled, public: exposed, dingtalk } = input
            if (enabled && !published) throw new BadRequestException()
            if (
                dingtalk.enabled &&
                (!dingtalk.integrationId ||
                    !(await this.bindings(organizationId)).some((item) => item.id === dingtalk.integrationId))
            )
                throw new BadRequestException()
            const app = {
                ...row.app,
                enabled,
                public: exposed,
                ...(input.publicWorkbenchOnly !== undefined && { publicWorkbenchOnly: input.publicWorkbenchOnly }),
                channels: {
                    ...row.app?.channels,
                    dingtalk: {
                        enabled: dingtalk.enabled,
                        integrationId: dingtalk.enabled ? dingtalk.integrationId : undefined
                    }
                }
            }
            await this.assistants.updateXpert(id, { app }, input.revision)
        } else {
            await this.assistants.updateXpert(id, { api: { ...row.api, disabled: !input.enabled } })
        }
        if (input.enabled && !row.userId) await this.principals.ensurePrincipalUser(row)
        return { saved: true }
    }
}
