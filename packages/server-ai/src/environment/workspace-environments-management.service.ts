import { BadRequestException, Injectable } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import type { IUser } from '@xpert-ai/contracts'
import type { PaginationParams } from '@xpert-ai/server-core'
import { createHash } from 'node:crypto'
import { Environment } from './environment.entity'
import { EnvironmentService } from './environment.service'
import { WorkspaceManagementTargetResolver } from '../xpert-workspace/workspace-management-target-resolver.service'
import type {
    WorkspaceEnvironmentDefaultInput,
    WorkspaceEnvironmentInspectInput,
    WorkspaceEnvironmentRefInput,
    WorkspaceEnvironmentSetDefaultInput,
    WorkspaceEnvironmentUpdateVariablesInput,
    WorkspaceEnvironmentsCatalogInput
} from './workspace-environments-management.schemas'

const MAX_PAGE_SIZE = 50
const MAX_RESOLUTION_ROWS = 500
const MAX_VARIABLES = 200
const MAX_TEXT = 500

type ManagementStatus = 'ok' | 'not_found' | 'ambiguous' | 'rejected' | 'conflict' | 'unavailable'
type ManagementResult = { status: ManagementStatus; summary: string; [key: string]: unknown }

type SafeVariable = {
    name: string
    type: 'default' | 'secret'
    isMasked: boolean
    hasValue: boolean
    owner?: string
}

function text(value: unknown, limit = MAX_TEXT): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : undefined
}

function canonicalize(value: unknown): unknown {
    if (value instanceof Date) return value.toISOString()
    if (Array.isArray(value)) return value.map(canonicalize)
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.keys(value as Record<string, unknown>)
                .sort()
                .map((key) => [key, canonicalize(Reflect.get(value, key))])
        )
    }
    return value
}

function digest(value: unknown): string {
    return createHash('sha256')
        .update(JSON.stringify(canonicalize(value)))
        .digest('hex')
}

function safeVariable(variable: Partial<Environment['variables'][number]>): SafeVariable | undefined {
    const name = text(variable.name, 200)
    if (!name) return undefined
    const value =
        typeof variable.value === 'string' ? variable.value : variable.value == null ? '' : String(variable.value)
    const type = variable.type === 'default' ? 'default' : 'secret'
    return {
        name,
        type,
        isMasked: type === 'secret',
        hasValue: value.length > 0,
        ...(text(variable.owner, 200) ? { owner: text(variable.owner, 200) } : {})
    }
}

function safeVariables(environment: Environment): SafeVariable[] {
    return (Array.isArray(environment.variables) ? environment.variables : [])
        .slice(0, MAX_VARIABLES)
        .map((variable) => safeVariable(variable))
        .filter((variable): variable is SafeVariable => Boolean(variable))
}

function safeSummary(environment: Environment) {
    const variables = safeVariables(environment)
    const allVariables = Array.isArray(environment.variables) ? environment.variables : []
    const valuesRevision = digest(
        allVariables.map((variable) => ({
            name: variable.name,
            type: variable.type,
            owner: variable.owner ?? null,
            value:
                typeof variable.value === 'string'
                    ? variable.value
                    : variable.value == null
                      ? ''
                      : String(variable.value)
        }))
    )
    return {
        id: environment.id,
        name: text(environment.name, 200),
        isDefault: environment.isDefault === true,
        isArchived: environment.isArchived === true,
        variableCount: allVariables.length,
        secretVariableCount: allVariables.filter((variable) => variable.type === 'secret').length,
        maskedVariableCount: variables.filter((variable) => variable.isMasked).length,
        variablesTruncated: allVariables.length > MAX_VARIABLES,
        revision: digest({
            id: environment.id,
            name: environment.name,
            isDefault: environment.isDefault === true,
            isArchived: environment.isArchived === true,
            updatedAt:
                environment.updatedAt instanceof Date ? environment.updatedAt.toISOString() : environment.updatedAt,
            variables,
            valuesRevision
        })
    }
}

function safeDetail(environment: Environment) {
    const summary = safeSummary(environment)
    return { ...summary, variables: safeVariables(environment) }
}

@Injectable()
export class WorkspaceEnvironmentsManagementService {
    constructor(
        private readonly environments: EnvironmentService,
        private readonly targetResolver: WorkspaceManagementTargetResolver
    ) {}

