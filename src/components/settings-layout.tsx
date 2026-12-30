import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { LucideIcon } from 'lucide-react'
import { cn } from '../lib/utils'
import { Picker } from './common'

export function SettingsLayout({
  pageTitle,
  heading,
  detail,
  tabs,
  value,
  onChange,
  children,
}: {
  pageTitle?: string
  heading: string
  detail: string
  tabs: readonly (readonly [string, string, LucideIcon])[]
  value: string
  onChange: (key: string) => void
  children: ReactNode
}) {
  const { t } = useTranslation()
  const label = pageTitle ?? heading
  const hasPageTitle = pageTitle !== undefined
  return (
    <main
      className={cn(
        'pt-3 text-sm',
        hasPageTitle ? 'mx-auto max-w-5xl' : 'md:pt-5',
      )}
    >
      {hasPageTitle && (
        <h1 className="mb-4 border-b pb-4 text-xl font-semibold tracking-tight md:mb-8 md:text-3xl">
          {pageTitle}
        </h1>
      )}
      <div className="grid grid-cols-1 items-start gap-3 md:gap-4 lg:grid-cols-[226px_minmax(0,1fr)] lg:gap-8">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 lg:sticky lg:top-4 lg:block">
          <Picker
            label={label}
            value={value}
            options={Object.fromEntries(
              tabs.map(([key, label]) => [key, t(label)]),
            )}
            onChange={onChange}
            className="flex-1 basis-40 lg:hidden"
          />
          {hasPageTitle ? (
            <div className="hidden w-full md:block lg:mb-3">
              <h2 className="hidden text-base font-semibold lg:block">
                {heading}
              </h2>
              <p className="truncate text-muted-foreground" title={detail}>
                {detail}
              </p>
            </div>
          ) : (
            <div className="max-w-full lg:mb-3">
              <h1 className="text-base font-semibold max-lg:sr-only">
                {heading}
              </h1>
              <p className="text-xs wrap-anywhere text-muted-foreground lg:text-sm">
                {detail}
              </p>
            </div>
          )}
          <nav aria-label={label} className="hidden flex-col gap-0.5 lg:flex">
            {tabs.map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                aria-current={value === key ? 'page' : undefined}
                className={cn(
                  '-mx-2 flex items-center gap-2.5 rounded-md p-2 text-left font-medium text-foreground/75 hover:bg-foreground/5 hover:text-foreground',
                  value === key &&
                    'bg-foreground/5 font-semibold text-foreground',
                )}
                onClick={() => onChange(key)}
              >
                <Icon size={18} className="shrink-0" />
                {t(label)}
              </button>
            ))}
          </nav>
        </div>
        <div className="min-w-0 space-y-3 md:space-y-4 lg:space-y-5">
          {children}
        </div>
      </div>
    </main>
  )
}
