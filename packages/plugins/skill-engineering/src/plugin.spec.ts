import { Global, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { DiscoveryModule } from '@nestjs/core'
import {
  AgentMiddlewareRegistry,
  StrategyBus,
  ProjectPipelineContributionRegistry,
  ViewExtensionProviderRegistry,
  DefaultRuntimeCapabilityRegistry,
  XPERT_RUNTIME_CAPABILITIES_TOKEN
} from '@xpert-ai/plugin-sdk'
import plugin, { SkillEngineeringModule } from './index'
import manifest from '../package.json'
import assetManifest from '../.xpertai-plugin/plugin.json'
import { PROVIDER, FEEDBACK_PROVIDER, NAMESPACE } from './constants'

@Global()
@Module({
  providers: [{ provide: XPERT_RUNTIME_CAPABILITIES_TOKEN, useValue: new DefaultRuntimeCapabilityRegistry() }],
  exports: [XPERT_RUNTIME_CAPABILITIES_TOKEN]
})
class HostRuntimeModule {}

it('loads a standalone plugin module and discovers both tool roles and delivery contributions', async () => {
  const module = await Test.createTestingModule({
    imports: [HostRuntimeModule, DiscoveryModule, SkillEngineeringModule],
    providers: [
      StrategyBus,
      AgentMiddlewareRegistry,
      ProjectPipelineContributionRegistry,
      ViewExtensionProviderRegistry
    ]
  }).compile()
  try {
    await module.init()
    expect(
      module
        .get(ViewExtensionProviderRegistry)
        .listEntries()
        .map(({ providerKey }) => providerKey)
        .sort()
    ).toEqual([PROVIDER, FEEDBACK_PROVIDER].sort())
    const middleware = module.get(AgentMiddlewareRegistry)
    expect(middleware.findByName(PROVIDER)?.getToolNames?.({})).toHaveLength(8)
    expect(middleware.findByName(FEEDBACK_PROVIDER)?.getToolNames?.({})).toHaveLength(3)
    for (const provider of [PROVIDER, FEEDBACK_PROVIDER]) {
      expect(middleware.findDefinition(provider)).toEqual({ provider })
    }
    expect(
      module
        .get(ProjectPipelineContributionRegistry)
        .list()
        .map(({ key }) => key)
    ).toContain(NAMESPACE)
    expect(plugin.meta).toMatchObject({
      name: manifest.name,
      version: manifest.version,
      level: 'system',
      artifactNamespace: NAMESPACE
    })
    expect(assetManifest).toMatchObject({
      name: manifest.name,
      version: manifest.version,
      level: manifest.xpert.plugin.level,
      artifactNamespace: NAMESPACE
    })
    expect(plugin.config?.schema?.safeParse({ actor: 'override' }).success).toBe(false)
  } finally {
    await module.close()
  }
})
