import 'reflect-metadata'
import { MODULE_METADATA, PARAMTYPES_METADATA, SELF_DECLARED_DEPS_METADATA } from '@nestjs/common/constants'
import {
    XpertModule,
    XpertPrincipalService,
    AssistantModelSelectionService,
    AssistantUserPreferenceService
} from '../index'
import { AssistantFilesService, XpertWorkspaceFilesService } from '../assistant-files/index'
import { XpertTemplateWorkspaceInitializer } from '../assistant-template/index'
import { XpertFrequentQuestionsService } from '../frequent-questions/index'
import { XpertModelAccessValidator } from '../model-validation/index'
import { XpertProfileIdentityService, XpertProfileIndicatorsService } from '../profile/index'
import { PublishedXpertAccessService } from '../published-access/index'
import { XpertAccessController } from '../published-access/http/index'
import { XpertTriggerConnectionController, XpertTriggerConnectionService } from '../trigger-connection/index'

describe('Xpert submodule entry points', () => {
    it('keeps module registrations defined when loaded through the public entry point', () => {
        for (const key of [MODULE_METADATA.PROVIDERS, MODULE_METADATA.CONTROLLERS, MODULE_METADATA.EXPORTS]) {
            const entries: unknown[] = Reflect.getMetadata(key, XpertModule)
            expect(entries.length).toBeGreaterThan(0)
            expect(entries).not.toContain(undefined)
        }
        expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, XpertModule)).toEqual(
            expect.arrayContaining([XpertAccessController, XpertTriggerConnectionController])
        )
    })

    it.each([
        XpertPrincipalService,
        AssistantModelSelectionService,
        XpertModelAccessValidator,
        AssistantUserPreferenceService,
        AssistantFilesService,
        XpertWorkspaceFilesService,
        XpertTemplateWorkspaceInitializer,
        XpertFrequentQuestionsService,
        XpertProfileIdentityService,
        XpertProfileIndicatorsService,
        PublishedXpertAccessService,
        XpertTriggerConnectionService
    ])('preserves constructor injection tokens for %p', (provider) => {
        const parameters: unknown[] = Reflect.getMetadata(PARAMTYPES_METADATA, provider) ?? []
        const injections: { index: number; param: unknown }[] =
            Reflect.getMetadata(SELF_DECLARED_DEPS_METADATA, provider) ?? []

        for (const [index, parameter] of parameters.entries()) {
            const explicit = injections.find((injection) => injection.index === index)
            expect(explicit ? explicit.param : parameter).toBeDefined()
        }
    })
})
