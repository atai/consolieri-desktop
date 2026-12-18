import { useCallback, useEffect, useRef, useState } from 'react'
import type RFB from '@novnc/novnc'
import type { SessionInfo } from '@shared/types'
import { reportBestEffortFailure } from '../../../../shared/bestEffort'
import { Button } from '../ui/Button'

interface VncPaneProps {
  session: SessionInfo
  profileId?: string | null
}

type VncUiStatus = 'Connecting' | 'Connected' | 'Disconnected' | 'Authentication error'

export function VncPane({ session, profileId }: VncPaneProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const rfbRef = useRef<RFB | null>(null)
  const [status, setStatus] = useState<VncUiStatus>('Connecting')
  const [showPasswordPrompt, setShowPasswordPrompt] = useState(false)
  const [passwordInput, setPasswordInput] = useState('')
  const [reconnectToken, setReconnectToken] = useState(0)
  const resolvedProfileId = profileId ?? session.profileId

  const disconnectRfb = useCallback((): void => {
    const rfb = rfbRef.current
    rfbRef.current = null
    try {
      rfb?.disconnect()
    } catch (error) {
      reportBestEffortFailure('vnc pane rfb.disconnect', error)
    }
  }, [])

  const handleReconnect = useCallback((): void => {
    disconnectRfb()
    setShowPasswordPrompt(false)
    setPasswordInput('')
    setStatus('Connecting')
    setReconnectToken((n) => n + 1)
  }, [disconnectRfb])

  const handleDisconnect = useCallback((): void => {
    disconnectRfb()
    setStatus('Disconnected')
  }, [disconnectRfb])

  const handleCtrlAltDel = useCallback((): void => {
    rfbRef.current?.sendCtrlAltDel()
  }, [])

  const handlePasswordSubmit = useCallback(
    (event: React.FormEvent): void => {
      event.preventDefault()
      const rfb = rfbRef.current
      if (!rfb) return
      rfb.sendCredentials({ password: passwordInput })
      setShowPasswordPrompt(false)
      setPasswordInput('')
    },
    [passwordInput]
  )

  useEffect(() => {
    let cancelled = false
    let resizeObserver: ResizeObserver | null = null

    async function connect(): Promise<void> {
      if (!session.proxyUrl || !containerRef.current) return

      setStatus('Connecting')
      setShowPasswordPrompt(false)

      let storedPassword: string | null = null
      if (resolvedProfileId) {
        try {
          storedPassword = await window.consoleri.sessions.getVncPassword(resolvedProfileId)
        } catch {
          storedPassword = null
        }
      }
      if (cancelled || !containerRef.current) return

      try {
        const RFB = (await import('@novnc/novnc')).default
        if (cancelled || !containerRef.current) return

        const rfb = new RFB(containerRef.current, session.proxyUrl, {
          credentials: storedPassword ? { password: storedPassword } : undefined
        })
        rfb.scaleViewport = true
        rfb.background = '#000000'

        rfb.addEventListener('connect', () => {
          if (!cancelled) {
            setStatus('Connected')
            setShowPasswordPrompt(false)
          }
        })
        rfb.addEventListener('disconnect', () => {
          if (!cancelled) {
            setStatus('Disconnected')
          }
        })
        rfb.addEventListener('securityfailure', () => {
          if (!cancelled) {
            setStatus('Authentication error')
            setShowPasswordPrompt(true)
          }
        })
        rfb.addEventListener('credentialsrequired', () => {
          if (!cancelled) {
            setShowPasswordPrompt(true)
          }
        })

        rfbRef.current = rfb

        resizeObserver = new ResizeObserver(() => {
          if (rfbRef.current) {
            rfbRef.current.scaleViewport = true
          }
        })
        resizeObserver.observe(containerRef.current)
      } catch (err) {
        if (!cancelled) {
          setStatus('Disconnected')
          void err
        }
      }
    }

    void connect()

    return () => {
      cancelled = true
      resizeObserver?.disconnect()
      disconnectRfb()
    }
  }, [session.id, session.proxyUrl, resolvedProfileId, reconnectToken, disconnectRfb])

  const showReconnect = status === 'Disconnected' || status === 'Authentication error'

  return (
    <div className="relative flex h-full flex-col bg-black">
      <div className="absolute left-2 right-2 top-2 z-10 flex items-center gap-2">
        <div className="rounded bg-black/60 px-2 py-0.5 text-xs text-fg-2">VNC — {status}</div>
        <div className="ml-auto flex gap-1">
          <Button
            type="button"
            size="sm"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleCtrlAltDel}
            disabled={status !== 'Connected'}
          >
            Ctrl+Alt+Del
          </Button>
          <Button
            type="button"
            size="sm"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleReconnect}
          >
            Reconnect
          </Button>
          <Button
            type="button"
            size="sm"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleDisconnect}
            disabled={status !== 'Connected'}
          >
            Disconnect
          </Button>
        </div>
      </div>

      {showPasswordPrompt && (
        <form
          className="absolute inset-x-0 top-12 z-20 mx-auto flex max-w-sm gap-2 rounded bg-black/80 p-3"
          onSubmit={handlePasswordSubmit}
        >
          <input
            type="password"
            className="min-w-0 flex-1 rounded border border-border bg-surface px-2 py-1 text-sm text-fg"
            placeholder="VNC password"
            value={passwordInput}
            onChange={(e) => setPasswordInput(e.target.value)}
            autoFocus
            data-testid="vnc-password-input"
          />
          <Button type="submit" size="sm" variant="primary">
            Submit
          </Button>
        </form>
      )}

      {showReconnect && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/80 p-4 text-center text-sm text-fg-2">
          <p>{status === 'Authentication error' ? 'Authentication error' : 'Disconnected'}</p>
          <Button type="button" className="mt-3" onClick={handleReconnect}>
            Reconnect
          </Button>
        </div>
      )}

      <div ref={containerRef} className="h-full w-full flex-1 overflow-hidden" />
    </div>
  )
}
