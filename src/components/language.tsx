import { useTranslation } from 'react-i18next'
import { Languages } from 'lucide-react'
import { localeCookie, resolveLocale } from '../i18n'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from './ui/dropdown-menu'
import { Tip } from './ui/tooltip'

export function useLanguage() {
  const { i18n } = useTranslation()
  function change(value: string) {
    const locale = resolveLocale(value)
    document.cookie = `${localeCookie}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax`
    void i18n.changeLanguage(locale)
  }
  return { language: i18n.language, change }
}

export function LanguageMenu({ account = false }: { account?: boolean }) {
  const { t } = useTranslation()
  const { language, change } = useLanguage()
  const choices = (
    <DropdownMenuRadioGroup value={language} onValueChange={change}>
      <DropdownMenuRadioItem value="en">English</DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="zh-CN">简体中文</DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  )
  if (account)
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Languages />
          {t('common.language')}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>{choices}</DropdownMenuSubContent>
      </DropdownMenuSub>
    )
  const current = language === 'en' ? 'English' : '简体中文'
  return (
    <DropdownMenu>
      <Tip label={`${t('common.language')} · ${current}`}>
        <DropdownMenuTrigger
          className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={`${t('common.language')} · ${current}`}
        >
          <Languages className="size-4" />
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end">{choices}</DropdownMenuContent>
    </DropdownMenu>
  )
}
