import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cloudflaredMissing, createCloudflaredProvider, type Spawner } from './tunnel'

/** A fake cloudflared: the same events, without the binary. */
class FakeChild extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  exitCode: number | null = null
  killed = false

  kill(): boolean {
    this.killed = true
    // A real process takes a tick to exit after being killed.
    setImmediate(() => {
      this.exitCode = 0
      this.emit('exit', 0)
    })
    return true
  }
}

let children: FakeChild[] = []
let calls: { command: string; args: string[] }[] = []

function fakeSpawner(): Spawner {
  return (command, args) => {
    calls.push({ command, args })
    const child = new FakeChild()
    children.push(child)
    return child as unknown as ChildProcess
  }
}

afterEach(() => {
  children = []
  calls = []
  vi.useRealTimers()
})

const BANNER = `
+--------------------------------------------------------+
|  Your quick Tunnel has been created! Visit it at:       |
|  https://shy-forest-1234.trycloudflare.com              |
+--------------------------------------------------------+
`

describe('unavailable', () => {
  it('is null when cloudflared answers --version', async () => {
    const provider = createCloudflaredProvider({ spawner: fakeSpawner(), cachedBinary: null })
    const check = provider.unavailable()
    children[0]!.emit('exit', 0)
    await expect(check).resolves.toBeNull()
  })

  it('explains how to install it when the binary is missing', async () => {
    const provider = createCloudflaredProvider({ spawner: fakeSpawner(), cachedBinary: null })
    const check = provider.unavailable()
    children[0]!.emit('error', new Error('ENOENT'))
    await expect(check).resolves.toBe(cloudflaredMissing(process.platform))
  })

  it('treats a non-zero exit as unavailable too', async () => {
    const provider = createCloudflaredProvider({ spawner: fakeSpawner(), cachedBinary: null })
    const check = provider.unavailable()
    children[0]!.emit('exit', 127)
    await expect(check).resolves.toBe(cloudflaredMissing(process.platform))
  })

  it('names only the install command of the current platform', () => {
    expect(cloudflaredMissing('darwin')).toContain('brew install cloudflared')
    expect(cloudflaredMissing('darwin')).not.toContain('winget')
    expect(cloudflaredMissing('win32')).toContain('winget install --id Cloudflare.cloudflared')
    expect(cloudflaredMissing('linux')).toContain('github.com/cloudflare/cloudflared')
  })
})

