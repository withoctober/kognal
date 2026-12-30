import { useTranslation } from 'react-i18next'
import { useEffect, useState, useRef } from 'react'
import type { Snapshot } from '../server/signals.server'
import {
  RRWEB_EVENT_FULL_SNAPSHOT,
  hardenReplayDocument,
  injectBlockedStyles,
  prepareReplayNode,
} from '../lib/replay-sandbox'

export type Background =
  | undefined
  | null
  | {
      width: number
      height: number
      doc?: Document
    }

// Rebuild only the first masked DOM snapshot. Never navigate to the tracked URL.
export function HeatmapSnapshot({
  siteId,
  snapshot,
  file,
  onLoad,
}: {
  siteId: string
  snapshot?: Snapshot
  file?: File
  onLoad: (background: Background) => void
}) {
  const { t: tr } = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState<string>()
  const page = snapshot?.page
  const width = snapshot?.width
  const height = snapshot?.height
  useEffect(() => {
    const host = root.current!
    const abort = new AbortController()
    const { signal } = abort
    let observer: ResizeObserver | undefined
    let src: string | undefined
    onLoad(file || page ? undefined : null)
    async function load() {
      if (file) {
        src = URL.createObjectURL(file)
        setUrl(src)
        return
      }
      if (!page || !width || !height) return
      const [rr, events] = await Promise.all([
        import('rrweb-snapshot'),
        fetch(
          '/api/v1/sites/' +
            siteId +
            '/replays/pages/' +
            page +
            '/events?firstChunk=1',
          { signal },
        ).then((r) => {
          if (!r.ok) throw Error()
          return r.json()
        }),
      ])
      if (signal.aborted) return
      const full = events.find(
        (e: { type: number }) => e.type === RRWEB_EVENT_FULL_SNAPSHOT,
      )
      prepareReplayNode(full.data.node, tr('replays.blockedForPrivacy'))
      const iframe = rr.createSandboxedIframe({
        root: host,
        iframeAttributes: {
          title: tr('heatmaps.heatmapPageSnapshot'),
          referrerpolicy: 'no-referrer',
          tabindex: '-1',
          scrolling: 'no',
          width: String(width),
          height: String(height),
          style:
            'border:0;max-width:none;transform-origin:top left;pointer-events:none',
        },
      })
      const doc = iframe.contentDocument!
      try {
        hardenReplayDocument(doc)
        rr.rebuild(full.data.node, {
          doc,
          cache: rr.createCache(),
          mirror: rr.createMirror(),
        })
      } catch (error) {
        iframe.parentNode?.removeChild(iframe)
        throw error
      }
      try {
        hardenReplayDocument(doc)
        injectBlockedStyles(doc)
      } catch {}
      const scale = () =>
        (iframe.style.transform = 'scale(' + host.clientWidth / width + ')')
      const measure = () => {
        const total = Math.max(height, doc.documentElement.scrollHeight)
        iframe.height = String(total)
        scale()
        onLoad({ width, height: total, doc })
      }
      measure()
      observer = new ResizeObserver(scale)
      observer.observe(host)
      iframe.addEventListener('load', measure, { signal, once: true })
    }
    void load().catch(() => {
      if (!signal.aborted) {
        host.replaceChildren()
        onLoad(null)
      }
    })
    return () => {
      abort.abort()
      observer?.disconnect()
      host.replaceChildren()
      if (src) {
        URL.revokeObjectURL(src)
        setUrl(undefined)
      }
    }
  }, [siteId, page, width, height, file, onLoad])
  return (
    <>
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        ref={root}
      />
      {url && (
        <img
          src={url}
          alt={tr('heatmaps.localFullPageScreenshot')}
          className="absolute inset-0 w-full"
          onLoad={(e) =>
            onLoad({
              width: e.currentTarget.naturalWidth,
              height: e.currentTarget.naturalHeight,
            })
          }
          onError={() => onLoad(null)}
        />
      )}
    </>
  )
}

export function locateTarget(background: Background, address: string) {
  if (!background?.doc) return
  const [tag, indices] = address.split(':')
  let el: Element | undefined = background.doc.body
  for (const n of indices.split('.')) el = el?.children[Number(n)]
  if (
    !el ||
    !(
      el.localName === tag ||
      (tag === 'button' && el.getAttribute('role') === 'button')
    )
  )
    return
  const rect = el.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  // Only display text already visible in this snapshot, including any masking.
  const label = (el as HTMLElement).innerText?.trim().slice(0, 64)
  return {
    label,
    rect: {
      left: (rect.left / background.width) * 100 + '%',
      top: (rect.top / background.height) * 100 + '%',
      width: (rect.width / background.width) * 100 + '%',
      height: (rect.height / background.height) * 100 + '%',
    },
  }
}
