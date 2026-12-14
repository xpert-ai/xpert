import { configuredToolNames, resolveToolNames, toolRequest } from './worker-tools'
import { settingsSchema } from './worker-context'

describe('worker tool policy', () => {
    const registered = new Map([
        ['read', {}],
        ['list', {}],
        ['write', {}]
    ])
    const ceiling = configuredToolNames('allowlist', ' read，list,read\nmissing, ')

    it('preserves existing Assistant settings and allows an individual task to narrow them', () => {
        const settings = settingsSchema.parse({ context: 'task' })
        expect(settings.toolMode).toBe('inherit')
        const defaults = configuredToolNames(settings.toolMode, settings.allowedTools)
        expect(resolveToolNames(defaults, undefined, registered)).toBeUndefined()
        expect(resolveToolNames(defaults, { mode: 'inherit' }, registered)).toBeUndefined()
        expect(resolveToolNames(defaults, { mode: 'allowlist', names: ['read', 'read'] }, registered)).toEqual(['read'])
        expect(resolveToolNames(defaults, { mode: 'none' }, registered)).toEqual([])
    })

    it('uses exact names, never broadens an empty scope and normalizes the list for replay', () => {
        expect(resolveToolNames(ceiling, undefined, registered)).toEqual(['list', 'read'])
        expect(resolveToolNames(ceiling, { mode: 'inherit' }, registered)).toEqual(['list', 'read'])
        const request = toolRequest.parse({ mode: 'allowlist', names: [' read ', 'write', 'LIST', 'missing', '*'] })
        expect(resolveToolNames(ceiling, request, registered)).toEqual(['read'])
        expect(resolveToolNames(ceiling, { mode: 'allowlist', names: [] }, registered)).toEqual([])
        expect(resolveToolNames(configuredToolNames('allowlist', ' , '), request, registered)).toEqual([])
        expect(resolveToolNames(configuredToolNames('none'), request, registered)).toEqual([])
    })

    it('rejects malformed policies instead of falling back to inheritance', () => {
        expect(() => settingsSchema.parse({ toolMode: 'all' })).toThrow()
        expect(() => toolRequest.parse({ mode: 'allowlist', names: [' '] })).toThrow()
        expect(() => toolRequest.parse({ mode: 'none', additional: true })).toThrow()
        expect(() => resolveToolNames(ceiling, { mode: 'allowlist' }, registered)).toThrow('tools.names')
        expect(() => resolveToolNames(ceiling, { mode: 'inherit', names: ['read'] }, registered)).toThrow('tools.names')
    })
})
