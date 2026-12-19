/** Reports the pointer from a press on a handle until it is released, wherever it goes meanwhile. */
export function followPointer(
  press: PointerEvent,
  onMove: (event: PointerEvent) => void,
  onEnd: () => void
): void {
  const handle = press.currentTarget as HTMLElement
  press.preventDefault()
  handle.setPointerCapture(press.pointerId)
  const end = (): void => {
    handle.removeEventListener('pointermove', onMove)
    handle.removeEventListener('pointerup', end)
    handle.removeEventListener('pointercancel', end)
    onEnd()
  }
  handle.addEventListener('pointermove', onMove)
  handle.addEventListener('pointerup', end)
  handle.addEventListener('pointercancel', end)
}
