import { FindOneOptions, In, Repository } from 'typeorm'
import { Xpert } from '../xpert.entity'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'

// Catalog DTOs use these columns. The ACL query has already selected the accessible IDs.
const catalogSelect: FindOneOptions<Xpert>['select'] = {
    id: true,
    tenantId: true,
    organizationId: true,
    slug: true,
    name: true,
    type: true,
    title: true,
    titleCN: true,
    description: true,
    starters: true,
    features: true,
    avatar: true,
    version: true,
    latest: true,
    publishAt: true,
    createdAt: true,
    updatedAt: true,
    createdById: true,
    workspaceId: true,
    businessAreaId: true,
    options: true,
    businessArea: { id: true, name: true }
}

export async function loadPublishedXpertCatalog(
    repository: Repository<Xpert>,
    ids: string[],
    relations: FindOneOptions<Xpert>['relations'],
    workspaceAccess: XpertWorkspaceAccessService | undefined,
    summary: boolean
) {
    if (!ids.length) return []
    const items = await repository.find({
        where: { id: In(ids) },
        relations,
        // Multiple to-many joins multiply rows before TypeORM reconstructs each entity.
        relationLoadStrategy: 'query',
        ...(summary ? { select: catalogSelect } : {})
    })
    const byId = new Map(items.map((item) => [item.id, item]))
    const accessByWorkspace = new Map<string, ReturnType<XpertWorkspaceAccessService['buildAccess']>>()
    return Promise.all(
        ids.flatMap((id) => {
            const item = byId.get(id)
            if (!item) return []
            return [enrich(item)]
        })
    )

    async function enrich(item: Xpert) {
        if (!item.workspace || !workspaceAccess) return item
        let pending = accessByWorkspace.get(item.workspace.id)
        if (!pending) {
            pending = workspaceAccess.buildAccess(item.workspace)
            accessByWorkspace.set(item.workspace.id, pending)
        }
        const access = await pending.catch(() => null)
        if (access) item.workspace = access.workspace
        return item
    }
}
