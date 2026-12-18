import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { bindUtf8StreamData } from './SshSession'

describe('SshSession UTF-8 streaming decode', () => {
  it('reassembles a multi-byte character split across two chunks without U+FFFD', () => {
    const stream = new EventEmitter() as EventEmitter & { stderr?: EventEmitter }
    const received: string[] = []
    bindUtf8StreamData(stream, (text) => received.push(text))

    // Euro sign U+20AC is UTF-8 E2 82 AC
    const euro = Buffer.from('€', 'utf8')
    expect(euro.length).toBe(3)
    stream.emit('data', euro.subarray(0, 1))
    stream.emit('data', euro.subarray(1))

    const joined = received.join('')
    expect(joined).toBe('€')
    expect(joined).not.toContain('\uFFFD')
  })

  it('reassembles a Cyrillic letter split across chunks', () => {
    const stream = new EventEmitter() as EventEmitter & { stderr?: EventEmitter }
    const received: string[] = []
    bindUtf8StreamData(stream, (text) => received.push(text))

    // Cyrillic capital letter Ya U+042F is UTF-8 D0 AF
    const ya = Buffer.from('Я', 'utf8')
    expect(ya.length).toBe(2)
    stream.emit('data', ya.subarray(0, 1))
    stream.emit('data', ya.subarray(1))

    expect(received.join('')).toBe('Я')
    expect(received.join('')).not.toContain('\uFFFD')
  })

  it('yields the same string as Buffer.toString for ASCII-only chunks', () => {
    const stream = new EventEmitter() as EventEmitter & { stderr?: EventEmitter }
    const received: string[] = []
    bindUtf8StreamData(stream, (text) => received.push(text))

    const ascii = Buffer.from('hello\r\n', 'utf8')
    stream.emit('data', ascii)

    expect(received.join('')).toBe(ascii.toString('utf8'))
  })

  it('decodes stderr with its own streaming decoder', () => {
    const stderr = new EventEmitter()
    const stream = Object.assign(new EventEmitter(), { stderr })
    const received: string[] = []
    bindUtf8StreamData(stream, (text) => received.push(text))

    const euro = Buffer.from('€', 'utf8')
    stderr.emit('data', euro.subarray(0, 2))
    stderr.emit('data', euro.subarray(2))

    expect(received.join('')).toBe('€')
  })
})
