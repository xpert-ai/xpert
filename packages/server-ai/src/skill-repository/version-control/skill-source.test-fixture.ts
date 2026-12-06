import 'reflect-metadata'
import type { Provider } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import {
    RequestContext,
    SkillSourceProviderRegistry,
    SkillSourceProviderStrategy,
    StrategyBus,
    PLUGIN_METADATA_KEY,
    ORGANIZATION_METADATA_KEY,
    type ISkillSourceProvider,
    type ISkillSourceVersionControl,
    type StrategySource
} from '@xpert-ai/plugin-sdk'
import { SkillSourceVersionControlService } from './skill-source-version-control.service'

/** Test through the production registry and lifecycle bus, without a parallel test registry. */
export async function skillSourceFixture(providers: Provider[] = []) {
    let tenant = 'tenant-a',
        organization: string | undefined = 'org-a'
    jest.spyOn(RequestContext, 'getScope').mockReturnValue(undefined)
    jest.spyOn(RequestContext, 'currentTenantId').mockImplementation(() => tenant)
    jest.spyOn(RequestContext, 'getOrganizationId').mockImplementation(() => organization)
    const module = await Test.createTestingModule({
        imports: [DiscoveryModule],
        providers: [StrategyBus, SkillSourceProviderRegistry, SkillSourceVersionControlService, ...providers]
    }).compile()
    await module.init()
    return {
        module,
        registry: module.get(SkillSourceProviderRegistry),
        service: module.get(SkillSourceVersionControlService),
        bus: module.get(StrategyBus),
        scope(tenantId: string, organizationId?: string) {
            tenant = tenantId
            organization = organizationId
        }
    }
}

export function testSkillSource(
    name: string,
    versionControl?: ISkillSourceVersionControl,
    source?: Extract<StrategySource, { kind: 'plugin' }>
): ISkillSourceProvider {
    class TestSource implements ISkillSourceProvider {
        readonly type = 'test'
        readonly meta = { name, label: { en_US: name } }
        readonly versionControl = versionControl
        canHandle = (provider: string) => provider === name
        listSkills = jest.fn(async () => [])
        installSkillPackage = jest.fn(async () => 'installed')
        uninstallSkillPackage = jest.fn(async () => undefined)
    }
    SkillSourceProviderStrategy(name)(TestSource)
    if (source) {
        Reflect.defineMetadata(PLUGIN_METADATA_KEY, source.pluginName, TestSource)
        Reflect.defineMetadata(ORGANIZATION_METADATA_KEY, source.scopeKey, TestSource)
    }
    return new TestSource()
}
