import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { KeyHookEvent } from '@shared/types/native'
import { createKeyHookBridge } from '../../src/main/libs/swift-key-hook'

const tempDirs: string[] = []

const createTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'pitchflow-keyhook-test-'))
  tempDirs.push(dir)
  return dir
}

const waitFor = async (
  predicate: () => boolean,
  timeoutMs = 3000,
  intervalMs = 20
): Promise<void> => {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`)
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('createKeyHookBridge self-healing permission recovery', () => {
  it('automatically respawns pitchflow-key-hook and reapplies config once Accessibility is granted', async () => {
    const dir = createTempDir()
    const flagFile = join(dir, 'trusted.flag')
    const configLogFile = join(dir, 'configs.log')
    const fakeBin = join(dir, 'fake-key-hook.mjs')

    // Fake helper mimicking macOS per-process cached AXIsProcessTrusted():
    // - `--check-only` reads `flagFile` freshly every time
    // - long-lived mode checks `flagFile` ONLY at startup (emits permission_denied if missing,
    //   emits ready if present), and records received `configure` commands to `configLogFile`.
    const script = `#!/usr/bin/env node
import { appendFileSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'

const trusted = existsSync(${JSON.stringify(flagFile)})
const ts = Date.now()

if (process.argv.includes('--check-only')) {
  process.stdout.write(JSON.stringify({ event: 'permissions', accessibility: trusted, inputMonitoring: trusted, ts }) + '\\n')
  process.exit(0)
}

if (trusted) {
  process.stdout.write(JSON.stringify({ event: 'ready', hotkey: 'fn', ts }) + '\\n')
} else {
  process.stdout.write(JSON.stringify({ event: 'permission_denied', accessibility: false, inputMonitoring: false, ts }) + '\\n')
}

const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  try {
    const msg = JSON.parse(trimmed)
    if (msg.cmd === 'configure') {
      appendFileSync(${JSON.stringify(configLogFile)}, JSON.stringify({ pid: process.pid, trusted, hotkey: msg.hotkey }) + '\\n')
    } else if (msg.cmd === 'quit') {
      process.exit(0)
    }
  } catch {
    // ignore
  }
})
`
    writeFileSync(fakeBin, script, 'utf8')
    chmodSync(fakeBin, 0o755)

    const events: KeyHookEvent[] = []
    const bridge = createKeyHookBridge({
      binPath: fakeBin,
      permissionWatchMs: 80,
      onEvent: (ev) => {
        events.push(ev)
      }
    })

    try {
      bridge.configure({
        hotkey: 'right_option',
        doubleTapHandsFree: true,
        swallowTrigger: true
      })
      bridge.start()

      await waitFor(() => events.some((ev) => ev.event === 'permission_denied'))
      const beforeGrant = await bridge.checkPermissions()
      expect(beforeGrant.accessibility).toBe(false)

      // Simulate user granting Accessibility in System Settings
      writeFileSync(flagFile, '1', 'utf8')

      // Background watch poller (or checkPermissions) must detect trust and respawn helper -> ready
      await waitFor(() => events.some((ev) => ev.event === 'ready'))

      const afterGrant = await bridge.checkPermissions()
      expect(afterGrant.accessibility).toBe(true)
      expect(bridge.isRunning()).toBe(true)

      // Verify the respawned (trusted) helper received the persisted right_option config
      const { readFileSync } = await import('node:fs')
      await waitFor(() => {
        if (!readFileSync(configLogFile, 'utf8')) return false
        const lines = readFileSync(configLogFile, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l) as { pid: number; trusted: boolean; hotkey: string })
        return lines.some((entry) => entry.trusted && entry.hotkey === 'right_option')
      })

      const entries = readFileSync(configLogFile, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as { pid: number; trusted: boolean; hotkey: string })
      expect(entries.some((entry) => !entry.trusted && entry.hotkey === 'right_option')).toBe(true)
      expect(entries.some((entry) => entry.trusted && entry.hotkey === 'right_option')).toBe(true)
    } finally {
      await bridge.stop()
    }
  })
})
