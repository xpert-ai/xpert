import { ICommand } from '@nestjs/cqrs'
import type { TCopilotModel, TXpertPublishMarketplaceInput } from '@xpert-ai/contracts'

/**
 * Release and if create a new version
 */
export class XpertPublishCommand implements ICommand {
    static readonly type = '[Xpert Role] Publish'

    constructor(
        public readonly id: string,
        public readonly newVersion: boolean,
        public readonly environmentId: string | null | undefined,
        public readonly notes: string,
        public readonly marketplace?: TXpertPublishMarketplaceInput,
        public readonly businessAreaId?: string | null,
        /** Internal installer recovery: finish publication without touching the graph or a later draft. */
        public readonly resumePublished = false,
        public readonly expectedPublishedVersion?: string,
        /** Internal app repair: bind a speech model to the published graph only when no draft exists. */
        public readonly speechToTextModel?: TCopilotModel,
        /** Restrict an author-confirmed publication to the exact saved revision. */
        public readonly expectedRevision?: string
    ) {}

    static repairSpeechModel(id: string, model: TCopilotModel): XpertPublishCommand {
        return new XpertPublishCommand(id, false, undefined, '', undefined, undefined, false, undefined, model)
    }
}
