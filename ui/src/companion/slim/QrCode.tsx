import { useMemo } from 'react'
import { qrModules, qrPath } from './qr'
import { SLIM_WORDS as W } from './words'

/** A QR code of `text`, in black on a white tile in both themes (a scanner needs dark on light, with its border). */
export function QrCode({ text }: { text: string }) {
  const { size, d } = useMemo(() => qrPath(qrModules(text)), [text])
  if (!d) return null
  return (
    <svg
      className="sl-phone-qr"
      role="img"
      aria-label={W.phone.qrLabel}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  )
}
