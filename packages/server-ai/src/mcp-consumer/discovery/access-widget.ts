import type { v0_8 } from '@a2ui/lit'
import type { TMessageContentWidget } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { publicMcpEndpoint, type ServiceChoice } from './discovery.query'

export const provider = 'mcp.access'
export const previewLimits = { maxTools: 512, maxToolNameLength: 256 } as const
export type AccessIssue =
    | 'pending'
    | 'client_required'
    | 'oauth_failed'
    | 'connector_failed'
    | 'denied'
    | 'preview_failed'
    | 'too_many_tools'
    | 'invalid_tools'
    | 'no_tools'
    | 'save_failed'
    | 'save_unknown'
    | 'unavailable'

export type AccessStep =
    | { kind: 'tools'; tools: string[] }
    | { kind: 'login'; host: string; connector?: boolean }
    | { kind: 'connector'; bindingId?: string }
    | { kind: 'resume' }
    | { kind: 'authorize'; shared: boolean; revision: string; host?: string }
    | {
          kind: 'configure'
          canShare: boolean
          provider?: string
          bindingId?: string
          url?: string
          mode?: 'oauth' | 'none' | 'connect' | 'reuse'
          initialIdentity?: 'user' | 'none'
          previousName?: string
          previousIdentity?: string
          previousScopes?: string
      }
    | { kind: 'processing' | 'connected' | 'failed' | 'cancelled' }
export type AccessCard = { name: string; id: string; step: AccessStep; nonce: string; issue?: AccessIssue }

export function firstStep(service: ServiceChoice, setup?: { url?: string; authType?: 'none' | 'oauth' }): AccessStep {
    switch (service.action) {
        case 'configure':
            // A manual draft only initializes the form. Catalog entries retain their own endpoint and auth policy.
            if (service.id === 'setup:manual') {
                return {
                    kind: 'configure',
                    canShare: !!service.canShare,
                    url: publicMcpEndpoint(setup?.url),
                    initialIdentity: setup?.authType === 'none' ? 'none' : 'user'
                }
            }
            return {
                kind: 'configure',
                canShare: !!service.canShare,
                url: service.url,
                bindingId: service.connector?.bindingId,
                provider: service.connector?.provider,
                mode: service.connector
                    ? service.connector.connected
                        ? 'reuse'
                        : 'connect'
                    : service.authType === 'none' || service.authType === 'oauth'
                      ? service.authType
                      : undefined
            }
        case 'connector':
            return { kind: 'connector', bindingId: service.bindingId }
        default:
            if (!service.revision) return { kind: 'failed' }
            return {
                kind: 'authorize',
                shared: service.action === 'authorize-organization',
                revision: service.revision,
                host: service.host
            }
    }
}

export function allowedIdentities(step: Extract<AccessStep, { kind: 'configure' }>): string[] {
    if (step.mode === 'connect' || step.mode === 'reuse') return []
    if (step.mode === 'none') return ['none']
    return ['user', ...(step.canShare ? ['organization'] : []), ...(step.mode === 'oauth' ? [] : ['none'])]
}

