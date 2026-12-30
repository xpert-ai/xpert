import { ArgumentMetadata, BadRequestException } from '@nestjs/common'
import {
    ProjectSettingsUpdateDTO,
    ProjectUpdateInputDTO,
    createProjectUpdateValidationPipe
} from './project-update.dto'

describe('ProjectUpdateInputDTO', () => {
    const metadata: ArgumentMetadata = { type: 'body', metatype: ProjectUpdateInputDTO }

    it.each([true, false])('accepts boolean isPublic %s', async (isPublic) => {
        await expect(createProjectUpdateValidationPipe().transform({ isPublic }, metadata)).resolves.toMatchObject({
            isPublic
        })
    })
    it.each([null, 'true', 'false', 1, 0, {}])('rejects non-boolean visibility %#', async (isPublic) => {
        await expect(createProjectUpdateValidationPipe().transform({ isPublic }, metadata)).rejects.toBeInstanceOf(
            BadRequestException
        )
    })

    it('accepts a visibility mode only as a boolean at the protected top level', async () => {
        const pipe = createProjectUpdateValidationPipe()
        const input = {
            isPublic: true,
            publicWorkbenchOnly: true,
            publicConversationHistory: true,
            expectedPublicConversationHistory: false,
            expectedIsPublic: false,
            expectedPublicWorkbenchOnly: false
        }
        await expect(pipe.transform(input, metadata)).resolves.toMatchObject(input)
        await expect(pipe.transform({ ...input, publicWorkbenchOnly: 'false' }, metadata)).rejects.toBeInstanceOf(
            BadRequestException
        )
        for (const key of [
            'expectedIsPublic',
            'expectedPublicWorkbenchOnly',
            'publicConversationHistory',
            'expectedPublicConversationHistory'
        ]) {
            await expect(pipe.transform({ ...input, [key]: 'false' }, metadata)).rejects.toBeInstanceOf(
                BadRequestException
            )
        }
        await expect(
            pipe.transform({ settings: { publicWorkbenchOnly: false, publicConversationHistory: true } }, metadata)
        ).rejects.toBeInstanceOf(BadRequestException)
    })

    it('rejects execution-specific Coding defaults in Project settings', async () => {
        await expect(
            createProjectUpdateValidationPipe().transform(
                {
                    settings: { codingDefaults: { cli: 'codex', modelSize: 'large' } }
                },
                metadata
            )
        ).rejects.toBeInstanceOf(BadRequestException)
    })

    it('accepts only Project basic configuration fields', async () => {
        const result = await createProjectUpdateValidationPipe().transform(
            {
                name: 'Launch plan',
                avatar: { emoji: { id: 'rocket' } },
                description: 'Coordinate the launch',
                settings: { mode: 'plan', managementMode: 'advanced' }
            },
            metadata
        )

        expect(result).toBeInstanceOf(ProjectUpdateInputDTO)
        expect(result).toMatchObject({
            name: 'Launch plan',
            avatar: { emoji: { id: 'rocket' } },
            description: 'Coordinate the launch',
            settings: { mode: 'plan', managementMode: 'advanced' }
        })
        expect(result.settings).toBeInstanceOf(ProjectSettingsUpdateDTO)
    })

    it.each(['id', 'tenantId', 'organizationId', 'ownerId', 'owner', 'status', 'workspaceId', 'copilotModel'])(
        'rejects ordinary updates to the protected %s field for every Project role',
        async (field) => {
            await expect(
                createProjectUpdateValidationPipe().transform(
                    { name: 'Launch plan', [field]: 'attacker-value' },
                    metadata
                )
            ).rejects.toBeInstanceOf(BadRequestException)
        }
    )

    it.each(['instruction', 'projectAssistantId', 'defaultAssistantId'])(
        'rejects the governed settings.%s field from the ordinary update route',
        async (field) => {
            await expect(
                createProjectUpdateValidationPipe().transform(
                    { settings: { mode: 'plan', [field]: 'attacker-value' } },
                    metadata
                )
            ).rejects.toBeInstanceOf(BadRequestException)
        }
    )

    it.each(['name', 'avatar', 'description', 'settings'])(
        'rejects null for the non-null basic field %s',
        async (field) => {
            await expect(
                createProjectUpdateValidationPipe().transform({ [field]: null }, metadata)
            ).rejects.toBeInstanceOf(BadRequestException)
        }
    )
})
