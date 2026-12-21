import { useEffect, useRef, useState } from 'react'
import { invoke } from '../host'
import type { CatalogListItem } from '../catalog-types'
import type { CatalogCache } from './catalog-cache'

export function useCardImages(item: CatalogListItem, cache: CatalogCache) {
  const element = useRef<HTMLElement>(null)
  const [images, setImages] = useState<Awaited<ReturnType<CatalogCache['images']>>>()
  const template = item.kind === 'templates' && item.catalogAvatarId
  const expert = item.kind === 'experts' && item.hasCardAvatar && item.id
  const revision = item.imageRevision
  useEffect(() => {
    setImages(undefined)
    if (!element.current || !(template || expert)) return
    let active = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        const key = JSON.stringify([template, expert, revision])
        void cache
          .images(key, async () => {
            if (template) return { avatar: await invoke('catalogAvatar', template) }
            if (expert) return invoke('cardImages', { kind: 'experts', id: expert })
            return {}
          })
          .then((value) => {
            if (active) setImages(value)
          })
          .catch(() => {})
      },
      { rootMargin: '100px' }
    )
    observer.observe(element.current)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [cache, template, expert, revision])
  return { element, images }
}
