import { SetMetadata } from '@nestjs/common'
import { SecretTokenBindingType } from '@xpert-ai/contracts'

export const ALLOWED_CLIENT_SECRET_BINDINGS_METADATA = 'allowedClientSecretBindings'

/**
 * Explicitly opens a controller or route to selected short-lived client-secret grants.
 * PUBLIC_XPERT, ENTERPRISE_XPERT and USER_CONVERSATION require explicit route admission.
 * Method declarations replace controller declarations; retain every intended binding.
 */
export const AllowClientSecretBindings = (...bindings: SecretTokenBindingType[]) =>
	SetMetadata(ALLOWED_CLIENT_SECRET_BINDINGS_METADATA, bindings)
