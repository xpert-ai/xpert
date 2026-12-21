import { useState } from 'react'
import { Brain, Search } from '@/icons/hugeicons'
import { t } from '../i18n'
import { Input, Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../ui'
import type { Provider } from '../usage/management'

export function modelTypeLabel(type: string) {
  switch (type) {
    case 'llm':
      return t('Text generation')
    case 'text-embedding':
      return t('Embeddings')
    case 'rerank':
      return t('Reranking')
    case 'speech2text':
      return t('Speech to text')
    case 'tts':
      return t('Text to speech')
    case 'image':
      return t('Image generation')
    case 'video':
      return t('Video generation')
    case 'moderation':
      return t('Content moderation')
    case 'realtime':
      return t('Real-time voice')
    default:
      return type
  }
}

export function providerIconUrl(apiBase: string, id: string) {
  return apiBase + '/ai-model/provider/' + encodeURIComponent(id) + '/icon_small/en_US'
}

export function ProviderIcon({ apiBase, provider }: { apiBase: string; provider?: Pick<Provider, 'provider'> }) {
  const [failed, setFailed] = useState(false)
  return (
    <span
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white ring-1 ring-black/5"
    >
      {!failed && provider ? (
        <img
          className="size-7 object-contain"
          alt=""
          referrerPolicy="no-referrer"
          src={providerIconUrl(apiBase, provider.provider)}
          onError={() => setFailed(true)}
        />
      ) : (
        <Brain className="size-5 text-zinc-600" />
      )}
    </span>
  )
}

export function SearchField({
  label,
  value,
  onChange
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <div className="relative min-w-0 flex-1">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 bg-muted/50 pl-9 text-sm shadow-none"
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault()
        }}
      />
    </div>
  )
}

export function ModelTypeSelect({
  value,
  onChange,
  options,
  disabled
}: {
  value: string
  onChange: (s: string) => void
  options: string[]
  disabled: boolean
}) {
  const label = t('Model type')
  return (
    <div className="flex min-w-0 flex-col gap-2 text-sm">
      <span className="font-medium">{label}</span>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger aria-label={label} className="w-full min-w-0">
          <SelectValue placeholder={t('Select an option')} />
        </SelectTrigger>
        <SelectContent position="popper">
          {options.map((type) => (
            <SelectItem key={type} value={type}>
              {modelTypeLabel(type)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
