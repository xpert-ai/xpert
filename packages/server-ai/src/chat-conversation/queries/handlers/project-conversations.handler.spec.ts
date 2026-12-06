import { ForbiddenException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { ChatConversation } from '../../conversation.entity'
import { ReadProjectConversationsHandler } from './project-conversations.handler'
import { ReadProjectConversationsQuery } from '../project-conversations.query'
import { XpertProjectAccessService } from '../../../xpert-project/services/project-access.service'

jest.mock('../../conversation.entity', () => ({ ChatConversation: class ChatConversation {} }))
jest.mock('../../../xpert-project/services/project-access.service', () => ({ XpertProjectAccessService: class {} }))
jest.mock('@xpert-ai/plugin-sdk', () => ({ RequestContext: {} }))

it('denies children before reading or counting rows when Project/Assistant access is revoked', async () => {
    const query = jest.fn()
    const access = jest.fn().mockRejectedValue(new ForbiddenException())
    const module = await Test.createTestingModule({
        providers: [
            ReadProjectConversationsHandler,
            { provide: getRepositoryToken(ChatConversation), useValue: { createQueryBuilder: query } },
            { provide: XpertProjectAccessService, useValue: { assertCanReadXpert: access } }
        ]
    }).compile()
    await expect(
        module
            .get(ReadProjectConversationsHandler)
            .execute(new ReadProjectConversationsQuery('project', 'assistant', 0, 20))
    ).rejects.toThrow(ForbiddenException)
    expect(access).toHaveBeenCalledWith('project', 'assistant')
    expect(query).not.toHaveBeenCalled()
    await module.close()
})
