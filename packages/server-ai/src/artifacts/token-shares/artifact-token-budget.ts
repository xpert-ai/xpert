import { HttpException, HttpStatus } from '@nestjs/common'
import { t } from 'i18next'

/** Per-process backstop for bearer work; deployments can add shared gateway quotas. */
export class ArtifactTokenBudget {
    private readonly grants = new Map<string, { until: number; requests: number; active: number }>()
    private active = 0

    acquire(id: string, now = Date.now()): () => void {
        for (const [key, value] of this.grants) {
            if (!value.active && value.until <= now) this.grants.delete(key)
        }
        let grant = this.grants.get(id)
        const denied = () =>
            new HttpException(t('server-ai:Error.ArtifactTokenShareBusy'), HttpStatus.TOO_MANY_REQUESTS)
        if (this.active >= 64 || (!grant && this.grants.size >= 1024)) throw denied()
        if (!grant) {
            grant = { until: now + 60_000, requests: 0, active: 0 }
            this.grants.set(id, grant)
        }
        if (grant.until <= now) {
            grant.until = now + 60_000
            grant.requests = 0
        }
        if (grant.active >= 8 || grant.requests >= 120) throw denied()
        grant.requests++
        grant.active++
        this.active++
        let released = false
        return () => {
            if (released) return
            released = true
            grant.active--
            this.active--
        }
    }
}
