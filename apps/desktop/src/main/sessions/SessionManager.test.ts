import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import type { ITransport } from './Transport'
import type { SessionTransportResult } from './SessionFactory'

// ── Electron stub ─────────────────────────────────────────────────────────────
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/test' }
}))

vi.mock('../logging/OperationLog', () => ({
  beginOperationLog: () => ({
    logId: 'test-log',
    log: vi.fn(),
    fail: (message: string) => {
      throw new Error(message)
    }
  })
}))

// ── Dependency stubs ──────────────────────────────────────────────────────────
const {
  mockCreateTransport,
  mockLogAppend,
  mockLogClear,
  mockLogSetVerbosity,
  mockLogGetEntries,
  mockLogRemoveSession
} = vi.hoisted(() => ({
  mockCreateTransport: vi.fn<() => Promise<SessionTransportResult>>(),
  mockLogAppend: vi.fn(),
  mockLogClear: vi.fn(),
  mockLogSetVerbosity: vi.fn(),
  mockLogGetEntries: vi.fn(() => []),
  mockLogRemoveSession: vi.fn()
}))

vi.mock('./ConnectionLog', () => ({
  connectionLog: {
    append: mockLogAppend,
    clear: mockLogClear,
    setSessionVerbosity: mockLogSetVerbosity,
    getEntries: mockLogGetEntries,
    removeSession: mockLogRemoveSession
  }
}))

vi.mock('../hosts/HostRepository', () => ({
  hostRepository: {
    getHost: vi.fn(() => null),
    getProfile: vi.fn(() => null)
  }
}))

vi.mock('../hosts/ProfileRepository', () => ({
  profileRepository: {
    getProfile: vi.fn(() => null)
  }
}))

vi.mock('../services/CredentialResolver', () => ({
  credentialResolver: { resolvePassword: vi.fn(() => Promise.resolve(null)) }
}))

vi.mock('../preferences/AppPreferencesRepository', () => ({
  appPreferencesRepository: {
    getAppSettings: () => ({ commandHistoryLimit: 500 })
  }
}))

vi.mock('../db/database', () => ({
  getDatabase: vi.fn()
}))

vi.mock('node-pty', () => ({
  spawn: vi.fn()
}))

vi.mock('./PtySession', () => ({
  PtySession: class PtySession {
    protocol = 'local_pty'
    write = vi.fn()
    resize = vi.fn()
    disconnect = vi.fn()
    on = vi.fn()
  }
}))

const { mockGetRegisteredSessionWindow, mockUnregisterSessionWindow, mockGetSessionIdsForWindow } =
  vi.hoisted(() => ({
    mockGetRegisteredSessionWindow: vi.fn(),
    mockUnregisterSessionWindow: vi.fn(),
    mockGetSessionIdsForWindow: vi.fn(() => [] as string[])
  }))

vi.mock('../windows/SessionWindowRegistry', () => ({
  getRegisteredSessionWindow: mockGetRegisteredSessionWindow,
  unregisterSessionWindow: mockUnregisterSessionWindow,
  getSessionIdsForWindow: mockGetSessionIdsForWindow
}))

// ── Helpers ───────────────────────────────────────────────────────────────────
import { SessionManager } from './SessionManager'
import { IPC_CHANNELS } from '../../shared/types'
import { hostRepository } from '../hosts/HostRepository'
import { profileRepository } from '../hosts/ProfileRepository'
import { credentialResolver } from '../services/CredentialResolver'
import { connectionLog } from './ConnectionLog'

const sessionFactory = { createTransport: mockCreateTransport }

function makeFakeTransport(): ITransport {
  const emitter = new EventEmitter() as ITransport
  emitter.write = vi.fn()
  emitter.resize = vi.fn()
  emitter.disconnect = vi.fn()
  ;(emitter as unknown as { protocol: string }).protocol = 'ssh'
  return emitter
}

function makeTransportResult(
  overrides: Partial<SessionTransportResult> = {}
): SessionTransportResult {
  return {
    transport: makeFakeTransport(),
    protocol: 'ssh',
    title: 'web01',
    ...overrides
  }
}