export function accessWidget(card: AccessCard, language: string): TMessageContentWidget {
    const { step, nonce } = card
    const label = (key: string, args?: Record<string, string>) =>
        String(t('server-ai:McpAccess.' + key, { lng: language, ...args }))
    const components: v0_8.Types.ComponentInstance[] = []
    const add = (component: v0_8.Types.ComponentProperties) => {
        const id = nonce + '-' + components.length
        components.push({ id, component })
        return id
    }
    const literal = (literalString: string) => ({ literalString })
    const text = (s: string) => add({ Text: { text: literal(s) } })
    const serverActions = new Set<string>()
    const button = (
        key: string,
        name: string,
        { fields = [], identity, host = false }: { fields?: string[]; identity?: string; host?: boolean } = {}
    ) => {
        const action = provider + '.' + name
        if (!host) serverActions.add(action)
        return add({
            Button: {
                child: text(label(key)),
                primary: name !== 'cancel' && !host,
                action: {
                    name: action,
                    context: [
                        { key: 'nonce', value: literal(nonce) },
                        ...(host
                            ? [
                                  { key: 'widgetId', value: literal(card.id) },
                                  // A2UI Button resolves literal strings and data paths in its action context.
                                  {
                                      key: 'launchType',
                                      value: literal(step.kind === 'login' && step.connector ? 'connector' : 'oauth')
                                  }
                              ]
                            : []),
                        ...(identity ? [{ key: 'identity', value: literal(identity) }] : []),
                        ...fields.map((key) => ({ key, value: { path: '/' + key } }))
                    ]
                }
            }
        })
    }
    const actions = (submit: string) =>
        add({ Row: { children: { explicitList: [button('Cancel', 'cancel'), submit] } } })
    const input = (key: string, caption: string) =>
        add({ TextField: { label: literal(label(caption)), text: { path: '/' + key } } })
    const name = card.name.replace(/[\\[\]*_<>`]/g, '\\$&')
    const children = [
        add({ Text: { usageHint: 'h4', text: literal(name ? label('Title', { name }) : label('CustomTitle')) } })
    ]
    if (card.issue) {
        const manualOAuthFailure = card.issue === 'oauth_failed' && step.kind === 'configure' && !step.mode
        const key = manualOAuthFailure ? 'ManualOAuthFailed' : card.issue
        children.push(text(label(key, { limit: String(previewLimits.maxTools) })))
    }
    const values: { key: string; valueString: string }[] = []
    let submit: string | undefined
    switch (step.kind) {
        case 'configure': {
            if (step.mode === 'connect' || step.mode === 'reuse') {
                children.push(text(label(step.mode)))
                submit = button(step.mode === 'reuse' ? 'UseConnector' : 'Connector', 'continue')
                break
            }
            if (!step.url) children.push(text(label('MissingEndpoint')))
            values.push(
                { key: 'name', valueString: step.previousName ?? card.name },
                { key: 'url', valueString: step.url ?? '' }
            )
            children.push(input('url', 'Url'), input('name', 'Name'), text(label('Identity')))

            // Each A2UI radio panel submits only its own fields. The first panel is selected on mount.
            const preferred = step.previousIdentity ?? step.initialIdentity
            const identities = allowedIdentities(step)
            if (preferred && identities.includes(preferred)) {
                identities.splice(identities.indexOf(preferred), 1)
                identities.unshift(preferred)
                if (preferred !== 'none' && step.previousScopes)
                    values.push({ key: 'scopes', valueString: step.previousScopes })
            }
            const tabItems = identities.map((identity) => {
                const fields = ['name', 'url']
                const panel: string[] = []
                if (identity !== 'none') {
                    fields.push('scopes')
                    panel.push(input('scopes', 'Scopes'))
                }
                panel.push(
                    add({ Text: { usageHint: 'caption', text: literal(label('Privacy')) } }),
                    actions(button(card.issue ? 'Retry' : 'Continue', 'configure', { fields, identity }))
                )
                return {
                    title: literal(label(identity)),
                    child: add({ Column: { children: { explicitList: panel } } })
                }
            })
            children.push(add({ Tabs: { tabItems } }))
            break
        }
        case 'tools': {
            children.push(text(label('Choose')))
            const fields = step.tools.map((tool, i) => {
                const key = 'tool' + i
                children.push(add({ CheckBox: { label: literal(tool), value: { path: '/' + key } } }))
                return key
            })
            submit = button('Save', 'save', { fields })
            break
        }
        case 'login':
            children.push(text(step.connector ? label('ConnectorHint') : label('LoginHint', { host: step.host })))
            children.push(
                add({
                    Row: {
                        children: {
                            explicitList: [
                                button('Cancel', 'cancel'),
                                button('CheckLogin', 'check'),
                                button(step.connector ? 'Connector' : 'Login', 'login', { host: true })
                            ]
                        }
                    }
                })
            )
            break
        case 'resume':
            children.push(text(label('ResumeHint')), button('Resume', 'resume'))
            break
        case 'authorize':
            if (step.host) children.push(text(step.host))
            children.push(text(label(step.shared ? 'SharedHint' : 'PersonalHint')))
            submit = button('Authorize', 'continue')
            break
        case 'connector':
            children.push(text(label('ConnectorHint')))
            submit = button('Connector', 'continue')
            break
        default:
            children.push(text(label(step.kind)))
    }
    if (submit) children.push(actions(submit))
    const body = add({ Column: { children: { explicitList: children } } })
    const root = add({ Card: { child: body } })
    const surfaceId = nonce
    return {
        id: card.id,
        type: 'component',
        data: {
            type: 'Widget',
            category: 'Dashboard',
            widgets: [
                {
                    name: nonce,
                    serverActions: [...serverActions],
                    messages: [
                        { surfaceUpdate: { surfaceId, components } },
                        ...(values.length ? [{ dataModelUpdate: { surfaceId, contents: values } }] : []),
                        { beginRendering: { surfaceId, root, styles: { tabsVariant: 'radio' } } }
                    ]
                }
            ]
        }
    }
}
