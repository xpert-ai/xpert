import { startTransition, useRef, useState } from 'react'
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@xpert-ai/shadcn-ui'
import { Check, ChevronDown, Globe, UserRound, Users } from '@/icons/hugeicons'
import { cn } from '@/lib/utils'
import { getLocale, t } from './i18n'
import type { DiscoveryWorkspace } from './catalog-types'
import type { Profile } from './types'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
function OrganizationLogo({ organization }: { organization: Profile['organizations'][number] }) {
  return (
    <Avatar aria-hidden="true" className="size-5 rounded-md after:rounded-md">
      {organization.imageUrl && (
        <AvatarImage
          src={organization.imageUrl}
          alt=""
          referrerPolicy="no-referrer"
          className="rounded-md object-contain"
        />
      )}
      <AvatarFallback className="rounded-md text-xs font-medium">
        {graphemes.segment(organization.name.trim()).containing(0)?.segment.toLocaleUpperCase()}
      </AvatarFallback>
    </Avatar>
  )
}

function OrganizationSwitcher({
  profile,
  pending,
  onSelect,
  onApplications,
  onRefresh
}: {
  profile: Profile
  pending: boolean
  onApplications?: () => void
  onSelect: (id: string) => void
  onRefresh: () => void
}) {
  const organization = profile.organizations.find((item) => item.id === profile.organizationId)
  return (
    <DropdownMenu modal={false} onOpenChange={(open) => open && startTransition(onRefresh)}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          disabled={pending}
          className="h-(--desktop-control-size) w-full min-w-0 gap-1.5 px-2"
          aria-label={t('Switch organization')}
          title={organization?.name ?? t('No organization')}
        >
          {organization && <OrganizationLogo organization={organization} />}
          <span className="min-w-0 flex-1 truncate text-left text-base font-semibold">
            {organization?.name ?? t('No organization')}
          </span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={8}
        aria-label={t('Switch organization')}
        className="max-h-[min(24rem,var(--radix-dropdown-menu-content-available-height))] w-72 max-w-(--radix-dropdown-menu-content-available-width) overflow-y-auto"
      >
        <DropdownMenuRadioGroup
          value={profile.organizationId ?? ''}
          onValueChange={(id) => {
            if (id !== profile.organizationId) onSelect(id)
          }}
        >
          {profile.organizations.map((org) => (
            <DropdownMenuRadioItem value={org.id} key={org.id} textValue={org.name} className="gap-2">
              <OrganizationLogo organization={org} />
              <span className="truncate" title={org.name}>
                {org.name}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {onApplications && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onApplications}>{t('Set up organization apps')}</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function workspaceScope(scope: DiscoveryWorkspace['scope']) {
  switch (scope) {
    case 'organization':
      return { label: t('Organization'), Icon: Users }
    case 'personal':
      return { label: t('Personal scope'), Icon: UserRound }
    case 'tenant':
      return { label: t('Tenant'), Icon: Globe }
  }
}

function workspaceDetails(item: DiscoveryWorkspace) {
  const details = item.disambiguation
  if (!details) return null
  const createdAt = details.createdAt
    ? new Date(details.createdAt).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'medium' })
    : t('Unknown')
  return [t('Created by') + ' · ' + (details.creator || t('Unknown')), t('Created at') + ' · ' + createdAt]
}

function WorkspaceChoice({
  item,
  checked,
  highlighted,
  select
}: {
  item: DiscoveryWorkspace
  checked: boolean
  highlighted?: boolean
  select: (id: string) => void
}) {
  const scope = workspaceScope(item.scope)
  const details = workspaceDetails(item)
  const [hovered, setHovered] = useState(false)
  const label = (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      {scope && <scope.Icon aria-hidden="true" className="size-4 text-muted-foreground" />}
      <span className="min-w-0 flex-1 truncate" title={details ? undefined : item.name}>
        {item.name}
      </span>
      {!item.canWrite && <span className="shrink-0 text-xs text-muted-foreground">{t('Read only')}</span>}
      {scope && (
        <Badge
          aria-hidden="true"
          variant="secondary"
          className={cn(
            'rounded-md font-normal',
            !highlighted && 'hidden',
            highlighted === undefined && 'group-hover/command-item:inline-flex'
          )}
        >
          {scope.label}
        </Badge>
      )}
      {checked && <span className="sr-only">{t('Selected')}</span>}
    </span>
  )
  return (
    <CommandItem
      value={item.id}
      keywords={scope ? [item.name, scope.label] : [item.name]}
      data-checked={checked}
      className="data-[checked=false]:[&>svg:last-child]:hidden"
      aria-description={[scope?.label, ...(details ?? [])].filter(Boolean).join(', ') || undefined}
      onSelect={() => select(item.id)}
    >
      {details ? (
        <Tooltip open={highlighted ?? hovered} onOpenChange={setHovered} delayDuration={250}>
          <TooltipTrigger asChild>{label}</TooltipTrigger>
          <TooltipContent side="right" sideOffset={checked ? 32 : 8} className="flex-col items-start break-words">
            <strong className="max-w-full">{item.name}</strong>
            {details.map((line) => (
              <span key={line} className="max-w-full">
                {line}
              </span>
            ))}
          </TooltipContent>
        </Tooltip>
      ) : (
        label
      )}
    </CommandItem>
  )
}

export function WorkspaceSwitcher({
  mode,
  profile,
  workspaces,
  workspaceId,
  pending,
  error,
  onWorkspace,
  onOrganization,
  onApplications,
  onRefreshOrganizations,
  onRefreshWorkspaces
}: {
  mode: 'organization' | 'workspace'
  profile: Profile
  workspaces: DiscoveryWorkspace[]
  workspaceId: string
  pending: boolean
  error: string
  onWorkspace: (id: string) => void
  onOrganization: (id: string) => void
  onApplications?: () => void
  onRefreshOrganizations: () => void
  onRefreshWorkspaces: () => void
}) {
  const organization = profile.organizations.find((item) => item.id === profile.organizationId)
  const workspace = workspaces.find((item) => item.id === workspaceId)
  const workspaceName = workspace?.name ?? t('All assistants')
  const scope = workspace && workspaceScope(workspace.scope)
  const scopeLabel = [organization?.name ?? t('No organization'), workspaceName, scope?.label]
    .filter(Boolean)
    .join(' / ')
  const description = [scopeLabel, ...((workspace && workspaceDetails(workspace)) || [])].join('\n')
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState('')
  const [keyboard, setKeyboard] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  function selectWorkspace(id: string) {
    onWorkspace(id)
    setOpen(false)
  }
  if (mode === 'organization')
    return (
      <OrganizationSwitcher
        profile={profile}
        pending={pending}
        onSelect={onOrganization}
        onApplications={onApplications}
        onRefresh={onRefreshOrganizations}
      />
    )
  return (
    <Popover
      open={open}
      onOpenChange={(open) => {
        setOpen(open)
        setKeyboard(false)
        setHighlight('')
        // Keep the menu's first paint ahead of the parent refresh and its assistant list render.
        if (open) startTransition(onRefreshWorkspaces)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          disabled={pending}
          className="h-(--desktop-control-size) w-full min-w-0 flex-1 gap-1.5 px-2"
          aria-label={t('Search workspaces')}
          aria-description={description}
          title={description}
        >
          {scope && <scope.Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
          <span className="min-w-0 flex-1 truncate text-left text-sm font-normal text-muted-foreground">
            {workspaceName}
          </span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={8}
        aria-label={t('Search workspaces')}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          searchInput.current?.focus()
        }}
        className="max-h-(--radix-popover-content-available-height) w-80 max-w-(--radix-popover-content-available-width) gap-0 overflow-hidden p-1"
      >
        <Command
          label={t('Search workspaces')}
          filter={(_value, query, keywords) =>
            keywords?.some((keyword) => keyword.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) ? 1 : 0
          }
          value={highlight}
          onValueChange={setHighlight}
          onKeyDownCapture={(event) => setKeyboard(['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key))}
          onPointerMoveCapture={() => setKeyboard(false)}
          onBlurCapture={() => setKeyboard(false)}
          className="h-auto min-h-0 p-0"
        >
          <CommandInput ref={searchInput} placeholder={t('Search workspaces')} aria-label={t('Search workspaces')} />
          <Button
            variant="ghost"
            aria-pressed={!workspaceId}
            className="mt-1 h-8 w-full shrink-0 justify-start px-2 font-normal"
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
            }}
            onClick={() => selectWorkspace('')}
          >
            {t('All assistants')}
            {!workspaceId && <Check className="ml-auto size-4" />}
          </Button>
          <CommandList className="mt-1 min-h-0 max-h-64 overflow-y-auto overscroll-contain border-t py-1 [scrollbar-width:thin] [&::-webkit-scrollbar]:block">
            {!error && <CommandEmpty>{t('No matching results')}</CommandEmpty>}
            <TooltipProvider>
              {workspaces.map((item) => (
                <WorkspaceChoice
                  key={item.id}
                  item={item}
                  checked={workspaceId === item.id}
                  highlighted={keyboard ? highlight === item.id : undefined}
                  select={selectWorkspace}
                />
              ))}
            </TooltipProvider>
          </CommandList>
        </Command>
        {error && (
          <Button variant="ghost" className="h-8 justify-start" title={error} onClick={onRefreshWorkspaces}>
            {t('Retry')}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}
