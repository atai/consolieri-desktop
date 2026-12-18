import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionInfo } from '@shared/types'
import { applySessionStatusUpdate } from './applySessionStatus'

const mockSessionsList = vi.fn()

const baseSession: SessionInfo = {
  id: 'sess-1',
  protocol: 'ssh',
  title: 'web01',
  status: 'connecting',
  hostId: null,
  profileId: null
}

describe('applySessionStatusUpdate', () => {
  beforeEach(() => {
    mockSessionsList.mockReset()
    Object.defineProperty(window, 'consoleri', {
      value: {
        sessions: {
          list: mockSessionsList
        }
      },
      writable: true,
      configurable: true
    })
  })

  it('refreshes an existing session from sessions.list so resolved fields replace the open placeholder', async () => {
    const upsert = vi.fn()
    const placeholder: SessionInfo = {
      id: 'sess-1',
      protocol: 'local_pty',
      title: 'win',
      status: 'connecting',
      hostId: 'h1',
      profileId: 'p-rdp'
    }
    const resolved: SessionInfo = {
      ...placeholder,
      protocol: 'rdp',
      status: 'connected',
      proxyUrl: 'ws://127.0.0.1:3390',
      rdpDestination: '192.168.50.208:3389'
    }
    const getSessions = (): SessionInfo[] => [placeholder]
    vi.mocked(mockSessionsList).mockResolvedValue([resolved])

    await applySessionStatusUpdate('sess-1', 'connected', undefined, getSessions, upsert)

    expect(mockSessionsList).toHaveBeenCalled()
    expect(upsert).toHaveBeenCalledWith({
      ...resolved,
      status: 'connected',
      error: undefined
    })
  })

  it('fetches from sessions.list when the session is missing locally', async () => {
    const upsert = vi.fn()
    const getSessions = (): SessionInfo[] => []
    vi.mocked(mockSessionsList).mockResolvedValue([baseSession])

    await applySessionStatusUpdate('sess-1', 'connected', undefined, getSessions, upsert)

    expect(mockSessionsList).toHaveBeenCalled()
    expect(upsert).toHaveBeenCalledWith({ ...baseSession, status: 'connected', error: undefined })
  })

  it('falls back to local state when the session is not in sessions.list', async () => {
    const upsert = vi.fn()
    const getSessions = (): SessionInfo[] => [baseSession]
    vi.mocked(mockSessionsList).mockResolvedValue([])

    await applySessionStatusUpdate('sess-1', 'error', 'boom', getSessions, upsert)

    expect(upsert).toHaveBeenCalledWith({ ...baseSession, status: 'error', error: 'boom' })
  })

  it('GitHub #14: local_pty placeholder becomes rdp with proxyUrl and rdpDestination after connected status', async () => {
    const upsert = vi.fn()
    const placeholder: SessionInfo = {
      id: 'rdp-1',
      protocol: 'local_pty',
      title: 'win',
      status: 'connecting',
      hostId: 'h-win',
      profileId: 'p-rdp'
    }
    vi.mocked(mockSessionsList).mockResolvedValue([
      {
        ...placeholder,
        protocol: 'rdp',
        status: 'connected',
        proxyUrl: 'ws://127.0.0.1:4400',
        rdpDestination: 'host.example:3389'
      }
    ])

    await applySessionStatusUpdate('rdp-1', 'connected', undefined, () => [placeholder], upsert)

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'rdp-1',
        protocol: 'rdp',
        proxyUrl: 'ws://127.0.0.1:4400',
        rdpDestination: 'host.example:3389',
        status: 'connected'
      })
    )
  })

  it('GitHub #14: local_pty placeholder becomes vnc with proxyUrl after connected status', async () => {
    const upsert = vi.fn()
    const placeholder: SessionInfo = {
      id: 'vnc-1',
      protocol: 'local_pty',
      title: 'vnc',
      status: 'connecting',
      hostId: 'h-vnc',
      profileId: 'p-vnc'
    }
    vi.mocked(mockSessionsList).mockResolvedValue([
      {
        ...placeholder,
        protocol: 'vnc',
        status: 'connected',
        proxyUrl: 'ws://127.0.0.1:5901'
      }
    ])

    await applySessionStatusUpdate('vnc-1', 'connected', undefined, () => [placeholder], upsert)

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'vnc-1',
        protocol: 'vnc',
        proxyUrl: 'ws://127.0.0.1:5901',
        status: 'connected'
      })
    )
  })
})
