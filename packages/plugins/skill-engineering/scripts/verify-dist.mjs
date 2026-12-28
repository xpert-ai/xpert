import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = resolve(root, '../../../dist/packages/plugins/skill-engineering')
const remoteRoot = resolve(root, 'src/views/workbench/remote-components/workbench')
const require = createRequire(resolve(dist, 'index.cjs.js'))
const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
const packed = JSON.parse(await readFile(resolve(dist, 'package.json'), 'utf8'))
for (const file of ['index.cjs.js', 'index.esm.js', 'index.d.ts']) await readFile(resolve(dist, file))
for (const file of [
  '.xpertai-plugin/plugin.json',
  'assets/skill-engineering-cover.svg',
  'sandbox-actions/evaluate/action.json',
  'sandbox-actions/evaluate/bundle/runner.mjs',
  'remote-components/workbench/app.js',
  'remote-components/workbench/app.css'
]) {
  const source = file.startsWith('remote-components/workbench/')
    ? resolve(remoteRoot, file.slice('remote-components/workbench/'.length))
    : resolve(root, file)
  assert.deepEqual(await readFile(resolve(dist, file)), await readFile(source), `Stale shipped asset: ${file}`)
}
const action = JSON.parse(await readFile(resolve(dist, 'sandbox-actions/evaluate/action.json'), 'utf8'))
const runner = await readFile(resolve(dist, 'sandbox-actions/evaluate/bundle/runner.mjs'))
const hash = (value) => createHash('sha256').update(value).digest('hex')
assert.equal(action.bundleSha256, hash(`runner.mjs\0${runner.length}\0${hash(runner)}\n`))
const entry = require('./index.cjs.js'),
  plugin = entry.default
assert.equal(plugin.meta.name, manifest.name)
assert.equal(plugin.meta.version, manifest.version)
assert.equal(plugin.meta.level, packed.xpert.plugin.level)
assert.equal(plugin.meta.artifactNamespace, packed.xpert.plugin.artifactNamespace)
assert.deepEqual(
  plugin.templates.map(({ key }) => key),
  ['skill-engineering-lead', 'skill-assisted-work']
)
for (const template of plugin.templates) {
  const file = `${template.key}-v1.png`
  const image = await readFile(resolve(dist, 'avatars', file))
  assert.deepEqual(image, await readFile(resolve(root, 'src/avatars', file)), `Stale portrait: ${file}`)
  const avatar = { url: `data:image/png;base64,${image.toString('base64')}`, background: 'transparent' }
  const draft = JSON.parse(template.dslContent)
  assert.deepEqual(template.avatar, avatar)
  assert.equal(template.icon.value, avatar.url)
  assert.deepEqual(draft.team.avatar, avatar)
  assert.deepEqual(draft.nodes.find(({ key }) => key === draft.team.agent.key).entity.avatar, avatar)
}
const application = plugin.meta.targetAppMeta.xpert.marketplace.contents.find(({ type }) => type === 'app')
assert.equal(application.appConfig.assistantTemplateKey, plugin.templates[0].key)
assert.equal(application.appConfig.workspace.sharing, 'private')
assert.deepEqual(
  application.appConfig.assistantSuite.standaloneAssistants.map(({ templateKey }) => templateKey),
  ['skill-assisted-work']
)
assert.deepEqual(application.appConfig.assistantSuite.coordinatorRoleKeys, [])
assert.deepEqual(application.appConfig.presentation.screenshots, ['./assets/skill-engineering-cover.svg'])
assert.deepEqual(plugin.templates[1].capabilities, [{ key: 'skill-usage-feedback', required: true }])
assert.equal(JSON.parse(plugin.templates[1].dslContent).team.features?.sandbox, undefined)
const { Test } = require('@nestjs/testing')
const { DiscoveryModule } = require('@nestjs/core')
const {
  StrategyBus,
  AgentMiddlewareRegistry,
  ProjectPipelineContributionRegistry,
  ViewExtensionProviderRegistry,
  DefaultRuntimeCapabilityRegistry,
  XPERT_RUNTIME_CAPABILITIES_TOKEN,
  ViewMiddlewareRuntimeCapability,
  SkillEngineeringRuntimeCapability
} = require('@xpert-ai/plugin-sdk')
const { Global, Module } = require('@nestjs/common')
const scoped = new DefaultRuntimeCapabilityRegistry().register(SkillEngineeringRuntimeCapability, {})
const capabilities = new DefaultRuntimeCapabilityRegistry().register(ViewMiddlewareRuntimeCapability, {
  resolve: async () => ({ context: { runtime: { capabilities: scoped } } })
})
class HostRuntimeModule {}
Global()(HostRuntimeModule)
Module({
  providers: [{ provide: XPERT_RUNTIME_CAPABILITIES_TOKEN, useValue: capabilities }],
  exports: [XPERT_RUNTIME_CAPABILITIES_TOKEN]
})(HostRuntimeModule)
const module = await Test.createTestingModule({
  imports: [HostRuntimeModule, DiscoveryModule, plugin.register({}).module],
  providers: [StrategyBus, AgentMiddlewareRegistry, ProjectPipelineContributionRegistry, ViewExtensionProviderRegistry]
}).compile()
try {
  await module.init()
  const views = module.get(ViewExtensionProviderRegistry).listEntries()
  assert.deepEqual(views.map(({ providerKey }) => providerKey).sort(), ['SkillEngineering', 'SkillFeedback'])
  for (const { providerKey, provider } of views) {
    const remote = await provider.getRemoteComponentEntry(
      { hostType: 'agent' },
      providerKey === 'SkillFeedback' ? 'my-skills' : 'workbench'
    )
    assert.equal(remote.contentType, 'text/html; charset=utf-8')
    assert.ok(remote.html.includes('xpertai.remote_component'))
    assert.ok(remote.html.length > 10000)
  }
  const middleware = module.get(AgentMiddlewareRegistry)
  assert.equal(middleware.findByName('SkillEngineering')?.getToolNames({}).length, 8)
  assert.equal(middleware.findByName('SkillFeedback')?.getToolNames({}).length, 3)
  const contribution = module
    .get(ProjectPipelineContributionRegistry)
    .list()
    .find(({ key }) => key === 'skill_engineering')
  assert.equal(contribution?.configurations.length, 2)
} finally {
  await module.close()
}
console.log(
  'Built plugin loads through Nest discovery; tool roles, pipelines, evaluation Action, Assistant templates App setup and both packaged Workbench entries verified.'
)
