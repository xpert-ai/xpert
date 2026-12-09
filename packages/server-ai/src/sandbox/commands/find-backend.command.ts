import { TSandboxConfigurable } from '@xpert-ai/contracts'
import { Command } from '@nestjs/cqrs'
import { SandboxAcquireBackendCommand } from './acquire-backend.command'

/** Find an authorized existing backend, including after process loss, without creating or restarting it. */
export class SandboxFindBackendCommand extends Command<TSandboxConfigurable | null> {
    constructor(public readonly params: SandboxAcquireBackendCommand['params']) {
        super()
    }
}
