import type { PublicPluginView } from '@xpert-ai/server-core'

export const library: PublicPluginView = {
    slot: 'project.content',
    viewKey: 'spaces.views__spaces.workspace',
    systemPlugin: '@xpert-ai/plugin-spaces',
    actions: new Map([
        ['folder.list', undefined],
        [
            'page.read',
            {
                kind: 'publishedDocument' as const,
                idField: 'itemId',
                sourceProvider: 'spaces',
                modelKey: 'markdown.tiptap'
            }
        ]
    ])
}

export const reports: PublicPluginView = {
    slot: 'project.content',
    viewKey: 'reports.views__reports.summary',
    systemPlugin: '@example/reports',
    actions: new Map([
        ['summary', undefined],
        [
            'report.preview',
            {
                kind: 'publishedDocument' as const,
                idField: 'reportId',
                sourceProvider: 'reports',
                modelKey: 'reports.text'
            }
        ]
    ])
}
