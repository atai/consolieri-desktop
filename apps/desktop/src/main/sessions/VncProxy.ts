import { createServer, type Server as HttpServer } from 'http'
import net from 'net'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { reportBestEffortFailure } from '../../shared/bestEffort'
import { BaseTransport } from './Transport'

export interface VncProxyInfo {
  proxyUrl: string
  port: number
}

interface ProxyClient {
  ws: WebSocket
  tcp: net.Socket
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data
  if (Array.isArray(data)) return Buffer.concat(data)
  return Buffer.from(data as ArrayBuffer)
}

export class VncProxy {
  private httpServer: HttpServer | null = null
  private wss: WebSocketServer | null = null
  private port = 0
  private clients = new Set<ProxyClient>()
  private targetHost = ''
  private targetPort = 5900

  async start(host: string, port = 5900): Promise<VncProxyInfo> {
    this.targetHost = host
    this.targetPort = port

    return new Promise((resolve, reject) => {
      this.httpServer = createServer()
      this.wss = new WebSocketServer({ server: this.httpServer })

      this.wss.on('connection', (ws: WebSocket) => {
        this.handleClient(ws)
      })

      this.httpServer.once('error', (err) => {
        reject(err)
      })

      this.httpServer.listen(0, '127.0.0.1', () => {
        const addr = this.httpServer!.address()
        if (addr && typeof addr === 'object') {
          this.port = addr.port
          resolve({ proxyUrl: `ws://127.0.0.1:${this.port}`, port: this.port })
        } else {
          reject(new Error('Failed to bind VNC proxy'))
        }
      })
    })
  }

  private handleClient(ws: WebSocket): void {
    const tcp = net.createConnection({ host: this.targetHost, port: this.targetPort })
    const client: ProxyClient = { ws, tcp }
    this.clients.add(client)

    const cleanup = (): void => {
      this.clients.delete(client)
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
        try {
          ws.close()
        } catch (error) {
          reportBestEffortFailure('vnc proxy ws.close', error)
        }
      }
      if (!tcp.destroyed) {
        tcp.destroy()
      }
    }

    tcp.on('connect', () => {
      ws.on('message', (data: RawData) => {
        if (tcp.writable) {
          tcp.write(rawDataToBuffer(data))
        }
      })
      tcp.on('data', (chunk: Buffer) => {
        if (ws.readyState === ws.OPEN) {
          ws.send(chunk, { binary: true })
        }
      })
    })

    tcp.on('close', cleanup)
    tcp.on('error', cleanup)
    ws.on('close', cleanup)
    ws.on('error', cleanup)
  }

  stop(): void {
    for (const client of [...this.clients]) {
      try {
        client.ws.close()
      } catch (error) {
        reportBestEffortFailure('vnc proxy stop ws.close', error)
      }
      if (!client.tcp.destroyed) {
        client.tcp.destroy()
      }
    }
    this.clients.clear()

    if (this.wss) {
      try {
        this.wss.close()
      } catch (error) {
        reportBestEffortFailure('vnc proxy stop wss.close', error)
      }
      this.wss = null
    }

    if (this.httpServer) {
      try {
        this.httpServer.close()
      } catch (error) {
        reportBestEffortFailure('vnc proxy stop http.close', error)
      }
      this.httpServer = null
    }

    this.port = 0
  }

  /** Test helper: number of active WebSocket↔TCP pairs. */
  get clientCount(): number {
    return this.clients.size
  }
}

export class VncSession extends BaseTransport {
  readonly protocol = 'vnc'
  readonly proxy: VncProxy
  readonly proxyUrl: string

  constructor(proxyUrl: string, proxy: VncProxy) {
    super()
    this.proxyUrl = proxyUrl
    this.proxy = proxy
  }

  write(_data: string): void {
    void _data
  }

  resize(_cols: number, _rows: number): void {
    void _cols
    void _rows
  }

  disconnect(): void {
    this.proxy.stop()
  }
}
