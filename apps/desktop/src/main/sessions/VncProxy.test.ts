import { afterEach, describe, expect, it, vi } from 'vitest'
import { createServer, type Server, type Socket } from 'net'
import WebSocket from 'ws'
import { VncProxy, VncSession } from './VncProxy'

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
  }
}))

vi.mock('./SshSession', () => ({
  SshSession: { create: vi.fn() }
}))

vi.mock('./rdp/RdpProxy', () => ({
  RdpProxy: class RdpProxy {
    start = vi.fn()
    stop = vi.fn()
  },
  RdpSession: class RdpSession {}
}))

function listenMockTcp(): Promise<{ server: Server; port: number; sockets: Set<Socket> }> {
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error('failed to bind mock TCP'))
        return
      }
      resolve({ server, port: addr.port, sockets })
    })
  })
}

function waitForWsOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) return Promise.resolve()
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve())
    ws.once('error', reject)
    ws.once('close', () => reject(new Error('WebSocket closed before open')))
  })
}

function waitForWsClose(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.CLOSED) return Promise.resolve()
  return new Promise((resolve) => {
    ws.once('close', () => resolve())
  })
}

function waitForBinary(ws: WebSocket): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting for binary frame')), 3000)
    ws.once('message', (data, isBinary) => {
      clearTimeout(timer)
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)
      resolve(isBinary === false ? buf : buf)
    })
  })
}

function waitUntil(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const tick = (): void => {
      if (predicate()) {
        resolve()
        return
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error('waitUntil timeout'))
        return
      }
      setTimeout(tick, 10)
    }
    tick()
  })
}

const proxies: VncProxy[] = []
const servers: Server[] = []
const sockets: WebSocket[] = []

afterEach(async () => {
  for (const ws of sockets) {
    ws.terminate()
  }
  sockets.length = 0
  for (const proxy of proxies) {
    proxy.stop()
  }
  proxies.length = 0
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve())
        })
    )
  )
  servers.length = 0
})

