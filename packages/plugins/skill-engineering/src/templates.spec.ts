import { ModelFeature, templateManifestSchema, XpertTypeEnum, type TXpertTeamDraft } from '@xpert-ai/contracts'
import plugin from './index'
import { leadTemplate } from './template'
import { dailyTemplate } from './daily-template'
import { skillEngineeringApplication as app } from './application'
import { FEATURE, FEEDBACK_FEATURE, PLUGIN_NAME, PROVIDER, NAMESPACE } from './constants'

const templates = [leadTemplate, dailyTemplate]
const draft = (template: typeof leadTemplate): TXpertTeamDraft => JSON.parse(template.dslContent!)

it('links the initialization entry to exactly one exported maintenance template', () => {
  expect(plugin.templates).toEqual(templates)
  expect(new Set(templates.map(({ key }) => key)).size).toBe(2)
  expect(plugin.meta.targetAppMeta?.xpert?.marketplace?.contents).toEqual([app])
  expect(app.name).toBe(NAMESPACE)
  expect(templates.filter(({ key }) => key === app.appConfig.assistantTemplateKey)).toEqual([leadTemplate])
  expect(app.appConfig).toMatchObject({
    scope: 'organization',
    workspace: { mode: 'dedicated', sharing: 'private' },
    modelRequirements: { primary: true },
    entry: { type: 'assistant-chat' }
  })
})

it.each(templates)('declares a tool-capable model and plugin dependency for $key', (template) => {
  expect(template.type).toBe(XpertTypeEnum.Agent)
  expect(template.targetApps).toEqual(['xpert'])
  expect(template.targetAppMeta?.xpert?.requiredPlugins).toEqual([PLUGIN_NAME])
  expect(templateManifestSchema.parse(template.manifest).execution?.modelFeatures).toEqual([ModelFeature.TOOL_CALL])
  const graph = draft(template)
  expect(graph.nodes.find(({ key }) => key === graph.team.agent?.key)?.type).toBe('agent')
  expect(graph.team.copilotModel).toBeUndefined()
  expect(graph.team.workspaceId).toBeUndefined()
  expect(graph.team.options?.workspaceScope).toBeUndefined()
  expect(graph.team.features?.sandbox).toBeUndefined()
})

it('suggests the one organization role only to the lead and leaves the appointment to setup', () => {
  const [role] = app.appRoles
  expect(app.appRoles).toHaveLength(1)
  expect(role).toMatchObject({ key: 'maintainer', requiredFeatures: [FEATURE] })
  expect(draft(leadTemplate).team.options?.suggestedAppRoles).toEqual([
    { pluginName: PLUGIN_NAME, appName: app.name, roleKey: role.key }
  ])
  expect(draft(dailyTemplate).team.options?.suggestedAppRoles).toBeUndefined()
  expect(dailyTemplate.targetAppMeta?.xpert?.capabilities).not.toContain(FEATURE)
  expect(app.appConfig.assistantSuite.roles).toEqual([])
})

it('limits the maintenance graph to directly connected engineering tools', () => {
  const graph = draft(leadTemplate)
  expect(graph.nodes.filter(({ type }) => type === 'workflow')).toEqual([
    expect.objectContaining({ entity: expect.objectContaining({ provider: PROVIDER, required: true }) })
  ])
  expect(graph.connections).toEqual([
    {
      key: 'lead/engineering',
      from: 'skill-engineering-lead',
      to: 'skill-engineering-tools',
      type: 'workflow',
      required: true
    }
  ])
  expect(leadTemplate.targetAppMeta?.xpert?.capabilities).toEqual([FEATURE])
  expect(leadTemplate.capabilities).toBeUndefined()
  const agent = graph.nodes.find(({ type }) => type === 'agent')
  if (agent?.type !== 'agent') throw new Error('Primary Agent required')
  expect(agent?.entity.options).toMatchObject({
    parallelToolCalls: false,
    middlewares: { order: ['skill-engineering-tools'] }
  })
})

it('lets the platform compose daily tools without a second sandbox or Project policy', () => {
  const graph = draft(dailyTemplate)
  expect(dailyTemplate.key).toBe('skill-assisted-work')
  expect(dailyTemplate.capabilities).toEqual([{ key: 'skill-usage-feedback', required: true }])
  expect(dailyTemplate.targetAppMeta?.xpert?.capabilities).toEqual([FEEDBACK_FEATURE])
  expect(graph.nodes).toHaveLength(1)
  expect(graph.connections).toEqual([])
})

it('provides localized setup content while leaving resource creation to the host', () => {
  const presentation = app.appConfig.presentation
  const texts = [
    app.displayName,
    app.description,
    presentation.tagline,
    presentation.longDescription,
    presentation.dataScope,
    presentation.initializationSummary,
    ...presentation.initializationSteps,
    ...presentation.useCases,
    ...presentation.features.flatMap(({ title, description }) => [title, description])
  ]
  for (const text of texts) {
    expect(text.en_US).toBeTruthy()
    expect(text.zh_Hans).toMatch(/[\u4e00-\u9fff]/)
  }
  expect(app.appConfig).not.toHaveProperty('knowledgebases')
  expect(app.appConfig.assistantSuite).toMatchObject({
    coordinatorAgentKey: 'skill-engineering-lead',
    coordinatorRoleKeys: [],
    roles: [],
    standaloneAssistants: [{ key: 'daily', templateKey: dailyTemplate.key, primaryAgentKey: 'skill-assisted-work' }]
  })
  expect(app.projectTypes).toEqual([{ key: NAMESPACE, title: expect.any(Object), binding: { kind: 'project' } }])
})
