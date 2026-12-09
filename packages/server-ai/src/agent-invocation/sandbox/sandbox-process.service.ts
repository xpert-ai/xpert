// Invariants: a persisted reservation is never relaunched, including after an ambiguous start.
// Process and file operations reauthorize the original Invocation and its project on every call.
// Deployment credentials stay transient; the sandbox owns process-tree isolation, not task outcomes.
import { Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity } from '@xpert-ai/server-core'
import {
    AgentInvocationScope,
    AgentSandboxProcess,
    AgentSandboxReceipt,
    AgentSandboxObservation,
    resolveSandboxManagedServiceAdapter,
    SandboxManagedServiceStateChange,
    resolveSandboxPrivateFiles,
    SandboxPrivateFilesHandle
} from '@xpert-ai/plugin-sdk'
import { sandboxProcessOutcome } from '@xpert-ai/plugin-sdk'
import { Repository } from 'typeorm'
import { posix } from 'node:path'
import { createHash } from 'node:crypto'
import { z } from 'zod/v3'
import { AgentInvocationEntity, AgentRuntimeBindingEntity } from '../invocation.entity'
import { invocationError, sameInvocationData } from '../invocation-runtime'
import { ManagedRuntimeService } from '../managed/managed-runtime.service'
import {
    SandboxConversationContextService,
    ResolvedConversationSandboxContext
} from '../../sandbox/sandbox-conversation-context.service'
import { SandboxManagedServiceEntity } from '../../sandbox/sandbox-managed-service.entity'
import { ProjectFilesRuntimeService } from '../../xpert-project/services/project-files-runtime.service'
import { checkedWorkspacePath } from '../../shared/volume/workspace-file-io'
import { VolumeHandle } from '../../shared/volume/volume'

const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'"
const bounded = (value: number) =>
    z
        .number()
        .int()
        .min(1)
        .max(4 * 1024 * 1024)
        .parse(value)
const directory = (id: string) => `.agent-invocations/${z.string().uuid().parse(id)}`
type Authorized = { sandbox: ResolvedConversationSandboxContext; invocation: AgentInvocationEntity['invocation'] }

@Injectable()
export class AgentSandboxProcessService {
    constructor(
        @InjectRepository(AgentInvocationEntity) private readonly invocations: Repository<AgentInvocationEntity>,
        @InjectRepository(AgentRuntimeBindingEntity) private readonly bindings: Repository<AgentRuntimeBindingEntity>,
        @InjectRepository(SandboxManagedServiceEntity)
        private readonly processes: Repository<SandboxManagedServiceEntity>,
        private readonly commands: CommandBus,
        private readonly managed: ManagedRuntimeService,
        private readonly sandboxes: SandboxConversationContextService,
        private readonly files: ProjectFilesRuntimeService
    ) {}