describe('start', () => {
  it('points cloudflared at the local port and returns the URL it prints', async () => {
    const provider = createCloudflaredProvider({ spawner: fakeSpawner() })
    const starting = provider.start({ port: 8123 })

    children[0]!.stderr.write(BANNER)
    const tunnel = await starting

    expect(tunnel.url).toBe('https://shy-forest-1234.trycloudflare.com')
    expect(calls[0]).toEqual({
      command: 'cloudflared',
      args: ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:8123'],
    })
  })

  it('finds the URL even when the banner arrives in pieces', async () => {
    const provider = createCloudflaredProvider({ spawner: fakeSpawner() })
    const starting = provider.start({ port: 8000 })

    // cloudflared splits the banner across several writes; looking chunk
    // by chunk would miss a URL cut in half.
    children[0]!.stderr.write('|  Visit it at: https://shy-forest')
    children[0]!.stderr.write('-1234.trycloudflare.com   |')

    await expect(starting).resolves.toMatchObject({
      url: 'https://shy-forest-1234.trycloudflare.com',
    })
  })

  it('reads the URL from stdout too, not only stderr', async () => {
    const provider = createCloudflaredProvider({ spawner: fakeSpawner() })
    const starting = provider.start({ port: 8000 })
    children[0]!.stdout.write(BANNER)
    await expect(starting).resolves.toMatchObject({ url: expect.stringContaining('trycloudflare') })
  })

  it('rejects when cloudflared dies before printing a URL', async () => {
    const provider = createCloudflaredProvider({ spawner: fakeSpawner() })
    const starting = provider.start({ port: 8000 })
    children[0]!.emit('exit', 1)
    await expect(starting).rejects.toThrow('exited with code 1')
  })

  it('rejects rather than hanging when no URL ever arrives', async () => {
    vi.useFakeTimers()
    const provider = createCloudflaredProvider({ spawner: fakeSpawner() })
    const starting = provider.start({ port: 8000 })

    // The handler is attached BEFORE advancing the clock: otherwise the
    // promise rejects in a tick with no handler and Node reports it as
    // unhandled.
    const rejects = expect(starting).rejects.toThrow('did not report a URL')
    await vi.advanceTimersByTimeAsync(31_000)
    await rejects
    expect(children[0]!.killed).toBe(true)
  })

  it('ignores output that arrives after it already resolved', async () => {
    const provider = createCloudflaredProvider({ spawner: fakeSpawner() })
    const starting = provider.start({ port: 8000 })
    children[0]!.stderr.write(BANNER)
    const tunnel = await starting

    // A late exit must not turn into an unhandled rejection.
    children[0]!.emit('exit', 0)
    expect(tunnel.url).toContain('trycloudflare')
  })

  it('stops the process and waits for it to actually exit', async () => {
    const provider = createCloudflaredProvider({ spawner: fakeSpawner() })
    const starting = provider.start({ port: 8000 })
    children[0]!.stderr.write(BANNER)
    const tunnel = await starting

    await tunnel.stop()
    expect(children[0]!.killed).toBe(true)
    expect(children[0]!.exitCode).toBe(0)
  })

  it('stop() is safe to call twice', async () => {
    const provider = createCloudflaredProvider({ spawner: fakeSpawner() })
    const starting = provider.start({ port: 8000 })
    children[0]!.stderr.write(BANNER)
    const tunnel = await starting

    await tunnel.stop()
    await expect(tunnel.stop()).resolves.toBeUndefined()
  })

  it('kills the process when the caller aborts', async () => {
    const controller = new AbortController()
    const provider = createCloudflaredProvider({ spawner: fakeSpawner() })
    const starting = provider.start({ port: 8000, signal: controller.signal })

    const rejects = expect(starting).rejects.toThrow('aborted')
    controller.abort()
    children[0]!.emit('exit', 0)

    await rejects
    expect(children[0]!.killed).toBe(true)
  })
})

describe('the child process keeps draining', () => {
  it('does not pause the pipes when it stops accumulating', async () => {
    // Removing the listeners and nothing else pauses the stream: Node stops
    // draining the pipe, it fills up, and cloudflared — which writes to
    // stderr blockingly — hangs forever on its next log line.
    const provider = createCloudflaredProvider({ spawner: fakeSpawner() })
    const starting = provider.start({ port: 8000 })
    children[0]!.stderr.write(BANNER)
    await starting

    // Someone is still listening: the stream never ends up paused.
    expect(children[0]!.stderr.listenerCount('data')).toBeGreaterThan(0)
    expect(children[0]!.stdout.listenerCount('data')).toBeGreaterThan(0)
  })

  it('swallows the logs that arrive after the URL instead of buffering them', async () => {
    const provider = createCloudflaredProvider({ spawner: fakeSpawner() })
    const starting = provider.start({ port: 8000 })
    children[0]!.stderr.write(BANNER)
    const tunnel = await starting

    // An hours-long tunnel: megabytes of heartbeats. It must not break
    // anything or resolve again.
    for (let i = 0; i < 500; i++) children[0]!.stderr.write(`heartbeat ${i}\n`)
    expect(tunnel.url).toBe('https://shy-forest-1234.trycloudflare.com')
  })
})