function makeFakeWindow(): {
  isDestroyed: () => boolean
  removeAllListeners: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
  webContents: { send: ReturnType<typeof vi.fn> }
  setTitle: ReturnType<typeof vi.fn>
  _sent: Array<[string, unknown]>
} {
  const sent: Array<[string, unknown]> = []
  return {
    isDestroyed: () => false,
    removeAllListeners: vi.fn(),
    close: vi.fn(),
    webContents: {
      send: vi.fn((channel: string, payload: unknown) => {
        sent.push([channel, payload])
      })
    },
    setTitle: vi.fn(),
    _sent: sent
  }
}

let manager: SessionManager

beforeEach(() => {
  vi.clearAllMocks()
  mockGetRegisteredSessionWindow.mockReturnValue(undefined)
  mockGetSessionIdsForWindow.mockReturnValue([])
  mockLogAppend.mockReturnValue({
    id: 'log-1',
    sessionId: 'sess',
    level: 'info',
    message: '',
    timestamp: ''
  })
  manager = new SessionManager(
    hostRepository as never,
    profileRepository as never,
    credentialResolver as never,
    connectionLog as never,
    sessionFactory as never
  )
})

afterEach(() => {
  manager.closeAll()
})

// ── open → connectInBackground success ───────────────────────────────────────
describe('open → successful connect', () => {
  it('returns a connecting SessionInfo immediately', () => {
    mockCreateTransport.mockResolvedValue(makeTransportResult())
    const info = manager.open({ protocol: 'ssh', title: 'web01' })
    expect(info.status).toBe('connecting')
    expect(info.protocol).toBe('ssh')
    expect(info.title).toBe('web01')
    expect(info.id).toBeTruthy()
  })

  it('transitions status to connected after transport resolves', async () => {
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)

    mockCreateTransport.mockResolvedValue(makeTransportResult({ title: 'db01' }))
    const info = manager.open({ protocol: 'ssh' })

    // Wait for microtasks
    await vi.waitFor(() =>
      expect(win.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.sessionStatus,
        expect.objectContaining({ id: info.id, status: 'connected' })
      )
    )

    const sessions = manager.list()
    expect(sessions.find((s) => s.id === info.id)?.status).toBe('connected')
  })

  it('attaches transport data events for terminal protocols', async () => {
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)

    const transport = makeFakeTransport()
    mockCreateTransport.mockResolvedValue(makeTransportResult({ transport, protocol: 'ssh' }))
    const info = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')

    vi.useFakeTimers()
    transport.emit('data', 'hello')
    expect(win.webContents.send).not.toHaveBeenCalledWith(
      IPC_CHANNELS.sessionData,
      expect.anything()
    )
    await vi.advanceTimersByTimeAsync(16)
    expect(win.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.sessionData,
      expect.objectContaining({ id: info.id, data: 'hello' })
    )
    vi.useRealTimers()
  })

  it('does NOT attach data events for non-terminal (rdp) sessions', async () => {
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)

    const transport = makeFakeTransport()
    ;(transport as unknown as { protocol: string }).protocol = 'rdp'
    mockCreateTransport.mockResolvedValue(
      makeTransportResult({ transport, protocol: 'rdp', proxyUrl: 'ws://localhost:12345' })
    )
    const info = manager.open({ protocol: 'rdp' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')

    const callsBefore = win.webContents.send.mock.calls.length
    transport.emit('data', 'should-not-forward')
    expect(win.webContents.send.mock.calls.length).toBe(callsBefore)
  })
})

// ── open → connectInBackground failure ───────────────────────────────────────
describe('open → connect failure', () => {
  it('transitions status to error when createTransport rejects', async () => {
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)

    mockCreateTransport.mockRejectedValue(new Error('SSH auth failed'))
    const info = manager.open({ protocol: 'ssh' })

    await vi.waitFor(() =>
      expect(win.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.sessionStatus,
        expect.objectContaining({ id: info.id, status: 'error' })
      )
    )
    const session = manager.list().find((s) => s.id === info.id)
    expect(session?.status).toBe('error')
    expect(session?.error).toBe('SSH auth failed')
  })

  it('appends an error log entry on failure', async () => {
    mockCreateTransport.mockRejectedValue(new Error('timeout'))
    const info = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'error')
    expect(mockLogAppend).toHaveBeenCalledWith(info.id, 'error', 'timeout')
  })
})

