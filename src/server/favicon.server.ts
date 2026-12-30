import dns from 'node:dns'
import https from 'node:https'
import type { IncomingMessage } from 'node:http'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { parse, type DefaultTreeAdapterTypes } from 'parse5'
import { publicIP } from './public-ip.server.ts'

type Icon = { body: Buffer<ArrayBuffer>; type: string }
const cache = new Map<
  string,
  { expires: number; value: Promise<Icon | null> }
>()
const successTtl = 24 * 60 * 60 * 1000
const failureTtl = 10 * 60 * 1000

const reserved = new BlockList()
reserved.addSubnet('100.64.0.0', 10)
reserved.addSubnet('224.0.0.0', 3)
reserved.addSubnet('::', 96, 'ipv6')
reserved.addSubnet('ff00::', 8, 'ipv6')

// Check the addresses used by the socket, including on every redirect.
const lookup: LookupFunction = (host, options, done) => {
  dns.lookup(host, { all: true }, (error, addresses) => {
    if (error) return done(error, '')
    const safe = addresses.filter(
      ({ address, family }) =>
        publicIP(address) &&
        !reserved.check(address, family === 6 ? 'ipv6' : 'ipv4'),
    )
    if (!safe.length) return done(new Error('Non-public host'), '')
    if (options.all) return done(null, safe)
    done(null, safe[0].address, safe[0].family)
  })
}

async function download(url: URL, page: boolean, signal: AbortSignal) {
  for (let hop = 0; hop <= 3; hop++) {
    if (
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      isIP(url.hostname) ||
      url.hostname.startsWith('[')
    )
      return null
    const res = await new Promise<IncomingMessage>((resolve, reject) => {
      https
        .get(
          url,
          {
            lookup,
            agent: false,
            signal,
            headers: {
              'User-Agent': 'Kognal-Favicon/1.0',
              'Accept-Encoding': 'identity',
            },
          },
          resolve,
        )
        .on('error', reject)
    })
    if (res.statusCode !== 200) {
      res.destroy()
      if (
        !res.headers.location ||
        ![301, 302, 303, 307, 308].includes(res.statusCode!)
      )
        return null
      url = new URL(res.headers.location, url)
      continue
    }
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of res) {
      chunks.push(chunk)
      size += chunk.length
      if (page && (size >= 128 * 1024 || chunk.includes('</head>'))) break
      if (size > 256 * 1024) return null
    }
    return { url, body: Buffer.concat(chunks) }
  }
  return null
}

function declaredIcons(html: string, url: URL) {
  const root = parse(html).childNodes.find(
    (node) => node.nodeName === 'html',
  ) as DefaultTreeAdapterTypes.Element
  const head = root.childNodes.find(
    (node) => node.nodeName === 'head',
  ) as DefaultTreeAdapterTypes.Element
  const links = head.childNodes.filter(
    (node): node is DefaultTreeAdapterTypes.Element =>
      node.nodeName === 'link' || node.nodeName === 'base',
  )
  const href = (node: DefaultTreeAdapterTypes.Element) =>
    node.attrs.find((a) => a.name === 'href')?.value
  const base = links.find((node) => node.nodeName === 'base' && href(node))
  const origin = base ? (URL.parse(href(base)!, url) ?? url) : url
  const icons: string[] = []
  const touch: string[] = []
  for (const link of links) {
    const rel = link.attrs
      .find((a) => a.name === 'rel')
      ?.value?.toLowerCase()
      .split(/\s+/)
    const value = href(link)
    if (!value || !rel) continue
    const icon = URL.parse(value, origin)
    if (icon?.protocol !== 'https:') continue
    if (rel.includes('icon')) icons.push(icon.href)
    else if (rel.includes('apple-touch-icon')) touch.push(icon.href)
  }
  return [...new Set([...icons, ...touch])].slice(0, 4)
}

// Some sites return their HTML app shell with status 200 for missing files.
function imageType(body: Buffer) {
  const magic = body.toString('hex', 0, 8)
  if (magic === '89504e470d0a1a0a') return 'image/png'
  if (magic.startsWith('00000100')) return 'image/x-icon'
  if (magic.startsWith('ffd8ff')) return 'image/jpeg'
  if (magic.startsWith('47494638')) return 'image/gif'
  if (magic.startsWith('52494646') && body.toString('ascii', 8, 12) === 'WEBP')
    return 'image/webp'
  const start = body.toString('utf8', 0, 2048).replace(/<!--[^]*?-->/g, '')
  if (
    /^\s*(?:<\?xml[^>]*>\s*)?(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s/>]/i.test(start)
  )
    return 'image/svg+xml'
}

async function discover(host: string): Promise<Icon | null> {
  const root = new URL('https://' + host)
  const deadline = AbortSignal.timeout(8000)
  const timeout = () => AbortSignal.any([deadline, AbortSignal.timeout(3000)])
  const page = await download(root, true, timeout()).catch(() => null)
  const declared = page ? declaredIcons(page.body.toString(), page.url) : []
  const defaults = ['ico', 'svg', 'png'].map(
    (ext) => root.href + 'favicon.' + ext,
  )
  for (const href of new Set([...declared, ...defaults])) {
    if (deadline.aborted) break
    const file = await download(new URL(href), false, timeout()).catch(
      () => null,
    )
    if (!file) continue
    const type = imageType(file.body)
    if (type) return { body: file.body, type }
  }
  return null
}

export async function favicon(host: string) {
  let entry = cache.get(host)
  if (!entry || entry.expires <= Date.now()) {
    if (!entry && cache.size >= 128) cache.delete(cache.keys().next().value!)
    entry = {
      expires: Date.now() + successTtl,
      value: discover(host).catch(() => null),
    }
    cache.set(host, entry)
  }
  const icon = await entry.value
  if (!icon) entry.expires = Math.min(entry.expires, Date.now() + failureTtl)
  const ttl = Math.max(0, Math.floor((entry.expires - Date.now()) / 1000))
  return new Response(icon?.body ?? null, {
    status: icon ? 200 : 404,
    headers: {
      'Content-Type': icon?.type ?? 'text/plain',
      'Cache-Control': 'private, max-age=' + ttl,
      'Content-Security-Policy':
        "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
