import { Command } from '@nestjs/cqrs'

export interface XpertArchiveReceipt {
    archived: true
    triggerCleanupComplete: boolean
}

/** Disable an Assistant family while retaining its definitions and history; requires authoring access. */
export class XpertArchiveCommand extends Command<XpertArchiveReceipt> {
    constructor(public readonly id: string) {
        super()
    }
}
