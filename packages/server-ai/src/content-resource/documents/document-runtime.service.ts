import { capabilityMethodFor } from '../../shared/runtime/capability-method'
import { Injectable } from '@nestjs/common'
import {
    ContentDocumentsRuntimeCapability,
    ContentResourceProviderRegistry,
    type ContentDocumentsApi
} from '@xpert-ai/plugin-sdk'
import { RuntimeCapabilityProvider } from '../../shared/runtime'
import { publishedDocument } from './published-document'
import { ContentDocumentService, contentDocumentDescriptor } from './document.service'
import { ContentDocumentReview } from './document-review.service'
import { ContentDocumentLifecycle } from './document-lifecycle.service'
import { ContentDocumentComments } from './document-comments.service'
import { ContentDocumentLocations } from './document-location.service'
import { ContentDocumentHierarchy } from './document-hierarchy.service'

const CapabilityMethod = capabilityMethodFor(ContentDocumentsRuntimeCapability)

@Injectable()
@RuntimeCapabilityProvider(ContentDocumentsRuntimeCapability)
export class ContentDocumentsRuntimeService implements ContentDocumentsApi {
    @CapabilityMethod({ access: 'read' })
    async validateImport(input: Parameters<ContentDocumentsApi['validateImport']>[0]) {
        await this.documents.access.check(input)
        this.documents.models.getTextModel(input.modelKey, input.actor.organizationId).initialize(input.markdown)
    }
    constructor(
        private readonly documents: ContentDocumentService,
        private readonly review: ContentDocumentReview,
        private readonly lifecycle: ContentDocumentLifecycle,
        private readonly threads: ContentDocumentComments,
        private readonly locations: ContentDocumentLocations,
        private readonly pages: ContentDocumentHierarchy,
        private readonly providers: ContentResourceProviderRegistry
    ) {}
    @CapabilityMethod({ access: 'read' })
    hierarchy(input: Parameters<ContentDocumentsApi['hierarchy']>[0]) {
        return this.pages.hierarchy(input)
    }
    @CapabilityMethod({ access: 'write' })
    createChild(input: Parameters<ContentDocumentsApi['createChild']>[0]) {
        return this.pages.createChild(input)
    }
    @CapabilityMethod({ access: 'read' })
    list(input: Parameters<ContentDocumentsApi['list']>[0]) {
        return this.documents.list(input)
    }
    @CapabilityMethod({ access: 'write' })
    move(input: Parameters<ContentDocumentsApi['move']>[0]) {
        return this.locations.move(input)
    }
    restore: ContentDocumentsApi['restore'] = (input) => this.lifecycle.restore(input)
    reconcile: ContentDocumentsApi['reconcile'] = (input) => this.lifecycle.reconcile(input)
    @CapabilityMethod({ access: 'write' })
    setDeleted(input: Parameters<ContentDocumentsApi['setDeleted']>[0]) {
        return this.lifecycle.setDeleted(input)
    }
    @CapabilityMethod({ access: 'read' })
    comments(input: Parameters<ContentDocumentsApi['comments']>[0]) {
        return this.threads.comments(input)
    }
    comment: ContentDocumentsApi['comment'] = (input) => this.threads.comment(input)
    resolveComment: ContentDocumentsApi['resolveComment'] = (input) => this.threads.resolveComment(input)
    @CapabilityMethod({ access: 'write' })
    register(input: Parameters<ContentDocumentsApi['register']>[0]) {
        return this.documents.register(input)
    }
    @CapabilityMethod({ access: 'read' })
    async get(input: Parameters<ContentDocumentsApi['get']>[0]) {
        const published = await publishedDocument(this.documents.store, this.providers, input)
        if (!published) return this.documents.get(input)
        const { document, markdown } = published
        // Recreate the read-only state from display text. Stored CRDT history stays private.
        const model = this.documents.models.getTextModel(document.modelKey, input.actor.organizationId)
        const stateBase64 = model.initialize(markdown)
        return {
            document: contentDocumentDescriptor(document),
            markdown,
            stateBase64,
            blocks: model.read(stateBase64).blocks,
            canWrite: false,
            externalChange: false
        }
    }
    @CapabilityMethod({ access: 'write' })
    session(input: Parameters<ContentDocumentsApi['session']>[0]) {
        return this.documents.session(input)
    }
    @CapabilityMethod({ access: 'write' })
    update(input: Parameters<ContentDocumentsApi['update']>[0]) {
        return this.documents.update(input)
    }
    @CapabilityMethod({ access: 'read' })
    history(input: Parameters<ContentDocumentsApi['history']>[0]) {
        return this.documents.history(input)
    }
    @CapabilityMethod({ access: 'read' })
    preview(input: Parameters<ContentDocumentsApi['preview']>[0]) {
        return this.documents.preview(input)
    }
    @CapabilityMethod({ access: 'write' })
    checkpoint(input: Parameters<ContentDocumentsApi['checkpoint']>[0]) {
        return this.documents.checkpoint(input)
    }
    @CapabilityMethod({ access: 'write' })
    relocate(input: Parameters<ContentDocumentsApi['relocate']>[0]) {
        return this.documents.relocate(input)
    }
    @CapabilityMethod({ access: 'read' })
    proposals(input: Parameters<ContentDocumentsApi['proposals']>[0]) {
        return this.review.proposals(input)
    }
    propose: ContentDocumentsApi['propose'] = (input) => this.review.propose(input)
    decide: ContentDocumentsApi['decide'] = (input) => this.review.decide(input)
}
