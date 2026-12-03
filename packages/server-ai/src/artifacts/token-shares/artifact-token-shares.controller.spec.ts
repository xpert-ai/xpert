import { Test } from '@nestjs/testing'
import type { INestApplication } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { ArtifactTokenSharesController, ArtifactTokenViewController } from './artifact-token-shares.controller'
import { ArtifactTokenSharesService } from './artifact-token-shares.service'

describe('Artifact token HTTP boundary', () => {
    let app: INestApplication, base: string
    const create = jest.fn(async () => ({ url: 'one-time-url' })),
        read = jest.fn(async () => ({ operations: ['query'] })),
        query = jest.fn(async () => ({ rows: [] }))
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [ArtifactTokenSharesController, ArtifactTokenViewController],
            providers: [{ provide: ArtifactTokenSharesService, useValue: { create, read, query } }]
        }).compile()
        app = module.createNestApplication()
        await app.listen(0, '127.0.0.1')
        base = await app.getUrl()
    })
    afterAll(async () => {
        await app.close()
    })
    const post = (path: string, body: object) =>
        fetch(base + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        })
    it('requires explicit consent, valid identity and a concurrency expectation', async () => {
        const body = {
            artifactId: randomUUID(),
            versionId: randomUUID(),
            expectedLinkId: null,
            expiresAt: null,
            confirmed: true
        }
        for (const invalid of [
            { ...body, confirmed: false },
            { ...body, userId: randomUUID() },
            { ...body, expiresAt: 'bad' },
            { ...body, versionId: 'draft' }
        ])
            expect((await post('/artifacts/token-shares', invalid)).status).toBe(400)
        expect(create).not.toHaveBeenCalled()
        expect((await post('/artifacts/token-shares', body)).status).toBe(201)
        expect(create).toHaveBeenCalledWith(body)
    })
    it('takes the bearer only from its dedicated header and disables caching', async () => {
        const response = await fetch(base + '/artifacts/token-view/token-test-12?token=query-secret', {
            headers: { 'X-Artifact-Token': 'header-secret' }
        })
        expect(response.status).toBe(200)
        expect(read).toHaveBeenLastCalledWith('token-test-12', 'header-secret')
        expect(response.headers.get('Cache-Control')).toBe('private, no-store')
        expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
        await fetch(base + '/artifacts/token-view/token-test-12?token=query-secret')
        expect(read).toHaveBeenLastCalledWith('token-test-12', undefined)
    })
    it('rejects top-level execution identities and arbitrary target shapes', async () => {
        const input = { target: { artifactId: randomUUID(), versionId: randomUUID() }, operation: 'query', input: {} }
        expect(
            (await post('/artifacts/token-view/token-test-12/query', { ...input, userId: randomUUID() })).status
        ).toBe(400)
        expect(query).not.toHaveBeenCalled()
        expect((await post('/artifacts/token-view/token-test-12/query', input)).status).toBe(201)
    })
})
