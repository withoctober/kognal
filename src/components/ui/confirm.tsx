import { useTranslation } from 'react-i18next'
import { useSyncExternalStore } from 'react'
import { AlertDialog as AlertDialogPrimitive } from 'radix-ui'
import { Button } from './button'

export type ConfirmOptions = {
  title: string
  description?: string
  confirmText?: string
  cancelText?: string
  destructive?: boolean
}

type PendingConfirm = ConfirmOptions & {
  resolve: (confirmed: boolean) => void
}

let current: PendingConfirm | null = null
const listeners = new Set<() => void>()

function notify() {
  for (const l of listeners) l()
}

export function confirmAction(
  input: string | ConfirmOptions,
): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false)
  const opts: ConfirmOptions =
    typeof input === 'string'
      ? { title: '', description: input, destructive: true }
      : input
  if (current) current.resolve(false)
  return new Promise<boolean>((resolve) => {
    current = { ...opts, resolve }
    notify()
  })
}

function finish(confirmed: boolean) {
  const pending = current
  current = null
  notify()
  pending?.resolve(confirmed)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function ConfirmHost() {
  const { t: tr } = useTranslation()
  const pending = useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  )
  return (
    <AlertDialogPrimitive.Root
      open={Boolean(pending)}
      onOpenChange={(open) => {
        if (!open) finish(false)
      }}
    >
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/50 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <AlertDialogPrimitive.Content className="fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border bg-popover p-6 text-popover-foreground shadow-lg sm:max-w-md">
          <div className="space-y-2">
            <AlertDialogPrimitive.Title className="text-base font-semibold">
              {pending?.title || tr('common.pleaseConfirm')}
            </AlertDialogPrimitive.Title>
            {pending?.description && (
              <AlertDialogPrimitive.Description className="text-sm text-muted-foreground">
                {pending.description}
              </AlertDialogPrimitive.Description>
            )}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <AlertDialogPrimitive.Cancel asChild>
              <Button variant="outline" size="sm">
                {pending?.cancelText ?? tr('common.cancel')}
              </Button>
            </AlertDialogPrimitive.Cancel>
            <AlertDialogPrimitive.Action asChild>
              <Button
                variant={pending?.destructive === false ? 'default' : 'destructive'}
                size="sm"
                onClick={() => finish(true)}
              >
                {pending?.confirmText ?? tr('common.confirm')}
              </Button>
            </AlertDialogPrimitive.Action>
          </div>
        </AlertDialogPrimitive.Content>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  )
}
