import type { IncomingHttpHeaders } from 'node:http'
import {
    BaseSandbox,
    ExecuteResponse,
    FileDownloadResponse,
    FileUploadResponse,
    SandboxExecutionOptions,
    SandboxManagedServiceAdapter,
    SandboxManagedServiceListOptions,
    SandboxManagedServiceListResult,
    SandboxManagedServiceLogsOptions,
    SandboxManagedServiceRestartOptions,
    SandboxManagedServiceStartOptions,
    SandboxManagedServiceStartResult,
    SandboxManagedServiceStateChange,
    SandboxManagedServiceStopOptions,
    SandboxServiceProxyAdapter,
    SandboxServiceProxyRequest,
    SandboxTerminalAdapter,
    SandboxTerminalOpenOptions,
    SandboxTerminalSession
} from '@xpert-ai/plugin-sdk'
import type { ISandboxManagedService, TSandboxManagedServiceLogs } from '@xpert-ai/contracts'
import {
    isNsjailRuntimeNotFoundError,
    isPermanentNsjailRunnerRequestError,
    isRetryableNsjailRunnerRequestError,
    NSJAIL_PROXY_RESPONSE_HEADER,
    NsjailRunnerRequestError,
    NsjailProcessStartRejectedError,
    NsjailRunnerClient
} from './nsjail-runner.client'
import { getNsjailMessage } from './nsjail-i18n'
import { NsjailRuntimeCreateRequest, NsjailServiceStartRequest, NsjailServiceState } from './nsjail.types'
import type { SandboxStorageAllowance } from '@xpert-ai/server-core'
import { NsjailStorageBudget } from './nsjail-storage-budget'
import { platformFailure } from '../../plugin-resource/app-platform/platform-error'
import { NsjailWorkspaceFiles } from './nsjail-workspace-files'
import { enforcesStorageQuota } from '../../shared/volume/storage-quota-policy'
import { nsjailPrivateFiles } from './nsjail-private-files'

const TERMINAL_POLL_RETRY_MS = 100
const TERMINAL_POLL_MAX_RETRY_MS = 5_000
const MAX_PROXY_REQUEST_BYTES = 16 * 1024 * 1024
const MAX_PROXY_REWRITE_RESPONSE_BYTES = 16 * 1024 * 1024
const SENSITIVE_PROXY_REQUEST_HEADERS = new Set([
    'authorization',
    'cookie',
    'proxy-authorization',
    'x-api-key',
    'x-auth-token',
    'x-client-secret',
    'x-csrf-token',
    'x-xsrf-token'
])

function sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

function clampTerminalSize(value: number, fallback: number): number {
    return Number.isFinite(value) && value > 0 ? Math.max(1, Math.trunc(value)) : fallback
}

function toDate(value: string | null): Date | null {
    if (!value) {
        return null
    }
    const date = new Date(value)
    return Number.isNaN(date.valueOf()) ? null : date
}

function toRuntimeRef(runtimeId: string, serviceId: string) {
    return { runtimeId, serviceId }
}

function toServiceStateChange(runtimeId: string, state: NsjailServiceState): SandboxManagedServiceStateChange {
    return {
        actualPort: state.actualPort,
        exitCode: state.exitCode,
        runtimeRef: {
            ...toRuntimeRef(runtimeId, state.serviceId),
            ...(state.generation ? { generation: state.generation } : {})
        },
        ...(state.processOutcome ? { processOutcome: state.processOutcome } : {}),
        signal: state.signal,
        startedAt: toDate(state.startedAt) ?? undefined,
        status: state.status,
        stoppedAt: toDate(state.stoppedAt),
        transportMode: state.transportMode
    }
}

function normalizeHeaderValue(value: number | string | string[] | undefined): string {
    return Array.isArray(value) ? value.join(', ') : (value?.toString() ?? '')
}

function normalizeRequestHeaders(headers: IncomingHttpHeaders): { [name: string]: string } {
    const normalized: { [name: string]: string } = {}
    for (const [name, value] of Object.entries(headers)) {
        const lowerName = name.toLowerCase()
        if (
            value === undefined ||
            lowerName === 'connection' ||
            lowerName === 'keep-alive' ||
            lowerName === 'proxy-authenticate' ||
            SENSITIVE_PROXY_REQUEST_HEADERS.has(lowerName) ||
            lowerName === 'te' ||
            lowerName === 'trailer' ||
            lowerName === 'transfer-encoding' ||
            lowerName === 'upgrade' ||
            lowerName === 'accept-encoding' ||
            lowerName === 'host'
        ) {
            continue
        }
        normalized[lowerName] = normalizeHeaderValue(value)
    }
    return normalized
}

