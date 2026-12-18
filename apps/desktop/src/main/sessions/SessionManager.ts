import { nanoid } from 'nanoid'
import type { BrowserWindow } from 'electron'
import { isTerminalProtocol } from '@consoleri/core'
import type {
  LogEntry,
  OpenSessionRequest,
  Protocol,
  SessionInfo,
  SessionStatus
} from '../../shared/types'
import { IPC_CHANNELS } from '../../shared/types'
import type { HostRepository } from '../hosts/HostRepository'
import type { ProfileRepository } from '../hosts/ProfileRepository'
import type { CredentialResolver } from '../services/CredentialResolver'
import type { ConnectionLog } from './ConnectionLog'
import type { SessionFactory } from './SessionFactory'
import type { ITransport } from './Transport'
import { PtySession } from './PtySession'
import { RdpProxy } from './rdp/RdpProxy'
import { VncProxy } from './VncProxy'
import { getProcessCwd } from './processCwd'
import { formatSessionWindowTitle } from '../windowTitles'
import {
  getRegisteredSessionWindow,
  getSessionIdsForWindow,
  unregisterSessionWindow
} from '../windows/SessionWindowRegistry'

interface ManagedSession {
  info: SessionInfo
  transport: ITransport | null
  rdpProxy?: RdpProxy
  vncProxy?: VncProxy
  reconnectMeta?: OpenSessionRequest & { cols: number; rows: number }
  connecting?: boolean
}

interface TransportResult {
  transport: ITransport
  rdpProxy?: RdpProxy
  vncProxy?: VncProxy
  protocol: Protocol
  title: string
  proxyUrl?: string
  rdpDestination?: string
}

/** Max wait before flushing batched session:data (≈ one animation frame). */
export const SESSION_DATA_BATCH_MS = 16

interface DataBatch {
  chunks: string[]
  timer: ReturnType<typeof setTimeout> | null
}

export class SessionManager {
  private sessions = new Map<string, ManagedSession>()
  private window: BrowserWindow | null = null
  private logWindow: BrowserWindow | null = null
  private dataBatches = new Map<string, DataBatch>()

  constructor(
    private readonly _hostRepository: HostRepository,
    private readonly _profileRepository: ProfileRepository,
    private readonly _credentialResolver: CredentialResolver,
    private readonly _connectionLog: ConnectionLog,
    private readonly _sessionFactory: SessionFactory
  ) {}

  setWindow(win: BrowserWindow): void {
    this.window = win
  }

  list(): SessionInfo[] {
    return Array.from(this.sessions.values()).map((s) => s.info)
  }

  getConnectRequest(sessionId: string): OpenSessionRequest | null {
    const existing = this.sessions.get(sessionId)
    if (!existing?.reconnectMeta) return null
    const { cols, rows, ...request } = existing.reconnectMeta
    return request
  }

  /**
   * Deliver IPC to windows that use the channel.
   * session:data / session:exit / session:status skip the connection log window
   * (it listens only to session:log). Deduplicate by webContents so a window
   * never receives the same payload twice.
   */
  private send(channel: string, payload: unknown): void {
    const targets = new Set<Electron.WebContents>()

    const isSessionTraffic =
      channel === IPC_CHANNELS.sessionData ||
      channel === IPC_CHANNELS.sessionExit ||
      channel === IPC_CHANNELS.sessionStatus

    if (this.window && !this.window.isDestroyed()) {
      targets.add(this.window.webContents)
    }

    if (this.logWindow && !this.logWindow.isDestroyed() && !isSessionTraffic) {
      targets.add(this.logWindow.webContents)
    }

    const sessionId = this.extractSessionId(channel, payload)
    if (sessionId) {
      const sessionWin = getRegisteredSessionWindow(sessionId)
      if (sessionWin && !sessionWin.isDestroyed()) {
        targets.add(sessionWin.webContents)
      }
    }

    for (const wc of targets) {
      wc.send(channel, payload)
    }
  }

  private enqueueSessionData(id: string, data: string): void {
    let batch = this.dataBatches.get(id)
    if (!batch) {
      batch = { chunks: [], timer: null }
      this.dataBatches.set(id, batch)
    }
    batch.chunks.push(data)
    if (batch.timer == null) {
      batch.timer = setTimeout(() => {
        this.flushSessionData(id)
      }, SESSION_DATA_BATCH_MS)
    }
  }

  private flushSessionData(id: string): void {
    const batch = this.dataBatches.get(id)
    if (!batch) return
    if (batch.timer != null) {
      clearTimeout(batch.timer)
      batch.timer = null
    }
    if (batch.chunks.length === 0) return
    const data = batch.chunks.join('')
    batch.chunks = []
    this.send(IPC_CHANNELS.sessionData, { id, data })
  }

  private clearSessionDataBatch(id: string): void {
    const batch = this.dataBatches.get(id)
    if (!batch) return
    if (batch.timer != null) {
      clearTimeout(batch.timer)
    }
    this.dataBatches.delete(id)
  }

