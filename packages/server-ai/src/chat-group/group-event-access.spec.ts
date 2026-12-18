import { audienceKey } from './group-audience'
import { DataSource } from 'typeorm'
import { Test } from '@nestjs/testing'
import { AgentEventBinding, AgentEventInbox } from '../agent-event/agent-event.entity'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { GroupParticipant } from './group.entity'
import { GroupAccessService } from './group-access.service'
import { checkGroupEvent, eventKey } from './group-event-access'

describe('existing domain event grant at group delivery', () => {
    async function fixture() {
        const db = new DataSource({ type: 'postgres' })
        const tx = db.manager
        const publishedAt = new Date()
        const group = Object.assign(new ChatConversation(), {
            id: 'g',
            tenantId: 't',
            organizationId: 'o',
            xpertId: 'a'
        })
        const members = ['user', 'a', 'b'].map((id, index) =>
            Object.assign(new GroupParticipant(), {
                id,
                subjectId: id,
                kind: index ? 'assistant' : 'user',
                role: index ? 'member' : 'owner',
                runtimeConversationId: 'c' + id,
                runtimeThreadId: 'thread' + id
            })
        )
        const route = {
            groupId: 'g',
            revision: 4,
            sender: 'a',
            candidates: [{ id: 'b', assistant: 'b', published: publishedAt.toISOString() }],
            objective: 'Investigate exceptions',
            audience: audienceKey(members),
            since: publishedAt.toISOString()
        }
        const binding = Object.assign(new AgentEventBinding(), {
            id: 'binding',
            userId: 'user',
            xpertId: 'a',
            state: 'enabled',
            revision: 4,
            capture: true,
            workspaceId: 'w',
            publishedAt,
            groupTarget: route
        })
        const event = { bindingRevision: 4 }
        const receipt = Object.assign(new AgentEventInbox(), { state: 'handled', conflictCount: 0, event })
        const lookup = jest.spyOn(tx, 'findOneBy').mockResolvedValueOnce(binding).mockResolvedValueOnce(receipt)
        jest.spyOn(tx, 'findBy').mockResolvedValue(members)
        const exists = jest.spyOn(tx, 'existsBy').mockResolvedValue(true)
        const assistant = jest.fn().mockResolvedValue({ workspaceId: 'w', publishAt: publishedAt })
        const module = await Test.createTestingModule({
            providers: [
                { provide: GroupAccessService, useValue: { assistant, user: jest.fn().mockResolvedValue(true) } }
            ]
        }).compile()
        const access = module.get(GroupAccessService)
        const check = () => checkGroupEvent(tx, access, group, eventKey(binding, 'receipt'), 'user')
        return { lookup, check, members, exists, assistant, binding, route, event, receipt }
    }

    it('requires the current owner, binding, receipt, published pair and both runtime conversations', async () => {
        const { lookup, check, exists, assistant } = await fixture()
        await check()
        expect(lookup).toHaveBeenCalledWith(AgentEventBinding, {
            id: 'binding',
            tenantId: 't',
            organizationId: 'o',
            userId: 'user',
            revision: 4,
            state: 'enabled',
            capture: true,
            xpertId: 'a'
        })
        expect(lookup).toHaveBeenCalledWith(AgentEventInbox, {
            id: 'receipt',
            tenantId: 't',
            organizationId: 'o',
            binding: 'binding'
        })
        expect(assistant).toHaveBeenCalledTimes(2)
        expect(exists).toHaveBeenCalledTimes(2)
    })

    it.each([
        'paused',
        'changed audience',
        'no candidates',
        'no objective',
        'removed',
        'published',
        'workspace',
        'project',
        'old receipt',
        'conflicting event',
        'stale route',
        'other group'
    ])('fails closed after %s', async (reason) => {
        const f = await fixture()
        switch (reason) {
            case 'paused':
                f.binding.capture = false
                break
            case 'no candidates':
                f.route.candidates.length = 0
                break
            case 'no objective':
                f.route.objective = ' '
                break
            case 'changed audience':
                f.members.push(f.members[0])
                break
            case 'removed':
                f.members.pop()
                break
            case 'published':
                f.route.candidates[0].published = new Date(0).toISOString()
                break
            case 'workspace':
                f.binding.workspaceId = 'other'
                break
            case 'project':
                f.exists.mockResolvedValue(false)
                break
            case 'conflicting event':
                f.receipt.conflictCount++
                break
            case 'old receipt':
                f.event.bindingRevision--
                break
            case 'stale route':
                f.route.revision--
                break
            case 'other group':
                f.route.groupId = 'other'
                break
        }
        await expect(f.check()).rejects.toThrow()
    })
})