describe('install flow', () => {
  /** Spawner whose probes answer per command: a map of command -> exit code or 'error'. */
  function probing(answers: Record<string, number | 'error'>): Spawner {
    return (command, args) => {
      calls.push({ command, args })
      const child = new FakeChild()
      children.push(child)
      const answer = answers[command] ?? 'error'
      if (args[0] !== '--version') return child as unknown as ChildProcess
      setImmediate(() =>
        answer === 'error' ? child.emit('error', new Error('ENOENT')) : child.emit('exit', answer),
      )
      return child as unknown as ChildProcess
    }
  }

  it('does not offer an install when cloudflared is on PATH', async () => {
    const installer = vi.fn()
    const provider = createCloudflaredProvider({
      spawner: probing({ cloudflared: 0 }),
      installer,
      cachedBinary: null,
    })
    await expect(provider.unavailable()).resolves.toBeNull()
    expect(installer).not.toHaveBeenCalled()
  })

  it('uses the binary cached by a previous install, without asking again', async () => {
    const installer = vi.fn()
    const provider = createCloudflaredProvider({
      spawner: probing({ '/cache/laqi/bin/cloudflared': 0 }),
      installer,
      cachedBinary: '/cache/laqi/bin/cloudflared',
    })
    await expect(provider.unavailable()).resolves.toBeNull()
    expect(installer).not.toHaveBeenCalled()

    const starting = provider.start({ port: 8000 })
    await new Promise((r) => setImmediate(r))
    expect(calls.at(-1)!.command).toBe('/cache/laqi/bin/cloudflared')
    children.at(-1)!.stderr.write(BANNER)
    await starting
  })

  it('continues with the installed binary after a yes', async () => {
    const installer = vi.fn(async () => ({ installed: true as const, binary: '/cache/cf' }))
    const provider = createCloudflaredProvider({
      spawner: probing({ '/cache/cf': 0 }),
      installer,
      cachedBinary: null,
    })
    await expect(provider.unavailable()).resolves.toBeNull()
    expect(installer).toHaveBeenCalledOnce()
  })

  it('prints the manual command when the person declines', async () => {
    const installer = vi.fn(async () => ({ installed: false as const, reason: null }))
    const provider = createCloudflaredProvider({
      spawner: probing({}),
      installer,
      platform: 'darwin',
      cachedBinary: null,
    })
    await expect(provider.unavailable()).resolves.toBe(cloudflaredMissing('darwin'))
  })

  it('reports why a failed install failed, plus the manual command', async () => {
    const provider = createCloudflaredProvider({
      spawner: probing({}),
      installer: async () => ({ installed: false, reason: 'brew exited with code 1' }),
      platform: 'darwin',
      cachedBinary: null,
    })
    const message = await provider.unavailable()
    expect(message).toContain('brew exited with code 1')
    expect(message).toContain('brew install cloudflared')
  })

  it('never installs without an installer (non-TTY)', async () => {
    const provider = createCloudflaredProvider({
      spawner: probing({}),
      platform: 'win32',
      cachedBinary: null,
    })
    await expect(provider.unavailable()).resolves.toBe(cloudflaredMissing('win32'))
  })
})

describe('install that this terminal cannot see yet', () => {
  it('says to open a new terminal instead of repeating the install command', async () => {
    const provider = createCloudflaredProvider({
      spawner: (command, args) => {
        const child = new FakeChild()
        if (args[0] === '--version') setImmediate(() => child.emit('error', new Error('ENOENT')))
        void command
        return child as unknown as ChildProcess
      },
      installer: async () => ({ installed: true, binary: 'cloudflared' }),
      platform: 'win32',
      cachedBinary: null,
    })
    const message = await provider.unavailable()
    expect(message).toContain('Open a new terminal')
    expect(message).not.toContain('winget')
  })
})

describe('a downloaded binary that will not run', () => {
  it('reports the failure and the manual way, not a new terminal', async () => {
    const provider = createCloudflaredProvider({
      spawner: () => {
        const child = new FakeChild()
        setImmediate(() => child.emit('exit', 126))
        return child as unknown as ChildProcess
      },
      installer: async () => ({ installed: true, binary: '/cache/cf' }),
      platform: 'linux',
      cachedBinary: null,
    })
    const message = await provider.unavailable()
    expect(message).toContain('would not run')
    expect(message).not.toContain('new terminal')
  })
})
