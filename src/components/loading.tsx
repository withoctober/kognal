import { useTranslation } from 'react-i18next'
import { LoaderCircle } from 'lucide-react'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Button } from './ui/button'
import { cn } from '../lib/utils'

export function LoadingStatus({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <span role="status" className={cn('inline-flex items-center', className)}>
      <LoaderCircle
        aria-hidden="true"
        className="size-4 text-primary motion-safe:animate-spin"
      />
      <span className="sr-only">{children}</span>
    </span>
  )
}

// Keep the previous layout while a panel loads, without exposing stale controls.
export function PanelContent({
  pending,
  retry,
  children,
}: {
  pending: boolean
  retry?: () => void
  children: ReactNode
}) {
  const { t } = useTranslation()
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (pending || retry) return
    const el = panel.current!
    const observer = new ResizeObserver(([entry]) => {
      el.style.setProperty('--panel-height', entry.contentRect.height + 'px')
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [pending, retry])
  return (
    <div
      ref={panel}
      className="flow-root min-w-0"
      aria-busy={pending}
      style={
        pending || retry
          ? { minHeight: 'var(--panel-height, 6rem)' }
          : undefined
      }
    >
      {retry ? (
        <div className="p-6 text-center" role="alert">
          {t('common.couldntLoad')}{' '}
          <Button variant="outline" size="sm" onClick={retry}>
            {t('common.retry')}
          </Button>
        </div>
      ) : pending ? (
        <LoadingStatus className="flex justify-center py-10">
          {t('common.updating')}
        </LoadingStatus>
      ) : (
        children
      )}
    </div>
  )
}

export function ReportSkeleton({ details = true }: { details?: boolean }) {
  const { t: tr } = useTranslation()
  return (
    <>
      <div className="panel pt-2">
        <div
          aria-hidden="true"
          className="overview-grid motion-safe:animate-pulse"
        >
          {Array.from({ length: 6 }, (_, i) => (
            <div
              key={i}
              className="space-y-2 px-4 py-3 sm:px-5"
            >
              <div className="h-3 w-1/2 max-w-14 rounded bg-muted" />
              <div className="h-5 w-3/4 max-w-20 rounded bg-border" />
            </div>
          ))}
        </div>
        <div className="mx-4 mt-4 flex h-7 items-center justify-between sm:mx-5">
          <div className="h-3 w-1/2 max-w-48 rounded bg-muted" />
          <div className="h-6 w-24 rounded bg-muted" />
        </div>
        <div className="trend-area relative mx-5 mt-3 grid place-items-center">
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-3 bottom-10 flex flex-col justify-between"
          >
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="border-t border-zinc-100" />
            ))}
          </div>
          <LoadingStatus className="relative bg-card px-3 [&_svg]:size-5">
            {tr('analytics.loadingStatistics')}
          </LoadingStatus>
        </div>
      </div>
      {details && <DetailsSkeleton />}
    </>
  )
}

export function DetailsSkeleton() {
  return (
    <div aria-hidden="true" className="mt-3 grid gap-3 md:mt-4 md:grid-cols-2 md:gap-4 lg:gap-5">
      {[0, 1].map((i) => (
        <div className="panel p-5" key={i}>
          <div className="border-b pb-5">
            <div className="h-3 w-40 rounded bg-muted" />
          </div>
          <div className="mt-5 space-y-3 motion-safe:animate-pulse">
            {['w-4/5', 'w-3/5', 'w-1/2', 'w-1/3', 'w-1/4'].map((width) => (
              <div className="flex items-center justify-between" key={width}>
                <div className={cn('h-6 rounded bg-muted', width)} />
                <div className="h-3 w-10 rounded bg-muted" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
