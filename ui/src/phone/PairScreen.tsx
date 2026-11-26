import { type FormEvent, useEffect, useRef, useState } from 'react'
import { CODE_LENGTH, codeOf, pair, type PairResult, takeOfferedCode } from './pairing'
import { type PhoneStrings, phoneStrings } from './strings'
import { armKeepAwake } from './wakeLock'

/** The code the demo's pairing takes (`phone.html?demo&pair`): there's no PC to ask. */
const DEMO_CODE = '123456'

function errorFor(result: PairResult, text: PhoneStrings): string | null {
  if (result.ok) return null
  switch (result.reason) {
    case 'wrong':
      return text.wrongCode
    case 'tooMany':
      return text.tooManyTries
    case 'unreachable':
      return text.unreachable
    case 'badAnswer':
      return text.badAnswer
  }
}

/**
 * Pairing: the 6-digit code from the Cab Deck window on the PC, typed on the phone's number pad (and offered by its
 * keyboard from a message, where the phone does that). Sent as soon as all six are in; `onPaired` with the token.
 */
export function PairScreen({ demo, onPaired }: { demo: boolean; onPaired: (token: string) => void }) {
  const text = phoneStrings()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (value: string) => {
    if (value.length !== CODE_LENGTH || busy) return
    // From the tap (or the last digit typed): what may start keeping the screen on (wakeLock.ts).
    armKeepAwake()
    setBusy(true)
    setError(null)
    const result: PairResult = demo
      ? value === DEMO_CODE
        ? { ok: true, token: 'demo' }
        : { ok: false, reason: 'wrong' }
      : await pair(value)
    setBusy(false)
    if (result.ok) {
      onPaired(result.token)
      return
    }
    setError(errorFor(result, text))
    // A wrong code is typed again from the start.
    if (result.reason === 'wrong') setCode('')
  }

  // A scanned QR code brought the code: pair at once, as if it was typed (a wrong one shows the usual error).
  const offeredTried = useRef(false)
  useEffect(() => {
    if (offeredTried.current) return
    offeredTried.current = true
    const offered = takeOfferedCode()
    if (offered) {
      setCode(offered)
      void submit(offered)
    }
    // Once, on the screen's first showing: `submit` is new each render and mustn't run it again.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submit(code)
  }

  return (
    <main className="pair">
      <form className="pair-card" onSubmit={onSubmit} noValidate>
        <div className="pair-mark" aria-hidden>
          <svg viewBox="0 0 28 28">
            <path d="M4 7 L10 4 L18 7 L24 4 V21 L18 24 L10 21 L4 24 Z" fill="#fff" />
            <path d="M10 4 V21 M18 7 V24" stroke="#1c4fa1" strokeWidth="1.5" />
          </svg>
        </div>
        <h1>{text.pairTitle}</h1>
        <p className="pair-lead">{text.pairLead}</p>
        <label className="pair-label" htmlFor="pair-code">
          {text.codeLabel}
        </label>
        <div className="pair-code-wrap">
          <input
            id="pair-code"
            className="pair-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={CODE_LENGTH}
            enterKeyHint="go"
            spellCheck={false}
            autoFocus
            value={code}
            disabled={busy}
            aria-invalid={error !== null}
            aria-describedby={error ? 'pair-error pair-where' : 'pair-where'}
            onChange={(event) => {
              const value = codeOf(event.target.value)
              setCode(value)
              if (error) setError(null)
              if (value.length === CODE_LENGTH) void submit(value)
            }}
          />
          <div className="pair-slots" aria-hidden>
            {Array.from({ length: CODE_LENGTH }, (_, index) => (
              <span key={index} className={index === code.length && !busy ? 'pair-slot next' : 'pair-slot'}>
                {code[index] ?? ''}
              </span>
            ))}
          </div>
        </div>
        <p id="pair-error" className="pair-error" role="alert">
          {error && (
            <>
              <svg className="icon" viewBox="0 0 20 20" aria-hidden>
                <circle cx="10" cy="10" r="8" />
                <path d="M10 5.5 V11 M10 14.2 V14.5" />
              </svg>
              <span>{error}</span>
            </>
          )}
        </p>
        <button className="pair-button" type="submit" disabled={busy || code.length !== CODE_LENGTH}>
          {busy ? text.pairing : text.pair}
        </button>
        <p id="pair-where" className="pair-where">
          {text.pairWhere}
        </p>
      </form>
    </main>
  )
}
