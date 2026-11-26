/**
 * Copies `text`, on a click: the Clipboard API where the page may use it (the app's own origin is a secure
 * context), else a hidden text box copied the old way. `false` if neither worked.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return copyTheOldWay(text)
  }
}

function copyTheOldWay(text: string): boolean {
  const box = document.createElement('textarea')
  box.value = text
  box.setAttribute('readonly', '')
  box.style.position = 'fixed'
  box.style.opacity = '0'
  box.style.pointerEvents = 'none'
  document.body.append(box)
  box.select()
  try {
    // Deprecated, but the one way left when the Clipboard API refuses.
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    box.remove()
  }
}
