import { capabilityMethodFor } from '../shared/runtime/capability-method'
import { VIEW_RUNTIME_FACTORY } from '@xpert-ai/server-core'
import { ScopedViewRuntimeFactory } from '../shared/runtime/caller-capabilities'
import { ContentIdentityService } from './content-identity.service'
import { ForbiddenException, Inject, Injectable } from '@nestjs/common'
import {
    ContentResourceProviderRegistry,
    ContentResourcesRuntimeCapability,
    type ContentResourceRequest,
    type ContentResourcesApi
} from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { RuntimeCapabilityProvider } from '../shared/runtime/runtime-capability-provider.decorator'
import { ContentCatalogService } from './catalog/content-catalog.service'
import { ConversationResourceService } from './discovery/conversation-resource.service'

const CapabilityMethod = capabilityMethodFor(ContentResourcesRuntimeCapability)

@Injectable()
@RuntimeCapabilityProvider(ContentResourcesRuntimeCapability)
export class ContentResourceService implements ContentResourcesApi {
    constructor(
        readonly identities: ContentIdentityService,
        private readonly providers: ContentResourceProviderRegistry,
        readonly catalog: ContentCatalogService,
        readonly discovery: ConversationResourceService,
        @Inject(VIEW_RUNTIME_FACTORY) private readonly views?: ScopedViewRuntimeFactory
    ) {}

    @CapabilityMethod({ access: 'read' })
    async authorize(input: ContentResourceRequest) {
        const principal = await this.identities.principal(input.actor)
        let provider
        try {
            provider = this.providers.get(input.providerKey, input.actor.organizationId)
        } catch {
            throw this.denied()
        }
        return ScopedViewRuntimeFactory.forProvider(
            this.views,
            this.providers,
            provider,
            { operation: 'describe' },
            (...runtime) => provider.authorize({ ...input, principal }, ...runtime)
        )
    }

    private denied() {
        return new ForbiddenException(t('server-ai:Error.ContentAccessDenied'))
    }
}