  private extractSessionId(channel: string, payload: unknown): string | null {
    if (typeof payload !== 'object' || payload === null) return null
    const record = payload as Record<string, unknown>
    if (channel === IPC_CHANNELS.sessionLog) {
      return typeof record.sessionId === 'string' ? record.sessionId : null
    }
    if (
      channel === IPC_CHANNELS.sessionData ||
      channel === IPC_CHANNELS.sessionStatus ||
      channel === IPC_CHANNELS.sessionExit
    ) {
      return typeof record.id === 'string' ? record.id : null
    }
    return null
  }

  private updateSessionWindowTitle(sessionId: string): void {
    const win = getRegisteredSessionWindow(sessionId)
    const session = this.sessions.get(sessionId)
    if (win && session) {
      win.setTitle(formatSessionWindowTitle(session.info))
    }
  }

  private appendLog(
    sessionId: string,
    level: 'debug' | 'info' | 'warn' | 'error',
    message: string
  ): void {
    const entry = this._connectionLog.append(sessionId, level, message)
    if (entry) this.send(IPC_CHANNELS.sessionLog, entry)
  }

  private updateStatus(id: string, status: SessionStatus, error?: string): void {
    const session = this.sessions.get(id)
    if (!session) return
    // Flush pending output before status transitions that end the stream.
    if (status === 'disconnected' || status === 'error' || status === 'connecting') {
      this.flushSessionData(id)
    }
    session.info.status = status
    if (error) session.info.error = error
    else delete session.info.error
    session.connecting = status === 'connecting'
    // Include resolved transport fields so the renderer can switch from the
    // sessions.open placeholder (local_pty) to RdpPane / VncPane (GitHub #14).
    this.send(IPC_CHANNELS.sessionStatus, {
      id,
      status,
      error,
      protocol: session.info.protocol,
      proxyUrl: session.info.proxyUrl,
      rdpDestination: session.info.rdpDestination
    })
  }

  private attachTransport(id: string, transport: ITransport): void {
    transport.on('data', (data: string) => {
      this.enqueueSessionData(id, data)
    })
    transport.on('exit', (code: number) => {
      this.flushSessionData(id)
      this.updateStatus(id, 'disconnected')
      this.appendLog(id, 'info', `Session exited (code ${code})`)
      this.send(IPC_CHANNELS.sessionExit, { id, code })
    })
    transport.on('error', (err: Error) => {
      this.flushSessionData(id)
      this.appendLog(id, 'error', err.message)
      this.updateStatus(id, 'error', err.message)
    })
  }

  private applyTransportResult(
    managed: ManagedSession,
    sessionId: string,
    result: TransportResult
  ): void {
    managed.transport = result.transport
    managed.rdpProxy = result.rdpProxy
    managed.vncProxy = result.vncProxy
    managed.info.protocol = result.protocol
    managed.info.title = result.title
    managed.info.proxyUrl = result.proxyUrl
    managed.info.rdpDestination = result.rdpDestination
    managed.info.status = 'connected'
    managed.connecting = false

    if (isTerminalProtocol(result.protocol)) {
      this.attachTransport(sessionId, result.transport)
    }
    this.updateStatus(sessionId, 'connected')
    this.updateSessionWindowTitle(sessionId)

    const command = managed.reconnectMeta?.command?.trim()
    if (command && isTerminalProtocol(result.protocol)) {
      // Defer slightly so the shell prompt is ready before the one-shot command.
      setTimeout(() => {
        if (!this.sessions.has(sessionId)) return
        const line = command.endsWith('\n') ? command : `${command}\n`
        this.write(sessionId, line)
      }, 250)
    }
  }

  open(request: OpenSessionRequest, cols = 80, rows = 24): SessionInfo {
    const id = nanoid()
    const info: SessionInfo = {
      id,
      protocol: request.protocol ?? 'local_pty',
      title: request.title ?? 'Terminal',
      status: 'connecting',
      hostId: request.hostId ?? null,
      profileId: request.profileId ?? null
    }

    this.sessions.set(id, {
      info,
      transport: null,
      reconnectMeta: { ...request, cols, rows },
      connecting: true
    })

    if (request.hostId) {
      const host = this._hostRepository.getHost(request.hostId)
      if (host) this._connectionLog.setSessionVerbosity(id, host.logVerbosity)
    } else {
      this._connectionLog.setSessionVerbosity(id, 'info')
    }

    this.appendLog(id, 'info', 'Session requested')
    void this.connectInBackground(id, request, cols, rows)
    return info
  }

