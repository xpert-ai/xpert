import { instanceToPlain } from 'class-transformer'
import { XpertPublicDTO } from './xpert-public.dto'

describe('Workspace Assistant archive projection', () => {
    it('preserves availability and identity for management while omitting draft and graph internals', () => {
        const result = instanceToPlain(
            new XpertPublicDTO({
                id: 'assistant',
                name: 'Expert',
                workspaceId: 'workspace',
                latest: true,
                active: false,
                version: '2',
                publishAt: new Date('2026-01-01'),
                draft: { team: {}, nodes: [], connections: [] },
                graph: { nodes: [], connections: [] }
            })
        )
        expect(result).toMatchObject({
            id: 'assistant',
            active: false,
            latest: true,
            workspaceId: 'workspace',
            version: '2'
        })
        expect(result).not.toHaveProperty('draft')
        expect(result).not.toHaveProperty('graph')
    })
})
