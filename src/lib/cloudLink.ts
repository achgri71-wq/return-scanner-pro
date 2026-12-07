/**
 * Cross-device bridge with ColisFlow through TextDB.
 *
 * TextDB records are public to anyone who knows the URL. The records below
 * are intentionally separate from the invoice-comparison app's record.
 */
export type CloudLinkSlot = 'flow' | 'rsp'

export interface CloudLinkRecord {
  slot: CloudLinkSlot
  at: string
  data: unknown
  encoding?: 'gzip-base64'
}

const CLOUD_URLS: Record<CloudLinkSlot, string> = {
  flow: 'https://textdb.dev/api/data/43c1ffa9-74b5-4def-a9dc-9571e467ffff',
  rsp: 'https://textdb.dev/api/data/ef7d9431-5e6c-4b80-9eb2-34b05459c141',
}

// TextDB writes are slow (roughly 40 KB/s) and grow with the number of lists
// and parcels, so a fixed 8s cut-off aborted any moderately large snapshot.
// Reads are quicker than writes, but a large record still needs headroom.
const READ_TIMEOUT_MS = 30_000
const WRITE_TIMEOUT_MS = 60_000
const COMPRESS_THRESHOLD_BYTES = 48 * 1024
const MAX_CLOUD_BODY_BYTES = 900 * 1024

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

async function compressedBody(slot: CloudLinkSlot, at: string, data: unknown): Promise<string> {
  const raw = JSON.stringify({ slot, at, data })
  const rawBytes = new TextEncoder().encode(raw)
  let body = raw

  if (rawBytes.byteLength >= COMPRESS_THRESHOLD_BYTES && typeof CompressionStream !== 'undefined') {
    const stream = new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'))
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer())
    const packed = JSON.stringify({ slot, at, encoding: 'gzip-base64', data: bytesToBase64(compressed) })
    if (new TextEncoder().encode(packed).byteLength < rawBytes.byteLength) body = packed
  }

  const size = new TextEncoder().encode(body).byteLength
  if (size > MAX_CLOUD_BODY_BYTES) {
    throw new Error(`Cloud payload too large (${size} bytes; limit ${MAX_CLOUD_BODY_BYTES})`)
  }
  return body
}

async function cloudFetch(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const method = (init?.method ?? 'GET').toUpperCase()
  const timeout = setTimeout(
    () => controller.abort(),
    method === 'GET' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS,
  )
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timeout)
  }
}

/** Reads one public cloud snapshot; returns null when it has never been set. */
export async function getCloudLinkSlot(slot: CloudLinkSlot): Promise<CloudLinkRecord | null> {
  const response = await cloudFetch(`${CLOUD_URLS[slot]}?t=${Date.now()}`, { cache: 'no-store' })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`TextDB read failed (${response.status})`)

  const text = (await response.text()).trim()
  if (!text) return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('TextDB returned invalid JSON')
  }
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Partial<CloudLinkRecord>
  if (record.slot !== slot || typeof record.at !== 'string' || !('data' in record)) return null
  if (record.encoding === 'gzip-base64') {
    if (typeof record.data !== 'string') throw new Error('TextDB returned invalid compressed data')
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot decompress cloud data')
    const bytes = base64ToBytes(record.data)
    const buffer = new ArrayBuffer(bytes.byteLength)
    new Uint8Array(buffer).set(bytes)
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
    const unpacked = await new Response(stream).text()
    let data: unknown
    try {
      data = JSON.parse(unpacked)
    } catch {
      throw new Error('TextDB returned invalid compressed JSON')
    }
    return { slot, at: record.at, data }
  }
  return record as CloudLinkRecord
}

/** Publishes one snapshot to the shared cloud record. */
export async function putCloudLinkSlot(slot: CloudLinkSlot, data: unknown): Promise<void> {
  const at = new Date().toISOString()
  const body = await compressedBody(slot, at, data)
  const bodyBytes = new TextEncoder().encode(body).byteLength
  const response = await cloudFetch(CLOUD_URLS[slot], {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body,
  })
  if (!response.ok) throw new Error(`TextDB write failed (${response.status}; ${bodyBytes} bytes)`)
}
