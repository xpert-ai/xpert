import { AIPermissionsEnum, type XpertViewHostContext } from '@xpert-ai/contracts'
import type { PublicPluginView, PublicPluginViews } from '@xpert-ai/server-core'
import { projectViewActions } from '../xpert-project/services/project-action.policy'

const slot = 'project.content'

/** The loader owns the package name. Neither manifest keys nor action keys may contain the separator. */
export function pluginReadKey(view: Pick<PublicPluginView, 'systemPlugin' | 'viewKey'>, action?: string) {
    return `project.plugin:${view.systemPlugin}:${view.viewKey}${action ? ':' + action : ''}.read` as const
}

export class ProjectPluginReads {
    readonly permissions = new Set<ReturnType<typeof pluginReadKey>>()
    readonly views = new Map<string, PublicPluginView>()

    private constructor(declarations: PublicPluginView[]) {
        for (const view of declarations) {
            if (view.slot !== slot || projectViewActions.some((builtin) => builtin.viewKey === view.viewKey)) continue
            this.views.set(view.viewKey, view)
            this.permissions.add(pluginReadKey(view))
            for (const key of view.actions.keys()) this.permissions.add(pluginReadKey(view, key))
        }
    }

    static readonly empty = new ProjectPluginReads([])

    static async load(catalog: PublicPluginViews | undefined, context: XpertViewHostContext, viewKey?: string) {
        if (!catalog) return this.empty
        const views = await catalog.list(context, slot, AIPermissionsEnum.XPERT_PROJECT_VIEW, viewKey)
        return new ProjectPluginReads(views)
    }

    allows(action: string) {
        const keys: ReadonlySet<string> = this.permissions
        return keys.has(action)
    }

    visible(allowed: Readonly<Record<string, boolean>>) {
        return Array.from(this.views.values())
            .filter((view) => allowed[pluginReadKey(view)] === true)
            .map((view) => ({
                slot: view.slot,
                viewKey: view.viewKey,
                readActions: Array.from(view.actions.keys()).filter((key) => allowed[pluginReadKey(view, key)] === true)
            }))
    }
}
