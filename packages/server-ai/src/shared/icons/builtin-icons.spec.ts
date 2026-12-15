import { DOMParser } from 'xmldom'
import { DEFAULT_TOOL_TAG_MAP } from '../../xpert-toolset/utils/tags'
import { parsedFileToolMetadata } from '../../file-understanding/tools/file-understanding-tool-display'
import { renderConnectorOAuthResultPage } from '../../connector/connector-oauth-result-page'
import { builtinIcon } from './builtin-icons'

function expectRoundedSvg(markup: string, size: string) {
    const svg = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement
    expect(svg.localName).toBe('svg')
    expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg')
    expect(svg.getAttribute('data-icon-provider')).toBe('hugeicons')
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg.getAttribute('width')).toBe(size)
    expect(svg.getAttribute('height')).toBe(size)
    expect(svg.getAttribute('fill')).toBe('none')
    expect(svg.getAttribute('stroke')).toBe('currentColor')
    expect(svg.getAttribute('stroke-width')).toBe('1.5')
    expect(svg.childNodes.length).toBeGreaterThan(0)
    expect(markup).not.toMatch(/(?:fill|stroke|color)="#|<script|\son\w+=|xmlns:xlink/)
}

describe('built-in icon metadata', () => {
    it.each(Object.entries(DEFAULT_TOOL_TAG_MAP))('keeps %s tags compact and theme-aware', (_name, tag) => {
        expectRoundedSvg(tag.icon, '16')
    })

    it.each(Object.entries(parsedFileToolMetadata))('preserves the SVG contract for %s tools', (_name, metadata) => {
        expect(metadata.toolIcon.type).toBe('svg')
        expectRoundedSvg(metadata.toolIcon.value, '24')
    })

    it('keeps distinct view and status glyphs', () => {
        for (const name of [
            'tasks',
            'project',
            'schedule',
            'files',
            'memory',
            'inbox',
            'browser',
            'success',
            'error'
        ] as const) {
            expectRoundedSvg(builtinIcon(name), '24')
            expect(builtinIcon(name)).toContain(`data-icon-name="${name}"`)
        }
        expect(builtinIcon('success')).not.toEqual(builtinIcon('error'))
    })

    it.each(['success', 'error'] as const)('uses rounded %s feedback on standalone OAuth pages', (status) => {
        const html = renderConnectorOAuthResultPage({ status, locale: 'en', returnUrl: '/', hasWorkspace: false })
        expect(html).toContain(builtinIcon(status))
        expect(html).toContain('class="brand-mark"')
    })
})
