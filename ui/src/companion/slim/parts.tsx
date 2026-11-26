import { type ReactNode, useEffect, useState } from 'react'
import { Button, Cross, Tick } from '../room/parts'
import { n } from '../room/room'
import { type Tone, codeGroups } from './checklist'
import { copyText } from './clipboard'
import { SLIM_WORDS as W } from './words'

/** How long a Copy button says Copied. */
const COPIED_MS = 2200

/** A step's mark at its left: its number while it's to do or not yet, a tick, a spinner, a cross, or a pause. */
function Mark({ tone, index }: { tone: Tone; index: number }) {
  switch (tone) {
    case 'done':
      return <Tick done />
    case 'busy':
      return <i className="ob-working" />
    case 'problem':
      return <Cross />
    case 'waiting':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
          <path d="M9.5 7v10M14.5 7v10" />
        </svg>
      )
    default:
      return <span>{index}</span>
  }
}

/**
 * One step of the checklist: its mark, its name and what it is now, more below that if there's more to say,
 * and the one button that moves it on at its right.
 */
export function Step({
  index,
  title,
  tone,
  summary,
  action,
  children,
  hero,
}: {
  index: number
  title: string
  tone: Tone
  summary: ReactNode
  action?: ReactNode
  children?: ReactNode
  /** The Phone step once everything before it is green: it takes the window. */
  hero?: boolean
}) {
  return (
    <section className="sl-step ob-in" data-tone={tone} data-hero={hero || undefined} style={n(index)}>
      <span className="sl-mark" data-tone={tone}>
        <Mark tone={tone} index={index} />
      </span>
      <div className="sl-step-body">
        <header className="sl-step-head">
          <b>{title}</b>
          <span className="sl-summary">{summary}</span>
        </header>
        {children}
      </div>
      {action && <div className="sl-step-action">{action}</div>}
    </section>
  )
}

/** A line of detail under a step's name. */
export function Detail({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <p className="sl-detail" title={title}>
      {children}
    </p>
  )
}

/** A Copy button that says Copied a moment once it has. */
export function CopyButton({ text, label = W.phone.copy, small }: { text: string; label?: string; small?: boolean }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS)
    return () => window.clearTimeout(timer)
  }, [copied])
  return (
    <Button glass small={small} onClick={() => copyText(text).then(setCopied)}>
      {copied ? W.phone.copied : label}
    </Button>
  )
}

/** The link to open on the phone and the code to enter, large; who's connected; one line of help. */
export function PhoneCard({ url, code, clients, hero }: { url: string; code: string; clients: number; hero: boolean }) {
  const groups = codeGroups(code)
  return (
    <div className="sl-phone" data-hero={hero || undefined}>
      <div className="sl-phone-link">
        <span className="sl-label">{W.phone.link}</span>
        <span className="sl-url-row">
          {/* Whole, as typed on a phone (a phone's browser may search for it without `http://`); the scheme dim. */}
          <span className="sl-url" title={url}>
            <span className="sl-url-scheme">{/^https?:\/\//.exec(url)?.[0] ?? ''}</span>
            {url.replace(/^https?:\/\//, '')}
          </span>
          <CopyButton text={url} small={!hero} />
        </span>
      </div>
      {groups.length > 0 && (
        <div className="sl-phone-code">
          <span className="sl-label">{W.phone.code}</span>
          <span className="sl-code" aria-label={code}>
            {groups.map((group, at) => (
              <span key={at} className="sl-code-group">
                {[...group].map((digit, d) => (
                  <i key={d}>{digit}</i>
                ))}
              </span>
            ))}
          </span>
        </div>
      )}
      <p className="sl-phone-foot">
        <span className="sl-clients" data-some={clients > 0 || undefined}>
          <i />
          {clients === 0
            ? W.phone.clients.none
            : clients === 1
              ? W.phone.clients.one
              : W.phone.clients.many.replace('{n}', String(clients))}
        </span>
        <span className="sl-help">{W.phone.help}</span>
      </p>
    </div>
  )
}
