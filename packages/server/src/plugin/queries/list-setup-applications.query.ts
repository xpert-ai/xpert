import { Query } from '@nestjs/cqrs'
import type { SetupApplicationCatalogItem } from '@xpert-ai/contracts'

/** Discover curated applications not already resolved by the caller's authorized organization catalog. */
export class ListSetupApplicationsQuery extends Query<SetupApplicationCatalogItem[]> {
	constructor(readonly availableIds: string[]) {
		super()
	}
}
