import { compactCount } from '../i18n/format'
import { LanguageMenu } from './language'
import { useTranslation } from 'react-i18next'
import { useState, useEffect, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import {
  CircleHelp,
  Settings,
  LayoutGrid,
  LogOut,
  Plus,
} from 'lucide-react'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from './ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select'
import { cn } from '../lib/utils'
import { getAccount, logout } from '../api/auth'

export function CompactCount({ value }: { value?: number | null }) {
  if (value == null) return '—'
  if (value < 1000) return value
  const full = value.toLocaleString('en')
  return (
    <>
      <span aria-hidden title={full}>{compactCount(value)}</span>
      <span className="sr-only">{full}</span>
    </>
  )
}

export type Site = NonNullable<
  Awaited<ReturnType<typeof getAccount>>
>['sites'][number]
export function usePinnedSites() {
  const [pinned, setPinned] = useState<string[]>([])
  const key = 'kognal.pinnedSites'
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key)
      if (saved) setPinned(saved.split(','))
    } catch {}
  }, [])
  function togglePin(id: string) {
    const next = pinned.includes(id)
      ? pinned.filter((value) => value !== id)
      : [id, ...pinned]
    setPinned(next)
    try {
      localStorage.setItem(key, next.join(','))
    } catch {}
  }
  const rank = (site: Site) =>
    pinned.includes(site.id) ? pinned.indexOf(site.id) : pinned.length
  return { pinned, togglePin, byPin: (a: Site, b: Site) => rank(a) - rank(b) }
}

export function LogoMark({ className = 'size-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient
          id="kognal-mark-bg"
          x1="0"
          y1="32"
          x2="32"
          y2="0"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#3a25d2" />
          <stop offset="52%" stopColor="#5239f6" />
          <stop offset="100%" stopColor="#8b76ff" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8.5" fill="url(#kognal-mark-bg)" />
      <rect
        x="0.5"
        y="0.5"
        width="31"
        height="31"
        rx="8"
        stroke="white"
        strokeOpacity="0.16"
      />
      <rect x="7.5" y="7.5" width="3.5" height="17" rx="1.75" fill="white" />
      <path
        d="M14 16.4L21.6 22.8"
        stroke="#cfc8ff"
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      <path
        d="M14 16.4L18.3 12.8"
        stroke="white"
        strokeWidth="3.4"
        strokeLinecap="round"
      />
      <path
        d="M22.2 6.2C22.38 8.52 23.18 9.32 25.5 9.5C23.18 9.68 22.38 10.48 22.2 12.8C22.02 10.48 21.22 9.68 18.9 9.5C21.22 9.32 22.02 8.52 22.2 6.2Z"
        fill="white"
      />
    </svg>
  )
}
export function Logo({ href = '/' }: { href?: string }) {
  return (
    <Link
      to={href as '/sites'}
      className="inline-flex items-center gap-2.5 text-[22px] font-bold tracking-[-0.04em] text-[#1e2252] dark:text-foreground"
    >
      <LogoMark className="size-8 shrink-0 shadow-[0_2px_8px_rgba(82,57,246,0.28)] rounded-[8.5px]" />
      <span>Kognal</span>
    </Link>
  )
}
export function HelpTip({
  children,
  label,
  className,
}: {
  children: ReactNode
  label?: string
  className?: string
}) {
  const { t: tr } = useTranslation()
  return (
    <Tip label={children} align="start">
      <button
        type="button"
        aria-label={label ?? tr('common.calculationHelp')}
        className={cn(
          'inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground',
          className,
        )}
      >
        <CircleHelp className="size-3.5" />
      </button>
    </Tip>
  )
}
type ThemeMode = 'system' | 'light' | 'dark'
function applyTheme(mode: ThemeMode) {
  if (typeof document === 'undefined') return
  const dark =
    mode === 'dark' ||
    (mode === 'system' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
}
export function useTheme() {
  const [mode, setMode] = useState<ThemeMode>('system')
  useEffect(() => {
    function read() {
      try {
        const saved = localStorage.getItem('kognal.theme')
        if (saved === 'light' || saved === 'dark' || saved === 'system')
          setMode(saved)
      } catch {}
    }
    read()
    window.addEventListener('kognal-theme', read)
    return () => window.removeEventListener('kognal-theme', read)
  }, [])
  function change(next: ThemeMode) {
    setMode(next)
    try {
      localStorage.setItem('kognal.theme', next)
      window.dispatchEvent(new Event('kognal-theme'))
    } catch {}
    applyTheme(next)
  }
  return { mode, change }
}

export function AccountMenu({
  email,
  name,
}: {
  email: string
  name: string
}) {
  const { t: tr } = useTranslation()
  const client = useQueryClient()
  return (
    <DropdownMenu>
      <Tip label={tr('common.accountMenu')}>
        <DropdownMenuTrigger
          aria-label={tr('common.accountMenu')}
          className="grid size-8 shrink-0 place-items-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-200/80 focus-visible:outline-2 focus-visible:outline-ring dark:bg-indigo-950 dark:text-indigo-200 dark:hover:bg-indigo-900"
        >
          {Array.from(name || email)[0]?.toUpperCase()}
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="max-w-64">
          {name && <div className="truncate">{name}</div>}
          <div className="truncate font-normal text-muted-foreground">{email}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/sites">
            <LayoutGrid />
            {tr('sites.allSites')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/sites/new">
            <Plus />
            {tr('sites.addSite')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/settings">
            <Settings />
            {tr('settings.title')}
          </Link>
        </DropdownMenuItem>
        <LanguageMenu account />
        <DropdownMenuItem
          onSelect={async () => {
            await logout()
            client.clear()
            location.replace('/login')
          }}
        >
          <LogOut />
          {tr('common.signOut')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
export function Header({ email, name }: { email: string; name: string }) {
  return (
    <header className="mb-4 flex h-14 items-center justify-between border-b">
      <Logo href="/sites" />
      <AccountMenu email={email} name={name} />
    </header>
  )
}
export function Picker({
  value,
  onChange,
  options,
  label,
  className,
  size = 'default',
}: {
  value: string
  onChange: (value: string) => void
  options: Record<string, string>
  label: string
  className?: string
  size?: 'sm' | 'default'
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={label}
        size={size}
        className={cn('w-full min-w-0 bg-card [&_[data-slot=select-value]]:truncate', className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(options).map(([key, text]) => (
          <SelectItem key={key} value={key}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
