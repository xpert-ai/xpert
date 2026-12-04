import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { SandboxManagedServiceErrorCode, TSandboxConfigurable } from '@xpert-ai/contracts'
import { BadRequestException } from '@nestjs/common'
import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { RequestContext, SandboxProviderCreateOptions, SandboxProviderRegistry } from '@xpert-ai/plugin-sdk'
import { CheckStorageQuotaCommand, SandboxStorageAllowance } from '@xpert-ai/server-core'
import { volumeBudgetResource } from '../../../shared/volume/volume-write-budget'
import { createRuntimeVolumeClient } from '../../../shared/volume/volume'
import { NsjailWorkspaceFiles } from '../../nsjail/nsjail-workspace-files'
import { NsjailSandbox } from '../../nsjail/nsjail-sandbox'
import { NSJAIL_SANDBOX_PROVIDER } from '../../nsjail/nsjail-sandbox.provider'
import { NsjailStorageBudget } from '../../nsjail/nsjail-storage-budget'
import { platformFailure } from '../../../plugin-resource/app-platform/platform-error'
import { t } from 'i18next'
import { SandboxAcquireBackendCommand } from '../acquire-backend.command'

type SandboxInstance = {
    configurable: TSandboxConfigurable
}

type SandboxRuntimeConfigurable = TSandboxConfigurable & {
    workspaceBinding?: SandboxProviderCreateOptions['workspaceBinding']
}

@CommandHandler(SandboxAcquireBackendCommand)
export class SandboxAcquireBackendHandler implements ICommandHandler<
    SandboxAcquireBackendCommand,
    TSandboxConfigurable