// ── reconnect ────────────────────────────────────────────────────────────────
describe('reconnect', () => {
  it('returns null for unknown session id', async () => {
    const result = await manager.reconnect('ghost')
    expect(result).toBeNull()
  })

  it('transitions from error back to connected on successful reconnect', async () => {
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)

    mockCreateTransport.mockRejectedValueOnce(new Error('first attempt failed'))
    const info = manager.open({ protocol: 'ssh', title: 'web01' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'error')

    mockCreateTransport.mockResolvedValue(makeTransportResult({ title: 'web01' }))
    const reconnected = await manager.reconnect(info.id)
    expect(reconnected?.status).toBe('connected')
  })

  it('stays in error state when reconnect also fails', async () => {
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)

    mockCreateTransport.mockRejectedValue(new Error('always fails'))
    const info = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'error')

    const reconnected = await manager.reconnect(info.id)
    expect(reconnected?.status).toBe('error')
  })

  it('clears the log before reconnecting', async () => {
    mockCreateTransport.mockRejectedValueOnce(new Error('err'))
    const info = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'error')

    mockCreateTransport.mockResolvedValue(makeTransportResult())
    await manager.reconnect(info.id)
    expect(mockLogClear).toHaveBeenCalledWith(info.id)
  })
})

// ── close ─────────────────────────────────────────────────────────────────────
describe('close', () => {
  it('removes session from list', async () => {
    mockCreateTransport.mockResolvedValue(makeTransportResult())
    const info = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')
    manager.close(info.id)
    expect(manager.list().find((s) => s.id === info.id)).toBeUndefined()
  })

  it('disconnects transport on close', async () => {
    const transport = makeFakeTransport()
    mockCreateTransport.mockResolvedValue(makeTransportResult({ transport }))
    const info = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')
    manager.close(info.id)
    expect(transport.disconnect).toHaveBeenCalled()
  })

  it('does not close the session window while other panes remain', async () => {
    const sessionWin = {
      isDestroyed: () => false,
      removeAllListeners: vi.fn(),
      close: vi.fn(),
      webContents: { send: vi.fn() }
    }
    mockCreateTransport.mockResolvedValue(makeTransportResult())
    const first = manager.open({ protocol: 'ssh' })
    const second = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().length === 2)

    mockGetRegisteredSessionWindow.mockImplementation((id: string) =>
      id === first.id || id === second.id ? sessionWin : undefined
    )
    mockGetSessionIdsForWindow.mockReturnValue([second.id])

    manager.close(first.id)

    expect(mockUnregisterSessionWindow).toHaveBeenCalledWith(first.id)
    expect(sessionWin.close).not.toHaveBeenCalled()
  })

  it('forwards status updates to a registered session window', async () => {
    const mainWin = makeFakeWindow()
    const sessionWin = makeFakeWindow()
    manager.setWindow(mainWin as unknown as Electron.BrowserWindow)

    mockGetRegisteredSessionWindow.mockReturnValue(sessionWin as unknown as Electron.BrowserWindow)

    mockCreateTransport.mockResolvedValue(makeTransportResult())
    const info = manager.open({ protocol: 'ssh' })

    await vi.waitFor(() =>
      expect(sessionWin.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.sessionStatus,
        expect.objectContaining({ id: info.id, status: 'connected' })
      )
    )
  })
})

// ── write / resize ────────────────────────────────────────────────────────────
describe('write and resize', () => {
  it('forwards write calls to transport', async () => {
    const transport = makeFakeTransport()
    mockCreateTransport.mockResolvedValue(makeTransportResult({ transport }))
    const info = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')
    manager.write(info.id, 'ls -la\n')
    expect(transport.write).toHaveBeenCalledWith('ls -la\n')
  })

  it('forwards resize calls to transport and updates reconnectMeta', async () => {
    const transport = makeFakeTransport()
    mockCreateTransport.mockResolvedValue(makeTransportResult({ transport }))
    const info = manager.open({ protocol: 'ssh' }, 80, 24)
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')
    manager.resize(info.id, 120, 40)
    expect(transport.resize).toHaveBeenCalledWith(120, 40)
  })
})

