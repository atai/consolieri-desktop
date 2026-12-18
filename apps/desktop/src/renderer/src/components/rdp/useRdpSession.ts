import { useEffect, useRef, useState } from 'react'
import { normalizeDesktopSize } from '@consoleri/core'
import type { SessionInfo } from '@shared/types'
import type { IronRdpSession } from 'ironrdp-wasm'
import { ensureIronRdpReady, formatIronError } from './ironrdpInit'
import { fitCanvasToPane } from './rdpFit'
import { logRdpError } from './rdpErrors'
import { attachInputHandlers, sendCtrlAltDel } from './rdpInputHandlers'
import type { RdpCredentials } from './useRdpCredentials'
import { reportBestEffortFailure } from '../../../../shared/bestEffort'

export type RdpConnectionStatus = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'error'

export interface UseRdpSessionOptions {
  session: SessionInfo
  credentials: RdpCredentials | null
  /** React state value — changing it re-triggers the connection effect. */
  canvasElement: HTMLCanvasElement | null
  /** Stable ref for the same canvas (avoids stale closures in async callbacks). */
  canvasRef: React.RefObject<HTMLCanvasElement | null>
  containerRef: React.RefObject<HTMLDivElement | null>
  /** Bumped by Reconnect to force a new IronRDP connection. */
  reconnectToken: number
  /** When false, the hook stays disconnected and does not connect. */
  enabled: boolean
}

export interface UseRdpSessionResult {
  status: RdpConnectionStatus
  error: string | null
  desktopSize: { width: number; height: number } | null
  shutdown: () => void
  sendCtrlAltDelKeys: () => void
}

/**
 * Manages the IronRDP WASM session lifecycle: connect, resize, input
 * attachment, and cleanup. Separated from credential fetching so each hook
 * has a single responsibility.
 */
