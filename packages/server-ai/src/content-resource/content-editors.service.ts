import { capabilityMethodFor } from '../shared/runtime/capability-method'
import { VIEW_RUNTIME_FACTORY } from '@xpert-ai/server-core'
import { ScopedViewRuntimeFactory } from '../shared/runtime/caller-capabilities'
import { BadRequestException, Inject, Injectable } from '@nestjs/common'
import { t } from 'i18next'
import { CONTENT_CATALOG_PROVIDER } from '@xpert-ai/contracts'
import {
    ContentEditorRegistry,
    ContentResourceProviderRegistry,
    ContentEditorsRuntimeCapability,
    isFileContentEditor,
    isResourceContentEditor,
    supportsContentModel,
    RuntimeCapabilityProvider,
    type ContentEditorsApi,
    type ContentEditorResolution,
    type ContentEditorInput,
    type IContentResourceProvider
} from '@xpert-ai/plugin-sdk'
import { ContentEditorPreferences } from './catalog/editor-preferences.service'
import { ContentResourceService } from './content-resource.service'
import { ContentDocumentAccess } from './documents/document-access.service'
import { ContentFileEditors } from './content-file-editors.service'

const CapabilityMethod = capabilityMethodFor(ContentEditorsRuntimeCapability)

/** The platform routes metadata and bytes; concrete edit semantics stay in the editor plugin. */
@Injectable()
@RuntimeCapabilityProvider(ContentEditorsRuntimeCapability)
export class ContentEditorsService implements ContentEditorsApi {
    constructor(
        private readonly editors: ContentEditorRegistry,
        private readonly resources: ContentResourceService,
        private readonly providers: ContentResourceProviderRegistry,
        private readonly access: ContentDocumentAccess,
        private readonly defaults: ContentEditorPreferences,
        private readonly workspace: ContentFileEditors,
        @Inject(VIEW_RUNTIME_FACTORY) private readonly views?: ScopedViewRuntimeFactory
    ) {}
    @CapabilityMethod({ access: 'read' })
    preferences(input: Parameters<ContentEditorsApi['preferences']>[0]) {
        return this.defaults.get(input)
    }
    @CapabilityMethod({ access: 'write' })
    setPreference(input: Parameters<ContentEditorsApi['setPreference']>[0]) {
        return this.defaults.set(input)
    }
    @CapabilityMethod({ access: 'read', resource: ['describe', 'read', 'write', 'session'] })
    async list(scope: Parameters<ContentEditorsApi['list']>[0]) {
        await this.access.check(scope)
        return this.editors.listRegistrations(scope.actor.organizationId).map(({ strategy }) => strategy.descriptor)
    }
    @CapabilityMethod({ access: 'write' })
    async prepare(input: Parameters<ContentEditorsApi['prepare']>[0]) {
        await this.access.check(input, true)
        const editor = this.editors.get(input.editorKey, input.actor.organizationId)
        if (!isFileContentEditor(editor)) throw this.unavailable()
        const buffer = input.buffer ?? (await editor.create())
        await editor.validateFile(buffer)
        return { registration: editor.descriptor, buffer }
    }
    private async authorized(input: ContentEditorInput, write = false, provider?: IContentResourceProvider) {
        const permissions = await this.access.check(input, write)
        // A reload or organization override must not transfer a decision to a new provider.
        const current = () => {
            try {
                return this.providers.get(input.source.providerKey, input.actor.organizationId)
            } catch {
                return this.access.denied()
            }
        }
        const owner = provider ?? current()
        const resource = await this.resources.authorize({
            ...input.source,
            actor: input.actor,
            operation: write ? 'write' : 'read'
        })
        const source = owner.editor
        if (!source) throw this.unavailable()
        if (owner !== current()) this.access.denied()
        const scope = {
            actor: input.actor,
            projectId: input.projectId,
            assistantId: input.assistantId,
            sourceResourceId: input.source.resourceId
        }
        const file = await ScopedViewRuntimeFactory.forProvider(
            this.views,
            this.providers,
            owner,
            { operation: 'describe', projectId: scope.projectId },
            (...runtime) => source.describe(scope, ...runtime)
        )
        if (file.projectId !== input.projectId) this.access.denied()
        const editor = this.editors.get(file.editorKey, input.actor.organizationId)
        const registration = editor.descriptor
        return {
            owner,
            source,
            scope,
            editor,
            result: {
                registration,
                file,
                canWrite: permissions.canWrite && resource.canWrite,
                viewKey: `${registration.view.providerKey}__${registration.view.viewKey}`
            }
        }
    }
    @CapabilityMethod({ access: 'read' })
    async resolve(input: ContentEditorInput): Promise<ContentEditorResolution> {
        await this.access.check(input)
        const provider =
            input.source.providerKey === CONTENT_CATALOG_PROVIDER
                ? undefined
                : this.providers.get(input.source.providerKey, input.actor.organizationId)
        if (input.source.providerKey === CONTENT_CATALOG_PROVIDER || provider?.catalog) {
            const item =
                input.source.providerKey === CONTENT_CATALOG_PROVIDER
                    ? await this.resources.catalog.get({ ...input, contentId: input.source.resourceId })
                    : await this.resources.catalog.register(input)
            if (item.deleted) throw this.unavailable()
            const editors = this.editors
                .listRegistrations(input.actor.organizationId)
                .map((item) => item.strategy)
                .filter(isResourceContentEditor)
                .map((item) => item.descriptor)
                .filter((editor) => supportsContentModel(editor, item, 'view'))
                .sort((a, b) => a.key.localeCompare(b.key))
            // Indexed legacy text/file entries still use their original codec and document ID.
            // Do not create a resource editor or a second collaboration stream for the backfill.
            const native = !editors.length
                ? this.providers.get(item.resourceRef.providerKey, input.actor.organizationId)
                : undefined
            if (native?.editor) {
                const legacy = await this.authorized({ ...input, source: item.resourceRef }, false, native)
                if (input.editorKey && input.editorKey !== legacy.result.registration.key) throw this.unavailable()
                return {
                    ...legacy.result,
                    resource: item,
                    selectionId: item.resourceRef.resourceId,
                    parameters: {
                        contentProvider: item.resourceRef.providerKey,
                        contentId: item.contentId,
                        contentTitle: item.title
                    }
                }
            }
            const preferredKeys = [...(await this.defaults.keys(input, item)), item.defaultEditorKey]
            const registration = input.editorKey
                ? editors.find((editor) => editor.key === input.editorKey)
                : (preferredKeys.map((key) => editors.find((editor) => editor.key === key)).find(Boolean) ?? editors[0])
            if (!registration) throw this.unavailable()
            return {
                registration,
                resource: item,
                canWrite: item.canWrite && supportsContentModel(registration, item, 'edit'),
                editors,
                viewKey: `${registration.view.providerKey}__${registration.view.viewKey}`,
                selectionId: item.resourceRef.resourceId,
                parameters: {
                    contentProvider: item.resourceRef.providerKey,
                    contentId: item.contentId,
                    contentTitle: item.title,
                    contentEditor: registration.key
                }
            }
        }
        return (await this.authorized(input, false, provider)).result
    }
    @CapabilityMethod({ access: 'read' })
    async read(input: ContentEditorInput) {
        const { owner, source, scope, editor, result } = await this.authorized(input)
        if (!source.files || !isFileContentEditor(editor)) throw this.unavailable()
        const file = await ScopedViewRuntimeFactory.forProvider(
            this.views,
            this.providers,
            owner,
            {
                operation: 'read',
                projectId: scope.projectId,
                path: result.file.path,
                resourceId: scope.sourceResourceId
            },
            (...runtime) => source.files!.read(scope, ...runtime)
        )
        await editor.validateFile(file.buffer)
        return {
            ...result,
            ...file,
            collaboration: !!source.createSession,
            reference: {
                ...input.actor,
                source: 'platform.workspace.files' as const,
                catalog: 'projects' as const,
                projectId: input.projectId,
                scopeId: input.projectId,
                filePath: result.file.path,
                workspacePath: result.file.path
            }
        }
    }
    @CapabilityMethod({ access: 'read' })
    async resolveFile(input: Parameters<ContentEditorsApi['resolveFile']>[0]) {
        const source = await this.workspace.owner(input)
        if (source && input.projectId) return this.resolve({ ...input, projectId: input.projectId, source })
        const { buffer: _buffer, revision: _revision, ...resolution } = await this.workspace.read(input)
        return resolution
    }
    @CapabilityMethod({ access: 'read' })
    readFile(input: Parameters<ContentEditorsApi['readFile']>[0]) {
        return this.workspace.read(input)
    }
    @CapabilityMethod({ access: 'write' })
    writeFile(input: Parameters<ContentEditorsApi['writeFile']>[0]) {
        return this.workspace.write(input)
    }
    @CapabilityMethod({ access: 'write' })
    async createSession(input: ContentEditorInput) {
        const { owner, source, scope } = await this.authorized(input)
        if (!source.createSession) throw this.unavailable()
        return ScopedViewRuntimeFactory.forProvider(
            this.views,
            this.providers,
            owner,
            { operation: 'session', projectId: scope.projectId, resourceId: scope.sourceResourceId },
            (...runtime) => source.createSession!(scope, ...runtime)
        )
    }
    @CapabilityMethod({ access: 'write' })
    async write(input: Parameters<ContentEditorsApi['write']>[0]) {
        const { owner, source, scope, editor, result } = await this.authorized(input, true)
        if (!result.canWrite) this.access.denied()
        if (!source.files || !isFileContentEditor(editor)) throw this.unavailable()
        await editor.validateFile(input.buffer)
        return ScopedViewRuntimeFactory.forProvider(
            this.views,
            this.providers,
            owner,
            {
                operation: 'write',
                projectId: scope.projectId,
                path: result.file.path,
                resourceId: scope.sourceResourceId
            },
            (...runtime) =>
                source.files!.write(
                    { ...scope, buffer: input.buffer, expectedRevision: input.expectedRevision },
                    ...runtime
                )
        )
    }
    private unavailable() {
        return new BadRequestException(t('server-ai:Error.ContentEditorUnavailable'))
    }
}