    forScope(scope: Readonly<AgentInvocationScope>): AgentSandboxProcess {
        const owner = Object.freeze(structuredClone(scope))
        return {
            privateFiles: {
                preparePrivateFiles: (receipt) =>
                    this.authorize(owner, receipt.invocationId, false, async ({ sandbox }) => {
                        this.assertReceipt(receipt, sandbox)
                        return this.privateFiles(sandbox).preparePrivateFiles(receipt.processId)
                    }),
                readPrivateFile: (handle, path, maxBytes) =>
                    this.privateAccess(owner, handle, (sandbox) =>
                        this.privateFiles(sandbox).readPrivateFile(handle, path, maxBytes)
                    ),
                writePrivateFile: (handle, path, content, expectedHash) =>
                    this.privateAccess(owner, handle, (sandbox) =>
                        this.privateFiles(sandbox).writePrivateFile(handle, path, content, expectedHash)
                    ),
                releasePrivateFiles: (handle) =>
                    this.privateAccess(
                        owner,
                        handle,
                        (sandbox) => this.privateFiles(sandbox).releasePrivateFiles(handle),
                        async () => undefined
                    )
            },
            prepare: (id) =>
                this.authorize(owner, id, true, async ({ sandbox }) => {
                    const receipt = this.receipt(id, sandbox)
                    await VolumeHandle.ensureDirectory(sandbox.volumePath, directory(id), sandbox.volumePath)
                    return receipt
                }),
            start: (receipt, args, checkpoint, options) =>
                this.authorize(owner, receipt.invocationId, false, async (access) => {
                    this.assertReceipt(receipt, access.sandbox)
                    if (
                        options?.privateFiles &&
                        (options.privateFiles.processId !== receipt.processId ||
                            options.privateFiles.environmentId !== receipt.environmentId)
                    )
                        throw invocationError('InvalidScope')
                    z.array(z.string().refine((value) => !value.includes('\0')))
                        .max(128)
                        .parse(args)
                    const where = this.where(owner, receipt)
                    // A reserved call observes its original process, even if the launch deployment changed.
                    if (await this.processes.findOneBy(where)) return this.observe(owner, receipt, access.sandbox)
                    const deployment = await this.managed.deployment(owner, access.invocation.request.target)
                    if (deployment.type !== 'sandbox') throw invocationError('Unsupported')
                    const adapter = this.adapter(access.sandbox)
                    const command = [
                        'timeout',
                        '--signal=TERM',
                        '--kill-after=5s',
                        `${Math.ceil(deployment.timeoutMs / 1000)}s`,
                        deployment.command,
                        ...deployment.args,
                        ...args
                    ]
                        .map(quote)
                        .join(' ')
                    // Validate the Runner command budget before reserving a process that cannot launch.
                    if (Buffer.byteLength(command, 'utf8') > 256 * 1024) throw invocationError('InvalidRequest')
                    // The PK is the host Invocation ID. An insert loser only observes; it never launches.
                    const process = {
                        ...where,
                        conversationId: owner.conversationId,
                        provider: access.sandbox.provider,
                        name: `invocation-${receipt.invocationId}`,
                        command,
                        workingDirectory: receipt.workspacePath,
                        status: 'starting' as const,
                        ownerExecutionId: receipt.invocationId,
                        ownerAgentKey: owner.callerAgentKey,
                        transportMode: 'none' as const
                    }
                    try {
                        await this.processes.insert(process)
                    } catch (error) {
                        if (!(await this.processes.findOneBy(where))) throw error
                        return this.observe(owner, receipt, access.sandbox)
                    }
                    await checkpoint()
                    // This is the sole launch boundary. Transport failure leaves an observable reservation.
                    try {
                        const state = await adapter.startService({
                            startupMode: 'process',
                            serviceId: receipt.processId,
                            cwd: receipt.workspacePath,
                            command,
                            privateFiles: options?.privateFiles,
                            env: Object.entries(deployment.environment).map(([name, value]) => ({ name, value })),
                            onStateChange: (state) => this.save(where, state)
                        })
                        await this.save(where, state)
                    } catch {
                        return { state: 'unknown' }
                    }
                    return this.observe(owner, receipt, access.sandbox)
                }),
            inspect: (receipt) =>
                this.authorize(owner, receipt.invocationId, false, async ({ sandbox }) => {
                    this.assertReceipt(receipt, sandbox)
                    return this.observe(owner, receipt, sandbox)
                }),
            stop: (receipt) =>
                this.authorize(owner, receipt.invocationId, false, async ({ sandbox }) => {
                    this.assertReceipt(receipt, sandbox)
                    const process = await this.processes.findOneBy(this.where(owner, receipt))
                    if (!process) return { state: 'unknown' }
                    const observed = await this.observe(owner, receipt, sandbox)
                    if (observed.state === 'exited' || observed.state === 'not_started') return observed
                    try {
                        const state = await this.adapter(sandbox).stopService({
                            startupMode: 'process',
                            service: process,
                            onStateChange: (state) => this.save(this.where(owner, receipt), state)
                        })
                        await this.save(this.where(owner, receipt), state)
                        return this.observe(owner, receipt, sandbox)
                    } catch {
                        return { state: 'unknown' }
                    }
                }),
            logs: (receipt, maxBytes) =>
                this.authorize(owner, receipt.invocationId, false, async ({ sandbox }) => {
                    this.assertReceipt(receipt, sandbox)
                    const limit = bounded(maxBytes)
                    const process = await this.processes.findOneBy(this.where(owner, receipt))
                    if (!process) throw invocationError('NotFound')
                    const logs = await this.adapter(sandbox).getServiceLogs({ service: process, tail: 200 })
                    const stdout = Buffer.from(logs.stdout),
                        stderr = Buffer.from(logs.stderr)
                    return {
                        stdout: stdout.subarray(-limit).toString(),
                        stderr: stderr.subarray(-limit).toString(),
                        truncated: stdout.length > limit || stderr.length > limit
                    }
                }),
            readFile: (receipt, path, maxBytes) =>
                this.authorize(owner, receipt.invocationId, false, async ({ sandbox }) => {
                    this.assertReceipt(receipt, sandbox)
                    const limit = bounded(maxBytes),
                        relative = this.filePath(receipt, path)
                    const opened = await VolumeHandle.openFileSnapshot(sandbox.volumePath, relative, {
                        followSymlink: false
                    })
                    try {
                        if (opened.fileStat.size > limit) throw invocationError('InvalidRequest')
                        const buffer = Buffer.alloc(limit + 1)
                        let length = 0
                        while (length < buffer.length) {
                            const { bytesRead } = await opened.fileHandle.read(
                                buffer,
                                length,
                                buffer.length - length,
                                length
                            )
                            if (!bytesRead) break
                            length += bytesRead
                        }
                        if (length > limit) throw invocationError('InvalidRequest')
                        const content = buffer.subarray(0, length)
                        return { buffer: content, sha256: createHash('sha256').update(content).digest('hex') }
                    } finally {
                        await opened.fileHandle.close()
                    }
                }),
            writeFile: (receipt, path, content, expectedHash) =>
                this.authorize(owner, receipt.invocationId, false, async ({ sandbox }) => {
                    this.assertReceipt(receipt, sandbox)
                    bounded(content.byteLength || 1)
                    z.string()
                        .regex(/^[a-f0-9]{64}$/)
                        .nullable()
                        .parse(expectedHash)
                    return this.files.write({
                        ...this.fileScope(owner),
                        path: this.filePath(receipt, path),
                        buffer: Buffer.from(content),
                        expectedHash
                    })
                })
        }
    }