function shouldRewritePreviewResponse(headers: Headers, method: string | undefined): boolean {
    if (method === 'HEAD' || headers.get('content-encoding')?.trim()) {
        return false
    }
    const contentType = headers.get('content-type')?.toLowerCase() ?? ''
    return (
        contentType.includes('text/html') ||
        contentType.includes('application/xhtml+xml') ||
        contentType.includes('text/css') ||
        contentType.includes('javascript') ||
        contentType.includes('ecmascript')
    )
}

function shouldForwardProxyResponseHeader(name: string, rewriteBody: boolean): boolean {
    const normalized = name.toLowerCase()
    if (
        normalized === 'connection' ||
        normalized === 'keep-alive' ||
        normalized === 'proxy-authenticate' ||
        normalized === 'proxy-authorization' ||
        normalized === 'service-worker-allowed' ||
        normalized === NSJAIL_PROXY_RESPONSE_HEADER ||
        normalized === 'set-cookie' ||
        normalized === 'te' ||
        normalized === 'trailer' ||
        normalized === 'transfer-encoding' ||
        normalized === 'upgrade'
    ) {
        return false
    }
    return !rewriteBody || (normalized !== 'content-length' && normalized !== 'content-encoding')
}

function normalizePreviewProxyBasePath(service: ISandboxManagedService): string | null {
    if (!isNonEmptyString(service.previewUrl)) {
        return null
    }

    try {
        const pathname = new URL(service.previewUrl, 'http://xpert.local').pathname
        return pathname.endsWith('/') ? pathname : `${pathname}/`
    } catch {
        return service.previewUrl.endsWith('/') ? service.previewUrl : `${service.previewUrl}/`
    }
}

function rewritePreviewRootPath(pathname: string, proxyBasePath: string): string {
    if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.startsWith(proxyBasePath)) {
        return pathname
    }
    return `${proxyBasePath}${pathname.replace(/^\/+/, '')}`
}

