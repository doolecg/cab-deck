import { type ReactNode, useEffect, useState } from 'react'
import { Button, Cross, Switch, Tick } from '../room/parts'
import { n } from '../room/room'
import type { Firewall } from '../useHostStatus'
import { allowPhonesFirewall } from './backend'
import { type SecureView, type TailscaleView, type Tone, codeGroups, firewallNote, tailscaleNote } from './checklist'
import { copyText } from './clipboard'
import { QrCode } from './QrCode'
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

/** How long the button stays on "Waiting for Windows…" after the change: the host looks at the firewall every ten
 * seconds, so the note goes a moment after. */
const ALLOWED_SETTLE_MS = 12_000

/** Windows Firewall keeping a phone out: what's wrong, and the button that makes the rule (unless the player has
 * to change the network's kind in Windows). */
function FirewallNote({ note }: { note: 'noRule' | 'blocked' | 'publicNetwork' | 'tailscaleNoRule' }) {
  const [state, setState] = useState<'idle' | 'working' | 'settling' | 'declined' | 'failed'>('idle')
  useEffect(() => {
    if (state !== 'settling') return
    const timer = window.setTimeout(() => setState('idle'), ALLOWED_SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [state])
  const allow = () => {
    setState('working')
    allowPhonesFirewall().then(
      (allowed) => setState(allowed ? 'settling' : 'declined'),
      () => setState('failed'),
    )
  }
  const waiting = state === 'working' || state === 'settling'
  return (
    <div className="sl-firewall" role="status">
      <p>{W.phone.firewall[note]}</p>
      {note !== 'publicNetwork' && (
        <Button glass small disabled={waiting} onClick={allow}>
          {waiting
            ? W.phone.firewall.allowing
            : note === 'tailscaleNoRule'
              ? W.phone.firewall.allowTailscale
              : W.phone.firewall.allow}
        </Button>
      )}
      {state === 'declined' && <p className="sl-firewall-bad">{W.phone.firewall.declined}</p>}
      {state === 'failed' && <p className="sl-firewall-bad">{W.phone.firewall.failed}</p>}
    </div>
  )
}

/** The link to open on the phone and the code to enter, large, with a QR code that pairs by itself; who's
 * connected; one line of help; and what Windows Firewall is doing to a phone, if it's in its way. */
export function PhoneCard({
  url,
  pairLink,
  code,
  clients,
  firewall,
  tailscale,
  hero,
}: {
  url: string
  pairLink: string
  code: string
  clients: number
  firewall: Firewall
  /** The address over Tailscale, when this PC has one: a second place to open the page. */
  tailscale: TailscaleView | null
  hero: boolean
}) {
  const [where, setWhere] = useState<'home' | 'away'>('home')
  const away = tailscale !== null && where === 'away'
  // Same page, same code: only the address (and the QR code that holds it) changes with the tab.
  const shown = away ? tailscale : { url, pairLink }
  const groups = codeGroups(code)
  const note = away ? tailscaleNote(tailscale.firewall, clients) : firewallNote(firewall, clients)
  return (
    <div className="sl-phone" data-hero={hero || undefined} data-tabs={tailscale !== null || undefined}>
      {tailscale && (
        <div className="sl-phone-where" role="tablist" aria-label={W.phone.where.label}>
          {(['home', 'away'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={where === tab}
              data-on={where === tab || undefined}
              onClick={() => setWhere(tab)}
            >
              {W.phone.where[tab]}
            </button>
          ))}
        </div>
      )}
      <div className="sl-phone-link">
        <span className="sl-label">{W.phone.link}</span>
        <span className="sl-url-row">
          {/* Whole, as typed on a phone (a phone's browser may search for it without `http://`); the scheme dim. */}
          <span className="sl-url" title={shown.url}>
            <span className="sl-url-scheme">{/^https?:\/\//.exec(shown.url)?.[0] ?? ''}</span>
            {shown.url.replace(/^https?:\/\//, '')}
          </span>
          <CopyButton text={shown.url} small={!hero} />
        </span>
        {away && <span className="sl-phone-hint">{W.phone.awayHint}</span>}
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
      <div className="sl-phone-qr-box">
        <QrCode text={shown.pairLink} />
        <span className="sl-label">{W.phone.qrLabel}</span>
      </div>
      {note && <FirewallNote note={note} />}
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

/** A link as the PC window shows one: whole and selectable, with a Copy button. */
function LinkRow({ text }: { text: string }) {
  return (
    <span className="sl-url-row">
      <span className="sl-secure-url" title={text}>
        {text}
      </span>
      <CopyButton text={text} small />
    </span>
  )
}

/**
 * "Make it an app (advanced)", under the phone's link: a switch for https on the home network, then (once it is on)
 * the https address with its QR code, the certificate to install on the phone, and the steps for Android and iPhone.
 * Closed until opened: most players never need it.
 */
/**
 * "Show the truck screen on paired phones": the phone's Truck screen view (crates/host phone_screen.rs), the whole cab
 * screen streamed to a paired phone and its taps taken back. Off until turned on: it shows everything the cab does,
 * accounts and web pages too, which the phone's map never carries.
 */
export function ScreenShareSection({
  on,
  loaded,
  change,
}: {
  on: boolean
  /** Settings are read: the switch is live. */
  loaded: boolean
  change(on: boolean): void
}) {
  const S = W.phone.screen
  return (
    <div className="sl-secure sl-screen-share">
      <div className="sl-secure-body">
        <div className="sl-secure-switch">
          <span>{S.switch}</span>
          <Switch on={on} disabled={!loaded} label={S.switch} change={change} />
        </div>
        <p>{S.detail}</p>
      </div>
    </div>
  )
}

export function SecureSection({
  on,
  loaded,
  change,
  secure,
  hero,
}: {
  on: boolean
  /** Settings are read: the switch is live. */
  loaded: boolean
  change(on: boolean): void
  secure: SecureView
  hero: boolean
}) {
  const S = W.phone.secure
  return (
    <details className="sl-secure" data-hero={hero || undefined}>
      <summary>{S.title}</summary>
      <div className="sl-secure-body">
        <p>{S.intro}</p>
        <div className="sl-secure-switch">
          <span>{S.switch}</span>
          <Switch on={on} disabled={!loaded} label={S.switch} change={change} />
        </div>
        {on && secure.error && <p className="sl-secure-bad">{`${S.failed} ${secure.error}`}</p>}
        {on && !secure.error && !secure.url && <p>{S.starting}</p>}
        {on && secure.url && secure.pairLink && (
          <>
            <div className="sl-secure-block">
              <span className="sl-label">{S.certificate}</span>
              <LinkRow text={secure.certificateLink} />
              <p>{S.certificateHelp}</p>
            </div>
            <div className="sl-secure-block">
              <span className="sl-label">{S.link}</span>
              <LinkRow text={secure.url} />
              <p>{S.pairAgain}</p>
            </div>
            <div className="sl-phone-qr-box">
              <QrCode text={secure.pairLink} />
              <span className="sl-label">{S.qrLabel}</span>
            </div>
            <div className="sl-secure-steps">
              {[S.android, S.iphone].map((system) => (
                <div key={system.title}>
                  <b>{system.title}</b>
                  <ol>
                    {system.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </details>
  )
}
