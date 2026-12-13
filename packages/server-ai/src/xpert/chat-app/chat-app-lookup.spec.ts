import { NotFoundException } from '@nestjs/common'
import { IsNull, Not } from 'typeorm'
import { XpertService } from '../xpert.service'

describe('published public ChatKit lookup', () => {
    function fixture() {
        const repository = { findOne: jest.fn() }
        const service = new XpertService(
            repository as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never
        )
        return { repository, service }
    }

    it.each([
        null,
        { app: { enabled: true, public: false } },
        { app: { enabled: false, public: true } },
        { app: { enabled: true, public: true }, active: false }
    ])('does not issue public sessions for unavailable or private Assistants: %s', async (record) => {
        const f = fixture()
        f.repository.findOne.mockResolvedValue(record)
        await expect(f.service.findPublicChatAppXpert('studio')).rejects.toThrow(NotFoundException)
    })

    it('uses only the current published version for a slug and rejects an unpublished id', async () => {
        const f = fixture()
        f.repository.findOne.mockResolvedValue({ id: 'published', app: { enabled: true, public: true } })
        await expect(f.service.findPublicChatAppXpert('studio')).resolves.toMatchObject({ id: 'published' })
        expect(f.repository.findOne).toHaveBeenLastCalledWith(
            expect.objectContaining({
                where: { slug: 'studio', latest: true, publishAt: Not(IsNull()) }
            })
        )
        const draftId = '11111111-1111-4111-8111-111111111111'
        f.repository.findOne.mockResolvedValue(null)
        await expect(f.service.findPublicChatAppXpert(draftId)).rejects.toThrow(NotFoundException)
        expect(f.repository.findOne).toHaveBeenLastCalledWith(
            expect.objectContaining({
                where: { id: draftId, latest: true, publishAt: Not(IsNull()) }
            })
        )
    })

    it('loads bootstrap metadata only from the latest published version', async () => {
        const f = fixture()
        await f.service.findBySlug('studio')
        expect(f.repository.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { slug: 'studio', latest: true, publishAt: Not(IsNull()) }
            })
        )
    })
})
