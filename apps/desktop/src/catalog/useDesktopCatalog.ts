import { useEffect, useMemo, useState, type RefObject } from 'react'
import { invoke } from '../host'
import { t } from '../i18n'
import { createCatalogCache } from './catalog-cache'
import type { Bot } from '../types'

export function useDesktopCatalog(
  binding: string,
  organizationId: string | undefined,
  locale: string,
  setCatalog: (open: boolean) => void
) {
  const [templateId, setTemplateId] = useState<string>()
  const [entry, setEntry] = useState<{ binding: string; allowed: boolean; show: boolean }>()
  const cache = useMemo(
    () =>
      createCatalogCache(
        (kind) => invoke('listCatalog', kind),
        undefined,
        (offset) => invoke('expertCatalogPage', { offset })
      ),
    [binding, locale]
  )
  useEffect(() => {
    let active = true
    setTemplateId(undefined)
    setEntry(undefined)
    if (!organizationId) return
    const read = () =>
      void window.xpertDesktop?.templateLinks?.read().then((link) => {
        if (active && link) {
          setTemplateId(link.id)
          setCatalog(true)
        }
      })
    read()
    const unsubscribe = window.xpertDesktop?.templateLinks?.onChange(read)
    void invoke('organizationEntry', organizationId)
      .then((data) => {
        if (active) setEntry({ binding, allowed: data.allowed, show: data.show })
      })
      .catch(() => {
        // Unavailable onboarding must not block chat or a deep link.
        if (active) setEntry({ binding, allowed: false, show: false })
      })
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [binding, organizationId, setCatalog])
  const current = entry?.binding === binding ? entry : undefined
  return {
    cache,
    templateId,
    checking: !!organizationId && !current,
    show: !!current?.show,
    open: current?.allowed ? () => setEntry({ ...current, show: true }) : undefined,
    finish: () => {
      if (current) setEntry({ ...current, show: false })
    },
    close: () => {
      setCatalog(false)
      if (templateId) void window.xpertDesktop?.templateLinks?.dismiss(templateId)
      setTemplateId(undefined)
    }
  }
}

export async function openCatalogBot(
  id: string,
  request: RefObject<number>,
  setPending: (busy: boolean) => void,
  setBots: (items: Bot[]) => void,
  select: (items: Bot[]) => Promise<boolean>,
  close: () => void
) {
  const current = ++request.current
  setPending(true)
  try {
    const items = await invoke('listBots')
    if (current !== request.current) throw new Error(t('The organization changed. Select an assistant again.'))
    setBots(items)
    if (!items.some((item) => item.id === id))
      throw new Error(
        t('The assistant is not available yet. Check its publishing status and access permissions, then retry.')
      )
    if (await select(items)) close()
  } finally {
    if (current === request.current) setPending(false)
  }
}
