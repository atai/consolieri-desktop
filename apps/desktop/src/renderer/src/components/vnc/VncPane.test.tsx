import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { SessionInfo } from '@shared/types'

type Listener = (event?: Event) => void

class MockRFB {
  static instances: MockRFB[] = []
  static lastOptions: { credentials?: { password?: string } } | undefined

  scaleViewport = false
  background = ''
  target: HTMLElement
  url: string
  options: { credentials?: { password?: string } } | undefined
  private listeners = new Map<string, Listener[]>()

  constructor(target: HTMLElement, url: string, options?: { credentials?: { password?: string } }) {
    this.target = target
    this.url = url
    this.options = options
    MockRFB.lastOptions = options
    MockRFB.instances.push(this)
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  removeEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? []
    this.listeners.set(
      type,
      list.filter((l) => l !== listener)
    )
  }

  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(new Event(type))
    }
  }

  disconnect = vi.fn()
  sendCredentials = vi.fn()
  sendCtrlAltDel = vi.fn()
}

const mockGetVncPassword = vi.fn<(profileId: string) => Promise<string | null>>()

vi.mock('@novnc/novnc', () => ({
  default: MockRFB
}))

import { VncPane } from './VncPane'

function makeSession(overrides: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id: 'vnc-sess-1',
    protocol: 'vnc',
    title: 'vnc-host',
    status: 'connected',
    hostId: 'h1',
    profileId: 'prof-vnc',
    proxyUrl: 'ws://127.0.0.1:5999',
    ...overrides
  }
}

describe('VncPane', () => {
  let resizeCallbacks: Array<() => void>

  beforeEach(() => {
    MockRFB.instances = []
    MockRFB.lastOptions = undefined
    mockGetVncPassword.mockReset()
    mockGetVncPassword.mockResolvedValue(null)
    resizeCallbacks = []

    class FakeResizeObserver {
      callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
        resizeCallbacks.push(() => {
          this.callback([], this)
        })
      }
      observe(): void {
        /* noop */
      }
      unobserve(): void {
        /* noop */
      }
      disconnect(): void {
        /* noop */
      }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)

    Object.defineProperty(window, 'consoleri', {
      configurable: true,
      writable: true,
      value: {
        sessions: {
          getVncPassword: mockGetVncPassword
        }
      }
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('shows Connecting then Connected after connect, and Disconnected with Reconnect after disconnect', async () => {
    render(<VncPane session={makeSession()} />)

    expect(screen.getByText(/Connecting/)).toBeTruthy()

    await waitFor(() => expect(MockRFB.instances.length).toBe(1))
    const rfb = MockRFB.instances[0]!
    expect(rfb.scaleViewport).toBe(true)

    await act(async () => {
      rfb.emit('connect')
    })
    expect(screen.getByText(/Connected/)).toBeTruthy()

    await act(async () => {
      rfb.emit('disconnect')
    })
    expect(screen.getAllByText(/Disconnected/).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: 'Reconnect' }).length).toBeGreaterThan(0)
  })

  it('shows authentication error with Reconnect after securityfailure', async () => {
    render(<VncPane session={makeSession()} />)
    await waitFor(() => expect(MockRFB.instances.length).toBe(1))

    await act(async () => {
      MockRFB.instances[0]!.emit('securityfailure')
    })

    expect(screen.getByText('Authentication error')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Reconnect' }).length).toBeGreaterThan(0)
  })

  it('Reconnect creates a new RFB for the same proxyUrl', async () => {
    const session = makeSession({ proxyUrl: 'ws://127.0.0.1:6001' })
    render(<VncPane session={session} />)
    await waitFor(() => expect(MockRFB.instances.length).toBe(1))

    await act(async () => {
      MockRFB.instances[0]!.emit('disconnect')
    })

    const reconnectButtons = screen.getAllByRole('button', { name: 'Reconnect' })
    await act(async () => {
      fireEvent.click(reconnectButtons[0]!)
    })

    await waitFor(() => expect(MockRFB.instances.length).toBe(2))
    expect(MockRFB.instances[1]!.url).toBe('ws://127.0.0.1:6001')
    expect(MockRFB.instances[0]!.disconnect).toHaveBeenCalled()
  })

  it('awaits getVncPassword before constructing RFB and passes credentials', async () => {
    let resolvePassword!: (value: string | null) => void
    mockGetVncPassword.mockReturnValue(
      new Promise((resolve) => {
        resolvePassword = resolve
      })
    )

    render(<VncPane session={makeSession({ profileId: 'prof-vnc' })} />)
    expect(mockGetVncPassword).toHaveBeenCalledWith('prof-vnc')
    expect(MockRFB.instances.length).toBe(0)

    await act(async () => {
      resolvePassword('secret-pw')
    })

    await waitFor(() => expect(MockRFB.instances.length).toBe(1))
    expect(MockRFB.lastOptions?.credentials?.password).toBe('secret-pw')
  })

  it('shows password field on credentialsrequired and submit calls sendCredentials', async () => {
    render(<VncPane session={makeSession()} />)
    await waitFor(() => expect(MockRFB.instances.length).toBe(1))
    const rfb = MockRFB.instances[0]!

    await act(async () => {
      rfb.emit('credentialsrequired')
    })

    const input = screen.getByTestId('vnc-password-input') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'typed-pass' } })
    fireEvent.submit(input.closest('form')!)

    expect(rfb.sendCredentials).toHaveBeenCalledWith({ password: 'typed-pass' })
  })

  it('enables scaleViewport and ResizeObserver keeps the canvas fitted', async () => {
    render(<VncPane session={makeSession()} />)
    await waitFor(() => expect(MockRFB.instances.length).toBe(1))
    const rfb = MockRFB.instances[0]!
    expect(rfb.scaleViewport).toBe(true)

    rfb.scaleViewport = false
    expect(resizeCallbacks.length).toBeGreaterThan(0)
    await act(async () => {
      resizeCallbacks[0]!()
    })
    expect(rfb.scaleViewport).toBe(true)
  })

  it('toolbar Ctrl+Alt+Del, Disconnect and Reconnect act on the RFB', async () => {
    render(<VncPane session={makeSession()} />)
    await waitFor(() => expect(MockRFB.instances.length).toBe(1))
    const rfb = MockRFB.instances[0]!

    await act(async () => {
      rfb.emit('connect')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Ctrl+Alt+Del' }))
    expect(rfb.sendCtrlAltDel).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(rfb.disconnect).toHaveBeenCalled()
    expect(screen.getAllByText(/Disconnected/).length).toBeGreaterThan(0)

    const before = MockRFB.instances.length
    fireEvent.click(screen.getAllByRole('button', { name: 'Reconnect' })[0]!)
    await waitFor(() => expect(MockRFB.instances.length).toBe(before + 1))
    expect(MockRFB.instances.at(-1)!.url).toBe('ws://127.0.0.1:5999')
  })

  it('unmounting disconnects the RFB client', async () => {
    const { unmount } = render(<VncPane session={makeSession()} />)
    await waitFor(() => expect(MockRFB.instances.length).toBe(1))
    const rfb = MockRFB.instances[0]!
    unmount()
    expect(rfb.disconnect).toHaveBeenCalled()
  })
})
