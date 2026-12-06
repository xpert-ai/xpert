import { t } from 'i18next'
import { Inject, BadRequestException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, extname, join } from 'node:path'
import { z } from 'zod/v3'
import {
  AGENT_WORKBENCH_SLOT,
  WORKBENCH_NAVIGATION_OPEN_COMMAND,
  skillPageSchema,
  skillAdoptionChoiceSchema,
  skillVerificationSchema,
  skillFeedbackInputSchema,
  skillTriageSchema,
  registerManagedSkillSchema,
  skillEvaluationSuiteSchema,
  type XpertExtensionViewManifest,
  type XpertResolvedViewHostContext,
  type XpertViewQuery,
  type XpertViewActionRequest
} from '@xpert-ai/contracts'
import {
  ViewExtensionProvider,
  ViewMiddlewareRuntimeCapability,
  SkillEngineeringRuntimeCapability,
  SkillEngineeringManagementRuntimeCapability,
  XPERT_RUNTIME_CAPABILITIES_TOKEN,
  renderRemoteReactIframeHtml,
  type RuntimeCapabilityRegistry,
  type IXpertViewExtensionProvider
} from '@xpert-ai/plugin-sdk'
import { PROVIDER, FEATURE, FEEDBACK_PROVIDER, FEEDBACK_FEATURE, VIEW_KEY, ICON, label } from './constants'

const requireHere = createRequire(__filename)
const denied = () =>
  new ForbiddenException({
    code: 'skill_view_scope',
    message: t('server-ai:Error.SkillViewScope', { defaultValue: 'This operation is unavailable in this skill view.' })
  })
const unavailable = () =>
  new ServiceUnavailableException({
    code: 'skill_engineering_runtime_unavailable',
    message: t('server-ai:Error.SkillEngineeringRuntimeUnavailable', {
      defaultValue: 'Skill engineering is unavailable in this runtime.'
    })
  })