> {
    private readonly instances = new Map<string, Map<string, SandboxInstance>>()

    constructor(
        private readonly registry: SandboxProviderRegistry,
        private readonly commands: CommandBus
    ) {}

    find(params: SandboxAcquireBackendCommand['params']): TSandboxConfigurable | null {
        const { workFor, provider, workingDirectory, workspaceBinding, volumeScope, conversationId } = params
        const protectProjectContent = workFor.type === 'project' || volumeScope?.catalog === 'projects'
        return (
            this.instances
                .get(this.getSessionKey(workFor.type, workFor.id))
                ?.get(
                    this.getInstanceKey(
                        provider,
                        workingDirectory,
                        workspaceBinding,
                        protectProjectContent,
                        conversationId
                    )
                )?.configurable ?? null
        )
    }

    async execute(command: SandboxAcquireBackendCommand): Promise<TSandboxConfigurable> {
        const {
            workFor,
            provider,
            workingDirectory,
            workspaceBinding,
            environmentId,
            tenantId,
            volumeScope,
            conversationId
        } = command.params
        if (!workFor?.id) {
            throw new Error('Sandbox session id is required')
        }
        if (!provider) {
            throw new Error('Sandbox provider is required')
        }

        const sessionKey = this.getSessionKey(workFor.type, workFor.id)
        const protectProjectContent = workFor.type === 'project' || volumeScope?.catalog === 'projects'
        const instanceKey = this.getInstanceKey(
            provider,
            workingDirectory,
            workspaceBinding,
            protectProjectContent,
            conversationId
        )
        const sessionMap = this.instances.get(sessionKey) ?? new Map<string, SandboxInstance>()
        const existing = sessionMap.get(instanceKey)
        if (existing) {
            return existing.configurable
        }

        const providerInstance = this.registry.list().find((item) => item.type === provider)
        if (!providerInstance) {
            throw new BadRequestException({
                code: SandboxManagedServiceErrorCode.ProviderUnavailable,
                message: t('server-ai:Error.SandboxProviderNotRegistered', {
                    defaultValue: 'Sandbox provider is not registered: {{provider}}',
                    provider
                })
            })
        }
        if (providerInstance.isAvailable && !(await providerInstance.isAvailable())) {
            const fallbackMessage = 'Sandbox provider is unavailable: ' + provider
            throw new BadRequestException({
                code: SandboxManagedServiceErrorCode.ProviderUnavailable,
                message:
                    t('server-ai:Error.SandboxProviderUnavailable', {
                        defaultValue: fallbackMessage,
                        provider
                    }) || fallbackMessage
            })
        }
        // TODO: Temporarily disable this check for providers that lack or do not declare read-only protection.
        // Re-enable it once a common Project Content protection mechanism is implemented across providers.
        // Keep forwarding protectProjectContent; providers without support do not guarantee read-only content.
        // if (protectProjectContent && providerInstance.capabilities?.projectContentReadOnly !== true) {
        //     const fallbackMessage = 'Sandbox provider ' + provider + ' does not support read-only Project Content'
        //     throw new BadRequestException({
        //         code: SandboxManagedServiceErrorCode.UnsupportedProvider,
        //         message:
        //             t('server-ai:Error.SandboxProviderProjectContentReadOnlyUnsupported', {
        //                 defaultValue: fallbackMessage,
        //                 provider
        //             }) || fallbackMessage
        //     })
        // }
        const resource = volumeScope
            ? volumeBudgetResource(volumeScope)
            : {
                  kind: 'user' as const,
                  tenantId: tenantId ?? RequestContext.currentTenantId(),
                  organizationId: command.params.organizationId ?? RequestContext.getOrganizationId(),
                  userId: RequestContext.currentUserId()
              }
        if (!resource?.tenantId && !RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT))
            throw platformFailure('application_storage_scope_invalid', 403)
        const budget: NsjailStorageBudget | null = resource?.tenantId
            ? async (operation) => {
                  const allowance = await this.commands.execute<
                      CheckStorageQuotaCommand,
                      SandboxStorageAllowance | null
                  >(
                      new CheckStorageQuotaCommand({
                          kind: 'sandbox',
                          scope: resource,
                          root: workspaceBinding?.volumeRoot ?? ''
                      })
                  )
                  return operation(allowance)
              }
            : null
        if (budget && provider !== NSJAIL_SANDBOX_PROVIDER)
            await budget(async (allowance) => {
                if (allowance) throw platformFailure('application_storage_scope_invalid', 503)
            })
        const backend = await providerInstance.create({
            environmentId,
            tenantId,
            workFor,
            workingDirectory,
            workspaceBinding,
            ...(protectProjectContent ? { protectProjectContent: true as const } : {})
        })
        if (budget) {
            if (backend instanceof NsjailSandbox) backend.bindStorageBudget(budget)
            else
                await budget(async (allowance) => {
                    if (allowance) throw platformFailure('application_storage_scope_invalid', 503)
                })
        }
        if (backend instanceof NsjailSandbox && volumeScope && workspaceBinding) {
            const volume = createRuntimeVolumeClient().resolve(volumeScope)
            backend.bindWorkspaceFiles(new NsjailWorkspaceFiles(volume, workspaceBinding, backend.workingDirectory))
        }
        const configurable: SandboxRuntimeConfigurable = {
            environmentId: environmentId ?? null,
            provider,
            workingDirectory,
            backend
        }
        if (workspaceBinding) {
            configurable.workspaceBinding = workspaceBinding
        }
        sessionMap.set(instanceKey, { configurable })
        this.instances.set(sessionKey, sessionMap)
        return configurable
    }

    private getSessionKey(workForType: string, workForId: string) {
        return `${workForType}:${workForId}`
    }

    private getInstanceKey(
        provider?: string | null,
        workingDirectory?: string | null,
        workspaceBinding?: SandboxProviderCreateOptions['workspaceBinding'],
        protectProjectContent = false,
        conversationId?: string
    ) {
        const workspaceIdentity = this.getWorkspaceBindingIdentity(workspaceBinding)
        return `${provider ?? '__default__'}:${workingDirectory ?? '__default__'}:${workspaceIdentity}:${protectProjectContent}:${conversationId ?? ''}`
    }

    private getWorkspaceBindingIdentity(workspaceBinding?: SandboxProviderCreateOptions['workspaceBinding']) {
        if (!workspaceBinding) {
            return ''
        }

        return JSON.stringify([
            workspaceBinding.volumeRoot ?? '',
            workspaceBinding.bindSource ?? '',
            workspaceBinding.workspaceRoot ?? '',
            workspaceBinding.containerMountPath ?? '',
            workspaceBinding.workspacePath ?? ''
        ])
    }
}
