import { SetMetadata } from '@nestjs/common'
import { SecretTokenBindingType } from '@xpert-ai/contracts'

export const ALLOWED_CLIENT_SECRET_BINDINGS_METADATA = 'allowedClientSecretBindings'

/**
 * Explicitly opens a controller or route to selected short-lived client-secret grants.
 * PUBLIC, PUBLIC_WORKBENCH, legacy PUBLIC_XPERT, ENTERPRISE_XPERT and USER_CONVERSATION require explicit route admission.
 * Method declarations replace controller declarations; retain every intended binding.
 */
export const AllowClientSecretBindings = (...bindings: SecretTokenBindingType[]) =>
	SetMetadata(ALLOWED_CLIENT_SECRET_BINDINGS_METADATA, bindings)

/** Use the same route admission ceiling for capability discovery and request authentication. */
export function clientSecretBindingAllowed(
	binding: SecretTokenBindingType | null | undefined,
	allowed?: readonly SecretTokenBindingType[]
) {
	switch (binding) {
		case SecretTokenBindingType.PUBLIC_XPERT:
			return allowed?.includes(SecretTokenBindingType.PUBLIC) === true || allowed?.includes(binding) === true
		case SecretTokenBindingType.PUBLIC:
		case SecretTokenBindingType.PUBLIC_WORKBENCH:
		case SecretTokenBindingType.ENTERPRISE_XPERT:
		case SecretTokenBindingType.USER_CONVERSATION:
			return allowed?.includes(binding) === true
		default:
			return true
	}
}
