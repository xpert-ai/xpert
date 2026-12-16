import { Query } from '@nestjs/cqrs'
import type { OnboardingApplicationIdentity, SetupApplicationCatalogItem } from '@xpert-ai/contracts'

/** Discover curated applications not already resolved by the caller's authorized organization catalog. */
export class ListSetupApplicationsQuery extends Query<SetupApplicationCatalogItem[]> {
	constructor(readonly availableIds: string[]) {
		super()
	}
}

/** The curated identities remain visible even if their marketplace lookup fails. */
export class ListSetupApplicationIdentitiesQuery extends Query<OnboardingApplicationIdentity[]> {}
