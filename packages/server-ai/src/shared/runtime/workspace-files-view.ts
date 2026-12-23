import { ForbiddenException } from '@nestjs/common'
import { WorkspaceFilesRuntimeCapability, type WorkspaceAppDataOptions } from '@xpert-ai/plugin-sdk'
import type { WorkspaceFilesRuntimeCapabilityService } from './workspace-files-runtime-capability.service'
import { resourceSnapshot } from './workspace-files-runtime-scope'
import { viewDefaults, type ViewBinding } from './view-domain-bindings'

export const workspaceFilesView: ViewBinding = {
    // Download handlers may materialize an export in the authorized workspace.
    download: ['uploadBuffer', 'writeRuntimeBuffer'],
    adapt(scope, action) {
        const service = scope.parent.get<WorkspaceFilesRuntimeCapabilityService>(WorkspaceFilesRuntimeCapability.id)
        const { view, userId, tenantId, organizationId } = scope.chain[0]
        if (!service || !view) return
        const context = view.context
        const files = context.runtimeScope?.workspaceFiles
        const defaults = viewDefaults(scope)
        const api = service.createScopedApi({
            ...defaults,
            catalog: files?.catalog,
            scopeId: files?.scopeId,
            isolateByUser: files?.isolateByUser
        })
        if (scope.resource) return { source: resourceSnapshot(api, scope.resource) }
        const source: Record<string, unknown> = {}
        if (api.appData)
            source.appData = (options: WorkspaceAppDataOptions) => {
                const caller = scope.chain[0]
                if (!options) throw new ForbiddenException()
                const { pluginName, projectId, requireUserIsolation } = options
                if (pluginName !== caller.pluginName || (projectId && projectId !== defaults?.projectId))
                    throw new ForbiddenException()
                const storage = api.appData({
                    pluginName: caller.pluginName,
                    projectId,
                    requireUserIsolation
                })
                return Object.freeze({
                    read: storage.read.bind(storage),
                    list: storage.list.bind(storage),
                    ...(action
                        ? {
                              write: storage.write.bind(storage),
                              remove: storage.remove.bind(storage),
                              mkdir: storage.mkdir.bind(storage),
                              withLock: storage.withLock.bind(storage)
                          }
                        : {})
                })
            }
        for (const [name, method] of Object.entries(api)) {
            if (name === 'appData' || typeof method !== 'function') continue
            source[name] = (...args: unknown[]) => {
                const input = args[0]
                if (input && typeof input === 'object' && 'catalog' in input && input.catalog === 'users') {
                    if (!userId || !('userId' in input) || input.userId !== userId) throw new ForbiddenException()
                    const personal = service.createScopedApi({
                        tenantId,
                        organizationId,
                        userId,
                        catalog: 'users',
                        scopeId: userId
                    })
                    return Reflect.apply(Reflect.get(personal, name), personal, args)
                }
                return Reflect.apply(method, api, args)
            }
        }
        return { source }
    }
}
