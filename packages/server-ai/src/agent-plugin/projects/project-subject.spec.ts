jest.mock('../../xpert-project/services/project-access-runtime.service', () => ({
    ProjectAccessRuntimeService: class {}
}))
import { Test } from '@nestjs/testing'
import { randomUUID } from 'node:crypto'
import { AgentProjectSubject } from './project-subject'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'

async function fixture() {
    const access = { assertEdit: jest.fn(async () => undefined) }
    const module = await Test.createTestingModule({
        providers: [AgentProjectSubject, { provide: ProjectAccessRuntimeService, useValue: access }]
    }).compile()
    const context = {
        actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() },
        projectId: randomUUID()
    }
    return { access, context, module, subject: module.get(AgentProjectSubject) }
}
describe('Project business context subject', () => {
    it('supports arbitrary business context without reading file contents', async () => {
        const f = await fixture()
        try {
            const input = {
                requirementsFile: 'briefs/需求.md',
                notes: '中文配音',
                references: ['https://example.test']
            }
            const version = await f.subject.resolve(f.context, input)
            expect(version.objectKey).toMatch(/^[a-f0-9]{64}$/)
            expect(await f.subject.checkCurrent(f.context, version)).toBe(true)
            expect(await f.subject.resolve(f.context, input)).toEqual(version)
        } finally {
            await f.module.close()
        }
    })
    it('does not reuse the same file identity across Projects', async () => {
        const f = await fixture()
        try {
            const version = await f.subject.resolve(f.context, 'brief.md')
            expect(await f.subject.checkCurrent({ ...f.context, projectId: randomUUID() }, version)).toBe(false)
        } finally {
            await f.module.close()
        }
    })
    it.each(['Describe the product', ['brief.md', 'logo.svg'], null, 7, { notes: 'No file is needed' }])(
        'accepts business input without requiring a file: %j',
        async (input) => {
            const f = await fixture()
            try {
                const version = await f.subject.resolve(f.context, input)
                expect(await f.subject.checkCurrent(f.context, version)).toBe(true)
            } finally {
                await f.module.close()
            }
        }
    )
    it('rechecks access when an existing subject is resumed', async () => {
        const f = await fixture()
        try {
            const version = await f.subject.resolve(f.context, 'brief.md')
            f.access.assertEdit.mockRejectedValue(new Error('revoked'))
            await expect(f.subject.checkCurrent(f.context, version)).rejects.toThrow('revoked')
        } finally {
            await f.module.close()
        }
    })
})