function rewritePreviewTextResponse(content: string, proxyBasePath: string): string {
    return content
        .replace(/(["'`])\/(?!\/)([^"'`\s<>)]*)/g, (_match, quote: string, pathname: string) => {
            return `${quote}${rewritePreviewRootPath(`/${pathname}`, proxyBasePath)}`
        })
        .replace(
            /(\b(?:src|href|action|poster|data|xlink:href)\s*=\s*)(\/(?!\/)[^\s"'<>]*)/gi,
            (_match, prefix: string, pathname: string) => `${prefix}${rewritePreviewRootPath(pathname, proxyBasePath)}`
        )
        .replace(
            /(url\(\s*)(\/(?!\/)[^"')\s]+)(\s*\))/gi,
            (_match, prefix: string, pathname: string, suffix: string) =>
                `${prefix}${rewritePreviewRootPath(pathname, proxyBasePath)}${suffix}`
        )
}

async function readRequestBody(request: SandboxServiceProxyRequest['request']): Promise<Buffer> {
    if (request.readableEnded || request.method === 'GET' || request.method === 'HEAD') {
        return Buffer.alloc(0)
    }

    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        size += buffer.byteLength
        if (size > MAX_PROXY_REQUEST_BYTES) {
            throw new Error(
                getNsjailMessage(
                    'NsJailProxyRequestTooLarge',
                    `Sandbox service proxy request exceeds ${MAX_PROXY_REQUEST_BYTES} bytes.`,
                    { maxBytes: MAX_PROXY_REQUEST_BYTES }
                )
            )
        }
        chunks.push(buffer)
    }
    return Buffer.concat(chunks)
}

function waitForResponseDrain(response: SandboxServiceProxyRequest['response'], signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) {
        return Promise.resolve(false)
    }

    return new Promise((resolve) => {
        const finish = (drained: boolean) => {
            response.off('drain', onDrain)
            signal.removeEventListener('abort', onAbort)
            resolve(drained)
        }
        const onDrain = () => finish(true)
        const onAbort = () => finish(false)
        response.once('drain', onDrain)
        signal.addEventListener('abort', onAbort, { once: true })
    })
}

async function readProxyResponseBody(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<Buffer | null> {
    const reader = body.getReader()
    const chunks: Buffer[] = []
    let size = 0
    let cancelPromise: Promise<void> | null = null
    const cancelReader = () => {
        cancelPromise ??= reader.cancel().catch(() => undefined)
    }
    signal.addEventListener('abort', cancelReader, { once: true })

    try {
        while (!signal.aborted) {
            const chunk = await reader.read()
            if (signal.aborted) {
                return null
            }
            if (chunk.done) {
                return Buffer.concat(chunks, size)
            }
            const buffer = Buffer.from(chunk.value)
            size += buffer.byteLength
            if (size > MAX_PROXY_REWRITE_RESPONSE_BYTES) {
                cancelReader()
                await cancelPromise
                throw new Error(
                    getNsjailMessage(
                        'NsJailProxyResponseTooLarge',
                        `Sandbox service proxy response exceeds ${MAX_PROXY_REWRITE_RESPONSE_BYTES} bytes.`,
                        { maxBytes: MAX_PROXY_REWRITE_RESPONSE_BYTES }
                    )
                )
            }
            chunks.push(buffer)
        }
        return null
    } finally {
        signal.removeEventListener('abort', cancelReader)
        if (signal.aborted) {
            cancelReader()
            await cancelPromise
        }
        reader.releaseLock()
    }
}

async function streamProxyResponseBody(
    body: ReadableStream<Uint8Array>,
    response: SandboxServiceProxyRequest['response'],
    signal: AbortSignal
): Promise<boolean> {
    const reader = body.getReader()
    let cancelPromise: Promise<void> | null = null
    const cancelReader = () => {
        cancelPromise ??= reader.cancel().catch(() => undefined)
    }
    signal.addEventListener('abort', cancelReader, { once: true })

    try {
        while (!signal.aborted) {
            const chunk = await reader.read()
            if (signal.aborted) {
                return false
            }
            if (chunk.done) {
                return true
            }
            if (!response.write(Buffer.from(chunk.value)) && !(await waitForResponseDrain(response, signal))) {
                return false
            }
        }
        return false
    } finally {
        signal.removeEventListener('abort', cancelReader)
        if (signal.aborted) {
            cancelReader()
            await cancelPromise
        }
        reader.releaseLock()
    }
}

class NsjailTerminalSession implements SandboxTerminalSession {
    private closed = false
    private exited = false

    constructor(
        private readonly client: NsjailRunnerClient,
        private readonly runtimeId: string,
        private readonly terminalId: string,
        private readonly options: SandboxTerminalOpenOptions,
        private readonly runWithRuntimeRecovery: <T>(operation: () => Promise<T>) => Promise<T>
    ) {
        void this.poll()
    }

    async write(data: string): Promise<void> {
        if (!this.closed) {
            await this.runWithRuntimeRecovery(() => this.client.writeTerminal(this.runtimeId, this.terminalId, data))
        }
    }

    async resize(cols: number, rows: number): Promise<void> {
        if (!this.closed) {
            await this.runWithRuntimeRecovery(() =>
                this.client.resizeTerminal(
                    this.runtimeId,
                    this.terminalId,
                    clampTerminalSize(cols, 80),
                    clampTerminalSize(rows, 24)
                )
            )
        }
    }

    async close(): Promise<void> {
        if (this.closed) {
            return
        }
        this.closed = true
        await this.runWithRuntimeRecovery(() => this.client.closeTerminal(this.runtimeId, this.terminalId))
    }

    private async poll(): Promise<void> {
        let retryDelayMs = TERMINAL_POLL_RETRY_MS
        while (!this.closed && !this.exited) {
            try {
                const event = await this.runWithRuntimeRecovery(() =>
                    this.client.pollTerminal(this.runtimeId, this.terminalId)
                )
                retryDelayMs = TERMINAL_POLL_RETRY_MS
                if (event.output) {
                    this.options.onOutput(event.output)
                }
                if (event.exited) {
                    this.exited = true
                    this.options.onExit({ exitCode: event.exitCode, signal: event.signal })
                    return
                }
            } catch (error) {
                if (this.closed) {
                    return
                }
                if (isPermanentNsjailRunnerRequestError(error) || !isRetryableNsjailRunnerRequestError(error)) {
                    this.exited = true
                    this.options.onError?.(error instanceof Error ? error : new Error(String(error)))
                    return
                }
                await sleep(retryDelayMs)
                retryDelayMs = Math.min(retryDelayMs * 2, TERMINAL_POLL_MAX_RETRY_MS)
            }
        }
    }
}

export type NsjailSandboxOptions = {
    processPrivateFiles?: boolean
    atomicWorkspaceFiles?: boolean
    client: NsjailRunnerClient
    environmentId?: string | null
    protectProjectContent?: true
    runtimeId: string
    workspacePath: string
    workingDirectory: string
}

export class NsjailSandbox
    extends BaseSandbox
    implements SandboxManagedServiceAdapter, SandboxServiceProxyAdapter, SandboxTerminalAdapter
{
    readonly id: string
    readonly executionEnvironment = {
        os: 'linux' as const,
        capabilities: ['managed-process-tree-termination']
    }
    readonly environmentId?: string | null
    readonly privateFiles?: ReturnType<typeof nsjailPrivateFiles>
    private runtimeGeneration = 0
    private storageBudget?: NsjailStorageBudget
    private workspaceFiles?: NsjailWorkspaceFiles
    private runtimeRecreation: { generation: number; promise: Promise<void> } | null = null

    constructor(private readonly options: NsjailSandboxOptions) {
        super()
        this.id = `nsjail-${options.runtimeId}`
        this.environmentId = options.environmentId ?? null
        this.workingDirectory = options.workingDirectory
        if (options.processPrivateFiles)
            this.privateFiles = nsjailPrivateFiles(options.client, options.runtimeId, () =>
                this.assertUnboundedSessionAllowed()
            )
    }

    async execute(command: string, options?: SandboxExecutionOptions): Promise<ExecuteResponse> {
        const execute = () =>
            this.withStorageBudget((budget) =>
                this.withRuntimeRecovery(() =>
                    this.options.client.execute(this.options.runtimeId, command, options, budget)
                )
            )
        return this.workspaceFiles ? this.workspaceFiles.exclusive(execute) : execute()
    }

    override async streamExecute(
        command: string,
        onLine: (line: string) => void,
        options?: SandboxExecutionOptions
    ): Promise<ExecuteResponse> {
        const execute = () =>
            this.withStorageBudget((budget) =>
                this.withRuntimeRecovery(() =>
                    this.options.client.streamExecute(this.options.runtimeId, command, onLine, options, budget)
                )
            )
        return this.workspaceFiles ? this.workspaceFiles.exclusive(execute) : execute()
    }

    async uploadFiles(files: Array<[string, Uint8Array]>): Promise<FileUploadResponse[]> {
        const upload = () =>
            this.withStorageBudget((budget) =>
                this.withRuntimeRecovery(() =>
                    this.options.client.uploadFiles(
                        this.options.runtimeId,
                        files.map(([path, content]) => ({
                            contentBase64: Buffer.from(content).toString('base64'),
                            path
                        })),
                        this.independentFileOperations ? undefined : budget,
                        this.independentFileOperations
                    )
                )
            )
        return this.workspaceFiles ? this.workspaceFiles.exclusive(upload) : upload()
    }

    bindStorageBudget(budget: NsjailStorageBudget) {
        if (this.storageBudget) throw new Error('Sandbox storage budget is already bound')
        this.storageBudget = budget
    }

    bindWorkspaceFiles(files: NsjailWorkspaceFiles) {
        if (this.workspaceFiles) throw platformFailure('application_storage_scope_invalid', 403)
        this.workspaceFiles = files
    }

    override write(filePath: string, content: string) {
        return super.write(this.workspaceFiles?.path(filePath) ?? filePath, content)
    }

    override append(filePath: string, content: string) {
        return super.append(this.workspaceFiles?.path(filePath) ?? filePath, content)
    }

    override edit(filePath: string, oldString: string, newString: string, replaceAll = false) {
        return super.edit(this.workspaceFiles?.path(filePath) ?? filePath, oldString, newString, replaceAll)
    }

    protected override executeOperation(command: string, options?: SandboxExecutionOptions) {
        if (!this.workspaceFiles) return super.executeOperation(command, options)
        // Only SDK-generated file helpers use this hook. User shell commands retain their bounded transaction.
        return this.workspaceFiles.exclusive(() =>
            this.withStorageBudget((budget) =>
                this.withRuntimeRecovery(() =>
                    this.options.client.execute(
                        this.options.runtimeId,
                        command,
                        options,
                        this.independentFileOperations ? undefined : budget
                    )
                )
            )
        )
    }

    protected override executeReadOperation(command: string, options?: SandboxExecutionOptions) {
        if (!this.independentFileOperations) return this.executeOperation(command, options)
        return this.withStorageBudget(() =>
            this.withRuntimeRecovery(() => this.options.client.execute(this.options.runtimeId, command, options))
        )
    }

    private get independentFileOperations() {
        return Boolean(this.workspaceFiles && this.options.atomicWorkspaceFiles && !enforcesStorageQuota())
    }

    protected override get atomicFileWrites() {
        return this.independentFileOperations
    }

    private withStorageBudget<T>(operation: (budget?: SandboxStorageAllowance) => Promise<T>): Promise<T> {
        if (!this.storageBudget) return operation()
        return this.storageBudget(async (budget) => {
            if (budget && !(await this.options.client.getHealth()).capabilities.storageBudget)
                throw platformFailure('application_storage_scope_invalid', 503)
            try {
                return await operation(budget ?? undefined)
            } catch (error) {
                if (
                    budget &&
                    enforcesStorageQuota() &&
                    error instanceof NsjailRunnerRequestError &&
                    error.status === 507
                )
                    throw platformFailure('application_storage_limit', 413)
                throw error
            }
        })
    }

    private async assertUnboundedSessionAllowed() {
        await this.withStorageBudget(async (budget) => {
            if (budget) throw platformFailure('application_storage_scope_invalid', 403)
        })
    }

    async downloadFiles(paths: string[]): Promise<FileDownloadResponse[]> {
        const results = await this.withRuntimeRecovery(() =>
            this.options.client.downloadFiles(this.options.runtimeId, paths)
        )
        return results.map((result) => ({
            content: result.contentBase64 === null ? null : Buffer.from(result.contentBase64, 'base64'),
            error: result.error,
            path: result.path
        }))
    }

    async open(options: SandboxTerminalOpenOptions): Promise<SandboxTerminalSession> {
        await this.assertUnboundedSessionAllowed()
        const terminalId = await this.withRuntimeRecovery(() =>
            this.options.client.createTerminal(this.options.runtimeId, {
                cols: clampTerminalSize(options.cols, 80),
                rows: clampTerminalSize(options.rows, 24)
            })
        )
        return new NsjailTerminalSession(
            this.options.client,
            this.options.runtimeId,
            terminalId,
            options,
            (operation) => this.withRuntimeRecovery(operation)
        )
    }

    async startService(options: SandboxManagedServiceStartOptions): Promise<SandboxManagedServiceStartResult> {
        await this.assertUnboundedSessionAllowed()
        let generation: string | undefined
        if (options.startupMode === 'process') {
            try {
                generation = await this.options.client.prepareProcess(this.options.runtimeId)
            } catch (error) {
                if (!(error instanceof NsjailProcessStartRejectedError)) throw error
                const rejected: SandboxManagedServiceStateChange = {
                    status: 'failed',
                    exitCode: null,
                    processOutcome: { state: 'not_started', reason: 'startup_rejected' },
                    stoppedAt: new Date()
                }
                await options.onStateChange?.(rejected)
                return rejected
            }
        }
        const startingState: SandboxManagedServiceStateChange = {
            actualPort: options.port ?? null,
            runtimeRef: {
                ...toRuntimeRef(this.options.runtimeId, options.serviceId),
                ...(generation ? { generation } : {})
            },
            startedAt: new Date(),
            status: 'starting',
            stoppedAt: null,
            transportMode: options.port ? 'http' : 'none'
        }
        await options.onStateChange?.(startingState)

        const request: NsjailServiceStartRequest = {
            ...(generation ? { generation } : {}),
            startupMode: options.startupMode,
            command: options.command,
            cwd: options.cwd || this.workingDirectory,
            env: options.env ?? [],
            port: options.port ?? null,
            readyPattern: options.readyPattern ?? null,
            serviceId: options.serviceId
        }
        if (options.privateFiles) {
            if (
                !this.privateFiles ||
                options.privateFiles.environmentId !== this.id ||
                options.privateFiles.processId !== options.serviceId
            )
                throw new Error(
                    getNsjailMessage(
                        'NsJailPrivateAttachmentOwnershipMismatch',
                        'Private attachment ownership mismatch'
                    )
                )
            request.privateFiles = options.privateFiles
        }

        try {
            const state = toServiceStateChange(
                this.options.runtimeId,
                await (options.startupMode === 'process' || options.privateFiles
                    ? this.options.client.startService(this.options.runtimeId, request)
                    : this.withRuntimeRecovery(() => this.options.client.startService(this.options.runtimeId, request)))
            )
            await options.onStateChange?.(state)
            return state
        } catch (error) {
            await options.onStateChange?.({
                ...startingState,
                exitCode: options.startupMode === 'process' ? null : 1,
                status: options.startupMode === 'process' ? 'starting' : 'failed',
                stoppedAt: options.startupMode === 'process' ? null : new Date()
            })
            throw error
        }
    }

    async listServices(options: SandboxManagedServiceListOptions): Promise<SandboxManagedServiceListResult> {
        // Passive discovery must not resurrect a runtime that has already stopped.
        const states = await this.options.client
            .listServices(this.options.runtimeId)
            .catch((error: unknown): NsjailServiceState[] => {
                if (isNsjailRuntimeNotFoundError(error)) return []
                throw error
            })
        const byId = new Map(states.map((state) => [state.serviceId, state]))
        return {
            services: options.services.map((service) => {
                const state = service.id ? byId.get(service.id) : null
                const reference = service.runtimeRef
                const generation =
                    reference && typeof reference === 'object' && !Array.isArray(reference)
                        ? reference['generation']
                        : undefined
                if (
                    (options.startupMode === 'process' && typeof generation !== 'string') ||
                    (typeof generation === 'string' && generation !== state?.generation)
                )
                    return { ...service, status: 'lost' as const }
                if (!state) {
                    return service.status === 'starting' ||
                        service.status === 'running' ||
                        service.status === 'stopping'
                        ? { ...service, status: 'lost' as const }
                        : service
                }
                return {
                    ...service,
                    ...toServiceStateChange(this.options.runtimeId, state)
                }
            })
        }
    }

    async getServiceLogs(options: SandboxManagedServiceLogsOptions): Promise<TSandboxManagedServiceLogs> {
        if (!options.service.id) {
            return { stderr: '', stdout: '' }
        }
        return this.options.client.getServiceLogs(
            this.options.runtimeId,
            options.service.id,
            options.tail && options.tail > 0 ? Math.trunc(options.tail) : 200
        )
    }

    async stopService(options: SandboxManagedServiceStopOptions): Promise<SandboxManagedServiceStateChange> {
        if (!options.service.id) {
            return { status: 'stopped', stoppedAt: new Date() }
        }

        const reference = options.service.runtimeRef
        const generation =
            reference && typeof reference === 'object' && !Array.isArray(reference)
                ? reference['generation']
                : undefined
        if (options.startupMode === 'process' && (typeof generation !== 'string' || !/^[a-f0-9]{32}$/.test(generation)))
            throw new Error(
                getNsjailMessage('NsJailProcessGenerationMismatch', 'Original process generation is unavailable.')
            )

        await options.onStateChange?.({
            actualPort: options.service.actualPort ?? null,
            runtimeRef: options.service.runtimeRef ?? null,
            status: 'stopping',
            stoppedAt: null,
            transportMode: options.service.transportMode ?? null
        })
        const state = toServiceStateChange(
            this.options.runtimeId,
            await this.options.client.stopService(
                this.options.runtimeId,
                options.service.id,
                options.startupMode === 'process' && typeof generation === 'string' ? generation : undefined
            )
        )
        await options.onStateChange?.(state)
        return state
    }

    async restartService(options: SandboxManagedServiceRestartOptions): Promise<SandboxManagedServiceStartResult> {
        await this.assertUnboundedSessionAllowed()
        await this.stopService({ onStateChange: options.onStateChange, service: options.service })
        return this.startService({
            command: options.command,
            cwd: options.cwd,
            env: options.env,
            metadata: options.metadata,
            onStateChange: options.onStateChange,
            port: options.port,
            previewPath: options.previewPath,
            readyPattern: options.readyPattern,
            serviceId: options.service.id ?? ''
        })
    }

    async proxyServiceRequest(request: SandboxServiceProxyRequest): Promise<void> {
        await this.assertUnboundedSessionAllowed()
        if (!request.service.id || request.service.status !== 'running') {
            request.response.statusCode = 502
            request.response.setHeader('content-type', 'text/plain; charset=utf-8')
            request.response.end(
                getNsjailMessage('NsJailServiceNotRunning', 'The selected sandbox service is not running.')
            )
            return
        }

        const abortController = new AbortController()
        const abortProxy = () => abortController.abort()
        request.request.once('aborted', abortProxy)
        request.response.once('close', abortProxy)

        try {
            const body = await readRequestBody(request.request)
            if (abortController.signal.aborted) {
                return
            }
            const proxyRequest = {
                bodyBase64: body.toString('base64'),
                headers: normalizeRequestHeaders(request.request.headers),
                method: request.request.method ?? 'GET',
                path: request.path
            }
            const upstream = await this.withRuntimeRecovery(() =>
                this.options.client.proxyService(
                    this.options.runtimeId,
                    request.service.id ?? '',
                    proxyRequest,
                    abortController.signal
                )
            )
            const proxyBasePath = normalizePreviewProxyBasePath(request.service)
            const rewriteBody = Boolean(
                proxyBasePath && shouldRewritePreviewResponse(upstream.headers, request.request.method)
            )

            request.response.statusCode = upstream.status
            upstream.headers.forEach((value, name) => {
                if (shouldForwardProxyResponseHeader(name, rewriteBody)) {
                    request.response.setHeader(
                        name,
                        name.toLowerCase() === 'location' && proxyBasePath
                            ? rewritePreviewRootPath(value, proxyBasePath)
                            : value
                    )
                }
            })

            if (rewriteBody && proxyBasePath) {
                const content = upstream.body
                    ? await readProxyResponseBody(upstream.body, abortController.signal)
                    : Buffer.alloc(0)
                if (content) {
                    request.response.end(rewritePreviewTextResponse(content.toString('utf8'), proxyBasePath))
                }
                return
            }

            if (!upstream.body) {
                request.response.end()
                return
            }
            if (await streamProxyResponseBody(upstream.body, request.response, abortController.signal)) {
                request.response.end()
            }
        } catch (error) {
            if (abortController.signal.aborted) {
                return
            }
            if (!request.response.headersSent) {
                request.response.statusCode = 502
                request.response.setHeader('content-type', 'text/plain; charset=utf-8')
            }
            const reason = error instanceof Error ? error.message : String(error)
            request.response.end(
                getNsjailMessage('NsJailProxyRequestFailed', `Failed to proxy sandbox service request: ${reason}`, {
                    reason
                })
            )
        } finally {
            request.request.off('aborted', abortProxy)
            request.response.off('close', abortProxy)
        }
    }

    private async withRuntimeRecovery<T>(operation: () => Promise<T>): Promise<T> {
        const generation = this.runtimeGeneration
        try {
            return await operation()
        } catch (error) {
            if (!isNsjailRuntimeNotFoundError(error)) {
                throw error
            }
            await this.recreateRuntime(generation)
            return operation()
        }
    }

    private async recreateRuntime(failedGeneration: number): Promise<void> {
        if (failedGeneration !== this.runtimeGeneration) {
            return
        }

        const inFlight = this.runtimeRecreation
        if (inFlight?.generation === failedGeneration) {
            await inFlight.promise
            return
        }

        const request: NsjailRuntimeCreateRequest = {
            runtimeId: this.options.runtimeId,
            workingDirectory: this.workingDirectory,
            workspacePath: this.options.workspacePath,
            ...(this.options.protectProjectContent ? { protectProjectContent: true as const } : {})
        }
        const promise = this.options.client.createRuntime(request).then(() => {
            if (this.runtimeGeneration === failedGeneration) {
                this.runtimeGeneration += 1
            }
        })
        this.runtimeRecreation = { generation: failedGeneration, promise }
        try {
            await promise
        } finally {
            if (this.runtimeRecreation?.promise === promise) {
                this.runtimeRecreation = null
            }
        }
    }
}