  private async connectInBackground(
    id: string,
    request: OpenSessionRequest,
    cols: number,
    rows: number
  ): Promise<void> {
    const managed = this.sessions.get(id)
    if (!managed) return

    try {
      const result = await this._sessionFactory.createTransport(id, request, cols, rows)
      if (!this.sessions.has(id)) return
      this.appendLog(id, 'info', 'Session connected')
      this.applyTransportResult(managed, id, result)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.appendLog(id, 'error', message)
      this.updateStatus(id, 'error', message)
    }
  }

  async reconnect(sessionId: string): Promise<SessionInfo | null> {
    const existing = this.sessions.get(sessionId)
    if (!existing?.reconnectMeta) return null

    const { cols, rows, ...request } = existing.reconnectMeta
    this.flushSessionData(sessionId)
    existing.transport?.disconnect()
    existing.rdpProxy?.stop()
    existing.vncProxy?.stop()
    existing.transport = null
    existing.rdpProxy = undefined
    existing.vncProxy = undefined
    this.clearSessionDataBatch(sessionId)

    this._connectionLog.clear(sessionId)
    if (request.hostId) {
      const host = this._hostRepository.getHost(request.hostId)
      if (host) this._connectionLog.setSessionVerbosity(sessionId, host.logVerbosity)
    }
    this.updateStatus(sessionId, 'connecting')
    this.appendLog(sessionId, 'info', 'Reconnecting…')

    try {
      const result = await this._sessionFactory.createTransport(sessionId, request, cols, rows)
      this.applyTransportResult(existing, sessionId, result)
      return existing.info
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.appendLog(sessionId, 'error', message)
      this.updateStatus(sessionId, 'error', message)
      return existing.info
    }
  }

  write(sessionId: string, data: string): void {
    this.sessions.get(sessionId)?.transport?.write(data)
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const session = this.sessions.get(sessionId)
    session?.transport?.resize(cols, rows)
    if (session?.reconnectMeta) {
      session.reconnectMeta.cols = cols
      session.reconnectMeta.rows = rows
    }
  }

  async getCwd(sessionId: string): Promise<string | null> {
    const session = this.sessions.get(sessionId)
    const transport = session?.transport
    if (!transport || !(transport instanceof PtySession)) return null
    const pid = transport.pid
    if (pid == null) return null
    return getProcessCwd(pid)
  }

  close(sessionId: string, options?: { closeWindow?: boolean }): void {
    const session = this.sessions.get(sessionId)
    if (!session) return
    this.flushSessionData(sessionId)
    session.transport?.disconnect()
    session.rdpProxy?.stop()
    session.vncProxy?.stop()
    this._connectionLog.removeSession(sessionId)
    this.sessions.delete(sessionId)
    this.clearSessionDataBatch(sessionId)
    this.send(IPC_CHANNELS.sessionExit, { id: sessionId, code: 0 })

    const sessionWin = getRegisteredSessionWindow(sessionId)
    unregisterSessionWindow(sessionId)

    if (!sessionWin) return

    const remainingIds = getSessionIdsForWindow(sessionWin)
    const shouldCloseWindow = options?.closeWindow ?? remainingIds.length === 0
    if (shouldCloseWindow) {
      sessionWin.removeAllListeners('closed')
      sessionWin.close()
    }
  }

  closeSessionsForWindow(win: BrowserWindow): void {
    const sessionIds = [...getSessionIdsForWindow(win)]
    for (const sessionId of sessionIds) {
      this.close(sessionId, { closeWindow: false })
    }
  }

  closeAll(): void {
    for (const id of this.sessions.keys()) {
      this.close(id)
    }
  }

  getLogEntries(sessionId: string): LogEntry[] {
    return this._connectionLog.getEntries(sessionId)
  }

  appendSessionLog(
    sessionId: string,
    level: 'debug' | 'info' | 'warn' | 'error',
    message: string
  ): void {
    this.appendLog(sessionId, level, message)
  }

  appendOperationLog(
    logId: string,
    level: 'debug' | 'info' | 'warn' | 'error',
    message: string,
    meta?: Record<string, unknown>
  ): void {
    const entry = this._connectionLog.append(logId, level, message, meta)
    if (entry) this.send(IPC_CHANNELS.sessionLog, entry)
  }

  setLogWindow(win: BrowserWindow | null): void {
    this.logWindow = win
  }

  async getCredentialsForRdp(
    profileId: string
  ): Promise<{ username: string; password: string; domain?: string } | null> {
    const profile = this._profileRepository.getProfile(profileId)
    if (!profile) return null
    const password = await this._credentialResolver.resolvePassword(profile)
    const rawDomain = profile.extra?.rdpDomain
    const domain =
      typeof rawDomain === 'string' && rawDomain.trim().length > 0 ? rawDomain.trim() : undefined
    return {
      username: profile.username ?? '',
      password: password ?? '',
      ...(domain ? { domain } : {})
    }
  }

  async getCredentialsForVnc(profileId: string): Promise<string | null> {
    const profile = this._profileRepository.getProfile(profileId)
    if (!profile) return null
    return this._credentialResolver.resolvePassword(profile)
  }
}
