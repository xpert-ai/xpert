export { WorkflowPanel as Panel } from '@xpert-ai/shadcn-ui/workflow-editor'
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogAction,
    AlertDialogCancel
} from '@xpert-ai/shadcn-ui'
import { useText } from '../i18n'

export function SwarmConfirmation({ join, apply, close }: { join: boolean; apply: () => void; close: () => void }) {
    const { t } = useText()
    return (
        <AlertDialog open onOpenChange={(v) => !v && close()}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t(join ? 'flow.swarmConfirm' : 'flow.swarmRemove')}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {t(join ? 'flow.swarmHint' : 'flow.swarmRemoveHint')}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                    <AlertDialogAction onClick={apply}>{t('confirm')}</AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}
