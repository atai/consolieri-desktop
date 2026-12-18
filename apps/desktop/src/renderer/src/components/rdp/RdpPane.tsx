import { useRef } from 'react'
import type { SessionInfo } from '@shared/types'
import { Button } from '../ui/Button'
import { useRdpConnection } from './useRdpConnection'

interface RdpPaneProps {
  session: SessionInfo
  profileId?: string | null
}

export function RdpPane({ session, profileId }: RdpPaneProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const { status, statusLabel, error, setCanvasElement, reconnect, disconnect, sendCtrlAltDel } =
    useRdpConnection({
      session,
      profileId,
      containerRef
    })

  const showReconnectOverlay = status === 'disconnected' || status === 'error'

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-black">
      <div className="absolute left-2 right-2 top-2 z-10 flex items-center gap-2">
        <div className="rounded bg-black/60 px-2 py-0.5 text-xs text-fg-2">RDP — {statusLabel}</div>
        <div className="ml-auto flex gap-1">
          <Button
            type="button"
            size="sm"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={sendCtrlAltDel}
            disabled={status !== 'connected'}
          >
            Ctrl+Alt+Del
          </Button>
          <Button
            type="button"
            size="sm"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={reconnect}
          >
            Reconnect
          </Button>
          <Button
            type="button"
            size="sm"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={disconnect}
            disabled={status !== 'connected'}
          >
            Disconnect
          </Button>
        </div>
      </div>

      {showReconnectOverlay && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/80 p-4 text-center text-sm text-fg-2">
          {status === 'error' ? (
            <p className="max-w-lg whitespace-pre-wrap break-words text-danger">
              {error ?? 'RDP connection failed'}
            </p>
          ) : (
            <p>{error ?? 'Disconnected'}</p>
          )}
          <p className="mt-2 text-xs text-muted">Open View log for full RDP handshake details.</p>
          <Button type="button" className="mt-3" onClick={reconnect}>
            Reconnect
          </Button>
        </div>
      )}

      <div
        ref={containerRef}
        className="flex h-full w-full flex-1 items-center justify-center overflow-hidden"
      >
        <canvas ref={setCanvasElement} className="outline-none" />
      </div>
    </div>
  )
}
