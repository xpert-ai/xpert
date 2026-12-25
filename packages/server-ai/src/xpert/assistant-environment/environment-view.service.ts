import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common'
import { type TEnvironmentVariable } from '@xpert-ai/contracts'
import { EnvironmentService } from '../../environment/environment.service'
import { XpertService } from '../xpert.service'
import { AssistantSettingsAccessPolicy } from '../assistant-settings/settings-access.policy'
import type { XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { z } from 'zod/v3'

const variableInput = z
    .object({
        name: z.string().trim().min(1).max(256),
        type: z.enum(['default', 'secret']),
        value: z.string().max(50_000).optional()
    })
    .strict()

export const environmentViewAction = z.discriminatedUnion('op', [
    z.object({ op: z.literal('create'), name: z.string().trim().min(1).max(100) }).strict(),
    z
        .object({
            op: z.literal('save'),
            id: z.string().uuid(),
            name: z.string().trim().min(1).max(100),
            variables: z.array(variableInput).max(500)
        })
        .strict(),
    z.object({ op: z.literal('setDefault'), id: z.string().uuid() }).strict(),
    z.object({ op: z.literal('delete'), id: z.string().uuid() }).strict()
])

type EnvironmentViewVariable = {
    name: string
    type: 'default' | 'secret'
    value?: string
    hasValue: boolean
}

type EnvironmentViewItem = {
    id: string
    name: string
    isDefault: boolean
    variables: EnvironmentViewVariable[]
}

function isVisibleVariable(variable: TEnvironmentVariable, assistantId: string) {
    return !variable.owner || variable.owner === assistantId
}

function projectVariable(variable: TEnvironmentVariable): EnvironmentViewVariable {
    const hasValue = typeof variable.value === 'string' && variable.value.length > 0
    return {
        name: variable.name,
        type: variable.type,
        ...(variable.type === 'default' ? { value: variable.value ?? '' } : {}),
        hasValue
    }
}

@Injectable()
export class AssistantEnvironmentViewService {
    constructor(
        private readonly access: AssistantSettingsAccessPolicy,
        private readonly environments: EnvironmentService,
        private readonly xperts: XpertService
    ) {}

    private async assistant(ctx: XpertResolvedViewHostContext) {
        const row = await this.access.loadAuthorizedAssistant(ctx, [])
        if (!row.workspaceId) throw new ForbiddenException()
        return row
    }

    private async listForAssistant(ctx: XpertResolvedViewHostContext, assistantId: string) {
        const row = await this.assistant(ctx)
        const result = await this.environments.findAll({
            where: { workspaceId: row.workspaceId },
            order: { updatedAt: 'DESC' }
        })
        return { row, items: result.items }
    }

    async read(ctx: XpertResolvedViewHostContext) {
        const { row, items } = await this.listForAssistant(ctx, ctx.hostId)
        const selectedEnvironmentId =
            (row.environmentId && items.some((item) => item.id === row.environmentId) && row.environmentId) ||
            items.find((item) => item.isDefault && item.isArchived !== true)?.id ||
            items.find((item) => item.isArchived !== true)?.id ||
            null
        const environments: EnvironmentViewItem[] = items
            .filter((item) => item.isArchived !== true)
            .map((item) => ({
                id: item.id,
                name: item.name,
                isDefault: item.isDefault === true,
                variables: (item.variables ?? [])
                    .filter((variable) => isVisibleVariable(variable, ctx.hostId))
                    .map(projectVariable)
            }))
        return {
            workspaceId: row.workspaceId,
            selectedEnvironmentId,
            environments
        }
    }

    private async environment(ctx: XpertResolvedViewHostContext, id: string) {
        const row = await this.assistant(ctx)
        const environment = await this.environments.findOne(id)
        if (
            environment.workspaceId !== row.workspaceId ||
            environment.tenantId !== ctx.tenantId ||
            environment.organizationId !== ctx.organizationId ||
            environment.isArchived === true
        ) {
            throw new ForbiddenException()
        }
        return { row, environment }
    }

    private ensureUniqueName(items: { id?: string; name: string }[], name: string, currentId?: string) {
        const normalized = name.trim().toLocaleLowerCase()
        if (items.some((item) => item.id !== currentId && item.name.trim().toLocaleLowerCase() === normalized)) {
            throw new ConflictException('environment-name-exists')
        }
    }

    private mergeVariables(
        current: TEnvironmentVariable[] | null | undefined,
        next: z.output<typeof variableInput>[]
    ): TEnvironmentVariable[] {
        const existing = new Map((current ?? []).map((variable) => [variable.name, variable]))
        const names = new Set<string>()
        return next.map((variable) => {
            const name = variable.name.trim()
            if (names.has(name)) throw new BadRequestException('duplicate-variable-name')
            names.add(name)
            const previous = existing.get(name)
            const value =
                variable.type === 'secret' && variable.value === undefined
                    ? (previous?.value ?? '')
                    : (variable.value ?? '')
            return {
                name,
                type: variable.type,
                value,
                ...(previous?.owner ? { owner: previous.owner } : {})
            }
        })
    }

    async act(ctx: XpertResolvedViewHostContext, raw: unknown) {
        const input = environmentViewAction.parse(raw)
        const { row, items } = await this.listForAssistant(ctx, ctx.hostId)

        if (input.op === 'create') {
            this.ensureUniqueName(items, input.name)
            const environment = await this.environments.create({
                workspaceId: row.workspaceId,
                name: input.name,
                isDefault: items.every((item) => item.isArchived === true),
                variables: []
            })
            return { id: environment.id }
        }

        const { environment } = await this.environment(ctx, input.id)

        if (input.op === 'setDefault') {
            await this.environments.setAsDefault(environment.id)
            return { id: environment.id, isDefault: true }
        }

        if (input.op === 'delete') {
            const boundCount = await this.xperts.repository.count({
                where: {
                    tenantId: ctx.tenantId,
                    organizationId: ctx.organizationId,
                    workspaceId: row.workspaceId,
                    environmentId: environment.id,
                    active: true
                }
            })
            if (boundCount > 0) throw new ConflictException('environment-in-use')
            await this.environments.delete(environment.id)
            return { id: environment.id, deleted: true }
        }

        this.ensureUniqueName(items, input.name, environment.id)
        const currentVisible = (environment.variables ?? []).filter((variable) =>
            isVisibleVariable(variable, ctx.hostId)
        )
        const hidden = (environment.variables ?? []).filter((variable) => !isVisibleVariable(variable, ctx.hostId))
        const variables = this.mergeVariables(currentVisible, input.variables)
        await this.environments.update(environment.id, {
            name: input.name,
            variables: [...hidden, ...variables]
        })
        return { id: environment.id, saved: true }
    }
}