    async catalog(projectId: string | undefined, input: WorkspaceEnvironmentsCatalogInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireEnvironmentView()
        const user = this.requireUser()
        const page = input.page ?? 1
        const pageSize = Math.min(input.pageSize ?? 20, MAX_PAGE_SIZE)
        const search = input.search?.trim().toLocaleLowerCase()
        const skip = (page - 1) * pageSize
        // XpertWorkspaceBaseService accepts a single transformed where object.
        // Passing an OR array here makes the generic workspace query treat the
        // array indexes as entity fields ("Property 0 was not found"). Read a
        // bounded workspace slice and apply the nullable archive predicate in
        // memory so both false and legacy null values remain visible.
        const result = await this.environments.getAllByWorkspace(
            target.target.workspaceId,
            {
                skip: 0,
                take: MAX_RESOLUTION_ROWS,
                where: {},
                withDeleted: false,
                order: { updatedAt: 'DESC' }
            } as PaginationParams<Environment>,
            false,
            user
        )
        const mapped = (result.items ?? [])
            .filter((environment) => environment.isArchived !== true)
            .map((environment) => safeSummary(environment))
            .filter((environment) => {
                if (!search) return true
                return [environment.id, environment.name]
                    .filter(Boolean)
                    .some((value) => String(value).toLocaleLowerCase().includes(search))
            })
        const items = mapped.slice(skip, skip + pageSize)
        return {
            status: 'ok',
            summary: `Found ${mapped.length} active environments in the workspace.`,
            projectId: target.target.projectId,
            workspaceId: target.target.workspaceId,
            page,
            pageSize,
            total: mapped.length,
            items
        }
    }

    async inspect(projectId: string | undefined, input: WorkspaceEnvironmentInspectInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireEnvironmentView()
        const environment = await this.resolveEnvironment(
            target.target.workspaceId,
            input.environmentRef,
            this.requireUser()
        )
        if (environment.status !== 'ok' || !environment.environment) return environment
        const detail = safeDetail(environment.environment)
        if (input.expectedRevision && input.expectedRevision !== detail.revision)
            return this.revisionConflict(input.expectedRevision, String(detail.revision))
        return {
            status: 'ok',
            summary: `Inspected workspace environment ${environment.environment.id}.`,
            projectId: target.target.projectId,
            workspaceId: target.target.workspaceId,
            environment: detail,
            revision: detail.revision
        }
    }

