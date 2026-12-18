import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { SessionInfo } from '@shared/types'

vi.mock('../rdp/RdpPane', () => ({
  RdpPane: ({ session }: { session: SessionInfo }): React.JSX.Element => (
    <div data-testid="rdp-pane">
      RdpPane:{session.protocol}:{session.proxyUrl}
    </div>
  )
}))

vi.mock('../vnc/VncPane', () => ({
  VncPane: ({ session }: { session: SessionInfo }): React.JSX.Element => (
    <div data-testid="vnc-pane">
      VncPane:{session.protocol}:{session.proxyUrl}
    </div>
  )
}))

vi.mock('../terminal/TerminalPane', () => ({
  TerminalPane: ({ sessionId }: { sessionId: string }): React.JSX.Element => (
    <div data-testid="terminal-pane">TerminalPane:{sessionId}</div>
  )
}))

vi.mock('../../hooks/useAutoReconnect', () => ({
  useAutoReconnect: () => ({
    autoEnabled: false,
    intervalSec: 5,
    maxAttempts: 0,
    soundEnabled: false,
    countdown: 0,
    attemptsDone: 0,
    panelOpen: false,
    setPanelOpen: vi.fn(),
    setIntervalSec: vi.fn(),
    setMaxAttempts: vi.fn(),
    setSoundEnabled: vi.fn(),
    enable: vi.fn(),
    disable: vi.fn()
  })
}))

import { SessionView } from './SessionView'

function makeSession(overrides: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id: 'sess-1',
    protocol: 'ssh',
    title: 'host',
    status: 'connected',
    hostId: 'h1',
    profileId: 'p1',
    ...overrides
  }
}

describe('SessionView protocol routing (GitHub #14)', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders RdpPane for a connected rdp session with proxyUrl', async () => {
    render(
      <SessionView
        session={makeSession({
          protocol: 'rdp',
          proxyUrl: 'ws://127.0.0.1:3390',
          rdpDestination: 'host:3389'
        })}
        onReconnect={vi.fn()}
        onConnect={vi.fn()}
      />
    )

    await waitFor(() => expect(screen.getByTestId('rdp-pane')).toBeTruthy())
    expect(screen.queryByTestId('terminal-pane')).toBeNull()
  })

  it('renders VncPane for a connected vnc session with proxyUrl', async () => {
    render(
      <SessionView
        session={makeSession({
          protocol: 'vnc',
          proxyUrl: 'ws://127.0.0.1:5901'
        })}
        onReconnect={vi.fn()}
        onConnect={vi.fn()}
      />
    )

    await waitFor(() => expect(screen.getByTestId('vnc-pane')).toBeTruthy())
    expect(screen.queryByTestId('terminal-pane')).toBeNull()
  })

  it('renders TerminalPane for ssh sessions', async () => {
    render(
      <SessionView
        session={makeSession({ protocol: 'ssh' })}
        onReconnect={vi.fn()}
        onConnect={vi.fn()}
      />
    )

    await waitFor(() => expect(screen.getByTestId('terminal-pane')).toBeTruthy())
    expect(screen.queryByTestId('rdp-pane')).toBeNull()
    expect(screen.queryByTestId('vnc-pane')).toBeNull()
  })

  it('renders TerminalPane for local_pty sessions', async () => {
    render(
      <SessionView
        session={makeSession({ protocol: 'local_pty' })}
        onReconnect={vi.fn()}
        onConnect={vi.fn()}
      />
    )

    await waitFor(() => expect(screen.getByTestId('terminal-pane')).toBeTruthy())
  })
})
