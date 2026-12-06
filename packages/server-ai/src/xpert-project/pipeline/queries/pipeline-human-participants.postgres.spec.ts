jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { Table } from 'typeorm'
import { init } from 'i18next'
import { User, UserGroup, UserOrganization } from '@xpert-ai/server-core'
import { UserType, type ApprovalRule, type ProjectPipelineNodeDefinition } from '@xpert-ai/contracts'
import { XpertProject } from '../../entities/project.entity'
import { XpertProjectMembership } from '../../entities/project-membership.entity'
import { managedPipelineFixture } from '../runtime/testing/pipeline-managed.fixture'
import { participantsFixture } from './participants.fixture'
import { pipelineParticipants, readPipelineResponsibilities } from './pipeline-participants'
import type { ParticipantPolicyResolver } from './pipeline-human-participants'

const integration = process.env.XPERT_PIPELINE_TEST_DATABASE_URL ? describe : describe.skip
integration('bound human participant projection', () => {
    const fixture = managedPipelineFixture()
    const gate: Extract<ProjectPipelineNodeDefinition, { kind?: 'human_gate' }> = {
        key: 'confirm',
        kind: 'human_gate',
        laneKey: 'reviewer',
        stageKey: 'work',
        candidateRoleKey: 'reviewer',
        policyRef: 'neutral.approval@1',
        outcomes: ['accept', 'reject']
    }
    const resolvePolicy: ParticipantPolicyResolver = () => ({})
    let requesterId: string
    let viewerId: string
    let editorId: string
    beforeAll(async () => {
        await init({ lng: 'en', resources: {}, initImmediate: false })
        const runner = fixture.db.createQueryRunner()
        for (const entity of [User, UserOrganization, UserGroup])
            await runner.createTable(Table.create(fixture.db.getMetadata(entity), fixture.db.driver))
        const members = fixture.db
            .getMetadata(UserGroup)
            .relations.find((relation) => relation.propertyName === 'members')!
        await runner.createTable(Table.create(members.junctionEntityMetadata!, fixture.db.driver))
        await runner.release()
    })
    beforeEach(async () => {
        await fixture.db.query('TRUNCATE user_organization, "user" CASCADE')
        const { tenantId, organizationId, userId } = fixture.context.actor
        requesterId = userId
        viewerId = randomUUID()
        editorId = randomUUID()
        await fixture.db.getRepository(XpertProject).update(fixture.context.projectId, { ownerId: requesterId })
        for (const [id, name, role] of [
            [requesterId, 'Original requester', null],
            [viewerId, 'Different viewer', 'manager'],
            [editorId, 'Editor', 'editor']
        ] as const) {
            await fixture.db.getRepository(User).save({
                id,
                tenantId,
                firstName: name,
                type: UserType.USER,
                isActive: true,
                imageUrl: `https://example.test/avatars/${id}.png`
            })
            await fixture.db
                .getRepository(UserOrganization)
                .save({ tenantId, organizationId, userId: id, isActive: true })
            if (role)
                await fixture.db.getRepository(XpertProjectMembership).save({
                    tenantId,
                    organizationId,
                    projectId: fixture.context.projectId,
                    userId: id,
                    role
                })
        }
    })
    afterEach(() => jest.restoreAllMocks())
    function inputFor(approval?: ApprovalRule) {
        const { input } = participantsFixture()
        if (input.definition.executionAuthority !== 'platform') throw new Error('Platform fixture required')
        input.definition.nodes.push({ ...gate })
        input.binding.executorBindings.writer.selectionKey = 'select-writer'
        input.binding.roleBindings.reviewer = { kind: 'human', selectionKey: 'requester', approval }
        return input
    }
    const read = (input = inputFor({ userIds: [requesterId] }), policy = resolvePolicy) =>
        pipelineParticipants(
            fixture.db.manager,
            { ...fixture.context, actor: { ...fixture.context.actor, userId: viewerId } },
            input,
            policy
        )
    it('shows the assigned requester before execution even when viewed by another user, without an edit grant', async () => {
        const result = await read()
        expect(result.find((item) => item.key === gate.key)).toMatchObject({
            roleKey: 'reviewer',
            kind: 'human',
            source: 'binding',
            state: 'ready',
            nodeKeys: ['confirm'],
            participants: [
                {
                    id: requesterId,
                    name: 'Original requester',
                    available: true,
                    avatar: { url: `https://example.test/avatars/${requesterId}.png` }
                }
            ]
        })
        expect(result.find((item) => item.key === gate.key)?.configuration).toBeUndefined()
        expect(result.find((item) => item.key === gate.key)?.participants.some((p) => p.id === viewerId)).toBe(false)
    })
    it('resolves the union of named users, groups and project roles with per-node policy bounds', async () => {
        const { tenantId, organizationId } = fixture.context.actor
        const group = await fixture.db.getRepository(UserGroup).save({
            tenantId,
            organizationId,
            name: 'Review group',
            members: await fixture.db.getRepository(User).findBy({ id: viewerId })
        })
        const input = inputFor({ userIds: [requesterId], groupIds: [group.id], projectRoles: ['owner', 'editor'] })
        if (input.definition.executionAuthority !== 'platform') throw new Error('Platform fixture required')
        input.definition.nodes.push({ ...gate, key: 'owner-only', policyRef: 'neutral.owner@1' })
        const policy = jest.fn<ReturnType<ParticipantPolicyResolver>, Parameters<ParticipantPolicyResolver>>((ref) =>
            ref === 'neutral.owner@1' ? { decisionRecipientRoles: () => ['owner'] } : {}
        )
        const result = await read(input, policy)
        expect(
            result
                .find((item) => item.key === gate.key)
                ?.participants.map((person) => person.id)
                .sort()
        ).toEqual([requesterId, viewerId, editorId].sort())
        expect(result.find((item) => item.key === 'owner-only')?.participants.map((person) => person.id)).toEqual([
            requesterId
        ])
        expect(policy).toHaveBeenCalledWith('neutral.owner@1')
    })
    it('keeps revoked and foreign assignments unavailable without leaking their profiles or replacing them with the viewer', async () => {
        const foreignId = randomUUID()
        await fixture.db.getRepository(User).save({
            id: foreignId,
            tenantId: randomUUID(),
            firstName: 'Private foreign name',
            isActive: true,
            type: UserType.USER
        })
        await fixture.db.getRepository(UserOrganization).update({ userId: requesterId }, { isActive: false })
        const result = await read(inputFor({ userIds: [requesterId, foreignId] }))
        const participant = result.find((item) => item.key === gate.key)!
        expect(participant.state).toBe('invalid')
        expect(participant.participants.map((person) => person.id).sort()).toEqual([requesterId, foreignId].sort())
        expect(participant.participants.every((person) => !person.available && !person.avatar)).toBe(true)
        expect(JSON.stringify(participant)).not.toMatch(/Private foreign name|Different viewer|Original requester/)
    })
    it('does not broaden a null organization to a different organization project', async () => {
        const result = await pipelineParticipants(
            fixture.db.manager,
            {
                ...fixture.context,
                actor: { ...fixture.context.actor, organizationId: null }
            },
            inputFor({ userIds: [requesterId] }),
            resolvePolicy
        )
        expect(result.find((item) => item.key === gate.key)).toMatchObject({ state: 'unknown', participants: [] })
    })
    it('does not infer unbound or historical people from the viewer or live memberships', async () => {
        expect((await read(inputFor())).find((item) => item.key === gate.key)).toMatchObject({
            source: 'unrecorded',
            state: 'unrecorded',
            participants: []
        })
        const find = jest.spyOn(fixture.db.manager, 'find')
        const findOne = jest.spyOn(fixture.db.manager, 'findOne')
        const policy = jest.fn(resolvePolicy)
        const input = inputFor({ userIds: [requesterId] })
        input.historical = true
        expect(
            (await read(input, policy)).every((item) => item.state === 'unrecorded' && !item.participants.length)
        ).toBe(true)
        expect(find).not.toHaveBeenCalled()
        expect(findOne).not.toHaveBeenCalled()
        expect(policy).not.toHaveBeenCalled()
    })
    it('preserves unknown state when policy resolution fails and lets domain responsibilities override the binding', async () => {
        const input = inputFor({ userIds: [requesterId] })
        const result = await read(input, () => {
            throw new Error('Internal policy detail')
        })
        expect(result.find((item) => item.key === gate.key)).toMatchObject({
            state: 'unknown',
            source: 'binding',
            participants: []
        })
        expect(JSON.stringify(result)).not.toContain('Internal policy detail')
        const overridden = await readPipelineResponsibilities(
            fixture.db.manager,
            fixture.context,
            input,
            {
                responsibilities: async () => ({
                    participants: [
                        { ...result.find((item) => item.key === gate.key)!, source: 'domain', state: 'missing' }
                    ],
                    results: []
                })
            },
            resolvePolicy
        )
        expect(overridden.participants.filter((item) => item.roleKey === 'reviewer')).toMatchObject([
            { source: 'domain', state: 'missing', participants: [] }
        ])
    })
    it('shows a human gate alongside a work executor in the same lane', async () => {
        const input = inputFor({ userIds: [requesterId] })
        if (input.definition.executionAuthority !== 'platform') throw new Error('Platform fixture required')
        const node = input.definition.nodes.find((node) => node.key === gate.key)!
        if (node.kind !== 'human_gate') throw new Error('Human gate required')
        node.laneKey = 'author'
        expect((await read(input)).filter((item) => item.roleKey === 'author').map((item) => item.kind)).toEqual([
            'assistant',
            'human'
        ])
    })
})
