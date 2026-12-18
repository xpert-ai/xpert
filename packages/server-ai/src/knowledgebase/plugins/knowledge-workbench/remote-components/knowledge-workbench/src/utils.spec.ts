import { extractInitialCitationTarget, formatFileSize, formatListTime, normalizeFileSize } from './utils'

describe('knowledge workbench utils', () => {
    it('formats normalized bytes without implying a size when it is missing', () => {
        expect(formatFileSize('2516582')).toBe('2.4 MB')
        expect(formatFileSize(1024)).toBe('1 KB')
        expect(formatFileSize(0)).toBe('0 B')
        expect(formatFileSize(null)).toBeUndefined()
        expect(formatFileSize('not bytes')).toBeUndefined()
    })

    it('uses local calendar boundaries for recent documents even over New Year', () => {
        const now = new Date(2026, 0, 1, 10)
        expect(formatListTime(new Date(2026, 0, 1, 9, 5).toISOString(), now)).toBe('今天 09:05')
        expect(formatListTime(new Date(2025, 11, 31, 23, 59).toISOString(), now)).toBe('昨天 23:59')
        expect(formatListTime(new Date(2025, 11, 30).toISOString(), now)).toContain('2025')
        expect(formatListTime(undefined, now)).toBe('')
    })

    it('normalizes persisted string file sizes to bytes', () => {
        expect(normalizeFileSize('4114081')).toBe(4_114_081)
    })

    it('keeps valid numeric file sizes', () => {
        expect(normalizeFileSize(4_114_081)).toBe(4_114_081)
    })

    it('rejects invalid file sizes', () => {
        expect(normalizeFileSize('4 MB')).toBeUndefined()
        expect(normalizeFileSize(-1)).toBeUndefined()
    })

    it('reads a cited document and chunk from the host initial query', () => {
        expect(
            extractInitialCitationTarget({
                parameters: {
                    knowledgebaseId: 'kb-auto-1',
                    documentId: 'doc-auto-1',
                    chunkId: 'chunk-auto-7'
                }
            })
        ).toEqual({
            knowledgebaseId: 'kb-auto-1',
            documentId: 'doc-auto-1',
            chunkId: 'chunk-auto-7'
        })
    })

    it('ignores an initial query without a concrete document', () => {
        expect(extractInitialCitationTarget({ parameters: { knowledgebaseId: 'kb-auto-1' } })).toBeNull()
    })
})
