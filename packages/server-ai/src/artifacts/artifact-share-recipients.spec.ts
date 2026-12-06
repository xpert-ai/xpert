import { randomUUID } from 'node:crypto'
import { listArtifactShareRecipients, hasArtifactOrganizationAccess } from './artifact-share-recipients'
import type { ArtifactPersistence } from './artifact-persistence'
import type { UserOrganizationService } from '@xpert-ai/server-core'
import type { ArtifactLink } from './entities'

describe('Artifact share recipients', () => {
    const artifactId = randomUUID(),
        userId = randomUUID()
    function fixture() {
        const resolveScopedArtifact = jest.fn(async () => ({ tenantId: 'tenant', organizationId: 'org' }))
        const findAll = jest.fn(async () => ({
            items: [{ userId, user: { id: userId, firstName: 'Ada', email: 'ada@example.test' } }],
            total: 21
        }))
        const findMembershipByUserAndOrganization = jest.fn(async () => ({ isActive: true }))
        const persistence = { resolveScopedArtifact } as unknown as ArtifactPersistence
        const memberships = { findAll, findMembershipByUserAndOrganization } as unknown as UserOrganizationService
        return { persistence, memberships, resolveScopedArtifact, findAll, findMembershipByUserAndOrganization }
    }
    it('bounds the current organization directory and rechecks management before returning it', async () => {
        const f = fixture(),
            defaults = { tenantId: 'tenant', organizationId: 'org', userId }
        expect(await listArtifactShareRecipients(f.persistence, f.memberships, { artifactId }, defaults)).toEqual({
            items: [{ userId, name: 'Ada', email: 'ada@example.test' }],
            nextOffset: 20
        })
        expect(f.resolveScopedArtifact).toHaveBeenCalledTimes(2)
        expect(f.resolveScopedArtifact).toHaveBeenCalledWith(artifactId, defaults, false, 'manage')
        expect(f.findAll).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { tenantId: 'tenant', organizationId: 'org', isActive: true },
                skip: 0,
                take: 20,
                select: { id: true, userId: true, user: { id: true, firstName: true, lastName: true, email: true } }
            })
        )
    })
    it('rejects invalid limits and unauthorized directory reads', async () => {
        const f = fixture()
        for (const input of [
            { artifactId, limit: 1000 },
            { artifactId, offset: -1 },
            { artifactId, userIds: ['organization:org'] }
        ])
            await expect(listArtifactShareRecipients(f.persistence, f.memberships, input, {})).rejects.toThrow()
        expect(f.findAll).not.toHaveBeenCalled()
        f.resolveScopedArtifact.mockRejectedValueOnce(new Error('denied'))
        await expect(listArtifactShareRecipients(f.persistence, f.memberships, { artifactId }, {})).rejects.toThrow(
            'denied'
        )
        expect(f.findAll).not.toHaveBeenCalled()
        f.resolveScopedArtifact
            .mockResolvedValueOnce({ tenantId: 'tenant', organizationId: 'org' })
            .mockRejectedValueOnce(new Error('revoked'))
        await expect(listArtifactShareRecipients(f.persistence, f.memberships, { artifactId }, {})).rejects.toThrow(
            'revoked'
        )
    })
    it('never accepts a claimed organization without persisted active membership', async () => {
        const f = fixture(),
            link = { tenantId: 'tenant', organizationId: 'org' } as ArtifactLink
        expect(
            await hasArtifactOrganizationAccess(f.memberships, link, {
                tenantId: 'foreign',
                userId,
                organizationId: 'org'
            })
        ).toBe(false)
        expect(f.findMembershipByUserAndOrganization).not.toHaveBeenCalled()
        f.findMembershipByUserAndOrganization.mockResolvedValueOnce({ isActive: false })
        expect(
            await hasArtifactOrganizationAccess(f.memberships, link, {
                tenantId: 'tenant',
                userId,
                organizationId: 'org'
            })
        ).toBe(false)
    })
})