    private async authorize<T>(
        scope: Readonly<AgentInvocationScope>,
        id: string,
        acquire: boolean,
        run: (access: Authorized) => Promise<T>,
        onMissing?: () => Promise<T>
    ): Promise<T> {
        z.string().uuid().parse(id)
        if (!scope.projectId || !scope.conversationId) throw invocationError('InvalidScope')
        const record = await this.invocations.findOneBy({
            id,
            tenantId: scope.tenantId,
            organizationId: scope.organizationId,
            ownerId: scope.userId
        })
        if (!record || !sameInvocationData(record.invocation.scope, scope)) throw invocationError('InvalidScope')
        const target = record.invocation.request.target
        const binding = await this.bindings.findOneBy({
            id: target.bindingId,
            tenantId: scope.tenantId,
            organizationId: scope.organizationId,
            enabled: true
        })
        if (!binding || !sameInvocationData(binding.target, target)) throw invocationError('CallConflict')
        if (!binding.workspaceIds.includes(scope.workspaceId)) throw invocationError('InvalidScope')
        const identity = await this.commands.execute(
            new ResolveExecutionIdentityCommand({
                tenantId: scope.tenantId,
                organizationId: scope.organizationId,
                userId: scope.userId,
                kind: 'user'
            })
        )
        return runWithExecutionIdentity(identity, async () => {
            await this.managed.assertEnabled(scope, binding, acquire ? undefined : 'inspect')
            // Only explicit preparation creates an environment. Passive access must not resolve a new deployment.
            if (acquire && (await this.managed.deployment(scope, target)).type !== 'sandbox')
                throw invocationError('Unsupported')
            const authorized = await this.sandboxes.authorizeConversation({
                actor: identity.user,
                conversationId: scope.conversationId,
                projectId: scope.projectId
            })
            const sandbox = acquire
                ? await this.sandboxes.resolveConversationSandbox({
                      actor: identity.user,
                      conversationId: scope.conversationId,
                      projectId: scope.projectId
                  })
                : await this.sandboxes.findExistingSandbox(authorized)
            if (!sandbox) {
                if (onMissing) return onMissing()
                throw invocationError('ProviderUnavailable')
            }
            this.adapter(sandbox)
            return run({ sandbox, invocation: record.invocation })
        })
    }

