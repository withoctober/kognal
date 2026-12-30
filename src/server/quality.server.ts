import { isbot } from 'isbot'
import { identifyAgent } from '../../scripts/kognal-bots.mjs'

export function botCategory(ua: string) {
  const agent = identifyAgent(ua)
  if (agent) return agent.name
  if (/\bGooglebot\b/i.test(ua)) return 'Googlebot'
  if (/\bbingbot\b/i.test(ua)) return 'Bingbot'
  return ua && isbot(ua) ? 'known' : null
}

export function suspiciousReason(
  automated: boolean,
  recent: number,
  repeats: number,
) {
  if (automated) return '浏览器自动化标记'
  if (repeats >= 8) return '10 秒内同一路径 ≥ 8 PV'
  if (recent >= 30) return '60 秒内 ≥ 30 PV'
  return null
}
