import { AiModelTypeEnum } from '@xpert-ai/contracts'
import type {
    PluginApplicationDetail,
    PluginApplicationSystemIntegrationRequirement as Requirement
} from '@xpert-ai/contracts'
import {
    changeRole,
    requestsSharing,
    sharingChanges
} from '../remote-components/application-management/src/sharing-model'
import { integrationChoice } from '../remote-components/application-management/src/system-integrations'
import {
    integrationForm,
    modelInput,
    selections,
    toolSelections,
    pagesFor,
    retainIntegrationChoices
} from '../remote-components/application-management/src/model'

const parser = { kind: 'document-transformer' as const, transformerType: 'ocr', transformerIntegration: 'connection' }
const other = { ...parser, transformerType: 'text' }
const reader: Requirement = {
    key: 'reader',
    kind: parser.kind,
    optional: false,
    label: 'PDF',
    options: [parser, other].map((pair) => ({ ...pair, provider: 'scan', name: 'Scanner' }))
}
const service: Requirement = {
    key: 'service',
    kind: 'integration',
    optional: false,
    label: 'Service',
    options: [{ kind: 'integration', integrationId: 'one', provider: 'storage', name: 'Storage' }]
}
function application(systemIntegrationRequirements?: Requirement[]): PluginApplicationDetail {
    return {
        application: {
            id: 'plugin:app',
            pluginName: 'plugin',
            appName: 'app',
            displayName: 'App',
            scope: 'organization',
            assistantTemplateKey: 'assistant',
            config: {
                scope: 'organization',
                assistantTemplateKey: 'assistant',
                workspace: { mode: 'dedicated', name: 'App' }
            }
        },
        composition: [],
        status: { appId: 'plugin:app', status: 'not_installed', initializationAccess: 'allowed' },
        preflight: {
            scope: 'organization',
            supported: true,
            canInitialize: true,
            primaryModelAvailable: true,
            modelRequirements: { primary: true },
            primaryModels: [],
            embeddingModels: [],
            visionModels: [],
            systemIntegrationRequirements
        }
    }
}

