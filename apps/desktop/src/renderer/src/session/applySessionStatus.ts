import type { SessionInfo } from '@shared/types'

/**
 * Applies a main-process session status update to the renderer store.
 *
 * Always refreshes from `sessions.list()` when the session exists there so
 * fields resolved after `sessions.open` (protocol, proxyUrl, rdpDestination)
 * replace the placeholder returned for host-list opens (GitHub #14).
 */
export async function applySessionStatusUpdate(
  id: string,
  status: SessionInfo['status'],
  error: string | undefined,
  getSessions: () => SessionInfo[],
  upsertSession: (session: SessionInfo) => void
): Promise<void> {
  const listed = await window.consoleri.sessions.list()
  const found = listed.find((session) => session.id === id)
  if (found) {
    upsertSession({ ...found, status, error })
    return
  }

  const existing = getSessions().find((session) => session.id === id)
  if (existing) {
    upsertSession({ ...existing, status, error })
  }
}
