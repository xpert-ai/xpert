import { MODULE_METADATA } from '@nestjs/common/constants'
import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { CreateFileArtifactsCommand } from './commands/create-file-artifacts.command'
import { CreateFileArtifactsHandler } from './commands/handlers/create-file-artifacts.handler'
import { IndexFileChunksHandler } from './commands/handlers/index-file-chunks.handler'
import { ParseFileAssetHandler } from './commands/handlers/parse-file-asset.handler'
import { IndexFileChunksCommand } from './commands/index-file-chunks.command'
import { ParseFileAssetCommand } from './commands/parse-file-asset.command'
import { FileAssetAccessService } from './file-asset-access.service'
import { FileAssetDeletionService } from './file-asset-deletion.service'
import { FileAssetMutationLocks } from './file-asset-mutation-locks'
import { FileUnderstandingModule } from './file-understanding.module'

it('registers and injects one shared lock provider for every destructive file writer', async () => {
    const writers = [
        IndexFileChunksHandler,
        ParseFileAssetHandler,
        CreateFileArtifactsHandler,
        FileAssetDeletionService
    ]
    const registered: unknown[] = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, FileUnderstandingModule)
    expect(registered).toEqual(expect.arrayContaining([FileAssetMutationLocks, ...writers]))
    const moduleRef = await Test.createTestingModule({ providers: [FileAssetMutationLocks, ...writers] })
        .useMocker((token) => {
            if (token === DataSource) return new DataSource({ type: 'postgres' })
            if (token === FileAssetAccessService)
                return { resolve: jest.fn().mockResolvedValue({ asset: { id: 'file-1' } }) }
            return {}
        })
        .compile()
    try {
        const run = jest.spyOn(moduleRef.get(FileAssetMutationLocks), 'run').mockResolvedValue([])
        await moduleRef.get(IndexFileChunksHandler).execute(new IndexFileChunksCommand('file-1', 'vectors-only'))
        await moduleRef.get(ParseFileAssetHandler).execute(new ParseFileAssetCommand('file-1'))
        await moduleRef.get(CreateFileArtifactsHandler).execute(new CreateFileArtifactsCommand('file-1', []))
        await moduleRef.get(FileAssetDeletionService).delete('file-1')
        expect(run).toHaveBeenCalledTimes(4)
        expect(run.mock.calls.every(([id]) => id === 'file-1')).toBe(true)
    } finally {
        await moduleRef.close()
    }
})
