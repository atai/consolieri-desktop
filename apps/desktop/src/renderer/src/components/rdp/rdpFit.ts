/**
 * Scales the canvas CSS box to fit inside the pane while preserving the
 * remote desktop aspect ratio (letterboxed; no clipping or scrollbars).
 */
export function fitCanvasToPane(
  canvas: HTMLCanvasElement,
  paneWidth: number,
  paneHeight: number,
  contentWidth: number,
  contentHeight: number
): void {
  if (contentWidth <= 0 || contentHeight <= 0 || paneWidth <= 0 || paneHeight <= 0) {
    return
  }
  const scale = Math.min(paneWidth / contentWidth, paneHeight / contentHeight)
  canvas.style.width = `${Math.floor(contentWidth * scale)}px`
  canvas.style.height = `${Math.floor(contentHeight * scale)}px`
}
