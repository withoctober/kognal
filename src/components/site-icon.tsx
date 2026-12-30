import { useState } from 'react'
import { useHydrated } from '@tanstack/react-router'

export function SiteIcon({ site }: { site: { id: string; host: string } }) {
  const { id, host } = site
  const [failed, setFailed] = useState(false)
  const src =
    host === 'demo.kognal.test' ? '/favicon.svg' : `/api/v1/sites/${id}/favicon`

  // A fast failure before hydration would miss the image's onError handler.
  const hydrated = useHydrated()
  if (!hydrated || failed)
    return (
      <span
        aria-hidden="true"
        className="grid size-4 shrink-0 place-items-center rounded bg-indigo-100 text-[11px] font-bold text-indigo-700"
      >
        {host.replace(/^www\./, '').charAt(0).toUpperCase()}
      </span>
    )

  return (
    <img
      alt=""
      className="size-4 shrink-0 rounded-[3px] object-contain"
      src={src}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}
