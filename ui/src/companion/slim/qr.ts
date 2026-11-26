import qrcode from 'qrcode-generator'

/*
 * The pairing QR code, as plain data: `qrModules` is the code's squares, `qrPath` one SVG path of its dark ones.
 * Pure, so it's tested on its own (qr.test.ts); QrCode.tsx draws it.
 */

/** The code's squares, row by row (`true` dark), error correction level M (about 15% can be damaged). Text too long
 * for the biggest code (about 2300 bytes), which a pairing link never is, gives none. */
export function qrModules(text: string): boolean[][] {
  try {
    const code = qrcode(0, 'M')
    code.addData(text)
    code.make()
    const size = code.getModuleCount()
    return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => code.isDark(row, col)))
  } catch {
    return []
  }
}

/** The dark squares as one path in a square of `size` units (the code and a light border of `quiet` squares on every
 * side, which scanners need). Each run of dark squares in a row is one rectangle. */
export function qrPath(modules: boolean[][], quiet = 4): { size: number; d: string } {
  const size = modules.length + quiet * 2
  const parts: string[] = []
  modules.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      if (!row[x]) {
        x += 1
        continue
      }
      const start = x
      while (x < row.length && row[x]) x += 1
      parts.push(`M${start + quiet} ${y + quiet}h${x - start}v1h${start - x}z`)
    }
  })
  return { size, d: parts.join('') }
}
