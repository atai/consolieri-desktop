import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, cleanup } from '@testing-library/react'

const resizeTerminal = vi.fn()
const setTerminalWebglActive = vi.fn()
const mountTerminal = vi.fn()
const unmountTerminal = vi.fn()
const restoreScrollback = vi.fn()
const attachTerminalInput = vi.fn(() => ({ dispose: vi.fn() }))
const applyTerminalAppearance = vi.fn()
const attachClipboardHandlers = vi.fn(() => ({ dispose: vi.fn() }))

vi.mock('../../terminal/TerminalPool', () => ({
  get mountTerminal() {
    return mountTerminal
  },
  get unmountTerminal() {
    return unmountTerminal
  },
  get restoreScrollback() {
    return restoreScrollback
  },
  get attachTerminalInput() {
    return attachTerminalInput
  },
  get resizeTerminal() {
    return resizeTerminal
  },
  get setTerminalWebglActive() {
    return setTerminalWebglActive
  },
  get applyTerminalAppearance() {
    return applyTerminalAppearance
  }
}))

vi.mock('../../terminal/clipboard', () => ({
  get attachClipboardHandlers() {
    return attachClipboardHandlers
  }
}))

vi.mock('../../stores/uxProfileStore', () => ({
  useUxProfileStore: Object.assign(
    (
      selector: (s: {
        resolveTerminalForHost: () => unknown
        profiles: unknown
        activeId: string
      }) => unknown
    ) =>
      selector({
        resolveTerminalForHost: () => ({ fontSize: 14 }),
        profiles: [],
        activeId: 'default'
      }),
    {
      subscribe: vi.fn(() => vi.fn())
    }
  )
}))

import { TerminalPane } from './TerminalPane'

describe('TerminalPane', () => {
  let observerCallback: ResizeObserverCallback | null = null
  let rafCallbacks: FrameRequestCallback[] = []

  beforeEach(() => {
    observerCallback = null
    rafCallbacks = []
    resizeTerminal.mockClear()
    setTerminalWebglActive.mockClear()
    mountTerminal.mockClear()
    unmountTerminal.mockClear()
    restoreScrollback.mockClear()
    attachTerminalInput.mockClear()
    applyTerminalAppearance.mockClear()
    attachClipboardHandlers.mockClear()

    mountTerminal.mockReturnValue({
      term: { cols: 80, rows: 24 },
      hostEl: document.createElement('div')
    })

    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          observerCallback = cb
        }
        observe(): void {
          /* noop */
        }
        disconnect(): void {
          /* noop */
        }
        unobserve(): void {
          /* noop */
        }
      }
    )

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('forwards ResizeObserver bursts to resizeTerminal (coalescing lives in TerminalService)', () => {
    render(<TerminalPane sessionId="s1" />)
    expect(observerCallback).toBeTruthy()

    for (let i = 0; i < 10; i++) {
      observerCallback?.(
        [{ contentRect: { width: 100 + i, height: 50 } } as ResizeObserverEntry],
        {} as ResizeObserver
      )
    }

    expect(resizeTerminal).toHaveBeenCalledTimes(10)
    expect(resizeTerminal).toHaveBeenCalledWith('s1')
  })

  it('toggles WebGL when active prop changes', () => {
    const { rerender } = render(<TerminalPane sessionId="s1" active />)
    expect(setTerminalWebglActive).toHaveBeenCalledWith('s1', true)

    setTerminalWebglActive.mockClear()
    rerender(<TerminalPane sessionId="s1" active={false} />)
    expect(setTerminalWebglActive).toHaveBeenCalledWith('s1', false)

    setTerminalWebglActive.mockClear()
    rerender(<TerminalPane sessionId="s1" active />)
    expect(setTerminalWebglActive).toHaveBeenCalledWith('s1', true)
  })
})
