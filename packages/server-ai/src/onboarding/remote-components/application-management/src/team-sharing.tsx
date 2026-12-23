import { ExpertSharing as Sharing, type SharingGateway } from '../../../../shared/remote-components/assistant-sharing'
import { action } from './gateway'
import type { Labels } from './i18n'

export type Target = { pluginName: string; appName: string; installationScope: string; key: string; expertId?: string }

export function ExpertSharing({
    labels,
    target,
    ...props
}: {
    labels: Labels
    target: Target
    setDirty: (changed: boolean) => void
    setBusy: (busy: boolean) => void
    cancel: () => void
}) {
    // Retain the installation and role binding on every application-directory operation.
    const gateway: SharingGateway = {
        load: () => action('expert-sharing', target),
        candidates: (query) => action('expert-candidates', { ...target, ...query }),
        save: (delta) => action('save-expert-sharing', { ...target, ...delta })
    }
    return <Sharing key={target.expertId ?? target.key} locale={labels.locale} gateway={gateway} {...props} />
}
