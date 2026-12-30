import { LanguageMenu } from '../components/language'
import { useTranslation } from 'react-i18next'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Logo } from '../components/common'
import { login } from '../api/auth'
import { Eye, EyeOff } from 'lucide-react'

export const Route = createFileRoute('/login')({ component: Login })
function Login() {
  const { t: tr } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [show, setShow] = useState(false)
  return (
    <main className="grid min-h-svh place-items-center px-5 pb-[7vh] pt-14">
      <div className="absolute right-4 top-4">
        <LanguageMenu />
      </div>
      <div className="w-full max-w-[388px]">
        <div className="mb-7 flex justify-center">
          <Logo />
        </div>
        <form
          className="panel space-y-5 p-7 sm:p-8"
          onSubmit={async (event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            setBusy(true)
            setError('')
            try {
              const ok = await login({
                data: {
                  email: String(form.get('email')),
                  password: String(form.get('password')),
                },
              })
              if (ok === 'LOGIN_LIMIT') {
                setError('errors.LOGIN_LIMIT')
              } else if (ok) {
                const next =
                  new URLSearchParams(location.search).get('next') || ''
                location.replace(/^\/(?:sites|settings|tokens)(?:[/?#]|$)/.test(next) ? next : '/')
                return
              } else setError('auth.incorrectEmailOrPassword')
            } catch {
              setError('auth.signInFailedPleaseTryAgain')
            }
            setBusy(false)
          }}
        >
          <h1 className="mb-7 text-center text-xl font-semibold">
            {tr('auth.signInToKognal')}
          </h1>
          <label>
            {tr('auth.email')}
            <Input
              className="mt-2 h-10"
              name="email"
              type="email"
              autoComplete="username"
              placeholder="name@example.com"
              required
            />
          </label>
          <label>
            {tr('auth.password')}
            <div className="relative mt-2">
              <Input
                className="h-10 pr-10"
                name="password"
                type={show ? 'text' : 'password'}
                autoComplete="current-password"
                required
              />
              <button
                className="absolute inset-y-0 right-3 text-zinc-500"
                type="button"
                aria-label={
                  show ? tr('auth.hidePassword') : tr('auth.showPassword')
                }
                onClick={() => setShow(!show)}
              >
                {show ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>
          {error && <p role="alert">{tr(error)}</p>}
          <Button disabled={busy} className="mt-2 h-10 w-full">
            {busy ? tr('auth.signingIn') : tr('auth.signIn')}
          </Button>
        </form>
      </div>
    </main>
  )
}