// ── VNC proxy lifecycle via SessionManager ────────────────────────────────────
describe('VNC session proxy lifecycle', () => {
  it('stops the VNC proxy when the session is closed', async () => {
    const transport = makeFakeTransport()
    ;(transport as unknown as { protocol: string }).protocol = 'vnc'
    const vncProxy = { stop: vi.fn() }
    mockCreateTransport.mockResolvedValue(
      makeTransportResult({
        transport,
        protocol: 'vnc',
        proxyUrl: 'ws://127.0.0.1:1234',
        vncProxy: vncProxy as never
      })
    )
    const info = manager.open({ protocol: 'vnc', title: 'vnc' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')
    manager.close(info.id)
    expect(vncProxy.stop).toHaveBeenCalled()
  })

  it('stops the VNC proxy when the session is reconnected', async () => {
    const transport = makeFakeTransport()
    ;(transport as unknown as { protocol: string }).protocol = 'vnc'
    const firstProxy = { stop: vi.fn() }
    const secondProxy = { stop: vi.fn() }
    mockCreateTransport
      .mockResolvedValueOnce(
        makeTransportResult({
          transport,
          protocol: 'vnc',
          proxyUrl: 'ws://127.0.0.1:1234',
          vncProxy: firstProxy as never
        })
      )
      .mockResolvedValueOnce(
        makeTransportResult({
          transport: makeFakeTransport(),
          protocol: 'vnc',
          proxyUrl: 'ws://127.0.0.1:1235',
          vncProxy: secondProxy as never
        })
      )

    const info = manager.open({ protocol: 'vnc', title: 'vnc' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')
    await manager.reconnect(info.id)
    expect(firstProxy.stop).toHaveBeenCalled()
  })
})

describe('VNC invalid target surfaced by SessionManager', () => {
  it('ends the session with status error and a message for an invalid VNC target', async () => {
    mockCreateTransport.mockRejectedValue(new Error('VNC host hostname is empty'))
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)
    const info = manager.open({ protocol: 'vnc', hostId: 'h-bad', profileId: 'p-bad' })
    await vi.waitFor(() =>
      expect(win.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.sessionStatus,
        expect.objectContaining({ id: info.id, status: 'error' })
      )
    )
    expect(manager.list().find((s) => s.id === info.id)?.error).toMatch(/hostname is empty/i)
  })

  it('ends the session with status error when VNC port is out of range', async () => {
    mockCreateTransport.mockRejectedValue(new Error('VNC port out of range: 70000'))
    const info = manager.open({ protocol: 'vnc', hostId: 'h-bad', profileId: 'p-bad' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'error')
    expect(manager.list().find((s) => s.id === info.id)?.error).toMatch(/port out of range/i)
  })
})

// ── GitHub #14: host-list open resolves protocol + proxy fields ───────────────
describe('host-list open resolves graphical session fields (GitHub #14)', () => {
  it('lists RDP protocol, proxyUrl and rdpDestination after connect when request.protocol is omitted', async () => {
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)

    mockCreateTransport.mockResolvedValue(
      makeTransportResult({
        protocol: 'rdp',
        title: 'win (rdp)',
        proxyUrl: 'ws://127.0.0.1:3390',
        rdpDestination: '192.168.50.208:3389'
      })
    )

    const info = manager.open({ hostId: 'h-rdp', profileId: 'p-rdp', title: 'win' })
    expect(info.protocol).toBe('local_pty')
    expect(info.proxyUrl).toBeUndefined()

    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')
    const listed = manager.list().find((s) => s.id === info.id)
    expect(listed?.protocol).toBe('rdp')
    expect(listed?.proxyUrl).toBe('ws://127.0.0.1:3390')
    expect(listed?.rdpDestination).toBe('192.168.50.208:3389')

    expect(win.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.sessionStatus,
      expect.objectContaining({
        id: info.id,
        status: 'connected',
        protocol: 'rdp',
        proxyUrl: 'ws://127.0.0.1:3390',
        rdpDestination: '192.168.50.208:3389'
      })
    )
  })

  it('lists VNC protocol and proxyUrl after connect when request.protocol is omitted', async () => {
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)

    mockCreateTransport.mockResolvedValue(
      makeTransportResult({
        protocol: 'vnc',
        title: 'vnc-host (vnc)',
        proxyUrl: 'ws://127.0.0.1:5901'
      })
    )

    const info = manager.open({ hostId: 'h-vnc', profileId: 'p-vnc', title: 'vnc-host' })
    expect(info.protocol).toBe('local_pty')

    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')
    const listed = manager.list().find((s) => s.id === info.id)
    expect(listed?.protocol).toBe('vnc')
    expect(listed?.proxyUrl).toBe('ws://127.0.0.1:5901')

    expect(win.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.sessionStatus,
      expect.objectContaining({
        id: info.id,
        status: 'connected',
        protocol: 'vnc',
        proxyUrl: 'ws://127.0.0.1:5901'
      })
    )
  })
})

// ── PERF-1: batched session:data + log-window targeting ───────────────────────
describe('PERF-1 session data batching and log window targeting', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('batches several chunks within the window into one session:data message', async () => {
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)

    const transport = makeFakeTransport()
    mockCreateTransport.mockResolvedValue(makeTransportResult({ transport, protocol: 'ssh' }))
    const info = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')
    win.webContents.send.mockClear()
    win._sent.length = 0

    vi.useFakeTimers()
    transport.emit('data', 'a')
    transport.emit('data', 'b')
    transport.emit('data', 'c')

    expect(win._sent.filter(([channel]) => channel === IPC_CHANNELS.sessionData)).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(16)

    const dataMessages = win._sent.filter(([channel]) => channel === IPC_CHANNELS.sessionData)
    expect(dataMessages).toHaveLength(1)
    expect(dataMessages[0][1]).toEqual({ id: info.id, data: 'abc' })
  })

  it('flushes pending output before session:exit', async () => {
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)

    const transport = makeFakeTransport()
    mockCreateTransport.mockResolvedValue(makeTransportResult({ transport, protocol: 'ssh' }))
    const info = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')
    win.webContents.send.mockClear()
    win._sent.length = 0

    vi.useFakeTimers()
    transport.emit('data', 'pending')
    transport.emit('exit', 0)

    const channels = win._sent.map(([channel]) => channel)
    const dataIdx = channels.indexOf(IPC_CHANNELS.sessionData)
    const exitIdx = channels.indexOf(IPC_CHANNELS.sessionExit)
    expect(dataIdx).toBeGreaterThanOrEqual(0)
    expect(exitIdx).toBeGreaterThan(dataIdx)
    expect(win._sent[dataIdx][1]).toEqual({ id: info.id, data: 'pending' })
  })

  it('does not mix chunks from two sessions', async () => {
    const win = makeFakeWindow()
    manager.setWindow(win as unknown as Electron.BrowserWindow)

    const transportA = makeFakeTransport()
    const transportB = makeFakeTransport()
    mockCreateTransport
      .mockResolvedValueOnce(makeTransportResult({ transport: transportA, protocol: 'ssh' }))
      .mockResolvedValueOnce(makeTransportResult({ transport: transportB, protocol: 'ssh' }))

    const a = manager.open({ protocol: 'ssh', title: 'a' })
    const b = manager.open({ protocol: 'ssh', title: 'b' })
    await vi.waitFor(() => manager.list().filter((s) => s.status === 'connected').length === 2)
    win._sent.length = 0
    win.webContents.send.mockClear()

    vi.useFakeTimers()
    transportA.emit('data', 'A1')
    transportB.emit('data', 'B1')
    transportA.emit('data', 'A2')
    transportB.emit('data', 'B2')

    await vi.advanceTimersByTimeAsync(16)

    const dataMessages = win._sent.filter(([channel]) => channel === IPC_CHANNELS.sessionData)
    expect(dataMessages).toHaveLength(2)
    const byId = Object.fromEntries(
      dataMessages.map(([, payload]) => {
        const p = payload as { id: string; data: string }
        return [p.id, p.data]
      })
    )
    expect(byId[a.id]).toBe('A1A2')
    expect(byId[b.id]).toBe('B1B2')
  })

  it('does not send session data/exit/status to the log window while session:log still is', async () => {
    const mainWin = makeFakeWindow()
    const logWin = makeFakeWindow()
    manager.setWindow(mainWin as unknown as Electron.BrowserWindow)
    manager.setLogWindow(logWin as unknown as Electron.BrowserWindow)

    const transport = makeFakeTransport()
    mockCreateTransport.mockResolvedValue(makeTransportResult({ transport, protocol: 'ssh' }))
    const info = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')

    logWin._sent.length = 0
    logWin.webContents.send.mockClear()
    mainWin._sent.length = 0
    mainWin.webContents.send.mockClear()

    vi.useFakeTimers()
    transport.emit('data', 'x')
    await vi.advanceTimersByTimeAsync(16)
    transport.emit('exit', 1)

    const logChannels = logWin._sent.map(([channel]) => channel)
    expect(logChannels).not.toContain(IPC_CHANNELS.sessionData)
    expect(logChannels).not.toContain(IPC_CHANNELS.sessionExit)
    expect(logChannels).not.toContain(IPC_CHANNELS.sessionStatus)
    // exit path appends a log entry which must still reach the log window
    expect(logChannels).toContain(IPC_CHANNELS.sessionLog)

    expect(mainWin._sent.some(([channel]) => channel === IPC_CHANNELS.sessionData)).toBe(true)
  })

  it('delivers session data to a registered session window once (no duplicate)', async () => {
    const mainWin = makeFakeWindow()
    const sessionWin = makeFakeWindow()
    manager.setWindow(mainWin as unknown as Electron.BrowserWindow)
    mockGetRegisteredSessionWindow.mockReturnValue(sessionWin as unknown as Electron.BrowserWindow)

    const transport = makeFakeTransport()
    mockCreateTransport.mockResolvedValue(makeTransportResult({ transport, protocol: 'ssh' }))
    const info = manager.open({ protocol: 'ssh' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')

    mainWin._sent.length = 0
    sessionWin._sent.length = 0
    mainWin.webContents.send.mockClear()
    sessionWin.webContents.send.mockClear()

    vi.useFakeTimers()
    transport.emit('data', 'pane')
    await vi.advanceTimersByTimeAsync(16)

    expect(sessionWin.webContents.send).toHaveBeenCalledTimes(1)
    expect(sessionWin.webContents.send).toHaveBeenCalledWith(
      IPC_CHANNELS.sessionData,
      expect.objectContaining({ id: info.id, data: 'pane' })
    )
    expect(mainWin.webContents.send).toHaveBeenCalledTimes(1)
  })
})

// ── RDP credentials (domain + password safety) ────────────────────────────────
describe('getCredentialsForRdp', () => {
  it('returns extra.rdpDomain when set', async () => {
    vi.mocked(profileRepository.getProfile).mockReturnValue({
      id: 'p-rdp',
      name: 'RDP',
      protocol: 'rdp',
      shell: null,
      username: 'admin',
      authMethod: 'password',
      credentialRef: 'profile:p-rdp:password',
      jumpHostId: null,
      extra: { rdpPort: 3389, rdpDomain: 'CORP' }
    } as never)
    vi.mocked(credentialResolver.resolvePassword).mockResolvedValue('s3cret-pw')

    const creds = await manager.getCredentialsForRdp('p-rdp')
    expect(creds).toEqual({ username: 'admin', password: 's3cret-pw', domain: 'CORP' })
  })

  it('omits domain when extra.rdpDomain is absent', async () => {
    vi.mocked(profileRepository.getProfile).mockReturnValue({
      id: 'p-rdp',
      name: 'RDP',
      protocol: 'rdp',
      shell: null,
      username: 'admin',
      authMethod: 'password',
      credentialRef: 'profile:p-rdp:password',
      jumpHostId: null,
      extra: { rdpPort: 3389 }
    } as never)
    vi.mocked(credentialResolver.resolvePassword).mockResolvedValue('s3cret-pw')

    const creds = await manager.getCredentialsForRdp('p-rdp')
    expect(creds).toEqual({ username: 'admin', password: 's3cret-pw' })
    expect(creds).not.toHaveProperty('domain')
  })

  it('RDP connection log entries do not contain the stored password', async () => {
    const secret = 'super-secret-rdp-password'
    vi.mocked(credentialResolver.resolvePassword).mockResolvedValue(secret)
    vi.mocked(profileRepository.getProfile).mockReturnValue({
      id: 'p-rdp',
      name: 'RDP',
      protocol: 'rdp',
      shell: null,
      username: 'admin',
      authMethod: 'password',
      credentialRef: 'profile:p-rdp:password',
      jumpHostId: null,
      extra: { rdpPort: 3389 }
    } as never)

    mockCreateTransport.mockResolvedValue(
      makeTransportResult({
        protocol: 'rdp',
        proxyUrl: 'ws://127.0.0.1:3390',
        rdpDestination: 'host:3389'
      })
    )

    const info = manager.open({ hostId: 'h-rdp', profileId: 'p-rdp', protocol: 'rdp' })
    await vi.waitFor(() => manager.list().find((s) => s.id === info.id)?.status === 'connected')
    await manager.getCredentialsForRdp('p-rdp')

    const messages = mockLogAppend.mock.calls.map((call) => String(call[2] ?? ''))
    expect(messages.some((m) => m.includes(secret))).toBe(false)
    const session = manager.list().find((s) => s.id === info.id)
    expect(JSON.stringify(session)).not.toContain(secret)
  })
})
