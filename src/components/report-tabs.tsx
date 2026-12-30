import type { ReactNode } from 'react'
import { getRouteApi } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { sharedSearch } from '../lib/replays'

export function ReportTabs<T extends string>({
  options,
  active,
  onChange,
}: {
  options: [T, string][]
  active: T
  onChange: (tab: T) => void
}) {
  return (
    <div className="flex min-w-0 items-center md:gap-5">
      <DropdownMenu>
        <DropdownMenuTrigger className="flex h-9 min-w-0 items-center gap-1 rounded-md pr-2 text-xs font-medium hover:text-primary aria-expanded:text-primary md:hidden">
          <span className="truncate">{options.find(([tab]) => tab === active)?.[1]}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {options.map(([tab, label]) => (
            <DropdownMenuItem key={tab} onSelect={() => active !== tab && onChange(tab)}>
              {label}
              {active === tab && <Check className="ml-auto text-primary" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {options.map(([tab, label]) => (
        <button
          key={tab}
          aria-pressed={active === tab}
          className="hidden shrink-0 py-2 text-sm text-muted-foreground hover:text-foreground aria-pressed:font-semibold aria-pressed:text-primary md:block"
          onClick={() => active !== tab && onChange(tab)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

const replays = getRouteApi('/sites/$siteId/replays/')

export function ReplayTabs() {
  const { t: tr } = useTranslation()
  const search = replays.useSearch()
  const navigate = replays.useNavigate()
  return (
    <ReportTabs
      options={[
        ['sessions', tr('replays.sessions')],
        ['heatmaps', tr('metrics.heatmaps')],
      ]}
      active={search.tab ?? 'sessions'}
      onChange={(tab) =>
        void navigate({
          search: {
            ...sharedSearch.parse(search),
            tab: tab === 'heatmaps' ? tab : undefined,
          },
        })
      }
    />
  )
}

export function ReportOption({
  label,
  icon,
  value,
  options,
  customLabel,
  onChange,
}: {
  label: string
  icon: ReactNode
  value: string
  options: Record<string, string>
  customLabel: string
  onChange: (value: string) => void
}) {
  const choices = Object.hasOwn(options, value)
    ? options
    : { ...options, [value]: customLabel }
  const title = label + ' · ' + choices[value]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={title}
        title={title}
        className="flex size-9 shrink-0 items-center justify-center gap-1.5 rounded-md text-sm hover:text-primary aria-expanded:text-primary md:w-auto md:px-2"
      >
        {icon}
        <span className="hidden md:inline">{choices[value]}</span>
        <ChevronDown className="hidden size-4 text-muted-foreground md:block" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {Object.entries(choices).map(([key, text]) => (
          <DropdownMenuItem key={key} onSelect={() => key !== value && onChange(key)}>
            {text}
            {key === value && <Check className="ml-auto text-primary" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
