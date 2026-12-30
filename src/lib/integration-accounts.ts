export const importProviders = ['cloudflare', 'google'] as const
export const providers = [...importProviders, 'adsense'] as const
export type Provider = (typeof providers)[number]
export type Resource = { host: string; key: string; timezone?: string }
export type IntegrationAccount = {
  id: string
  name: string
  provider: Provider
  resources: Resource[]
  error: string | null
  synced_at: Date
}
export type Choice = { accountId: string; resource: string }
export type Bindings = Partial<Record<Provider, Choice>>
export type Candidate = Choice & {
  name: string
  host: string
  automatic: boolean
}

export function siteHost(input: string) {
  const value = input.trim()
  let url: URL
  try {
    url = new URL(value.includes('://') ? value : 'https://' + value)
  } catch {
    return
  }
  if (
    ['http:', 'https:'].includes(url.protocol) &&
    !url.username &&
    !url.password
  )
    return url.hostname
}

export function googleResource(key: string): Resource | undefined {
  const domain = key.startsWith('sc-domain:')
  if (!domain && !/^https?:\/\//.test(key)) return
  const host = siteHost(domain ? key.slice(10) : key)
  if (host) return { host, key }
}

// Build once for the import preview. Look up DNS labels, never arbitrary suffixes.
export function resourceIndex(accounts: IntegrationAccount[]) {
  const index = new Map<
    string,
    { account: IntegrationAccount; resource: Resource }[]
  >()
  for (const account of accounts) {
    if (account.error) continue
    for (const resource of account.resources) {
      const entries = index.get(resource.host) ?? []
      entries.push({ account, resource })
      index.set(resource.host, entries)
    }
  }
  return (host: string) => {
    const matches: Record<Provider, Candidate[]> = {
      cloudflare: [],
      google: [],
      adsense: [],
    }
    for (
      let domain = host;
      domain;
      domain = domain.slice(domain.indexOf('.') + 1)
    ) {
      for (const { account, resource } of index.get(domain) ?? []) {
        const { provider, id, name } = account
        const key = resource.key
        const isDomain = key.startsWith('sc-domain:')
        if (provider === 'google' && domain !== host && !isDomain) continue
        const automatic =
          provider !== 'google'
            ? !matches[provider].length || matches[provider][0].host === domain
            : domain === host && (isDomain || /^https?:\/\/[^/]+\/?$/.test(key))
        matches[provider].push({
          accountId: id,
          resource: key,
          name,
          host: domain,
          automatic,
        })
      }
      if (!domain.includes('.')) break
    }
    return matches
  }
}

export function defaultBindings(matches: Record<Provider, Candidate[]>) {
  const bindings: Bindings = {}
  for (const provider of importProviders) {
    const candidates = matches[provider].filter((c) => c.automatic)
    if (candidates.length === 1) {
      const { accountId, resource } = candidates[0]
      bindings[provider] = { accountId, resource }
    }
  }
  return bindings
}
