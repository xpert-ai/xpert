import { Query } from '@nestjs/cqrs'
import type { AuthorizedFileAsset } from '../file-asset-access.service'
import type { XpertRuntimeWorkArea } from '../../shared/volume/work-area'

/** Resolves an attachment's tool path for prompt rendering; requires a previously authorized file and trusted execution WorkArea. */
export class ResolveAttachmentWorkspacePathQuery extends Query<string | undefined> {
    static readonly type = '[File Understanding] Resolve attachment workspace path'

    constructor(
        public readonly file: AuthorizedFileAsset,
        public readonly workArea: XpertRuntimeWorkArea
    ) {
        super()
    }
}