export function useRdpSession({
  session,
  credentials,
  canvasElement,
  canvasRef,
  containerRef,
  reconnectToken,
  enabled
}: UseRdpSessionOptions): UseRdpSessionResult {
  const [status, setStatus] = useState<RdpConnectionStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [desktopSize, setDesktopSize] = useState<{ width: number; height: number } | null>(null)

  const sessionRef = useRef<IronRdpSession | null>(null)
  const inputApiRef = useRef<{
    DeviceEvent: typeof import('ironrdp-wasm').DeviceEvent
    InputTransaction: typeof import('ironrdp-wasm').InputTransaction
  } | null>(null)
  const inputCleanupRef = useRef<(() => void) | null>(null)
  const resizeObserverRef = useRef<ResizeObserver | null>(null)

  const cleanupSession = (): void => {
    inputCleanupRef.current?.()
    inputCleanupRef.current = null
    resizeObserverRef.current?.disconnect()
    resizeObserverRef.current = null

    const active = sessionRef.current
    sessionRef.current = null
    if (active) {
      try {
        active.shutdown()
      } catch (err) {
        reportBestEffortFailure('rdp session shutdown', err)
      }
    }
  }

  useEffect(() => {
    if (!enabled || !session.proxyUrl || !canvasElement || credentials === null) {
      return
    }

    let cancelled = false

    async function connect(): Promise<void> {
      const canvas = canvasRef.current
      if (!canvas || !session.proxyUrl) return

      setStatus('connecting')
      setError(null)
      void window.consoleri.sessions.appendLog(session.id, 'info', 'RDP client connecting…')

      try {
        const ironrdp = await ensureIronRdpReady()
        const {
          SessionBuilder,
          DesktopSize,
          Extension,
          DeviceEvent,
          InputTransaction,
          RotationUnit
        } = ironrdp

        inputApiRef.current = { DeviceEvent, InputTransaction }

        const container = containerRef.current ?? canvas
        const rect = container.getBoundingClientRect()
        const size = normalizeDesktopSize(rect.width, rect.height)
        canvas.width = size.width
        canvas.height = size.height

        const destination = session.rdpDestination
        if (!destination) {
          throw new Error('RDP destination is missing from session info')
        }

        const builder = new SessionBuilder()
        if (credentials?.username) builder.username(credentials.username)
        if (credentials?.password) builder.password(credentials.password)
        if (credentials?.domain) builder.serverDomain(credentials.domain)
        builder.authToken('none')
        builder.destination(destination)
        builder.proxyAddress(session.proxyUrl)
        builder.desktopSize(new DesktopSize(size.width, size.height))
        builder.renderCanvas(canvas)
        builder.extension(new Extension('enable_credssp', true))

        builder.setCursorStyleCallbackContext(canvas)
        builder.setCursorStyleCallback((style: string) => {
          canvas.style.cursor = style || 'default'
        })

        void window.consoleri.sessions.appendLog(
          session.id,
          'info',
          `RDP client handshake via ${session.proxyUrl} → ${destination}`
        )

        const activeSession = await builder.connect()
        if (cancelled) {
          activeSession.shutdown()
          return
        }

        sessionRef.current = activeSession
        const remoteSize = activeSession.desktopSize()
        canvas.width = remoteSize.width
        canvas.height = remoteSize.height
        setDesktopSize({ width: remoteSize.width, height: remoteSize.height })
        const paneRect = (containerRef.current ?? canvas).getBoundingClientRect()
        fitCanvasToPane(
          canvas,
          paneRect.width,
          paneRect.height,
          remoteSize.width,
          remoteSize.height
        )
        setStatus('connected')
        canvas.focus()

        void window.consoleri.sessions.appendLog(
          session.id,
          'info',
          `RDP desktop ready (${remoteSize.width}×${remoteSize.height})`
        )

        inputCleanupRef.current = attachInputHandlers(canvas, () => sessionRef.current, {
          DeviceEvent,
          InputTransaction,
          RotationUnit
        })

        if (containerRef.current) {
          resizeObserverRef.current = new ResizeObserver(() => {
            const currentCanvas = canvasRef.current
            const currentSession = sessionRef.current
            if (!currentCanvas || !currentSession) return

            const nextRect = (containerRef.current ?? currentCanvas).getBoundingClientRect()
            const nextSize = normalizeDesktopSize(nextRect.width, nextRect.height)
            currentSession.resize(nextSize.width, nextSize.height)
            currentCanvas.width = nextSize.width
            currentCanvas.height = nextSize.height
            setDesktopSize(nextSize)
            fitCanvasToPane(
              currentCanvas,
              nextRect.width,
              nextRect.height,
              nextSize.width,
              nextSize.height
            )
          })
          resizeObserverRef.current.observe(containerRef.current)
        }

        void activeSession
          .run()
          .then((info) => {
            if (!cancelled) {
              const reason = info.reason()
              setStatus('disconnected')
              if (reason) {
                setError(reason)
                void window.consoleri.sessions.appendLog(
                  session.id,
                  'info',
                  `RDP session ended: ${reason}`
                )
              }
            }
          })
          .catch((err: unknown) => {
            if (!cancelled) {
              const message = formatIronError(err)
              setError(message)
              setStatus('error')
              logRdpError(session.id, err, 'session', window.consoleri.sessions.appendLog)
            }
          })
      } catch (err) {
        if (!cancelled) {
          const message = formatIronError(err)
          setError(message)
          setStatus('error')
          logRdpError(session.id, err, 'connect', window.consoleri.sessions.appendLog)
        }
      }
    }

    void connect()

    return () => {
      cancelled = true
      cleanupSession()
    }
  }, [
    session.id,
    session.proxyUrl,
    session.rdpDestination,
    credentials,
    canvasElement,
    canvasRef,
    containerRef,
    reconnectToken,
    enabled
  ])

  const shutdown = (): void => {
    cleanupSession()
    setStatus('disconnected')
    setError(null)
  }

  const sendCtrlAltDelKeys = (): void => {
    const api = inputApiRef.current
    if (!api) return
    sendCtrlAltDel(() => sessionRef.current, api)
  }

  return { status, error, desktopSize, shutdown, sendCtrlAltDelKeys }
}
