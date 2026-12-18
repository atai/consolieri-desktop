import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { SessionInfo } from '@shared/types'

const mockConnect = vi.fn()
const mockShutdown = vi.fn()
const mockResize = vi.fn()
const mockApplyInputs = vi.fn()
const mockRun = vi.fn()
const mockServerDomain = vi.fn()
const mockDesktopSize = vi.fn(() => ({ width: 1024, height: 768 }))

let lastBuilder: {
  username: ReturnType<typeof vi.fn>
  password: ReturnType<typeof vi.fn>
  serverDomain: ReturnType<typeof vi.fn>
  authToken: ReturnType<typeof vi.fn>
  destination: ReturnType<typeof vi.fn>
  proxyAddress: ReturnType<typeof vi.fn>
  desktopSize: ReturnType<typeof vi.fn>
  renderCanvas: ReturnType<typeof vi.fn>
  extension: ReturnType<typeof vi.fn>
  setCursorStyleCallbackContext: ReturnType<typeof vi.fn>
  setCursorStyleCallback: ReturnType<typeof vi.fn>
  connect: typeof mockConnect
} | null = null

const mockGetRdpCredentials = vi.fn()
const mockAppendLog = vi.fn().mockResolvedValue(undefined)

vi.mock('./ironrdpInit', () => ({
  ensureIronRdpReady: vi.fn(async () => {
    const DeviceEvent = {
      keyPressed: vi.fn((scancode: number) => ({ type: 'keyPressed', scancode })),
      keyReleased: vi.fn((scancode: number) => ({ type: 'keyReleased', scancode })),
      mouseMove: vi.fn(),
      mouseButtonPressed: vi.fn(),
      mouseButtonReleased: vi.fn(),
      wheelRotations: vi.fn()
    }
    const InputTransaction = vi.fn().mockImplementation(function (this: {
      addEvent: ReturnType<typeof vi.fn>
    }) {
      this.addEvent = vi.fn()
      return this
    })
    const RotationUnit = { Line: 1, Pixel: 0, Page: 2 }

    function SessionBuilder(): {
      username: ReturnType<typeof vi.fn>
      password: ReturnType<typeof vi.fn>
      serverDomain: ReturnType<typeof vi.fn>
      authToken: ReturnType<typeof vi.fn>
      destination: ReturnType<typeof vi.fn>
      proxyAddress: ReturnType<typeof vi.fn>
      desktopSize: ReturnType<typeof vi.fn>
      renderCanvas: ReturnType<typeof vi.fn>
      extension: ReturnType<typeof vi.fn>
      setCursorStyleCallbackContext: ReturnType<typeof vi.fn>
      setCursorStyleCallback: ReturnType<typeof vi.fn>
      connect: typeof mockConnect
    } {
      const builder = {
        username: vi.fn().mockReturnThis(),
        password: vi.fn().mockReturnThis(),
        serverDomain: mockServerDomain.mockReturnThis(),
        authToken: vi.fn().mockReturnThis(),
        destination: vi.fn().mockReturnThis(),
        proxyAddress: vi.fn().mockReturnThis(),
        desktopSize: vi.fn().mockReturnThis(),
        renderCanvas: vi.fn().mockReturnThis(),
        extension: vi.fn().mockReturnThis(),
        setCursorStyleCallbackContext: vi.fn().mockReturnThis(),
        setCursorStyleCallback: vi.fn().mockReturnThis(),
        connect: mockConnect
      }
      lastBuilder = builder
      return builder
    }

    return {
      SessionBuilder,
      DesktopSize: class {
        width: number
        height: number
        constructor(width: number, height: number) {
          this.width = width
          this.height = height
        }
      },
      Extension: class {
        constructor(
          public name: string,
          public value: boolean
        ) {}
      },
      DeviceEvent,
      InputTransaction,
      RotationUnit
    }
  }),
  formatIronError: vi.fn((err: unknown) => (err instanceof Error ? err.message : String(err)))
}))

vi.mock('./rdpErrors', () => ({
  logRdpError: vi.fn()
}))

import { RdpPane } from './RdpPane'

function makeSession(overrides: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id: 'rdp-sess-1',
    protocol: 'rdp',
    title: 'rdp-host',
    status: 'connected',
    hostId: 'h1',
    profileId: 'prof-rdp',
    proxyUrl: 'ws://127.0.0.1:3390',
    rdpDestination: '192.168.50.208:3389',
    ...overrides
  }
}

function makeActiveSession(): {
  desktopSize: typeof mockDesktopSize
  resize: typeof mockResize
  shutdown: typeof mockShutdown
  applyInputs: typeof mockApplyInputs
  run: typeof mockRun
} {
  return {
    desktopSize: mockDesktopSize,
    resize: mockResize,
    shutdown: mockShutdown,
    applyInputs: mockApplyInputs,
    run: mockRun
  }
}

