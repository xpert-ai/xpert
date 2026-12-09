// Invariants: reservation precedes launch; observation never acquires an environment.
// All references are scoped to the persisted plugin/user owner, including private files.
// Commands are trusted plugin inputs. Secrets must use the private file channel.
import { Inject, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { PLUGIN_LEVEL, PLUGIN_CONFIGURATION_STATUS } from '@xpert-ai/contracts'
import {
    AgentSandboxObservation,
    PluginSandboxOperationScope,
    PluginSandboxOperationReceipt,
    PluginSandboxOperations,
    PluginSandboxOperationsApi,
    PluginSandboxOperationsCapability,
    resolveSandboxBackend,
    resolveSandboxManagedServiceAdapter,
    resolveSandboxPrivateFiles,
    sandboxProcessOutcome,
    SandboxBackendProtocol,
    SandboxManagedServiceStateChange,
    SandboxPrivateFilesHandle
} from '@xpert-ai/plugin-sdk'
import {
    PluginInstance,
    ResolveExecutionIdentityCommand,
    runWithExecutionIdentity,
    LOADED_PLUGINS,
    LoadedPluginRecord
} from '@xpert-ai/server-core'
import { createHash } from 'node:crypto'
import { IsNull, Repository } from 'typeorm'
import { z } from 'zod/v3'
import { t } from 'i18next'
import { scopeSchema, receiptSchema, metadataSchema, startSchema } from './plugin-operations.schema'
import { RuntimeCapabilityProvider } from '../../shared/runtime'
import { VOLUME_CLIENT, VolumeClient, VolumeScope, WorkspacePathMapperFactory } from '../../shared/volume'
import { SandboxAcquireBackendCommand } from '../commands/acquire-backend.command'
import { SandboxFindBackendCommand } from '../commands/find-backend.command'
import { SandboxManagedServiceEntity } from '../sandbox-managed-service.entity'

const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'"
const same = (left: object, right: object) => JSON.stringify(left) === JSON.stringify(right)
class OperationEnvironmentAbsent extends Error {}
type OperationMetadata = {
    version: 1
    kind: 'plugin-operation'
    owner: PluginSandboxOperationScope
    receipt: PluginSandboxOperationReceipt
    installationId: string
}
type OperationInsert = Pick<
    SandboxManagedServiceEntity,
    | 'id'
    | 'tenantId'
    | 'organizationId'
    | 'createdById'
    | 'conversationId'
    | 'provider'
    | 'name'
    | 'command'
    | 'workingDirectory'
    | 'status'
    | 'transportMode'
> & { metadata: string }

function processId(owner: PluginSandboxOperationScope, operationId: string) {
    const hash = createHash('sha256')
        .update(JSON.stringify([owner.tenantId, owner.organizationId, owner.userId, owner.pluginName, operationId]))
        .digest('hex')
    return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

@Injectable()
@RuntimeCapabilityProvider(PluginSandboxOperationsCapability)
export class PluginSandboxOperationsService implements PluginSandboxOperationsApi {
    constructor(
        @InjectRepository(SandboxManagedServiceEntity)
        private readonly processes: Repository<SandboxManagedServiceEntity>,
        @InjectRepository(PluginInstance) private readonly plugins: Repository<PluginInstance>,
        private readonly commands: CommandBus,
        @Inject(VOLUME_CLIENT) private readonly volumes: VolumeClient,
        private readonly mapper: WorkspacePathMapperFactory,
        @Inject(LOADED_PLUGINS) private readonly loadedPlugins: LoadedPluginRecord[]
    ) {}

    createScopedApi(input: PluginSandboxOperationScope): PluginSandboxOperations {
        const owner = Object.freeze(scopeSchema.parse(input) as PluginSandboxOperationScope)
        return {
            prepare: ({ operationId, provider }) =>
                this.authorize(owner, async (installation) => {
                    z.string().uuid().parse(operationId)
                    z.string().min(1).max(100).parse(provider)
                    const id = processId(owner, operationId)
                    const existing = await this.processes.findOneBy(this.where(owner, id))
                    if (existing) {
                        const metadata = this.metadata(owner, existing, installation.id)
                        if (metadata.receipt.provider !== provider)
                            throw new Error(
                                t('server-ai:Error.PluginOperationConflict', {
                                    defaultValue: 'Plugin operation conflict'
                                })
                            )
                        return metadata.receipt
                    }
                    const { backend, workspacePath } = await this.environment(owner, id, provider, true)
                    const receipt: PluginSandboxOperationReceipt = {
                        version: 1,
                        operationId,
                        processId: id,
                        environmentId: backend.id,
                        provider,
                        workspacePath
                    }
                    try {
                        const seed = {
                            ...this.where(owner, id),
                            conversationId: null,
                            provider,
                            name: `plugin-${id}`,
                            command: '',
                            workingDirectory: workspacePath,
                            status: 'starting' as const,
                            transportMode: 'none' as const,
                            metadata: () => ':operationMetadata'
                        }
                        await this.processes.manager
                            .createQueryBuilder<OperationInsert>(SandboxManagedServiceEntity, 'process')
                            .insert()
                            .values(seed)
                            .setParameter(
                                'operationMetadata',
                                JSON.stringify({
                                    version: 1,
                                    kind: 'plugin-operation',
                                    owner,
                                    receipt,
                                    installationId: installation.id
                                })
                            )
                            .execute()
                    } catch (error) {
                        const found = await this.processes.findOneBy(this.where(owner, id))
                        if (!found) throw error
                        const metadata = this.metadata(owner, found, installation.id)
                        if (!same(metadata.receipt, receipt))
                            throw new Error(
                                t('server-ai:Error.PluginOperationConflict', {
                                    defaultValue: 'Plugin operation conflict'
                                })
                            )
                        return metadata.receipt
                    }
                    return receipt
                }),
            start: (receipt, options, checkpoint) =>
                this.access(owner, receipt, async (process, backend) => {
                    const input = startSchema.parse(options)
                    if (options.privateFiles) {
                        this.assertHandle(receipt, options.privateFiles)
                        this.files(backend)
                    }
                    const command = [
                        'timeout',
                        '--signal=TERM',
                        '--kill-after=5s',
                        `${Math.ceil(input.timeoutMs / 1000)}s`,
                        input.command,
                        ...input.args
                    ]
                        .map(quote)
                        .join(' ')
                    if (Buffer.byteLength(command) > 256 * 1024)
                        throw new Error(
                            t('server-ai:Error.PluginOperationCommandLimit', {
                                defaultValue: 'Plugin operation command exceeds limit'
                            })
                        )
                    const where = { ...this.where(owner, receipt.processId), ownerExecutionId: IsNull() }
                    const claimed = await this.processes.update(where, { ownerExecutionId: receipt.processId, command })
                    if (!claimed.affected) return this.observe(process, backend)
                    await checkpoint()
                    try {
                        const state = await this.adapter(backend).startService({
                            serviceId: receipt.processId,
                            startupMode: 'process',
                            cwd: receipt.workspacePath,
                            command,
                            privateFiles: options.privateFiles,
                            env: Object.entries(input.environment ?? {}).map(([name, value]) => ({ name, value })),
                            onStateChange: (state) => this.save(owner, receipt.processId, state)
                        })
                        await this.save(owner, receipt.processId, state)
                        if (state.processOutcome) return state.processOutcome
                    } catch {
                        return { state: 'unknown' }
                    }
                    return this.observe(process, backend)
                }),
            inspect: (receipt) => this.access(owner, receipt, (process, backend) => this.observe(process, backend)),
            stop: (receipt) =>
                this.access(owner, receipt, async (process, backend) => {
                    const before = await this.observe(process, backend)
                    if (before.state === 'exited' || before.state === 'not_started') return before
                    try {
                        const state = await this.adapter(backend).stopService({
                            startupMode: 'process',
                            service: process,
                            onStateChange: (state) => this.save(owner, receipt.processId, state)
                        })
                        await this.save(owner, receipt.processId, state)
                        if (state.processOutcome) return state.processOutcome
                        return this.observe(process, backend)
                    } catch {
                        return { state: 'unknown' }
                    }
                }),
            logs: (receipt, maxBytes) =>
                this.access(owner, receipt, async (process, backend) => {
                    z.number()
                        .int()
                        .min(1)
                        .max(4 * 1024 * 1024)
                        .parse(maxBytes)
                    const logs = await this.adapter(backend).getServiceLogs({ service: process, tail: 200 })
                    const stdout = Buffer.from(logs.stdout),
                        stderr = Buffer.from(logs.stderr)
                    return {
                        stdout: stdout.subarray(-maxBytes).toString(),
                        stderr: stderr.subarray(-maxBytes).toString(),
                        truncated: stdout.length > maxBytes || stderr.length > maxBytes
                    }
                }),
            preparePrivateFiles: (receipt) =>
                this.access(owner, receipt, (_process, backend) =>
                    this.files(backend).preparePrivateFiles(receipt.processId)
                ),
            readPrivateFile: (handle, path, maxBytes) =>
                this.privateAccess(owner, handle, (backend) =>
                    this.files(backend).readPrivateFile(handle, path, maxBytes)
                ),
            writePrivateFile: (handle, path, content, expectedHash) =>
                this.privateAccess(owner, handle, (backend) =>
                    this.files(backend).writePrivateFile(handle, path, content, expectedHash)
                ),
            releasePrivateFiles: (handle) =>
                this.privateAccess(
                    owner,
                    handle,
                    (backend) => this.files(backend).releasePrivateFiles(handle),
                    async () => undefined
                )
        }
    }

    private async authorize<T>(
        owner: PluginSandboxOperationScope,
        run: (plugin: PluginInstance) => Promise<T>
    ): Promise<T> {
        const identity = await this.commands.execute(new ResolveExecutionIdentityCommand({ ...owner, kind: 'user' }))
        return runWithExecutionIdentity(identity, async () => {
            const installed = await this.plugins.find({
                where: [
                    { packageName: owner.pluginName, level: PLUGIN_LEVEL.SYSTEM },
                    { packageName: owner.pluginName, level: PLUGIN_LEVEL.TENANT, tenantId: owner.tenantId }
                ]
            })
            if (
                installed.length !== 1 ||
                installed[0].configurationStatus === PLUGIN_CONFIGURATION_STATUS.INVALID ||
                !this.loadedPlugins.some(
                    (loaded) =>
                        loaded.packageName === owner.pluginName &&
                        (loaded.scopeKey ?? loaded.organizationId) ===
                            (installed[0].scopeKey ?? installed[0].organizationId)
                )
            )
                throw new Error(
                    t('server-ai:Error.PluginOperationOwnerUnavailable', {
                        defaultValue: 'Plugin operation owner unavailable'
                    })
                )
            return run(installed[0])
        })
    }

    private async access<T>(
        owner: PluginSandboxOperationScope,
        input: PluginSandboxOperationReceipt,
        run: (process: SandboxManagedServiceEntity, backend: SandboxBackendProtocol) => Promise<T>
    ): Promise<T> {
        const receipt = receiptSchema.parse(input) as PluginSandboxOperationReceipt
        return this.authorize(owner, async (installation) => {
            const process = await this.processes.findOneBy(this.where(owner, receipt.processId))
            if (!process || !same(this.metadata(owner, process, installation.id).receipt, receipt))
                throw new Error(
                    t('server-ai:Error.PluginOperationOwnershipMismatch', {
                        defaultValue: 'Plugin operation ownership mismatch'
                    })
                )
            const { backend, workspacePath } = await this.environment(owner, process.id, receipt.provider, false)
            if (backend.id !== receipt.environmentId || workspacePath !== receipt.workspacePath)
                throw new Error(
                    t('server-ai:Error.PluginOperationEnvironmentUnavailable', {
                        defaultValue: 'Plugin operation environment unavailable'
                    })
                )
            return run(process, backend)
        })
    }

    private async privateAccess<T>(
        owner: PluginSandboxOperationScope,
        handle: SandboxPrivateFilesHandle,
        run: (backend: SandboxBackendProtocol) => Promise<T>,
        onMissing?: () => Promise<T>
    ): Promise<T> {
        z.string().uuid().parse(handle.processId)
        const process = await this.processes.findOneBy(this.where(owner, handle.processId))
        if (!process)
            throw new Error(
                t('server-ai:Error.PluginOperationOwnershipMismatch', {
                    defaultValue: 'Plugin operation ownership mismatch'
                })
            )
        const metadata = metadataSchema.parse(process.metadata) as OperationMetadata
        this.assertHandle(metadata.receipt, handle)
        try {
            return await this.access(owner, metadata.receipt, (_process, backend) => run(backend))
        } catch (error) {
            if (onMissing && error instanceof OperationEnvironmentAbsent) return onMissing()
            throw error
        }
    }

    private async environment(owner: PluginSandboxOperationScope, id: string, provider: string, create: boolean) {
        const scope: VolumeScope = {
            tenantId: owner.tenantId,
            organizationId: owner.organizationId,
            userId: owner.userId,
            catalog: 'plugin-operations',
            operationId: id
        }
        const volume = this.volumes.resolve(scope)
        if (create) await volume.ensureRoot()
        const binding = this.mapper.mapVolumeToWorkspace(provider, volume)
        const params: SandboxAcquireBackendCommand['params'] = {
            tenantId: owner.tenantId,
            organizationId: owner.organizationId,
            provider,
            volumeScope: scope,
            workspaceBinding: binding,
            workingDirectory: binding.workspaceRoot,
            workFor: { type: 'user', id: owner.userId }
        }
        const sandbox = create
            ? await this.commands.execute(new SandboxAcquireBackendCommand(params))
            : await this.commands.execute(new SandboxFindBackendCommand(params))
        const backend = resolveSandboxBackend(sandbox)
        if (!backend)
            throw new OperationEnvironmentAbsent(
                t('server-ai:Error.PluginOperationEnvironmentUnavailable', {
                    defaultValue: 'Plugin operation environment unavailable'
                })
            )
        this.adapter(backend)
        return { backend, workspacePath: binding.workspaceRoot }
    }

    private metadata(owner: PluginSandboxOperationScope, process: SandboxManagedServiceEntity, installationId: string) {
        const metadata = metadataSchema.parse(process.metadata) as OperationMetadata
        if (
            process.conversationId !== null ||
            !same(metadata.owner, owner) ||
            metadata.installationId !== installationId ||
            process.id !== processId(owner, metadata.receipt.operationId)
        )
            throw new Error(
                t('server-ai:Error.PluginOperationOwnershipMismatch', {
                    defaultValue: 'Plugin operation ownership mismatch'
                })
            )
        return metadata
    }
    private where(owner: PluginSandboxOperationScope, id: string) {
        return { id, tenantId: owner.tenantId, organizationId: owner.organizationId, createdById: owner.userId }
    }
    private assertHandle(receipt: PluginSandboxOperationReceipt, handle: SandboxPrivateFilesHandle) {
        if (handle.processId !== receipt.processId || handle.environmentId !== receipt.environmentId)
            throw new Error(
                t('server-ai:Error.PluginOperationAttachmentOwnershipMismatch', {
                    defaultValue: 'Private attachment ownership mismatch'
                })
            )
    }
    private adapter(backend: SandboxBackendProtocol) {
        const adapter = resolveSandboxManagedServiceAdapter(backend)
        if (!adapter || !backend.executionEnvironment?.capabilities?.includes('managed-process-tree-termination'))
            throw new Error(
                t('server-ai:Error.PluginOperationProviderUnsupported', {
                    defaultValue: 'Plugin operation provider unsupported'
                })
            )
        return adapter
    }
    private files(backend: SandboxBackendProtocol) {
        const files = resolveSandboxPrivateFiles(backend)
        if (!files)
            throw new Error(
                t('server-ai:Error.PluginOperationPrivateFilesUnavailable', {
                    defaultValue: 'Private files unavailable'
                })
            )
        return files
    }
    private async save(owner: PluginSandboxOperationScope, id: string, state: SandboxManagedServiceStateChange) {
        const process = await this.processes.findOneBy(this.where(owner, id))
        if (!process)
            throw new Error(
                t('server-ai:Error.PluginOperationOwnershipMismatch', {
                    defaultValue: 'Plugin operation ownership mismatch'
                })
            )
        const { processOutcome, ...fields } = state
        Object.assign(process, fields)
        if (processOutcome)
            process.metadata = {
                ...(process.metadata && typeof process.metadata === 'object' && !Array.isArray(process.metadata)
                    ? process.metadata
                    : {}),
                processOutcome
            }
        await this.processes.save(process)
    }
    private async observe(
        process: SandboxManagedServiceEntity,
        backend: SandboxBackendProtocol
    ): Promise<AgentSandboxObservation> {
        const outcome = sandboxProcessOutcome(process.metadata)
        if (outcome) return outcome
        try {
            const { services } = await this.adapter(backend).listServices({
                startupMode: 'process',
                services: [{ ...process, status: 'running', exitCode: null }]
            })
            const state = services[0]
            if (state?.processOutcome) return state.processOutcome
            if (state && ['stopped', 'failed'].includes(state.status) && typeof state.exitCode === 'number')
                return { state: 'exited', exitCode: state.exitCode }
            return state && ['running', 'starting', 'stopping'].includes(state.status)
                ? { state: 'running' }
                : { state: 'unknown' }
        } catch {
            return { state: 'unknown' }
        }
    }
}