const requestId = z.object({ requestId: z.string().uuid() })
@ViewExtensionProvider(PROVIDER)
export class SkillEngineeringViewProvider implements IXpertViewExtensionProvider {
  protected readonly feedbackOnly: boolean = false
  protected readonly provider: string = PROVIDER
  protected readonly feature: string = FEATURE
  protected readonly viewKey: string = VIEW_KEY
  constructor(@Inject(XPERT_RUNTIME_CAPABILITIES_TOKEN) private readonly capabilities: RuntimeCapabilityRegistry) {}
  supports(context: XpertResolvedViewHostContext) {
    return context.hostType === 'agent'
  }
  getViewManifests(context: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
    if (!this.supports(context) || slot !== AGENT_WORKBENCH_SLOT) return []
    return [
      {
        key: this.viewKey,
        title: label('Skill engineering', '技能工程'),
        hostType: 'agent',
        slot,
        icon: ICON,
        activation: { requiredFeatures: [this.feature] },
        source: { provider: this.provider },
        refreshable: true,
        workbench: { openMode: 'on-demand', menu: { enabled: true } },
        view: {
          type: 'remote_component',
          runtime: 'react',
          protocolVersion: 1,
          component: { isolation: 'iframe', entry: 'workbench' },
          dataSource: { mode: 'platform' }
        },
        dataSource: {
          mode: 'platform',
          cache: { enabled: false },
          querySchema: {
            supportsSelection: true,
            supportsParameters: true,
            supportsPagination: true,
            defaultPageSize: 20
          }
        },
        clientCommands: [{ key: WORKBENCH_NAVIGATION_OPEN_COMMAND, label: label('Open record', '打开记录') }],
        actions: (['feedback', 'triage', 'choice', 'verify', 'register', 'freeze-evaluation'] as const).map((key) => ({
          key,
          label: label(
            {
              feedback: 'Share feedback',
              triage: 'Triage feedback',
              choice: 'Choose adoption',
              verify: 'Confirm outcome',
              register: 'Register skill',
              'freeze-evaluation': 'Freeze evaluation'
            }[key],
            {
              feedback: '提交反馈',
              triage: '分诊',
              choice: '采用选择',
              verify: '确认效果',
              register: '登记技能',
              'freeze-evaluation': '冻结独立评测'
            }[key]
          ),
          actionType: 'invoke' as const,
          placement: 'toolbar' as const
        }))
      }
    ]
  }
  private async api(context: XpertResolvedViewHostContext, viewKey: string) {
    if (!this.supports(context) || viewKey !== this.viewKey) throw denied()
    const resolver = this.capabilities.get(ViewMiddlewareRuntimeCapability)
    if (!resolver) throw unavailable()
    const resolved = await resolver.resolve({ context, provider: this.provider, requiredFeature: this.feature })
    const api = resolved.context.runtime?.capabilities?.get(SkillEngineeringRuntimeCapability)
    if (!api) throw unavailable()
    return api
  }
  private async management(context: XpertResolvedViewHostContext, viewKey: string) {
    if (this.feedbackOnly || viewKey !== this.viewKey) throw denied()
    const resolver = this.capabilities.get(ViewMiddlewareRuntimeCapability)
    if (!resolver) throw unavailable()
    const resolved = await resolver.resolve({ context, provider: this.provider, requiredFeature: this.feature })
    const api = resolved.context.runtime?.capabilities?.get(SkillEngineeringManagementRuntimeCapability)
    if (!api) throw unavailable()
    return api
  }
  async getViewData(context: XpertResolvedViewHostContext, key: string, query: XpertViewQuery) {
    const api = await this.api(context, key)
    if (
      this.feedbackOnly &&
      query.parameters?.screen &&
      !['overview', 'requests', 'reads', 'verification-executions'].includes(String(query.parameters.screen))
    )
      throw denied()
    if (this.feedbackOnly && (!query.parameters?.screen || query.parameters.screen === 'overview'))
      query = { ...query, parameters: { ...query.parameters, screen: 'requests' } }
    const parameters = z
      .object({
        screen: z
          .enum(['overview', 'requests', 'skill', 'setup', 'verification-executions', 'reads'])
          .default('overview'),
        search: z.string().max(200).default(''),
        page: z.coerce.number().int().positive().optional()
      })
      .strict()
      .parse(query.parameters ?? {})
    const page = skillPageSchema.parse({
      page: query.page ?? parameters.page ?? 1,
      pageSize: query.pageSize ?? 20,
      search: parameters.search
    })
    const canRegister = context.runtimeScope?.projectAccess?.canManage === true
    if (parameters.screen === 'setup') {
      const management = await this.management(context, key)
      return {
        item: {
          screen: 'setup',
          options: context.runtimeScope?.projectId
            ? await management.registrationOptions(context.runtimeScope.projectId)
            : null
        }
      }
    }
    if (parameters.screen === 'reads')
      return {
        item: context.runtimeScope?.projectId ? await api.recentReads(context.runtimeScope.projectId) : { items: [] }
      }
    if (parameters.screen === 'verification-executions')
      return { item: await api.verificationExecutions(z.string().uuid().parse(query.selectionId)) }
    if (parameters.screen === 'requests')
      return { item: { screen: 'requests', feedbackOnly: this.feedbackOnly, requests: await api.mine(page) } }
    if (parameters.screen === 'skill') {
      const skillId = z.string().uuid().parse(query.selectionId)
      return {
        item: {
          screen: 'skill',
          canRegister,
          skill: await api.get(skillId),
          requests: await api.requests(skillId, page)
        }
      }
    }
    return { item: { screen: 'overview', canRegister, catalog: await api.catalog(page) } }
  }
  async executeViewAction(
    context: XpertResolvedViewHostContext,
    key: string,
    action: string,
    request: XpertViewActionRequest
  ) {
    const api = await this.api(context, key)
    if (action === 'register')
      return {
        success: true,
        data: await (await this.management(context, key)).register(registerManagedSkillSchema.parse(request.input))
      }
    if (action === 'freeze-evaluation') {
      const { skillId, ...input } = skillEvaluationSuiteSchema
        .innerType()
        .extend({ skillId: z.string().uuid() })
        .strict()
        .parse(request.input)
      return {
        success: true,
        data: await (
          await this.management(context, key)
        ).freezeEvaluation(skillId, skillEvaluationSuiteSchema.parse(input))
      }
    }
    if (action === 'feedback')
      return { success: true, data: await api.feedback(skillFeedbackInputSchema.parse(request.input)) }
    if (action === 'triage') {
      const { requestId: id, ...input } = skillTriageSchema.extend(requestId.shape).strict().parse(request.input)
      return { success: true, data: await api.triage(id, input) }
    }
    if (action === 'choice') {
      const { requestId: id, ...input } = skillAdoptionChoiceSchema
        .innerType()
        .extend(requestId.shape)
        .strict()
        .parse(request.input)
      return { success: true, data: await api.choose(id, skillAdoptionChoiceSchema.parse(input)) }
    }
    if (action === 'verify') {
      const { requestId: id, ...input } = skillVerificationSchema.extend(requestId.shape).strict().parse(request.input)
      return { success: true, data: await api.verify(id, input) }
    }
    throw new BadRequestException({
      code: 'skill_action_not_supported',
      message: t('server-ai:Error.SkillViewActionUnsupported', { defaultValue: 'This skill action is not supported.' })
    })
  }
  async getRemoteComponentEntry(context: XpertResolvedViewHostContext, key: string) {
    await this.api(context, key)
    const root = join(extname(__filename) === '.ts' ? dirname(__dirname) : __dirname, 'remote-components', 'workbench')
    const packageFile = (name: string, file: string) =>
      readFile(join(dirname(requireHere.resolve(`${name}/package.json`)), file), 'utf8')
    const [appScript, appCss, reactUmd, reactDomUmd] = await Promise.all([
      readFile(join(root, 'app.js'), 'utf8'),
      readFile(join(root, 'app.css'), 'utf8'),
      packageFile('react', 'umd/react.production.min.js'),
      packageFile('react-dom', 'umd/react-dom.production.min.js')
    ])
    return {
      html: renderRemoteReactIframeHtml({ title: '技能工程', appScript, appCss, reactUmd, reactDomUmd }),
      contentType: 'text/html; charset=utf-8' as const
    }
  }
}

@ViewExtensionProvider(FEEDBACK_PROVIDER)
export class SkillFeedbackViewProvider extends SkillEngineeringViewProvider {
  protected readonly feedbackOnly = true
  protected readonly provider = FEEDBACK_PROVIDER
  protected readonly feature = FEEDBACK_FEATURE
  protected readonly viewKey = 'my-skills'
  getViewManifests(context: XpertResolvedViewHostContext, slot: string) {
    return super.getViewManifests(context, slot).map((manifest) => ({
      ...manifest,
      title: label('My skill feedback', '我的技能反馈'),
      actions: manifest.actions?.filter((action) => ['feedback', 'choice', 'verify'].includes(action.key))
    }))
  }
  executeViewAction(
    context: XpertResolvedViewHostContext,
    key: string,
    action: string,
    request: XpertViewActionRequest
  ) {
    if (!['feedback', 'choice', 'verify'].includes(action)) throw denied()
    return super.executeViewAction(context, key, action, request)
  }
}
