import http from 'node:http'
import https from 'node:https'
import dns from 'node:dns'
import net from 'node:net'
import zlib from 'node:zlib'
import type { LookupAddress } from 'node:dns'

/**
 * Fetch a URL that came from a user (a recipe link, a sale-flyer link, a Walmart share link, an image URL) without
 * letting it reach our own network (Sarah, Nov 30 2026 security fix — SSRF: an outside attacker was probing the app,
 * including with "ssrf-…" test accounts).
 *
 * - http and https only, default ports only, no user:password@ in the link;
 * - the host must not be localhost / *.internal / a metadata host, and EVERY address it resolves to must be public
 *   (checked inside the connection's own DNS lookup, so a name that resolves to 127.0.0.1 or 169.254.169.254 — even
 *   only on the second lookup — never gets a connection);
 * - redirects are followed by hand (at most 4) and each hop is checked the same way;
 * - a time limit and a size limit, so a huge or slow page can't tie up a function.
 *
 * Returns a normal web Response. Throws UnsafeUrlError for a blocked link.
 */
export class UnsafeUrlError extends Error {
  constructor(message: string) { super(message); this.name = 'UnsafeUrlError' }
}

const blocked = new net.BlockList()
for (const [addr, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(addr, bits, 'ipv4')
for (const [addr, bits] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001:db8::', 32],
  ['100::', 64], ['2001::', 32], ['2002::', 16],
] as const) blocked.addSubnet(addr, bits, 'ipv6')

/** IPv4 hidden inside an IPv6 address (::ffff:127.0.0.1, ::127.0.0.1, 64:ff9b::7f00:1). */
function embeddedV4(ip: string): string | null {
  const low = ip.toLowerCase()
  const dotted = low.match(/^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/)
  if (dotted) return dotted[1]
  const hex = low.match(/^(?:::ffff:|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
  if (hex) {
    const a = parseInt(hex[1], 16), b = parseInt(hex[2], 16)
    return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`
  }
  return null
}

export function isPrivateAddress(ip: string): boolean {
  const kind = net.isIP(ip)
  if (kind === 4) return blocked.check(ip, 'ipv4')
  if (kind === 6) {
    const v4 = embeddedV4(ip)
    if (v4) return blocked.check(v4, 'ipv4')
    return blocked.check(ip, 'ipv6')
  }
  return true // not an address at all: refuse
}

const BLOCKED_HOSTS = /(^|\.)(localhost|local|internal|intranet|lan|home\.arpa|localdomain)$|^metadata(\.|$)|^instance-data(\.|$)/i

/** Check a link before any connection. Returns the parsed URL or throws UnsafeUrlError. */
export function checkUrl(raw: string | URL): URL {
  let u: URL
  try { u = new URL(String(raw)) } catch { throw new UnsafeUrlError('That isn’t a valid link.') }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new UnsafeUrlError('Only http and https links work.')
  if (u.username || u.password) throw new UnsafeUrlError('Links with a user name or password aren’t allowed.')
  if (u.port && !((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443'))) {
    throw new UnsafeUrlError('Links to unusual ports aren’t allowed.')
  }
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!host || BLOCKED_HOSTS.test(host)) throw new UnsafeUrlError('That link points to a private address.')
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new UnsafeUrlError('That link points to a private address.')
  } else if (!host.includes('.')) {
    throw new UnsafeUrlError('That link points to a private address.')
  }
  return u
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void

/** DNS lookup that refuses private answers; used by the connection itself, so what we check is what we connect to. */
function safeLookup(hostname: string, options: dns.LookupOptions | number | LookupCb, cb?: LookupCb): void {
  const callback = (typeof options === 'function' ? options : cb) as LookupCb
  const opts: dns.LookupOptions = typeof options === 'object' && options ? options : {}
  dns.lookup(hostname, { all: true, family: opts.family ?? 0 }, (err, addrs) => {
    if (err) return callback(err, '')
    const list = (addrs as LookupAddress[]) ?? []
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) {
      const e = new UnsafeUrlError('That link points to a private address.') as unknown as NodeJS.ErrnoException
      e.code = 'EUNSAFEADDR'
      return callback(e, '')
    }
    if (opts.all) return callback(null, list)
    callback(null, list[0].address, list[0].family)
  })
}

export type SafeFetchOptions = {
  headers?: Record<string, string>
  /** 'follow' (default, up to maxRedirects) or 'manual' (return the 3xx as-is, after checking the first hop only). */
  redirect?: 'follow' | 'manual'
  maxRedirects?: number
  timeoutMs?: number
  maxBytes?: number
}

const UA = 'Mozilla/5.0 (compatible; DinnerDropBot/1.0; +https://www.dinnerdrop.app)'

function once(u: URL, headers: Record<string, string>, signal: AbortSignal, maxBytes: number): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http
    const req = mod.request(u, {
      method: 'GET',
      headers: { 'User-Agent': UA, Accept: '*/*', 'Accept-Encoding': 'gzip, deflate, br', ...headers },
      lookup: safeLookup as unknown as typeof dns.lookup,
      signal,
    }, (res) => {
      const chunks: Buffer[] = []
      let size = 0
      const enc = String(res.headers['content-encoding'] ?? '').toLowerCase()
      const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'deflate' ? res.pipe(zlib.createInflate()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res
      stream.on('data', (c: Buffer) => {
        size += c.length
        if (size > maxBytes) { chunks.push(c.subarray(0, Math.max(0, c.length - (size - maxBytes)))); res.destroy(); stream.destroy(); finish() } else chunks.push(c)
      })
      let done = false
      const finish = () => { if (done) return; done = true; resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }) }
      stream.on('end', finish)
      stream.on('close', finish)
      stream.on('error', (e: Error) => { if (!done) { done = true; reject(e) } })
    })
    req.on('error', reject)
    req.end()
  })
}

export async function safeFetch(raw: string | URL, opts: SafeFetchOptions = {}): Promise<Response> {
  const maxRedirects = opts.redirect === 'manual' ? 0 : opts.maxRedirects ?? 4
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 10000)
  const maxBytes = opts.maxBytes ?? 5_000_000
  let u = checkUrl(raw)
  for (let hop = 0; ; hop++) {
    let r: Awaited<ReturnType<typeof once>>
    try {
      r = await once(u, opts.headers ?? {}, signal, maxBytes)
    } catch (e) {
      if (e instanceof UnsafeUrlError || (e as NodeJS.ErrnoException)?.code === 'EUNSAFEADDR') throw new UnsafeUrlError('That link points to a private address.')
      throw e
    }
    const loc = r.headers.location
    if (r.status >= 300 && r.status < 400 && loc && opts.redirect !== 'manual') {
      if (hop >= maxRedirects) throw new UnsafeUrlError('That link redirects too many times.')
      u = checkUrl(new URL(String(loc), u))
      continue
    }
    const h = new Headers()
    for (const [k, v] of Object.entries(r.headers)) {
      if (v == null || k === 'content-encoding' || k === 'content-length' || k === 'transfer-encoding') continue
      if (Array.isArray(v)) v.forEach((x) => h.append(k, x)); else h.set(k, String(v))
    }
    if (loc && opts.redirect === 'manual') h.set('location', new URL(String(loc), u).toString())
    const status = r.status >= 200 && r.status <= 599 ? r.status : 502
    const noBody = status === 204 || status === 205 || status === 304
    return new Response(noBody ? null : new Uint8Array(r.body), { status, headers: h })
  }
}