describe('RdpPane', () => {
  let resizeCallbacks: Array<() => void>

  beforeEach(() => {
    lastBuilder = null
    mockConnect.mockReset()
    mockShutdown.mockReset()
    mockResize.mockReset()
    mockApplyInputs.mockReset()
    mockRun.mockReset()
    mockServerDomain.mockReset()
    mockDesktopSize.mockReset()
    mockDesktopSize.mockReturnValue({ width: 1024, height: 768 })
    mockGetRdpCredentials.mockReset()
    mockGetRdpCredentials.mockResolvedValue({ username: 'admin', password: 'secret' })
    mockAppendLog.mockClear()
    resizeCallbacks = []

    mockRun.mockReturnValue(new Promise(() => undefined))
    mockConnect.mockImplementation(async () => makeActiveSession())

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

    Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        width: 800,
        height: 600,
        top: 0,
        left: 0,
        bottom: 600,
        right: 800,
        x: 0,
        y: 0,
        toJSON: () => ({})
      })
    })

    Object.defineProperty(window, 'consoleri', {
      configurable: true,
      writable: true,
      value: {
        sessions: {
          getRdpCredentials: mockGetRdpCredentials,
          appendLog: mockAppendLog
        }
      }
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('shows Connecting, then Connected after connect resolves', async () => {
    let resolveConnect!: (session: ReturnType<typeof makeActiveSession>) => void
    mockConnect.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveConnect = resolve
        })
    )

    render(<RdpPane session={makeSession()} />)

    await waitFor(() => expect(screen.getByText(/Connecting/)).toBeTruthy())

    await act(async () => {
      resolveConnect(makeActiveSession())
    })

    await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy())
    expect(screen.getByText(/1024×768/)).toBeTruthy()
  })

  it('shows Error with Reconnect when connect fails', async () => {
    mockConnect.mockRejectedValue(new Error('handshake failed'))

    render(<RdpPane session={makeSession()} />)

    await waitFor(() => expect(screen.getByText(/RDP — Error/)).toBeTruthy())
    await waitFor(() => expect(screen.getByText(/handshake failed/)).toBeTruthy())
    expect(screen.getAllByRole('button', { name: 'Reconnect' }).length).toBeGreaterThan(0)
  })

  it('Reconnect creates a new IronRDP connection to the same proxyUrl', async () => {
    render(<RdpPane session={makeSession({ proxyUrl: 'ws://127.0.0.1:4401' })} />)
    await waitFor(() => expect(mockConnect).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy())

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    })

    await waitFor(() => expect(screen.getAllByText(/Disconnected/).length).toBeGreaterThan(0))

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Reconnect' })[0]!)
    })

    await waitFor(() => expect(mockConnect).toHaveBeenCalledTimes(2))
    expect(lastBuilder?.proxyAddress).toHaveBeenCalledWith('ws://127.0.0.1:4401')
  })

  it('toolbar Ctrl+Alt+Del sends the key sequence through the active session', async () => {
    render(<RdpPane session={makeSession()} />)
    await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: 'Ctrl+Alt+Del' }))
    expect(mockApplyInputs).toHaveBeenCalled()
  })

  it('Disconnect shuts down the session and shows Disconnected; Reconnect connects again', async () => {
    render(<RdpPane session={makeSession({ proxyUrl: 'ws://127.0.0.1:3399' })} />)
    await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    expect(mockShutdown).toHaveBeenCalled()
    expect(screen.getAllByText(/Disconnected/).length).toBeGreaterThan(0)

    const before = mockConnect.mock.calls.length
    fireEvent.click(screen.getAllByRole('button', { name: 'Reconnect' })[0]!)
    await waitFor(() => expect(mockConnect.mock.calls.length).toBe(before + 1))
    expect(lastBuilder?.proxyAddress).toHaveBeenCalledWith('ws://127.0.0.1:3399')
  })

  it('ResizeObserver fits the canvas and calls IronRDP session.resize', async () => {
    render(<RdpPane session={makeSession()} />)
    await waitFor(() => expect(screen.getByText(/Connected/)).toBeTruthy())
    expect(resizeCallbacks.length).toBeGreaterThan(0)

    const canvas = document.querySelector('canvas') as HTMLCanvasElement
    expect(canvas).toBeTruthy()

    await act(async () => {
      resizeCallbacks[0]!()
    })

    expect(mockResize).toHaveBeenCalled()
    expect(canvas.style.width).toMatch(/px$/)
    expect(canvas.style.height).toMatch(/px$/)
  })

  it('passes domain to IronRDP when credentials include domain', async () => {
    mockGetRdpCredentials.mockResolvedValue({
      username: 'admin',
      password: 'secret',
      domain: 'CORP'
    })

    render(<RdpPane session={makeSession()} />)
    await waitFor(() => expect(mockConnect).toHaveBeenCalled())
    expect(mockServerDomain).toHaveBeenCalledWith('CORP')
  })

  it('connects without domain when credentials omit it', async () => {
    mockGetRdpCredentials.mockResolvedValue({ username: 'admin', password: 'secret' })

    render(<RdpPane session={makeSession()} />)
    await waitFor(() => expect(mockConnect).toHaveBeenCalled())
    expect(mockServerDomain).not.toHaveBeenCalled()
  })
})
