import { pipelineNotificationTitle } from './pipeline-notification-title'

describe('pipeline notification titles', () => {
    const status = '流程执行失败，可手动恢复 / Pipeline recovery available'
    it('preserves the whole subject, including existing separators, without duplicating a missing node', () => {
        expect(pipelineNotificationTitle('Example · v1', status, 'Validate')).toBe(
            'Example · v1 · Validate · ' + status
        )
        expect(pipelineNotificationTitle('Example · v1', status, '  ')).toBe('Example · v1 · ' + status)
    })
    it('bounds long names without truncating the status or splitting a surrogate pair', () => {
        const title = pipelineNotificationTitle('Run' + '📦'.repeat(180), status, 'Verify' + '🔍'.repeat(180))
        expect(title.length).toBeLessThanOrEqual(240)
        expect(title).toMatch(/^Run.+… · Verify.+… · /)
        expect(title.endsWith(status)).toBe(true)
        expect(Buffer.from(title).toString('utf8')).toBe(title)
    })
})
