import { useTranslation } from 'react-i18next'
import { useSyncExternalStore } from 'react'
import { CheckCircle2, CircleAlert, Info, X } from 'lucide-react'
import { cn } from '@/lib/utils'

type ToastKind = 'info' | 'success' | 'error'
type ToastItem = { id: number; message: string; kind: ToastKind }

let seq = 0
let items: ToastItem[] = []
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function push(message: string, kind: ToastKind = 'info', duration = 3500) {
  const id = ++seq
  items = [...items.slice(-4), { id, message, kind }]
  emit()
  if (typeof window !== 'undefined') {
    window.setTimeout(() => dismiss(id), duration)
  }
  return id
}

function dismiss(id: number) {
  if (!items.some((t) => t.id === id)) return
  items = items.filter((t) => t.id !== id)
  emit()
}

export const toast = Object.assign(
  (message: string) => push(message, 'info'),
  {
    success: (message: string) => push(message, 'success'),
    error: (message: string) => push(message, 'error', 5000),
    dismiss,
  },
)

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const emptySnapshot: ToastItem[] = []
function getSnapshot() {
  return items
}
function getServerSnapshot() {
  return emptySnapshot
}

export function Toaster() {
  const { t: tr } = useTranslation()
  const list = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  if (!list.length) return null
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-4 z-[60] flex max-w-sm flex-col gap-2"
    >
      {list.map((item) => {
        const Icon =
          item.kind === 'success'
            ? CheckCircle2
            : item.kind === 'error'
              ? CircleAlert
              : Info
        return (
          <div
            key={item.id}
            role={item.kind === 'error' ? 'alert' : 'status'}
            className={cn(
              'pointer-events-auto flex items-center gap-2.5 rounded-lg border bg-popover px-3.5 py-2.5 text-sm text-popover-foreground shadow-lg',
              item.kind === 'error' &&
                'border-red-300 text-red-700 dark:border-red-900 dark:text-red-300',
              item.kind === 'success' &&
                'border-emerald-300 text-emerald-800 dark:border-emerald-900 dark:text-emerald-300',
            )}
          >
            <Icon className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{item.message}</span>
            <button
              type="button"
              aria-label={tr('common.dismissNotification')}
              onClick={() => dismiss(item.id)}
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
