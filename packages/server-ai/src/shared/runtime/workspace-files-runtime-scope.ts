// Invariants: file references may narrow paths, but never replace the host-bound owner or catalog.
import type { ResourceScope } from './capability-binding-registry'
import type { WorkspaceFilesApi, WorkspaceFileScope } from '@xpert-ai/plugin-sdk'
import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { t } from 'i18next'

/**
 * Runtime workspace defaults captured from the current Agent execution.
 *
 * These values let plugin code pass simple paths while the platform supplies
 * tenant, user, project/Xpert scope, and sandbox workspace root information.
 */
export type WorkspaceFilesRuntimeDefaults = WorkspaceFileScope & {
    conversationId?: string | null
    workspaceRoot?: string | null
    workspacePath?: string | null
}

/**
 * Internal, server-only source evidence used by Sandbox Jobs when a system
 * Runtime Provider supports read-only seekable inputs.
 */
export type WorkspaceReadOnlyFileSource = {
    serverPath: string
    hostPath: string
    size: number
    mtimeMs: number
    device: number
    inode: number
}

function normalizeOptionalString(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function applyRuntimeScopeDefaults<T extends WorkspaceFileScope>(
    input: T,
    defaults: WorkspaceFilesRuntimeDefaults
): T {
    const scoped = { ...input } as T & WorkspaceFileScope & { conversationId?: string | null }
    assertRuntimeScopeMatch('tenantId', scoped.tenantId, defaults.tenantId)
    assertRuntimeScopeMatch('organizationId', scoped.organizationId, defaults.organizationId)
    // A shared Project reference records its storage creator, not the reader.
    // Project membership is checked against RequestContext at file access time.
    const sharedProject =
        scoped.catalog === 'projects' || (!scoped.catalog && !!(scoped.projectId ?? defaults.projectId))
    if (!sharedProject) assertRuntimeScopeMatch('userId', scoped.userId, defaults.userId)
    scoped.tenantId = normalizeOptionalString(scoped.tenantId) ?? normalizeOptionalString(defaults.tenantId)
    // Organization is part of the same trusted runtime boundary as tenant and
    // must survive portable-reference replay and delayed jobs.
    scoped.organizationId =
        normalizeOptionalString(scoped.organizationId) ?? normalizeOptionalString(defaults.organizationId)
    scoped.userId = normalizeOptionalString(scoped.userId) ?? normalizeOptionalString(defaults.userId)
    assertRuntimeScopeMatch('conversationId', scoped.conversationId, defaults.conversationId)

    const requestedCatalog = normalizeOptionalString(scoped.catalog) as WorkspaceFileScope['catalog']
    const defaultCatalog = normalizeOptionalString(defaults.catalog) as WorkspaceFileScope['catalog']
    const defaultScopeId = normalizeOptionalString(defaults.scopeId)
    const defaultWorkspaceId = normalizeOptionalString(defaults.workspaceId)
    const defaultProjectId = normalizeOptionalString(defaults.projectId)
    const defaultXpertId = normalizeOptionalString(defaults.xpertId)

    // Foreground Assistants (bound without a Project) may explicitly opt into their own authoring
    // workspace's shared `workspaces` volume by passing `catalog: 'workspaces'`.
    if (
        requestedCatalog === 'workspaces' &&
        !defaultProjectId &&
        defaultCatalog !== 'users' &&
        (defaultWorkspaceId || defaultXpertId || defaultCatalog)
    ) {
        if (!defaultWorkspaceId) {
            throw new BadRequestException(t('server-ai:Error.WorkspaceFileAccessDenied'))
        }
        const requestedWorkspaceId = normalizeOptionalString(scoped.workspaceId)
        const requestedScopeId = normalizeOptionalString(scoped.scopeId)
        const requestedXpertId = normalizeOptionalString(scoped.xpertId)
        if (
            (requestedWorkspaceId && requestedWorkspaceId !== defaultWorkspaceId) ||
            (requestedScopeId && requestedScopeId !== defaultWorkspaceId) ||
            (requestedXpertId && defaultXpertId && requestedXpertId !== defaultXpertId) ||
            normalizeOptionalString(scoped.projectId) ||
            normalizeOptionalString(scoped.knowledgeId) ||
            normalizeOptionalString(scoped.rootId) ||
            scoped.isolateByUser === true
        ) {
            throw new BadRequestException('Workspace file scope is outside the current execution scope')
        }
        scoped.conversationId = normalizeOptionalString(scoped.conversationId)
        scoped.catalog = 'workspaces'
        scoped.workspaceId = defaultWorkspaceId
        scoped.scopeId = defaultWorkspaceId
        scoped.projectId = undefined
        scoped.xpertId = undefined
        scoped.knowledgeId = undefined
        scoped.rootId = undefined
        scoped.isolateByUser = false
        return scoped
    }

    scoped.conversationId =
        normalizeOptionalString(scoped.conversationId) ?? normalizeOptionalString(defaults.conversationId)

    if (defaultCatalog) {
        if (requestedCatalog && requestedCatalog !== defaultCatalog) {
            throw new BadRequestException(
                t('server-ai:Error.WorkspaceFileCatalogOutsideExecutionScope', {
                    defaultValue: 'Workspace file catalog is outside the current execution scope'
                })
            )
        }
        scoped.catalog = defaultCatalog
    }
    if (defaultScopeId) {
        const requestedScopeId = normalizeOptionalString(scoped.scopeId)
        if (requestedScopeId && requestedScopeId !== defaultScopeId) {
            throw new BadRequestException(
                t('server-ai:Error.WorkspaceFileScopeOutsideExecutionScope', {
                    defaultValue: 'Workspace file scopeId is outside the current execution scope'
                })
            )
        }
        scoped.scopeId = defaultScopeId
        if (defaultCatalog === 'projects') {
            assertRuntimeScopeMatch('projectId', scoped.projectId, defaults.projectId ?? defaultScopeId)
        } else if (defaultCatalog === 'xperts' || defaultCatalog === 'user-xperts') {
            assertRuntimeScopeMatch('xpertId', scoped.xpertId, defaults.xpertId ?? defaultScopeId)
        }
    }

    const boundScope = resolveBoundRuntimeWorkspaceScope(defaults)
    if (boundScope) {
        assertBoundRuntimeWorkspaceScope(scoped, boundScope)
        if (boundScope.catalog === 'workspaces') scoped.workspaceId = boundScope.workspaceId
        scoped.catalog = boundScope.catalog
        scoped.scopeId = boundScope.scopeId
        scoped.projectId = boundScope.projectId
        scoped.xpertId = boundScope.xpertId
        scoped.knowledgeId = undefined
        scoped.rootId = undefined
        scoped.isolateByUser = boundScope.isolateByUser
        return scoped
    }

    if (!hasExplicitWorkspaceScope(scoped)) {
        const projectId = normalizeOptionalString(defaults.projectId)
        const xpertId = normalizeOptionalString(defaults.xpertId)
        if (defaultCatalog && defaultScopeId) {
            scoped.catalog = defaultCatalog
            scoped.scopeId = defaultScopeId
            if (defaultCatalog === 'projects') {
                scoped.projectId = projectId ?? defaultScopeId
            } else if (defaultCatalog === 'xperts' || defaultCatalog === 'user-xperts') {
                scoped.xpertId = xpertId ?? defaultScopeId
                if (defaultCatalog === 'xperts') {
                    scoped.isolateByUser = defaults.isolateByUser ?? false
                }
            }
        } else if (projectId) {
            scoped.projectId = projectId
        } else if (xpertId) {
            scoped.xpertId = xpertId
            scoped.isolateByUser = scoped.isolateByUser ?? false
        }
    } else if (!normalizeOptionalString(scoped.scopeId)) {
        const catalog = normalizeOptionalString(scoped.catalog)
        if (catalog === 'workspaces') {
            scoped.scopeId = normalizeOptionalString(scoped.workspaceId)
        } else if (catalog === 'projects' && !normalizeOptionalString(scoped.projectId)) {
            scoped.projectId = normalizeOptionalString(defaults.projectId)
        } else if ((catalog === 'xperts' || catalog === 'user-xperts') && !normalizeOptionalString(scoped.xpertId)) {
            scoped.xpertId = normalizeOptionalString(defaults.xpertId)
            if (catalog === 'xperts') {
                scoped.isolateByUser = scoped.isolateByUser ?? false
            }
        }
    }

    return scoped
}

type BoundRuntimeWorkspaceScope = Pick<
    WorkspaceFileScope,
    'catalog' | 'workspaceId' | 'scopeId' | 'projectId' | 'xpertId' | 'isolateByUser'
> & {
    catalog: 'projects' | 'xperts' | 'user-xperts' | 'users' | 'workspaces'
    scopeId: string
}

function resolveBoundRuntimeWorkspaceScope(defaults: WorkspaceFilesRuntimeDefaults): BoundRuntimeWorkspaceScope | null {
    const projectId = normalizeOptionalString(defaults.projectId)
    const xpertId = normalizeOptionalString(defaults.xpertId)
    const requestedCatalog = normalizeOptionalString(defaults.catalog)
    const requestedScopeId = normalizeOptionalString(defaults.scopeId)
    if (requestedCatalog === 'users') {
        const userId = normalizeOptionalString(defaults.userId)
        if (!userId || requestedScopeId !== userId || projectId || xpertId) {
            throw new BadRequestException(
                t('server-ai:Error.McpPersonalFilesIdentityRequired', {
                    defaultValue: 'Personal MCP files require an authenticated user and no Project or Xpert binding.'
                })
            )
        }
        return { catalog: 'users', scopeId: userId, projectId: undefined, xpertId: undefined, isolateByUser: false }
    }

    if (projectId) {
        if (
            (requestedCatalog && requestedCatalog !== 'projects') ||
            (requestedScopeId && requestedScopeId !== projectId)
        ) {
            throw new BadRequestException('Workspace runtime Project scope is inconsistent')
        }
        return {
            catalog: 'projects',
            scopeId: projectId,
            projectId,
            xpertId,
            isolateByUser: false
        }
    }

    if (requestedCatalog === 'workspaces') {
        const workspaceId = normalizeOptionalString(defaults.workspaceId)
        if (
            !workspaceId ||
            !defaults.organizationId ||
            !defaults.userId ||
            !defaults.tenantId ||
            (requestedScopeId && requestedScopeId !== workspaceId)
        )
            throw new BadRequestException(t('server-ai:Error.WorkspaceFileAccessDenied'))
        return {
            catalog: requestedCatalog,
            workspaceId,
            scopeId: workspaceId,
            projectId: undefined,
            xpertId: undefined,
            isolateByUser: false
        }
    }
    if (!xpertId) {
        return null
    }
    const catalog = requestedCatalog ?? (defaults.isolateByUser ? 'user-xperts' : 'xperts')
    if ((catalog !== 'xperts' && catalog !== 'user-xperts') || (requestedScopeId && requestedScopeId !== xpertId)) {
        throw new BadRequestException('Workspace runtime Xpert scope is inconsistent')
    }
    return {
        catalog,
        scopeId: xpertId,
        projectId: undefined,
        xpertId,
        isolateByUser: catalog === 'user-xperts'
    }
}

function assertBoundRuntimeWorkspaceScope(scope: WorkspaceFileScope, bound: BoundRuntimeWorkspaceScope) {
    const requestedCatalog = normalizeOptionalString(scope.catalog)
    const requestedScopeId = normalizeOptionalString(scope.scopeId)
    const requestedProjectId = normalizeOptionalString(scope.projectId)
    const requestedXpertId = normalizeOptionalString(scope.xpertId)
    const hasForeignScope = Boolean(
        normalizeOptionalString(scope.knowledgeId) ||
        normalizeOptionalString(scope.rootId) ||
        (bound.catalog === 'projects' ? false : requestedProjectId)
    )
    if (
        (bound.catalog === 'workspaces' && scope.workspaceId && scope.workspaceId !== bound.workspaceId) ||
        (requestedCatalog && requestedCatalog !== bound.catalog) ||
        (requestedScopeId && requestedScopeId !== bound.scopeId) ||
        (requestedProjectId && requestedProjectId !== bound.projectId) ||
        (requestedXpertId && requestedXpertId !== bound.xpertId) ||
        (typeof scope.isolateByUser === 'boolean' && scope.isolateByUser !== bound.isolateByUser) ||
        hasForeignScope
    ) {
        throw new BadRequestException('Workspace file scope is outside the current execution scope')
    }
}

function assertRuntimeScopeMatch(
    field: 'tenantId' | 'organizationId' | 'userId' | 'projectId' | 'xpertId' | 'conversationId',
    requested: string | null | undefined,
    authoritative: string | null | undefined
) {
    const requestedValue = normalizeOptionalString(requested)
    const authoritativeValue = normalizeOptionalString(authoritative)
    if (requestedValue && authoritativeValue && requestedValue !== authoritativeValue) {
        throw new BadRequestException(
            t('server-ai:Error.WorkspaceFileFieldOutsideExecutionScope', {
                field,
                defaultValue: 'Workspace file {{field}} is outside the current execution scope'
            })
        )
    }
}

function hasExplicitWorkspaceScope(scope: WorkspaceFileScope) {
    return Boolean(
        normalizeOptionalString(scope.catalog) ||
        normalizeOptionalString(scope.workspaceId) ||
        normalizeOptionalString(scope.scopeId) ||
        normalizeOptionalString(scope.projectId) ||
        normalizeOptionalString(scope.knowledgeId) ||
        normalizeOptionalString(scope.rootId) ||
        normalizeOptionalString(scope.xpertId)
    )
}

export function normalizeRequiredWorkspaceFilePath(value: unknown) {
    const normalized = normalizeOptionalString(value)?.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '')
    if (!normalized || normalized === '.' || normalized.split('/').includes('..')) {
        throw new BadRequestException(
            t('server-ai:Error.WorkspaceFilePathRequired', { defaultValue: 'workspace file path is required' })
        )
    }
    return normalized
}

export function resourceSnapshot(
    files: WorkspaceFilesApi,
    { projectId }: ResourceScope
): Pick<WorkspaceFilesApi, 'uploadBuffer'> | undefined {
    if (!projectId || !files.uploadBuffer) return
    return {
        uploadBuffer(input) {
            const request = { ...input }
            if (request.catalog !== 'projects' || request.projectId !== projectId || request.scopeId !== projectId)
                throw new ForbiddenException()
            return files.uploadBuffer(request)
        }
    }
}
