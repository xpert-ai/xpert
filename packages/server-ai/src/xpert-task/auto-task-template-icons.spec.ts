import { getMetadataArgsStorage } from 'typeorm'
import { AutoTaskTemplate } from './auto-task-template.entity'
import { AUTO_TASK_TEMPLATE_ICON_ALIASES } from './auto-task-template-icons'

describe('built-in automation template icons', () => {
    it.each([...AUTO_TASK_TEMPLATE_ICON_ALIASES])('upgrades the stored %s name', (legacy, rounded) => {
        const template = Object.assign(new AutoTaskTemplate(), { builtin: true, icon: legacy })
        template.normalizeBuiltinIcon()
        expect(template.icon).toBe(rounded)
        template.normalizeBuiltinIcon()
        expect(template.icon).toBe(rounded)
    })

    it('applies the conversion when loading old records and saving new or updated seeds', () => {
        const listeners = getMetadataArgsStorage().entityListeners.filter(
            (listener) => listener.target === AutoTaskTemplate && listener.propertyName === 'normalizeBuiltinIcon'
        )
        expect(listeners.map((listener) => listener.type).sort()).toEqual([
            'after-load',
            'before-insert',
            'before-update'
        ])
    })

    it.each(['clipboard', 'custom-icon', 'huge-check', null, undefined])('preserves user-defined %s icons', (icon) => {
        const template = Object.assign(new AutoTaskTemplate(), { builtin: false, icon })
        template.normalizeBuiltinIcon()
        expect(template.icon).toBe(icon)
    })

    it.each(['custom-icon', 'huge-check', null, undefined])('preserves unmapped built-in %s icons', (icon) => {
        const template = Object.assign(new AutoTaskTemplate(), { builtin: true, icon })
        template.normalizeBuiltinIcon()
        expect(template.icon).toBe(icon)
    })
})
