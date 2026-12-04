import { spawn } from 'node:child_process'
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

/**
 * Installing the missing `cloudflared` binary for `--share`
 * ([ADR-0007](../decisions/0007-public-url.md): "detect it, guide the
 * install, or download it"). Everything with a side effect is injected so the
 * flow is tested without a network, a package manager or a terminal.
 */

export const RELEASES_URL = 'https://github.com/cloudflare/cloudflared/releases'

const LINUX_DOWNLOAD_BASE = 'https://github.com/cloudflare/cloudflared/releases/latest/download'

export type InstallPlan =
  | { kind: 'command'; command: string; args: string[]; display: string }
  | { kind: 'download'; url: string; dest: string }
  | { kind: 'manual' }

export type InstallEnv = {
  platform: NodeJS.Platform
  arch: string
  env: Record<string, string | undefined>
  home: string
}

export function currentInstallEnv(): InstallEnv {
  return { platform: process.platform, arch: process.arch, env: process.env, home: homedir() }
}

/** laqi-owned cache dir for the binary: `$XDG_CACHE_HOME` or `~/.cache`. */
export function cachedCloudflaredPath(target: Pick<InstallEnv, 'env' | 'home'>): string {
  const xdg = target.env.XDG_CACHE_HOME
  const base = xdg !== undefined && xdg.startsWith('/') ? xdg : join(target.home, '.cache')
  return join(base, 'laqi', 'bin', 'cloudflared')
}

export function linuxDownloadUrl(arch: string): string | null {
  if (arch === 'x64') return `${LINUX_DOWNLOAD_BASE}/cloudflared-linux-amd64`
  if (arch === 'arm64') return `${LINUX_DOWNLOAD_BASE}/cloudflared-linux-arm64`
  return null
}

/** The line a person can run themselves, per platform. */
export function manualInstructions(platform: NodeJS.Platform): string {
  if (platform === 'darwin') {
    return `brew install cloudflared   (needs Homebrew; without it, download from ${RELEASES_URL})`
  }
  if (platform === 'win32') return 'winget install --id Cloudflare.cloudflared'
  return `download the binary for your platform from ${RELEASES_URL}`
}

export function installPlan(target: InstallEnv, hasBrew: boolean): InstallPlan {
  if (target.platform === 'darwin') {
    return hasBrew
      ? {
          kind: 'command',
          command: 'brew',
          args: ['install', 'cloudflared'],
          display: 'brew install cloudflared',
        }
      : { kind: 'manual' }
  }
  if (target.platform === 'win32') {
    return {
      kind: 'command',
      command: 'winget',
      args: ['install', '--id', 'Cloudflare.cloudflared'],
      display: 'winget install --id Cloudflare.cloudflared',
    }
  }
  if (target.platform === 'linux') {
    const url = linuxDownloadUrl(target.arch)
    return url === null
      ? { kind: 'manual' }
      : { kind: 'download', url, dest: cachedCloudflaredPath(target) }
  }
  return { kind: 'manual' }
}

export type InstallDeps = {
  target: InstallEnv
  /** Asks a question and returns the raw answer. */
  ask: (question: string) => Promise<string>
  write: (text: string) => void
  hasCommand: (name: string) => Promise<boolean>
  /** Runs a command streaming its output; resolves with the exit code. */
  run: (command: string, args: string[]) => Promise<number>
  download: (url: string, dest: string) => Promise<void>
}

export type InstallResult =
  | { installed: true; binary: string }
  | { installed: false; reason: string | null }

/**
 * Offers the install and performs it on a yes. Never throws: any failure
 * becomes `installed: false` so the caller falls back to the manual command.
 */
export async function offerInstall(deps: InstallDeps): Promise<InstallResult> {
  const { target } = deps
  const plan = installPlan(
    target,
    target.platform === 'darwin' ? await deps.hasCommand('brew') : false,
  )
  if (plan.kind === 'manual') return { installed: false, reason: null }

  const what =
    plan.kind === 'command'
      ? `It will run: ${plan.display}`
      : `It will download ${plan.url}\nand save it to ${plan.dest}`
  deps.write(`${what}\n`)
  const answer = (await deps.ask('cloudflared is required for --share. Install it now? [Y/n] '))
    .trim()
    .toLowerCase()
  if (answer !== '' && answer !== 'y' && answer !== 'yes') return { installed: false, reason: null }

  try {
    if (plan.kind === 'command') {
      const code = await deps.run(plan.command, plan.args)
      if (code !== 0)
        return { installed: false, reason: `${plan.display} exited with code ${code}` }
      return { installed: true, binary: 'cloudflared' }
    }
    deps.write('Downloading...\n')
    await deps.download(plan.url, plan.dest)
    return { installed: true, binary: plan.dest }
  } catch (error) {
    return { installed: false, reason: error instanceof Error ? error.message : String(error) }
  }
}

/** Real download: temp file, ELF check, chmod 755, atomic rename. */
export const DOWNLOAD_TIMEOUT_MS = 120_000

/**
 * Trust model, chosen on purpose: HTTPS to github.com is the root of trust,
 * the same as the manual download the docs point to. The binary is the
 * `latest` release and is not checksum-verified or re-verified after caching.
 */
export async function downloadBinary(
  url: string,
  dest: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!url.startsWith('https://')) throw new Error(`refusing a non-https download: ${url}`)
  const response = await fetchImpl(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`download failed: HTTP ${response.status} for ${url}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  // A GitHub error page saved as an executable is worse than a failure.
  if (bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46) {
    throw new Error('the downloaded file is not a Linux executable')
  }
  await mkdir(dirname(dest), { recursive: true })
  const partial = `${dest}.part`
  try {
    await writeFile(partial, bytes)
    await chmod(partial, 0o755)
    await rename(partial, dest)
  } catch (error) {
    await rm(partial, { force: true })
    throw error
  }
}

/** Real side effects for a terminal session. Only build this when a person can answer. */
export function terminalInstallDeps(): InstallDeps {
  return {
    target: currentInstallEnv(),
    ask: (question) =>
      new Promise((resolve) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout })
        rl.question(question, (answer) => {
          rl.close()
          resolve(answer)
        })
        rl.once('close', () => resolve('n'))
      }),
    write: (text) => void process.stdout.write(text),
    hasCommand: (name) =>
      new Promise((resolve) => {
        const child = spawn(name, ['--version'], { stdio: 'ignore' })
        child.on('error', () => resolve(false))
        child.on('exit', (code) => resolve(code === 0))
      }),
    run: (command, args) =>
      new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: 'inherit' })
        child.on('error', reject)
        child.on('exit', (code) => resolve(code ?? 1))
      }),
    download: (url, dest) => downloadBinary(url, dest),
  }
}

/** True when a person is at the terminal: both ends are a TTY. */
export function isInteractive(): boolean {
  return process.stdin.isTTY === true && process.stdout.isTTY === true
}
