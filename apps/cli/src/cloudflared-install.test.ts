import { describe, expect, it, vi } from 'vitest'
import {
  cachedCloudflaredPath,
  installPlan,
  linuxDownloadUrl,
  offerInstall,
  type InstallDeps,
  type InstallEnv,
} from './cloudflared-install'

const linux: InstallEnv = { platform: 'linux', arch: 'x64', env: {}, home: '/home/ana' }

function deps(overrides: Partial<InstallDeps> & { answer?: string } = {}): InstallDeps {
  return {
    target: linux,
    ask: vi.fn(async () => overrides.answer ?? ''),
    write: vi.fn(),
    hasCommand: vi.fn(async () => true),
    run: vi.fn(async () => 0),
    download: vi.fn(async () => {}),
    ...overrides,
  }
}

describe('cachedCloudflaredPath', () => {
  it('defaults to ~/.cache/laqi/bin/cloudflared', () => {
    expect(cachedCloudflaredPath(linux)).toBe('/home/ana/.cache/laqi/bin/cloudflared')
  })
  it('honours an absolute XDG_CACHE_HOME and ignores a relative one', () => {
    expect(cachedCloudflaredPath({ home: '/h', env: { XDG_CACHE_HOME: '/x' } })).toBe(
      '/x/laqi/bin/cloudflared',
    )
    expect(cachedCloudflaredPath({ home: '/h', env: { XDG_CACHE_HOME: 'rel' } })).toBe(
      '/h/.cache/laqi/bin/cloudflared',
    )
  })
})

describe('installPlan', () => {
  it('maps Node arch names to the release asset names', () => {
    expect(linuxDownloadUrl('x64')).toBe(
      'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64',
    )
    expect(linuxDownloadUrl('arm64')).toMatch(/cloudflared-linux-arm64$/)
    expect(linuxDownloadUrl('ia32')).toBeNull()
  })
  it('downloads into the cache on linux, never calling a package manager', () => {
    expect(installPlan(linux, true)).toEqual({
      kind: 'download',
      url: linuxDownloadUrl('x64'),
      dest: '/home/ana/.cache/laqi/bin/cloudflared',
    })
  })
  it('needs brew on macOS and falls back to manual without it', () => {
    const mac = { ...linux, platform: 'darwin' as const }
    expect(installPlan(mac, true)).toMatchObject({ kind: 'command', command: 'brew' })
    expect(installPlan(mac, false)).toEqual({ kind: 'manual' })
  })
  it('uses winget on Windows', () => {
    expect(installPlan({ ...linux, platform: 'win32' }, false)).toMatchObject({
      command: 'winget',
      args: ['install', '--id', 'Cloudflare.cloudflared'],
    })
  })
})

describe('offerInstall', () => {
  it('on yes (or Enter) downloads on linux and says where it goes and from which URL', async () => {
    const d = deps({ answer: '' })
    const result = await offerInstall(d)
    expect(result).toEqual({ installed: true, binary: '/home/ana/.cache/laqi/bin/cloudflared' })
    expect(d.download).toHaveBeenCalledWith(
      linuxDownloadUrl('x64'),
      '/home/ana/.cache/laqi/bin/cloudflared',
    )
    const said = vi.mocked(d.write).mock.calls.flat().join('')
    expect(said).toContain('/home/ana/.cache/laqi/bin/cloudflared')
    expect(said).toContain('https://github.com/cloudflare/cloudflared/releases/latest/download/')
    expect(d.ask).toHaveBeenCalledWith(
      'cloudflared is required for --share. Install it now? [Y/n] ',
    )
  })
  it('on no installs nothing', async () => {
    const d = deps({ answer: 'n' })
    expect(await offerInstall(d)).toEqual({ installed: false, reason: null })
    expect(d.download).not.toHaveBeenCalled()
    expect(d.run).not.toHaveBeenCalled()
  })
  it('runs the platform command on yes and reports a failing exit code', async () => {
    const d = deps({
      target: { ...linux, platform: 'darwin' },
      answer: 'y',
      run: vi.fn(async () => 1),
    })
    const result = await offerInstall(d)
    expect(d.run).toHaveBeenCalledWith('brew', ['install', 'cloudflared'])
    expect(result).toEqual({
      installed: false,
      reason: 'brew install cloudflared exited with code 1',
    })
  })
  it('turns a download error into a failed result instead of throwing', async () => {
    const d = deps({
      answer: 'y',
      download: vi.fn(async () => {
        throw new Error('offline')
      }),
    })
    expect(await offerInstall(d)).toEqual({ installed: false, reason: 'offline' })
  })
  it('does not even ask when there is no way to install (macOS without brew)', async () => {
    const d = deps({
      target: { ...linux, platform: 'darwin' },
      hasCommand: vi.fn(async () => false),
    })
    expect(await offerInstall(d)).toEqual({ installed: false, reason: null })
    expect(d.ask).not.toHaveBeenCalled()
  })
})