    private adapter(sandbox: ResolvedConversationSandboxContext) {
        const adapter = resolveSandboxManagedServiceAdapter(sandbox.backend)
        if (
            !adapter ||
            !sandbox.backend.executionEnvironment?.capabilities?.includes('managed-process-tree-termination')
        )
            throw invocationError('Unsupported')
        return adapter
    }
    private privateFiles(sandbox: ResolvedConversationSandboxContext) {
        const files = resolveSandboxPrivateFiles(sandbox.backend)
        if (!files) throw invocationError('Unsupported')
        return files
    }
    private privateAccess<T>(
        scope: Readonly<AgentInvocationScope>,
        handle: SandboxPrivateFilesHandle,
        run: (sandbox: ResolvedConversationSandboxContext) => Promise<T>,
        onMissing?: () => Promise<T>
    ): Promise<T> {
        return this.authorize(
            scope,
            handle.processId,
            false,
            async ({ sandbox }) => {
                if (handle.environmentId !== sandbox.backend.id) throw invocationError('InvalidScope')
                return run(sandbox)
            },
            onMissing
        )
    }
    private receipt(id: string, sandbox: ResolvedConversationSandboxContext): AgentSandboxReceipt {
        return {
            version: 1,
            invocationId: id,
            processId: id,
            environmentId: sandbox.backend.id,
            workspacePath: sandbox.workspaceBinding.workspaceRoot,
            executionDirectory: posix.join(sandbox.workspaceBinding.workspaceRoot, directory(id))
        }
    }
    private assertReceipt(receipt: AgentSandboxReceipt, sandbox: ResolvedConversationSandboxContext) {
        if (!sameInvocationData(receipt, this.receipt(receipt.invocationId, sandbox)))
            throw invocationError('InvalidScope')
    }
    private filePath(receipt: AgentSandboxReceipt, path: string) {
        return `${directory(receipt.invocationId)}/${checkedWorkspacePath(path, true)}`
    }
    private fileScope(scope: Readonly<AgentInvocationScope>) {
        return {
            projectId: scope.projectId!,
            actor: { tenantId: scope.tenantId, organizationId: scope.organizationId, userId: scope.userId }
        }
    }
    private where(scope: Readonly<AgentInvocationScope>, receipt: AgentSandboxReceipt) {
        return {
            id: receipt.processId,
            tenantId: scope.tenantId,
            organizationId: scope.organizationId,
            ownerExecutionId: receipt.invocationId
        }
    }
    private async save(
        where: ReturnType<AgentSandboxProcessService['where']>,
        state: SandboxManagedServiceStateChange
    ) {
        const record = await this.processes.findOneBy(where)
        if (!record) throw invocationError('NotFound')
        const { processOutcome, ...fields } = state
        Object.assign(record, fields)
        if (processOutcome)
            record.metadata = {
                ...(record.metadata && typeof record.metadata === 'object' && !Array.isArray(record.metadata)
                    ? record.metadata
                    : {}),
                processOutcome
            }
        await this.processes.save(record)
    }
    private async observe(
        scope: Readonly<AgentInvocationScope>,
        receipt: AgentSandboxReceipt,
        sandbox: ResolvedConversationSandboxContext
    ): Promise<AgentSandboxObservation> {
        const where = this.where(scope, receipt),
            process = await this.processes.findOneBy(where)
        if (!process) return { state: 'unknown' }
        const outcome = sandboxProcessOutcome(process.metadata)
        if (outcome) return outcome
        try {
            // Force a live lookup: a cached terminal DB state cannot prove that this runtime still owns it.
            const { services } = await this.adapter(sandbox).listServices({
                startupMode: 'process',
                services: [{ ...process, status: 'running', exitCode: null }]
            })
            const state = services[0]
            if (!state || state.status === 'lost') return { state: 'unknown' }
            if (state.processOutcome) return state.processOutcome
            // A persisted failed launch alone is not evidence of termination; require an actual exit code.
            if (['stopped', 'failed'].includes(state.status) && typeof state.exitCode === 'number')
                return { state: 'exited', exitCode: state.exitCode }
            return ['running', 'starting', 'stopping'].includes(state.status)
                ? { state: 'running' }
                : { state: 'unknown' }
        } catch {
            return { state: 'unknown' }
        }
    }
}
