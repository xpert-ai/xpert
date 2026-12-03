import { Command } from '@nestjs/cqrs'
import { FileChunk } from '../entities'
import type { FileAssetMutationLease } from '../file-asset-mutation-locks'

/** Rebuild authorized file indexes; a parser can retain its host-issued mutation lease. */
export class IndexFileChunksCommand extends Command<FileChunk[]> {
    static readonly type = '[File Understanding] Index file chunks'

    constructor(
        public readonly fileAssetId: string,
        public readonly mode: 'rebuild' | 'vectors-only' = 'rebuild',
        public readonly mutationLease?: FileAssetMutationLease
    ) {
        super()
    }
}
