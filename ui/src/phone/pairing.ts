/**
 * Pairing with the PC's phone server (crates/host phone.rs): the 6-digit code the Cab Deck window shows, sent as
 * `POST /pair {"code":"123456"}`, answered with the phone's token (`{"token":"<32 hex>"}`), kept in this browser
 * until the server stops taking it (a 401: the PC app restarted).
 */

export const CODE_LENGTH = 6

/** What came of a try: the token, or why not. */
export type PairResult =
  { ok: true; token: string } | { ok: false; reason: 'wrong' | 'tooMany' | 'unreachable' | 'badAnswer' }

/**
 * The code a scanned QR code carries: the page's address ends in `#pair=123456` (the PC window's QR, and the
 * fragment is never sent to the server). Exactly that and six digits; anything else is `null`.
 */
export function codeFromFragment(hash: string): string | null {
  const found = /^#pair=(\d{6})$/.exec(hash)
  return found ? found[1] : null
}

/** The code the address offered, until the pairing screen takes it (once: a wrong code isn't tried again). */
let offered: string | null = null

export function offerCode(code: string): void {
  offered = code
}

/** The offered code, or `null`; the same code is never given twice. */
export function takeOfferedCode(): string | null {
  const code = offered
  offered = null
  return code
}

/** The digits typed (anything else dropped: a space, a dash, a pasted "123 456"), at most six. */
export function codeOf(typed: string): string {
  return typed.replace(/\D/g, '').slice(0, CODE_LENGTH)
}

/** What a server's answer (`status`, its JSON body or `null`) means. */
export function pairResult(status: number, body: unknown): PairResult {
  if (status === 200) {
    const token = (body as { token?: unknown } | null)?.token
    return typeof token === 'string' && /^[0-9a-f]{16,128}$/i.test(token)
      ? { ok: true, token }
      : { ok: false, reason: 'badAnswer' }
  }
  if (status === 403) return { ok: false, reason: 'wrong' }
  if (status === 429) return { ok: false, reason: 'tooMany' }
  return { ok: false, reason: 'badAnswer' }
}

/** Sends `code` to the server, giving up after `timeoutMs` (the PC asleep, or another network). */
export async function pair(code: string, timeoutMs = 8000): Promise<PairResult> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), timeoutMs)
  try {
    const response = await fetch('/pair', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
      cache: 'no-store',
      signal: abort.signal,
    })
    const body: unknown = await response.json().catch(() => null)
    return pairResult(response.status, body)
  } catch {
    return { ok: false, reason: 'unreachable' }
  } finally {
    clearTimeout(timer)
  }
}

const TOKEN_KEY = 'cabdeck.phone.token'

/** The token kept from the last pairing, `null` for none (or storage that can't be read: a private window). */
export function keptToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function keepToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    // Not kept: the phone pairs again next time.
  }
}
