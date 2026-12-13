import type { DefaultModelRole } from '@xpert-ai/contracts'
import { LegacyProviderRole, ICopilotModel, ICopilotWithProvider } from '@xpert-ai/contracts'
import { Expose, Exclude } from 'class-transformer'
import { ProviderWithModelsDto } from './provider-with-models'
import { CopilotProviderPublicDto } from '../../copilot-provider/dto'

@Expose()
export class CopilotWithProviderDto implements Partial<ICopilotWithProvider> {
    id: string
    name?: string
    visibility?: ICopilotWithProvider['visibility']
    createdById?: string
    organizationId?: string | null
    role?: LegacyProviderRole
    copilotModel?: ICopilotModel
    defaultModels?: Partial<Record<DefaultModelRole, ICopilotModel>>
    configuredDefaultRoles?: DefaultModelRole[]

    modelProvider: CopilotProviderPublicDto
    providerWithModels: ProviderWithModelsDto

    @Exclude()
    apiKey?: string

    constructor(partial: Partial<CopilotWithProviderDto>) {
        Object.assign(this, partial)
    }
}
