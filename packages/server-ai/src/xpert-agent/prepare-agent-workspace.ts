// Invariants: file scope and runtime selection remain distinct. Template files are
// initialized before runtime acquisition, and the acquired provider owns path mapping.
import type { IXpert, TSandboxConfigurable } from '@xpert-ai/contracts'
import { getErrorMessage } from '@xpert-ai/server-common'
import { Logger } from '@nestjs/common'
import type { CommandBus } from '@nestjs/cqrs'
import { SandboxAcquireBackendCommand } from '../sandbox/commands'
import { resolveSandboxWorkFor } from '../sandbox/sandbox-work-for'
import type { XpertRuntimeWorkArea, XpertWorkAreaResolver } from '../shared/volume/work-area'
import { InitializeAssistantTemplateFilesCommand } from '../xpert/assistant-files/commands/index'
import type { XpertAgentInvokeCommand } from './commands/invoke.command'

type AgentWorkspaceInput = {
    tenantId: string
    userId: string
    xpertId: string
    xpert: Pick<Partial<IXpert>, 'features' | 'options' | 'workspaceDataScope'>
    options: Pick<
        XpertAgentInvokeCommand['options'],
        'isDraft' | 'projectId' | 'conversationId' | 'sandboxEnvironmentId'
    >
}

type AgentWorkspaceDependencies = {
    commandBus: Pick<CommandBus, 'execute'>
    workAreaResolver: Pick<XpertWorkAreaResolver, 'resolve'>
}

type PreparedAgentWorkspace = {
    workArea: XpertRuntimeWorkArea
    sandboxContext: TSandboxConfigurable | null
    workspacePath: string
}

const logger = new Logger('AgentWorkspacePreparation')

/** Prepares files and the optional runtime for an invocation with an already resolved identity and Assistant. */
export async function prepareAgentWorkspace(
    { tenantId, userId, xpertId, xpert, options }: AgentWorkspaceInput,
    { commandBus, workAreaResolver }: AgentWorkspaceDependencies
): Promise<PreparedAgentWorkspace> {
    const sandboxFeature = xpert.features?.sandbox
    const sandboxEnvironmentId = options.sandboxEnvironmentId
    const sandboxWorkFor = resolveSandboxWorkFor({
        environmentId: sandboxEnvironmentId,
        projectId: options.projectId,
        userId
    })
    const hasSandboxWorkForId = Boolean(sandboxWorkFor.id)
    const initialFiles =
        xpert.options?.templateDefinition?.manifest?.files ?? xpert.options?.templateSource?.manifest?.files
    if (initialFiles && !options.projectId)
        await commandBus.execute(
            new InitializeAssistantTemplateFilesCommand(xpertId, options.isDraft ? 'authoring' : 'runtime')
        )

    const workAreaInput = {
        tenantId,
        userId,
        provider: sandboxFeature?.provider,
        xpertId,
        workspaceDataScope: xpert.workspaceDataScope,
        projectId: options.projectId,
        conversationId: options.conversationId,
        environmentId: sandboxEnvironmentId
    }
    let workArea = await workAreaResolver.resolve(workAreaInput)
    const initialWorkspaceBinding = hasSandboxWorkForId && sandboxFeature?.provider ? workArea.workspaceBinding : null
    let sandboxContext: TSandboxConfigurable | null = null

    // Every enabled runtime goes through the same authorized acquire/reuse path.
    // File ownership is independent of whether that runtime has a desktop.
    if (hasSandboxWorkForId && (sandboxFeature?.enabled || sandboxEnvironmentId)) {
        try {
            sandboxContext = await commandBus.execute(
                new SandboxAcquireBackendCommand({
                    provider: sandboxFeature?.provider,
                    environmentId: sandboxEnvironmentId,
                    workingDirectory: initialWorkspaceBinding?.workspacePath,
                    workspaceBinding: initialWorkspaceBinding ?? undefined,
                    volumeScope: workArea.volumeScope,
                    conversationId: options.conversationId,
                    tenantId,
                    workFor: sandboxWorkFor
                })
            )
        } catch (error) {
            logger.warn(`Sandbox backend acquire failed: ${getErrorMessage(error)}`)
            throw error
        }
    }
    // Acquisition may select a configured/default provider. Use its mapper for
    // plugin file capabilities too, instead of mixing a host root with a container cwd.
    if (
        sandboxContext &&
        ((sandboxContext.provider && sandboxContext.provider !== workAreaInput.provider) ||
            (sandboxContext.environmentId && sandboxContext.environmentId !== sandboxEnvironmentId))
    ) {
        workArea = await workAreaResolver.resolve({
            ...workAreaInput,
            provider: sandboxContext.provider ?? workAreaInput.provider,
            environmentId: sandboxContext.environmentId ?? sandboxEnvironmentId
        })
    }
    return {
        workArea,
        sandboxContext,
        workspacePath:
            sandboxContext?.workingDirectory ?? initialWorkspaceBinding?.workspacePath ?? workArea.workingDirectory
    }
}