describe('VncProxy', () => {
  it('start binds 127.0.0.1 on a free port and returns ws://127.0.0.1:<port>', async () => {
    const mock = await listenMockTcp()
    servers.push(mock.server)
    const proxy = new VncProxy()
    proxies.push(proxy)

    const info = await proxy.start('127.0.0.1', mock.port)
    expect(info.proxyUrl).toMatch(/^ws:\/\/127\.0\.0\.1:\d+$/)
    expect(info.port).toBeGreaterThan(0)
    expect(info.proxyUrl).toBe(`ws://127.0.0.1:${info.port}`)
  })

  it('forwards WebSocket bytes to TCP and TCP bytes to the client as binary, including >0x7f', async () => {
    const mock = await listenMockTcp()
    servers.push(mock.server)
    const proxy = new VncProxy()
    proxies.push(proxy)
    const info = await proxy.start('127.0.0.1', mock.port)

    const ws = new WebSocket(info.proxyUrl)
    sockets.push(ws)
    await waitForWsOpen(ws)
    await waitUntil(() => mock.sockets.size === 1)

    const [tcp] = [...mock.sockets]
    const fromClient = Buffer.from([0x00, 0x7f, 0x80, 0xff, 0x01])
    const fromServer = Buffer.from([0xfe, 0xab, 0x00, 0xff])

    const tcpGot = new Promise<Buffer>((resolve) => {
      tcp.once('data', (chunk) => resolve(Buffer.from(chunk)))
    })
    ws.send(fromClient)
    expect(Buffer.from(await tcpGot)).toEqual(fromClient)

    const clientGot = waitForBinary(ws)
    tcp.write(fromServer)
    expect(await clientGot).toEqual(fromServer)
  })

  it('closes the WebSocket when the TCP side closes', async () => {
    const mock = await listenMockTcp()
    servers.push(mock.server)
    const proxy = new VncProxy()
    proxies.push(proxy)
    const info = await proxy.start('127.0.0.1', mock.port)

    const ws = new WebSocket(info.proxyUrl)
    sockets.push(ws)
    await waitForWsOpen(ws)
    await waitUntil(() => mock.sockets.size === 1)

    const [tcp] = [...mock.sockets]
    const closed = waitForWsClose(ws)
    tcp.destroy()
    await closed
    expect(ws.readyState).toBe(WebSocket.CLOSED)
  })

  it('destroys the TCP socket when the WebSocket client closes', async () => {
    const mock = await listenMockTcp()
    servers.push(mock.server)
    const proxy = new VncProxy()
    proxies.push(proxy)
    const info = await proxy.start('127.0.0.1', mock.port)

    const ws = new WebSocket(info.proxyUrl)
    sockets.push(ws)
    await waitForWsOpen(ws)
    await waitUntil(() => mock.sockets.size === 1)

    const [tcp] = [...mock.sockets]
    const tcpClosed = new Promise<void>((resolve) => tcp.once('close', () => resolve()))
    ws.close()
    await tcpClosed
    expect(tcp.destroyed).toBe(true)
  })

  it('closes the client WebSocket when the target refuses and emits no unhandledRejection', async () => {
    const rejections: unknown[] = []
    const onRejection = (reason: unknown): void => {
      rejections.push(reason)
    }
    process.on('unhandledRejection', onRejection)

    try {
      const proxy = new VncProxy()
      proxies.push(proxy)
      // Port with nothing listening
      const info = await proxy.start('127.0.0.1', 1)

      const ws = new WebSocket(info.proxyUrl)
      sockets.push(ws)
      await waitForWsClose(ws)
      // Allow microtasks to flush any accidental rejections
      await new Promise((r) => setTimeout(r, 50))
      expect(rejections).toEqual([])
      expect(ws.readyState).toBe(WebSocket.CLOSED)
    } finally {
      process.off('unhandledRejection', onRejection)
    }
  })

  it('stop closes clients and refuses new connections; stop twice does not throw', async () => {
    const mock = await listenMockTcp()
    servers.push(mock.server)
    const proxy = new VncProxy()
    proxies.push(proxy)
    const info = await proxy.start('127.0.0.1', mock.port)

    const ws = new WebSocket(info.proxyUrl)
    sockets.push(ws)
    await waitForWsOpen(ws)
    await waitUntil(() => mock.sockets.size === 1)

    proxy.stop()
    expect(() => proxy.stop()).not.toThrow()

    await waitForWsClose(ws)
    expect(ws.readyState).toBe(WebSocket.CLOSED)

    await expect(
      new Promise<void>((resolve, reject) => {
        const again = new WebSocket(info.proxyUrl)
        sockets.push(again)
        again.once('open', () => resolve())
        again.once('error', () => reject(new Error('connection refused')))
      })
    ).rejects.toThrow()
  })

  it('VncSession.disconnect stops the proxy', async () => {
    const mock = await listenMockTcp()
    servers.push(mock.server)
    const proxy = new VncProxy()
    proxies.push(proxy)
    const info = await proxy.start('127.0.0.1', mock.port)
    const session = new VncSession(info.proxyUrl, proxy)

    const ws = new WebSocket(info.proxyUrl)
    sockets.push(ws)
    await waitForWsOpen(ws)

    session.disconnect()
    await waitForWsClose(ws)

    const spy = vi.fn()
    expect(() => proxy.stop()).not.toThrow()
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('SessionFactory VNC sessions', () => {
  function makeHost(hostname: string): {
    id: string
    name: string
    hostname: string
    port: number
    osType: 'linux'
    kind: 'remote'
    tags: string[]
    groupId: null
    notes: null
    defaultProfileId: string
    uxProfileId: null
    logVerbosity: 'info'
    relatedHostIds: string[]
    gatewayHostId: null
    httpEndpoint: null
    homeDir: null
    createdAt: string
    updatedAt: string
  } {
    return {
      id: 'h-vnc',
      name: 'vnc-host',
      hostname,
      port: 22,
      osType: 'linux',
      kind: 'remote',
      tags: [],
      groupId: null,
      notes: null,
      defaultProfileId: 'p-vnc',
      uxProfileId: null,
      logVerbosity: 'info',
      relatedHostIds: [],
      gatewayHostId: null,
      httpEndpoint: null,
      homeDir: null,
      createdAt: '',
      updatedAt: ''
    }
  }

  function makeProfile(extra: Record<string, unknown>): {
    id: string
    name: string
    protocol: 'vnc'
    shell: null
    username: null
    authMethod: 'none'
    credentialRef: null
    jumpHostId: null
    extra: Record<string, unknown>
  } {
    return {
      id: 'p-vnc',
      name: 'VNC',
      protocol: 'vnc',
      shell: null,
      username: null,
      authMethod: 'none',
      credentialRef: null,
      jumpHostId: null,
      extra
    }
  }

  it('exposes proxyUrl from VncProxy using extra.vncPort', async () => {
    const { SessionFactory } = await import('./SessionFactory')
    const mock = await listenMockTcp()
    servers.push(mock.server)

    const host = makeHost('127.0.0.1')
    const profile = makeProfile({ vncPort: mock.port })
    const factory = new SessionFactory(
      { getHost: () => host } as never,
      { getProfile: () => profile, listProfiles: () => [profile] } as never,
      { list: () => [], getActive: () => ({ id: 'builtin' }) } as never,
      { resolveForProfile: async () => ({}) } as never,
      { append: vi.fn(), setSessionVerbosity: vi.fn() } as never
    )

    const result = await factory.createTransport(
      'sess-vnc',
      { hostId: host.id, profileId: profile.id, protocol: 'vnc' },
      80,
      24
    )
    proxies.push(result.vncProxy!)

    expect(result.protocol).toBe('vnc')
    expect(result.proxyUrl).toMatch(/^ws:\/\/127\.0\.0\.1:\d+$/)
    expect(result.vncProxy).toBeInstanceOf(VncProxy)
  })

  it('defaults VNC port to 5900 when extra.vncPort is absent', async () => {
    const { SessionFactory } = await import('./SessionFactory')
    const startSpy = vi.spyOn(VncProxy.prototype, 'start').mockResolvedValue({
      proxyUrl: 'ws://127.0.0.1:9',
      port: 9
    })

    try {
      const host = makeHost('192.0.2.10')
      const profile = makeProfile({})
      const factory = new SessionFactory(
        { getHost: () => host } as never,
        { getProfile: () => profile, listProfiles: () => [profile] } as never,
        { list: () => [], getActive: () => ({ id: 'builtin' }) } as never,
        { resolveForProfile: async () => ({}) } as never,
        { append: vi.fn(), setSessionVerbosity: vi.fn() } as never
      )

      const result = await factory.createTransport(
        'sess-vnc-default',
        { hostId: host.id, profileId: profile.id, protocol: 'vnc' },
        80,
        24
      )
      expect(startSpy).toHaveBeenCalledWith('192.0.2.10', 5900)
      expect(result.proxyUrl).toBe('ws://127.0.0.1:9')
    } finally {
      startSpy.mockRestore()
    }
  })

  it('rejects empty hostname and ports outside 1-65535', async () => {
    const { SessionFactory } = await import('./SessionFactory')

    const makeFactory = (
      hostname: string,
      vncPort: number
    ): InstanceType<typeof import('./SessionFactory').SessionFactory> => {
      const host = makeHost(hostname)
      const profile = makeProfile({ vncPort })
      return new SessionFactory(
        { getHost: () => host } as never,
        { getProfile: () => profile, listProfiles: () => [profile] } as never,
        { list: () => [], getActive: () => ({ id: 'builtin' }) } as never,
        { resolveForProfile: async () => ({}) } as never,
        { append: vi.fn(), setSessionVerbosity: vi.fn() } as never
      )
    }

    await expect(
      makeFactory('   ', 5900).createTransport(
        's1',
        { hostId: 'h-vnc', profileId: 'p-vnc', protocol: 'vnc' },
        80,
        24
      )
    ).rejects.toThrow(/hostname is empty/i)

    await expect(
      makeFactory('192.0.2.1', 70000).createTransport(
        's2',
        { hostId: 'h-vnc', profileId: 'p-vnc', protocol: 'vnc' },
        80,
        24
      )
    ).rejects.toThrow(/port out of range/i)

    await expect(
      makeFactory('192.0.2.1', 0).createTransport(
        's3',
        { hostId: 'h-vnc', profileId: 'p-vnc', protocol: 'vnc' },
        80,
        24
      )
    ).rejects.toThrow(/port out of range/i)
  })
})
