import { Terminal } from '@xterm/xterm'
import { CanvasAddon } from '@xterm/addon-canvas'
import { WebglAddon } from '@xterm/addon-webgl'
import { reportBestEffortFailure } from '../../../shared/bestEffort'

type LogLevel = 'warn' | 'error'

export interface TerminalRendererHandle {
  /** Dispose the WebGL addon (fall back to canvas/DOM). Terminal instance is kept. */
  disposeWebgl(): void
  /** Attach a fresh WebglAddon if not already active. */
  attachWebgl(): void
  /** Whether a WebGL addon is currently loaded. */
  isWebglActive(): boolean
}

function logRendererEvent(
  sessionId: string,
  level: LogLevel,
  message: string,
  err?: unknown
): void {
  if (level === 'warn') {
    console.warn(message, err ?? '')
  } else {
    console.error(message, err ?? '')
  }
  void window.consoleri.sessions.appendLog(sessionId, level, message)
}

function loadCanvasRenderer(term: Terminal, sessionId: string): void {
  try {
    term.loadAddon(new CanvasAddon())
  } catch (err) {
    logRendererEvent(
      sessionId,
      'error',
      'Terminal renderer: canvas unavailable, using DOM renderer',
      err
    )
  }
}

const handles = new WeakMap<Terminal, TerminalRendererHandle>()

export function getTerminalRendererHandle(term: Terminal): TerminalRendererHandle | undefined {
  return handles.get(term)
}

export function attachTerminalRenderer(term: Terminal, sessionId: string): TerminalRendererHandle {
  let webgl: WebglAddon | null = null

  const disposeWebgl = (): void => {
    if (!webgl) return
    try {
      webgl.dispose()
    } catch (err) {
      reportBestEffortFailure('terminal webgl dispose', err)
    }
    webgl = null
  }

  const attachWebgl = (): void => {
    if (webgl) return
    try {
      const next = new WebglAddon()
      next.onContextLoss(() => {
        logRendererEvent(
          sessionId,
          'warn',
          'Terminal renderer: WebGL context lost, falling back to canvas'
        )
        disposeWebgl()
        loadCanvasRenderer(term, sessionId)
      })
      term.loadAddon(next)
      webgl = next
    } catch (err) {
      logRendererEvent(
        sessionId,
        'warn',
        'Terminal renderer: WebGL unavailable, falling back to canvas',
        err
      )
      loadCanvasRenderer(term, sessionId)
    }
  }

  const handle: TerminalRendererHandle = {
    disposeWebgl,
    attachWebgl,
    isWebglActive: () => webgl != null
  }

  handles.set(term, handle)
  attachWebgl()
  return handle
}
