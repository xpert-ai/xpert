import { useEffect } from 'react'
import { z } from 'zod'
import { request } from '@xpert-ai/plugin-sdk/remote-component'

const prepare = z.object({
    channel: z.literal('xpertai.remote_component'),
    protocolVersion: z.literal(1),
    type: z.literal('editorEvent'),
    instanceId: z.string(),
    scopeRevision: z.number().optional(),
    kind: z.literal('prepareClose'),
    requestId: z.string(),
    resourceId: z.string()
})

export function useCloseGuard(dirty: boolean, resourceId?: string) {
    useEffect(() => {
        if (resourceId)
            void request('invokeClientCommand', {
                commandKey: 'workbench.content.status',
                payload: { resourceId, dirty }
            }).catch(() => undefined)
        function before(event: BeforeUnloadEvent) {
            if (dirty) {
                event.preventDefault()
                event.returnValue = ''
            }
        }
        function receive(event: MessageEvent<unknown>) {
            if (event.source !== window.parent) return
            const p = prepare.safeParse(event.data)
            if (!p.success || p.data.resourceId !== resourceId) return
            const { channel, protocolVersion, instanceId, scopeRevision, requestId } = p.data
            window.parent.postMessage(
                {
                    channel,
                    protocolVersion,
                    instanceId,
                    scopeRevision,
                    requestId,
                    type: 'closePrepared',
                    ready: !dirty
                },
                '*'
            )
        }
        window.addEventListener('beforeunload', before)
        window.addEventListener('message', receive)
        return () => {
            window.removeEventListener('beforeunload', before)
            window.removeEventListener('message', receive)
        }
    }, [dirty, resourceId])
}