    async default(projectId: string | undefined, input: WorkspaceEnvironmentDefaultInput): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireEnvironmentView()
        const environment = await this.environments.getDefaultByWorkspace(target.target.workspaceId)
        if (!environment) {
            return {
                status: 'ok',
                summary: 'No default environment is configured for this workspace.',
                projectId: target.target.projectId,
                workspaceId: target.target.workspaceId,
                hasDefault: false,
                environment: null
            }
        }
        const detail = safeDetail(environment)
        if (input.expectedRevision && input.expectedRevision !== detail.revision)
            return this.revisionConflict(input.expectedRevision, String(detail.revision))
        return {
            status: 'ok',
            summary: `The default environment is ${environment.name}.`,
            projectId: target.target.projectId,
            workspaceId: target.target.workspaceId,
            hasDefault: true,
            environment: detail,
            revision: detail.revision
        }
    }

    async setDefault(
        projectId: string | undefined,
        input: WorkspaceEnvironmentSetDefaultInput
    ): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireEnvironmentView()
        const resolved = await this.resolveEnvironment(
            target.target.workspaceId,
            input.environmentRef,
            this.requireUser()
        )
        if (resolved.status !== 'ok' || !resolved.environment) return resolved
        const current = safeDetail(resolved.environment)
        if (input.expectedRevision !== current.revision)
            return this.revisionConflict(input.expectedRevision, current.revision)
        if (resolved.environment.isArchived === true)
            return {
                status: 'rejected',
                summary: 'Archived environments cannot become the workspace default.',
                code: 'environment_archived'
            }
        if (resolved.environment.isDefault === true) {
            return {
                status: 'ok',
                summary: 'The requested environment is already the workspace default.',
                projectId: target.target.projectId,
                workspaceId: target.target.workspaceId,
                applied: false,
                environment: current,
                revision: current.revision
            }
        }
        try {
            await this.environments.setAsDefault(resolved.environment.id)
            const refreshed = await this.resolveEnvironment(
                target.target.workspaceId,
                { id: resolved.environment.id },
                this.requireUser()
            )
            if (refreshed.status !== 'ok' || !refreshed.environment)
                return {
                    status: 'unavailable',
                    summary: 'The default environment may have changed, but the updated state could not be verified.',
                    code: 'environment_default_unknown',
                    outcome: 'unknown',
                    verificationRequired: true,
                    nextStep: 'Inspect the environment before attempting another change.'
                }
            const detail = safeDetail(refreshed.environment)
            return {
                status: 'ok',
                summary: `Set ${refreshed.environment.name} as the workspace default environment.`,
                projectId: target.target.projectId,
                workspaceId: target.target.workspaceId,
                applied: true,
                environment: detail,
                revision: detail.revision
            }
        } catch {
            return {
                status: 'unavailable',
                summary: 'The workspace default environment change has an unknown outcome.',
                code: 'environment_default_update_unknown',
                outcome: 'unknown',
                verificationRequired: true,
                nextStep: 'Inspect the workspace default before attempting another change.'
            }
        }
    }

    async updateVariables(
        projectId: string | undefined,
        input: WorkspaceEnvironmentUpdateVariablesInput
    ): Promise<ManagementResult> {
        const target = await this.resolveTarget(projectId)
        if (target.status !== 'ok') return target
        this.requireEnvironmentView()
        const resolved = await this.resolveEnvironment(
            target.target.workspaceId,
            input.environmentRef,
            this.requireUser()
        )
        if (resolved.status !== 'ok' || !resolved.environment) return resolved
        const current = safeDetail(resolved.environment)
        if (input.expectedRevision !== current.revision)
            return this.revisionConflict(input.expectedRevision, current.revision)
        if (resolved.environment.isArchived === true)
            return {
                status: 'rejected',
                summary: 'Archived environments cannot be updated.',
                code: 'environment_archived'
            }

        const existing = Array.isArray(resolved.environment.variables) ? resolved.environment.variables : []
        const updates = new Map(input.variables.map((variable) => [variable.name, variable.value]))
        for (const name of updates.keys()) {
            const variable = existing.find((item) => item.name === name)
            if (variable?.type === 'secret')
                return {
                    status: 'rejected',
                    summary: `Secret variable '${name}' cannot be changed by this tool.`,
                    code: 'secret_variable_forbidden'
                }
            if (variable?.owner)
                return {
                    status: 'rejected',
                    summary: `Private variable '${name}' cannot be changed by this tool.`,
                    code: 'private_variable_forbidden'
                }
            if (variable && variable.type !== 'default')
                return {
                    status: 'rejected',
                    summary: `Variable '${name}' is not a workspace default variable.`,
                    code: 'variable_type_forbidden'
                }
        }

        const names = new Set(existing.map((variable) => variable.name))
        const variables = existing.map((variable) =>
            updates.has(variable.name)
                ? { ...variable, value: updates.get(variable.name) as string, type: 'default' as const }
                : variable
        )
        for (const variable of input.variables) {
            if (!names.has(variable.name))
                variables.push({ name: variable.name, value: variable.value, type: 'default' as const })
        }
        try {
            await this.environments.update(resolved.environment.id, { variables })
            const refreshed = await this.resolveEnvironment(
                target.target.workspaceId,
                { id: resolved.environment.id },
                this.requireUser()
            )
            if (refreshed.status !== 'ok' || !refreshed.environment)
                return {
                    status: 'unavailable',
                    summary: 'Environment variables may have changed, but the updated state could not be verified.',
                    code: 'environment_variables_unknown',
                    outcome: 'unknown',
                    verificationRequired: true,
                    nextStep: 'Inspect the environment before attempting another change.'
                }
            const detail = safeDetail(refreshed.environment)
            return {
                status: 'ok',
                summary: `Updated ${input.variables.length} non-sensitive environment variable${input.variables.length === 1 ? '' : 's'}.`,
                projectId: target.target.projectId,
                workspaceId: target.target.workspaceId,
                applied: true,
                changedVariableNames: input.variables.map((variable) => variable.name),
                environment: detail,
                revision: detail.revision
            }
        } catch {
            return {
                status: 'unavailable',
                summary: 'The environment variable update has an unknown outcome.',
                code: 'environment_variables_update_unknown',
                outcome: 'unknown',
                verificationRequired: true,
                nextStep: 'Inspect the environment before attempting another change.'
            }
        }
    }

    private async resolveEnvironment(workspaceId: string, ref: WorkspaceEnvironmentRefInput, user: IUser) {
        const result = await this.environments.getAllByWorkspace(
            workspaceId,
            {
                skip: 0,
                take: MAX_RESOLUTION_ROWS,
                where: {},
                withDeleted: false,
                order: { updatedAt: 'DESC' }
            } as PaginationParams<Environment>,
            false,
            user
        )
        const matches = (result.items ?? [])
            .filter((environment) => environment.isArchived !== true)
            .filter((environment) => {
                if (ref.id) return environment.id === ref.id
                return environment.name === ref.name
            })
        if (!matches.length)
            return { status: 'not_found' as const, summary: 'No workspace environment matched the provided reference.' }
        if (matches.length > 1)
            return {
                status: 'ambiguous' as const,
                summary: 'Multiple workspace environments matched the provided name.',
                candidates: matches.slice(0, 20).map((environment) => safeSummary(environment))
            }
        return { status: 'ok' as const, summary: 'Resolved one workspace environment.', environment: matches[0] }
    }

    private requireUser(): IUser {
        const user = RequestContext.currentUser()
        if (!user?.id)
            throw new BadRequestException(
                'Authenticated request context is required for workspace environment management.'
            )
        return user
    }

    private requireEnvironmentView() {
        RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT, true)
    }

    private async resolveTarget(projectId?: string) {
        return this.targetResolver.resolve(projectId)
    }

    private revisionConflict(expectedRevision: string, currentRevision: string): ManagementResult {
        return {
            status: 'conflict',
            summary: 'The environment changed after it was inspected. Refresh before continuing.',
            code: 'revision_conflict',
            expectedRevision,
            currentRevision
        }
    }
}
