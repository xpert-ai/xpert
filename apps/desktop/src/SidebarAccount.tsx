import { DesktopUpdate } from './DesktopUpdate'
import { UsageButton } from './usage/UsageButton'
import { UserMenu } from './UserMenu'
import type { Profile } from './types'

export function SidebarAccount({
  profile,
  webUrl,
  compact,
  onInbox,
  onSettings,
  onUsage,
  onLogout
}: {
  profile: Profile
  webUrl: string
  compact: boolean
  onInbox: (opener: HTMLElement | null) => void
  onSettings: () => void
  onUsage?: () => void
  onLogout: () => void
}) {
  return (
    <div
      className={
        compact
          ? 'flex shrink-0 flex-col items-center gap-2 border-t py-3'
          : 'mx-4 flex shrink-0 items-center gap-2 border-t pt-2 pb-3'
      }
    >
      <div className={compact ? 'flex flex-col items-center gap-2' : 'relative min-w-0 flex-1'}>
        <UserMenu
          profile={profile}
          webUrl={webUrl}
          compact={compact}
          reserveUsage={!!onUsage && !!profile.organizationId}
          onInbox={onInbox}
          onSettings={onSettings}
          onLogout={onLogout}
        />
        {onUsage && profile.organizationId && (
          <UsageButton
            key={JSON.stringify([profile.user.tenantId, profile.user.id, profile.organizationId])}
            compact={compact}
            onManage={onUsage}
          />
        )}
      </div>
      <DesktopUpdate compact={compact} />
    </div>
  )
}
