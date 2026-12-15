import {
    applyDecorators,
    type CanActivate,
    type ExecutionContext,
    ForbiddenException,
    Injectable
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { AuthorizationService, Permissions, RESOURCE_ACTION_METADATA, ResourceAction } from '@xpert-ai/server-core'
import {
    isSandboxAction,
    sandboxPermissions,
    sandboxTarget,
    type SandboxAction
} from '../authorization/sandbox-service.policy'
import { AssistantThreadScopeGuard } from './assistant-thread-scope.guard'

export function RequireSandboxAction(action: SandboxAction) {
    return applyDecorators(ResourceAction(action), Permissions(sandboxPermissions[action]))
}

@Injectable()
export class SandboxRuntimeGuard implements CanActivate {
    constructor(
        private readonly threads: AssistantThreadScopeGuard,
        private readonly reflector: Reflector,
        private readonly authorization: AuthorizationService
    ) {}

    async canActivate(context: ExecutionContext) {
        const action = this.reflector.get<string>(RESOURCE_ACTION_METADATA, context.getHandler())
        if (!action || !isSandboxAction(action)) throw new ForbiddenException()
        const conversation = await this.threads.assertScope(context)
        // Unbound personal threads retain their own resource scope. No Assistant ID comes from the caller.
        const id = conversation?.xpertId || conversation?.id
        if (!id) throw new ForbiddenException()
        await this.authorization.assertAllowed({ ...sandboxTarget(id, conversation.organizationId), action })
        return true
    }
}
