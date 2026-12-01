import { pipelineObservationError } from './pipeline-observation-error'

it('logs explicit machine codes and locations without logging messages, response bodies or causes', () => {
    const error = Object.assign(new Error('Authorization: secret; provider body'), {
        code: 'review_snapshot_unavailable'
    })
    const diagnostic = pipelineObservationError(error)
    expect(diagnostic.code).toBe('review_snapshot_unavailable')
    expect(diagnostic.stack).toContain('pipeline-observation-error.spec.ts')
    expect(JSON.stringify(diagnostic)).not.toMatch(/Authorization|secret|provider body/)
    expect(pipelineObservationError({ getResponse: () => ({ code: 'ACCESS_REVOKED', token: 'secret' }) }).code).toBe(
        'ACCESS_REVOKED'
    )
    expect(pipelineObservationError({ code: 'Bearer secret' }).code).toBe('PIPELINE_OBSERVATION_ERROR')
    expect(pipelineObservationError(new Error('fetch failed')).code).toBe('PIPELINE_OBSERVATION_ERROR')
})

it('retains only source locations when an adapter formats multi-line errors', () => {
    const error = Object.assign(new Error('request failed'), {
        stack: 'Error: request failed\n    at upstream request details\n    at load (/private/project/worker.ts:12:7)',
        getResponse: () => {
            throw new Error('response unavailable')
        }
    })
    expect(pipelineObservationError(error)).toEqual({
        errorType: 'Error',
        code: 'PIPELINE_OBSERVATION_ERROR',
        stack: 'worker.ts:12:7'
    })
})
