import { pipelineConfigurationTexts } from './configuration-i18n'
import { useState } from 'react'
import type { ProjectPipelineCommandCapability } from '@xpert-ai/contracts'
import { Button } from '@xpert-ai/shadcn-ui'
import { openProjectWorkspace } from './navigation'

export function PipelineCommandAccess({
    capability,
    projectId,
    locale
}: {
    capability?: ProjectPipelineCommandCapability
    projectId?: string
    locale: string
}) {
    const [opening, setOpening] = useState(false)
    const [failed, setFailed] = useState(false)
    if (capability?.allowed) return null
    const t = pipelineConfigurationTexts(locale)
    return (
        <div className="space-y-3 rounded-md border p-3 text-sm">
            <p role="status">{capability ? t.accessDenied : t.accessUnknown}</p>
            {capability && projectId && (
                <Button
                    variant="outline"
                    size="sm"
                    disabled={opening}
                    onClick={async () => {
                        setOpening(true)
                        setFailed(false)
                        try {
                            await openProjectWorkspace(projectId, 'pipelines', t.accessFailure)
                        } catch {
                            setFailed(true)
                        } finally {
                            setOpening(false)
                        }
                    }}
                >
                    {opening ? t.opening : t.openManagement}
                </Button>
            )}
            {failed && (
                <p role="alert" className="text-destructive">
                    {t.accessFailure}
                </p>
            )}
        </div>
    )
}
