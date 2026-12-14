import { AssertBusinessAreaAccessCommand } from '@xpert-ai/server-core'
import type { CommandBus } from '@nestjs/cqrs'

/** The workspace grant alone is insufficient for assistants published in a business area. */
export async function authorableAssistants<T extends { businessAreaId?: string }>(items: T[], commands: CommandBus) {
    const areas = new Set(items.map((item) => item.businessAreaId).filter(Boolean))
    const allowed = new Set<string>()
    await Promise.all(
        [...areas].map(async (id) => {
            try {
                await commands.execute(new AssertBusinessAreaAccessCommand(id, 'publish'))
                allowed.add(id)
            } catch {
                // Do not disclose restricted assistant titles, ids or node keys.
            }
        })
    )
    return items.filter((item) => !item.businessAreaId || allowed.has(item.businessAreaId))
}
