import type { ElementType } from 'react'
import { z } from 'zod'
import { BookOpen, Bot, Database, Plug, Settings, Sparkles, Wrench } from '@/icons/hugeicons'

export type RecordValue = Record<string, unknown>
export type ResourceKey = 'skills' | 'toolsets' | 'xperts' | 'databases' | 'env' | 'knowledgebases' | 'connectors'

export const catalogResponse = z.object({
    item: z.object({
        status: z.string(),
        summary: z.string(),
        installed: z.object({ items: z.array(z.record(z.unknown())), total: z.number() }).optional(),
        available: z.object({ items: z.array(z.record(z.unknown())), total: z.number() }).optional()
    })
})

export type Catalog = z.infer<typeof catalogResponse>['item']
export const managementResponse = z.object({ item: z.record(z.unknown()) })
export const toolsetsCatalogResponse = z.object({
    item: z.object({
        status: z.string(),
        summary: z.string(),
        items: z.array(z.record(z.unknown())).optional(),
        total: z.number().optional(),
        page: z.number().optional(),
        pageSize: z.number().optional()
    })
})

export type WorkspaceResource = {
    key: ResourceKey
    icon: ElementType<{ className?: string; 'aria-hidden'?: boolean }>
    iconClassName: string
}

export const resources: WorkspaceResource[] = [
    { key: 'skills', icon: Sparkles, iconClassName: 'text-chart-5' },
    { key: 'toolsets', icon: Wrench, iconClassName: 'text-chart-2' },
    { key: 'xperts', icon: Bot, iconClassName: 'text-primary' },
    { key: 'databases', icon: Database, iconClassName: 'text-chart-1' },
    { key: 'env', icon: Settings, iconClassName: 'text-chart-3' },
    { key: 'knowledgebases', icon: BookOpen, iconClassName: 'text-chart-5' },
    { key: 'connectors', icon: Plug, iconClassName: 'text-accent' }
]