describe('application management setup dialog', () => {
    it('follows the effective primary and never silently pins the last remaining model when a plan changes', () => {
        const detail = application()
        const option = {
            id: 'shared/one',
            copilotId: 'shared',
            model: 'one',
            label: 'One',
            modelType: AiModelTypeEnum.LLM
        }
        const alternate = { ...option, id: 'shared/two', model: 'two', label: 'Two' }
        detail.preflight.defaultPrimaryModelId = option.id
        detail.preflight.primaryModels = [alternate, option]
        const following = selections({ ...detail, primaryDefaultHint: { inherited: true } })
        expect(following).toEqual({ primary: option.id, primaryRole: 'primary' })
        expect(modelInput(following)).toMatchObject({ primaryModelRole: 'primary' })
        detail.preflight.defaultPrimaryModelId = null
        detail.preflight.primaryModels = [alternate]
        const denied = { ...detail, primaryDefaultHint: { inherited: true, issue: 'defaultPlan' as const } }
        expect(selections(denied, following)).toEqual({})
        expect(selections(denied)).toEqual({})
        expect(selections(denied, { primary: alternate.id })).toEqual({ primary: alternate.id })
        detail.preflight.defaultPrimaryModelId = alternate.id
        expect(selections({ ...detail, primaryDefaultHint: { inherited: false } }, following)).toEqual({
            primary: alternate.id,
            primaryRole: 'primary'
        })
    })

    it('keeps role-based and explicit primary models exclusive and validates available tool credentials', () => {
        expect(modelInput({ primaryRole: 'primary', primary: 'id' })).toEqual({ primaryModelRole: 'primary' })
        expect(modelInput({ primary: 'id', speechToText: 'audio' })).toEqual({
            primaryModelId: 'id',
            speechToTextModelId: 'audio'
        })
        const detail = application()
        detail.preflight.defaultPrimaryModelId = 'revoked'
        expect(selections(detail)).toEqual({})
        detail.preflight.toolsetRequirements = [
            {
                key: 'file',
                pluginName: 'tools',
                provider: 'storage',
                label: 'file',
                providerAvailable: true,
                options: [{ id: 'valid', name: 'Storage' }]
            }
        ]
        expect(toolSelections(detail, { file: 'gone' })).toBeUndefined()
        expect(toolSelections(detail, { file: 'valid' })).toEqual([{ key: 'file', toolsetId: 'valid' }])
    })
    it('loads recipient controls for initial organization setup only', () => {
        const detail = application()
        expect(requestsSharing(detail, 'organization')).toBe(false)
        detail.roleAssignments = { 'assistant:primary': { roleKey: null, appointmentId: null } }
        expect(requestsSharing(detail, 'organization')).toBe(true)
        detail.status.status = 'configuring'
        expect(requestsSharing(detail, 'organization')).toBe(true)
        for (const status of ['ready', 'degraded'] as const) {
            detail.status.status = status
            expect(requestsSharing(detail, 'organization')).toBe(false)
        }
        detail.status.status = 'not_installed'
        expect(requestsSharing(detail, 'organization', true)).toBe(false)
        expect(requestsSharing(detail, 'personal')).toBe(false)
        detail.status.initializationAccess = 'organization_required'
        expect(requestsSharing(detail, 'organization')).toBe(false)
    })
    it('keeps roles separate from maintenance while retaining the complete first-install wizard', () => {
        const detail = application([reader])
        detail.composition = [{ key: 'assistant:primary', kind: 'assistant', title: 'Assistant' }]
        expect(pagesFor(detail)).toEqual(['check', 'models', 'integrations', 'roles'])
        detail.status.status = 'ready'
        expect(pagesFor(detail, 'roles')).toEqual(['roles'])
        expect(pagesFor(detail, 'maintenance')).toEqual(['check'])
        detail.status.status = 'degraded'
        expect(pagesFor(detail, 'roles')).toEqual(['roles'])
        expect(pagesFor(detail, 'maintenance')).toEqual(['check', 'models', 'integrations'])
    })
    it('does not transfer recipients to a replacement role and restores saved recipients on undo', () => {
        const roles = { primary: { roleKey: 'reader', appointmentId: 'original' } }
        const users = [{ id: 'a', label: 'A' }]
        const groups = [{ id: 'g', label: 'G' }]
        const access = { canManage: true, canUseGroups: true, rows: { primary: { users, groups, revision: 'old' } } }
        expect(changeRole('primary', 'writer', roles, access)).toEqual({ users: [], groups: [] })
        expect(changeRole('primary', null, roles, access)).toEqual({ users: [], groups: [] })
        expect(changeRole('primary', 'reader', roles, access)).toEqual({ users, groups })
        expect(sharingChanges(access, { primary: { users: [], groups } }, roles, roles)).toEqual({
            primary: { userIds: [], groupIds: ['g'], revision: 'old' }
        })
    })
    it('submits only authorized sharing changes and keeps the revision on removal or replacement', () => {
        const recipients = { users: [{ id: 'a', label: 'A' }], groups: [], revision: 'original' }
        const access = { canManage: true, canUseGroups: true, rows: { primary: recipients } }
        const roles = { primary: { roleKey: 'reader', appointmentId: 'existing' } }
        expect(sharingChanges(access, access.rows, roles, roles)).toEqual({})
        const forbiddenGroup = { primary: { ...recipients, groups: [{ id: 'group', label: 'Group' }] } }
        expect(sharingChanges({ ...access, canUseGroups: false }, forbiddenGroup, roles, roles)).toEqual({})
        expect(sharingChanges({ ...access, canManage: false }, {}, roles, roles)).toEqual({})
        expect(sharingChanges(access, {}, roles, roles)).toEqual({
            primary: { userIds: [], groupIds: [], revision: 'original' }
        })
        expect(
            sharingChanges(access, access.rows, { primary: { roleKey: 'writer', appointmentId: 'existing' } }, roles)
        ).toEqual({ primary: { userIds: ['a'], groupIds: [], revision: 'original' } })
    })
    it('adds the step only for applications requiring configuration or repair', () => {
        expect(pagesFor(application())).toEqual(['check', 'models'])
        const detail = application([reader])
        expect(pagesFor(detail)).toEqual(['check', 'models', 'integrations'])
        detail.status.status = 'degraded'
        expect(pagesFor(detail)).toContain('integrations')
        detail.status.status = 'ready'
        expect(pagesFor(detail)).toEqual(['check'])
        expect(integrationForm(detail, new Map()).requirements).toEqual([])
    })

    it('preselects only required single options and distinguishes parsers on the same connection', () => {
        const detail = application([reader, service, { ...service, key: 'optional', optional: true }])
        const initial = integrationForm(detail, new Map())
        expect(initial.missing).toBe(reader)
        expect(initial.selected).toEqual({ service: { kind: 'integration', integrationId: 'one' } })
        const edited = integrationForm(detail, new Map([['reader', integrationChoice(other)]]))
        expect(edited.missing).toBeUndefined()
        expect(edited.selected).toEqual({ ...initial.selected, reader: other })
    })

    it('retains only eligible edits on refresh and falls back to a verified binding', () => {
        const detail = application([{ ...reader, selected: parser }])
        const choices = new Map([['reader', integrationChoice(other)]])
        expect(integrationForm(detail, new Map()).selected).toEqual({ reader: parser })
        expect(integrationForm(detail, retainIntegrationChoices(detail, choices)).selected).toEqual({ reader: other })
        const revoked = application([{ ...reader, options: [], selected: other }])
        const remaining = retainIntegrationChoices(revoked, choices)
        expect(remaining.size).toBe(0)
        expect(integrationForm(revoked, remaining)).toMatchObject({ missing: { key: 'reader' }, selected: {} })
        expect(integrationForm(detail, remaining).selected).toEqual({ reader: parser })
    })
})
