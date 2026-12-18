import { describe, expect, it } from 'vitest'
import { fitCanvasToPane } from './rdpFit'

describe('fitCanvasToPane', () => {
  it('scales the canvas CSS box to fit while preserving aspect ratio', () => {
    const canvas = {
      style: { width: '', height: '' }
    } as HTMLCanvasElement

    fitCanvasToPane(canvas, 800, 600, 1600, 900)

    expect(canvas.style.width).toBe('800px')
    expect(canvas.style.height).toBe('450px')
  })

  it('letterboxes when the pane is taller than the content aspect', () => {
    const canvas = {
      style: { width: '', height: '' }
    } as HTMLCanvasElement

    fitCanvasToPane(canvas, 400, 800, 800, 600)

    expect(canvas.style.width).toBe('400px')
    expect(canvas.style.height).toBe('300px')
  })
})
