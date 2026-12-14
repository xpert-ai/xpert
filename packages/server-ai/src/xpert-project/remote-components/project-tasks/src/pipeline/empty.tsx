import { useEffect, useState } from 'react'
import { z } from 'zod'
import {
    projectPipelineCatalogSchema,
    projectPipelineConfigurationPageSchema,
    resolveI18nText
} from '@xpert-ai/contracts'
import { request } from '../bridge'
import { pipelineTexts } from './i18n'

export function PipelineEmpty({ locale, revision = 0 }: { locale: string; revision?: number }) {
    const t = pipelineTexts(locale)
    const [templates, setTemplates] = useState<Array<{ id: string; title: string; stages: string[] }>>([])
    const [state, setState] = useState<'loading' | 'unconfigured' | 'unstarted' | 'unknown' | 'error'>('loading')
    useEffect(() => {
        let active = true
        setState('loading')
        void (async () => {
            const catalog = z
                .object({ success: z.literal(true), data: projectPipelineCatalogSchema })
                .parse(await request('executeAction', { actionKey: 'pipeline-catalog', input: { protocol: 3 } })).data
            if (!active) return
            // Full configurations contain management data. Readers keep the neutral execution empty state.
            if (!catalog.canManage) {
                setState('unknown')
                return
            }
            const page = z
                .object({ success: z.literal(true), data: projectPipelineConfigurationPageSchema })
                .parse(
                    await request('executeAction', { actionKey: 'pipeline-configurations', input: { protocol: 3 } })
                ).data
            if (!active) return
            setTemplates(
                page.items.map(({ id, configuration: { template } }) => ({
                    id,
                    title: resolveI18nText(template.title, locale) ?? template.key,
                    stages: [...template.stages]
                        .sort((a, b) => a.order - b.order)
                        .map((stage) => resolveI18nText(stage.label, locale) ?? stage.key)
                }))
            )
            setState(page.items.length ? 'unstarted' : 'unconfigured')
        })().catch(() => {
            if (active) setState('error')
        })
        return () => {
            active = false
        }
    }, [revision])
    return (
        <div
            className="grid flex-1 place-content-center gap-3 p-8 text-center text-sm text-muted-foreground"
            role="status"
        >
            <p>
                {state === 'loading'
                    ? t.loading
                    : state === 'unstarted'
                      ? t.configuredEmpty
                      : state === 'unconfigured'
                        ? t.unconfiguredEmpty
                        : state === 'error'
                          ? t.configurationUnavailable
                          : t.empty}
            </p>
            {state !== 'loading' && state !== 'error' && (
                <p>{state === 'unstarted' ? t.configuredEmptyHint : t.emptyHint}</p>
            )}
            {state === 'unstarted' &&
                templates.map((template) => (
                    <div key={template.id} className="space-y-2">
                        <p className="font-medium text-foreground">{template.title}</p>
                        <p>
                            {t.definitionPreview}: {template.stages.join(' → ')}
                        </p>
                    </div>
                ))}
        </div>
    )
}
