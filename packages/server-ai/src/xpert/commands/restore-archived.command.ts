import { Command } from '@nestjs/cqrs'

/** Restore availability of the latest archived Assistant without publication; requires authoring access. */
export class XpertRestoreArchivedCommand extends Command<{ restored: true }> {
    constructor(public readonly id: string) {
        super()
    }
}
