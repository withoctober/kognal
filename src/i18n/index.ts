import { createInstance } from 'i18next'
import alertsEn from './locales/en/alerts.json' with { type: 'json' }
import analyticsEn from './locales/en/analytics.json' with { type: 'json' }
import authEn from './locales/en/auth.json' with { type: 'json' }
import behaviorEn from './locales/en/behavior.json' with { type: 'json' }
import commonEn from './locales/en/common.json' with { type: 'json' }
import errorsEn from './locales/en/errors.json' with { type: 'json' }
import exportsEn from './locales/en/exports.json' with { type: 'json' }
import heatmapsEn from './locales/en/heatmaps.json' with { type: 'json' }
import performanceEn from './locales/en/performance.json' with { type: 'json' }
import metricsEn from './locales/en/metrics.json' with { type: 'json' }
import replaysEn from './locales/en/replays.json' with { type: 'json' }
import settingsEn from './locales/en/settings.json' with { type: 'json' }
import shareEn from './locales/en/share.json' with { type: 'json' }
import sitesEn from './locales/en/sites.json' with { type: 'json' }
import alertsZh from './locales/zh-CN/alerts.json' with { type: 'json' }
import analyticsZh from './locales/zh-CN/analytics.json' with { type: 'json' }
import authZh from './locales/zh-CN/auth.json' with { type: 'json' }
import behaviorZh from './locales/zh-CN/behavior.json' with { type: 'json' }
import commonZh from './locales/zh-CN/common.json' with { type: 'json' }
import errorsZh from './locales/zh-CN/errors.json' with { type: 'json' }
import exportsZh from './locales/zh-CN/exports.json' with { type: 'json' }
import heatmapsZh from './locales/zh-CN/heatmaps.json' with { type: 'json' }
import performanceZh from './locales/zh-CN/performance.json' with { type: 'json' }
import metricsZh from './locales/zh-CN/metrics.json' with { type: 'json' }
import replaysZh from './locales/zh-CN/replays.json' with { type: 'json' }
import settingsZh from './locales/zh-CN/settings.json' with { type: 'json' }
import shareZh from './locales/zh-CN/share.json' with { type: 'json' }
import sitesZh from './locales/zh-CN/sites.json' with { type: 'json' }

export const localeCookie = 'kognal.locale'
export function resolveLocale(value?: string) {
  return value === 'zh-CN' ? 'zh-CN' : 'en'
}
export type Locale = ReturnType<typeof resolveLocale>

export function createI18n(lng: Locale) {
  const instance = createInstance()
  void instance.init({
    resources: {
      en: {
        translation: {
          alerts: alertsEn,
          metrics: metricsEn,
          performance: performanceEn,
          common: commonEn,
          errors: errorsEn,
          replays: replaysEn,
          auth: authEn,
          share: shareEn,
          analytics: analyticsEn,
          sites: sitesEn,
          settings: settingsEn,
          behavior: behaviorEn,
          heatmaps: heatmapsEn,
          exports: exportsEn,
        },
      },
      'zh-CN': {
        translation: {
          alerts: alertsZh,
          metrics: metricsZh,
          performance: performanceZh,
          common: commonZh,
          errors: errorsZh,
          replays: replaysZh,
          auth: authZh,
          share: shareZh,
          analytics: analyticsZh,
          sites: sitesZh,
          settings: settingsZh,
          behavior: behaviorZh,
          heatmaps: heatmapsZh,
          exports: exportsZh,
        },
      },
    },
    lng,
    fallbackLng: 'en',
    initAsync: false,
    interpolation: { escapeValue: false },
  })
  return instance
}
