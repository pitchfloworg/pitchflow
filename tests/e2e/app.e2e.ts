import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import puppeteer, { type Browser, type Page } from 'puppeteer-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PillStatePayload } from '../../src/shared/types/dictation'
import type { PitchFlowApi } from '../../src/shared/types/ipc'

const require = createRequire(import.meta.url)
const electronPath = require('electron') as string

const CDP_PORT = 9222
const CDP_URL = `http://127.0.0.1:${CDP_PORT}`
const SCREENSHOT_DIR = join(process.cwd(), 'tests', 'e2e', 'screenshots')

interface BrowserWindowShape {
  pitchflow: PitchFlowApi
  document: {
    body: { innerText: string }
    documentElement: { classList: { contains: (name: string) => boolean } }
    querySelector: (sel: string) => { getAttribute: (name: string) => string | null } | null
    querySelectorAll: (sel: string) => { length: number }
  }
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const connectToElectron = async (timeoutMs = 20_000): Promise<Browser> => {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown = null
  while (Date.now() < deadline) {
    try {
      return await puppeteer.connect({
        browserURL: CDP_URL,
        defaultViewport: null,
        protocolTimeout: 60_000
      })
    } catch (err) {
      lastError = err
      await sleep(250)
    }
  }
  throw new Error(`Timed out connecting to Electron CDP on ${CDP_URL}: ${String(lastError)}`)
}

const waitForPages = async (
  browser: Browser,
  timeoutMs = 15_000
): Promise<{ mainPage: Page; pillPage: Page }> => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const pages = await browser.pages()
    const mainPage = pages.find((p) => p.url().includes('index.html'))
    const pillPage = pages.find((p) => p.url().includes('pill.html'))
    if (mainPage && pillPage) {
      return { mainPage, pillPage }
    }
    await sleep(200)
  }
  const urls = (await browser.pages()).map((p) => p.url())
  throw new Error(`Expected index.html and pill.html pages, found: ${urls.join(', ')}`)
}

describe('PitchFlow Real Electron E2E Suite', () => {
  let proc: ChildProcess | null = null
  let browser: Browser | null = null
  let mainPage: Page
  let pillPage: Page
  let tmpUserData = ''
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  let launchElapsedMs = 0

  beforeAll(async () => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true })
    tmpUserData = mkdtempSync(join(tmpdir(), 'pitchflow-e2e-'))
    const launchStart = Date.now()

    const childEnv: NodeJS.ProcessEnv = { ...process.env }
    delete childEnv.ELECTRON_RUN_AS_NODE
    childEnv.PITCHFLOW_E2E = '1'
    childEnv.PITCHFLOW_USER_DATA = tmpUserData

    proc = spawn(
      electronPath,
      [
        join(process.cwd(), 'out', 'main', 'index.js'),
        `--remote-debugging-port=${CDP_PORT}`,
        '--remote-debugging-address=127.0.0.1'
      ],
      {
        cwd: process.cwd(),
        env: childEnv,
        stdio: 'pipe'
      }
    )

    browser = await connectToElectron(25_000)
    const found = await waitForPages(browser, 15_000)
    mainPage = found.mainPage
    pillPage = found.pillPage
    launchElapsedMs = Date.now() - launchStart

    for (const [label, page] of [
      ['main', mainPage],
      ['pill', pillPage]
    ] as const) {
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(`[${label}] ${msg.text()}`)
        }
      })
      page.on('pageerror', (err) => {
        const message = err instanceof Error ? err.message : String(err)
        pageErrors.push(`[${label}] ${message}`)
      })
    }

    await mainPage.waitForSelector('[data-testid="onboarding-page"]', { timeout: 10_000 })
    await pillPage.waitForSelector('[data-pill-status]', { timeout: 10_000 })
  })

  afterAll(async () => {
    try {
      await browser?.disconnect()
    } catch {
      // ignore disconnect errors during teardown
    }
    if (proc && !proc.killed) {
      proc.kill('SIGTERM')
      await sleep(300)
      if (!proc.killed) {
        proc.kill('SIGKILL')
      }
    }
    if (tmpUserData) {
      rmSync(tmpUserData, { recursive: true, force: true })
    }
  })

  it('launches cleanly with both index.html and pill.html ready', () => {
    expect(launchElapsedMs).toBeGreaterThan(0)
    expect(launchElapsedMs).toBeLessThan(20_000)
  })

  it('completes the 5-step zero-login onboarding flow and captures all steps', async () => {
    await mainPage.waitForSelector('[data-testid="onboarding-welcome-next"]')
    await sleep(200)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '01-onboarding-welcome.png') })

    await mainPage.click('[data-testid="onboarding-welcome-next"]')
    await mainPage.waitForSelector('[data-testid="onboarding-permissions-next"]')
    await sleep(200)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '02-onboarding-permissions.png') })

    await mainPage.click('[data-testid="onboarding-permissions-next"]')
    await mainPage.waitForSelector('[data-testid="onboarding-models-next"]')
    await sleep(200)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '03-onboarding-models.png') })

    const skipBtn = await mainPage.$('[data-testid="onboarding-models-skip"]')
    if (skipBtn) {
      await skipBtn.click()
    } else {
      await mainPage.click('[data-testid="onboarding-models-next"]')
    }
    await mainPage.waitForSelector('[data-testid="onboarding-hotkey-next"]')
    await sleep(200)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '04-onboarding-hotkey.png') })

    await mainPage.click('[data-testid="onboarding-hotkey-next"]')
    await mainPage.waitForSelector('[data-testid="onboarding-finish"]')
    await sleep(200)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '05-onboarding-sandbox.png') })

    await mainPage.click('[data-testid="onboarding-finish"]')
    await mainPage.waitForSelector('[data-testid="nav-home"]', { timeout: 10_000 })
  })

  it('simulates a local dictation and updates Home via SWR invalidation', async () => {
    await mainPage.evaluate(async () => {
      const win = globalThis as unknown as BrowserWindowShape
      await win.pitchflow.e2e?.simulateDictation(
        'Ship PitchFlow at seventy eight milliseconds flat — zero cloud, zero lag.',
        78
      )
    })

    await mainPage.waitForSelector('[data-testid="history-item"]', { timeout: 8_000 })
    const bodyText = await mainPage.evaluate(() => {
      const win = globalThis as unknown as BrowserWindowShape
      return win.document.body.innerText
    })
    expect(bodyText).toContain('Ship PitchFlow at seventy eight milliseconds flat')
    expect(bodyText).toContain('78ms')

    await sleep(200)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '06-dashboard-home.png') })
  })

  it('persists Personal Dictionary entries across page reload', async () => {
    await mainPage.click('[data-testid="nav-dictionary"]')
    await mainPage.waitForSelector('[data-testid="dictionary-term-input"]')

    await mainPage.type('[data-testid="dictionary-term-input"]', 'shadcn')
    await mainPage.type('[data-testid="dictionary-replacement-input"]', 'shadcn/ui')
    await mainPage.click('[data-testid="dictionary-add-btn"]')

    await mainPage.waitForFunction(
      () => (globalThis as unknown as BrowserWindowShape).document.body.innerText.includes('shadcn/ui'),
      { timeout: 5_000 }
    )
    await sleep(150)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '07-dashboard-dictionary.png') })

    await mainPage.reload({ waitUntil: 'networkidle0' })
    await mainPage.waitForSelector('[data-testid="nav-dictionary"]', { timeout: 10_000 })
    await mainPage.click('[data-testid="nav-dictionary"]')
    await mainPage.waitForFunction(
      () => (globalThis as unknown as BrowserWindowShape).document.body.innerText.includes('shadcn/ui'),
      { timeout: 5_000 }
    )
  })

  it('creates Snippets cleanly', async () => {
    await mainPage.click('[data-testid="nav-snippets"]')
    await mainPage.waitForSelector('[data-testid="snippet-new-btn"]')

    await mainPage.click('[data-testid="snippet-new-btn"]')
    await mainPage.waitForSelector('[data-testid="snippet-trigger-input"]')
    await mainPage.type('[data-testid="snippet-trigger-input"]', 'cal link')
    await mainPage.type('[data-testid="snippet-expansion-input"]', 'https://cal.com/pitchflow')
    await mainPage.click('[data-testid="snippet-save-btn"]')

    await mainPage.waitForFunction(
      () =>
        (globalThis as unknown as BrowserWindowShape).document.body.innerText.includes(
          'https://cal.com/pitchflow'
        ),
      { timeout: 5_000 }
    )
    await sleep(150)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '08-dashboard-snippets.png') })
  })

  it('toggles Dark / Light theme in Tweaks and persists .dark class', async () => {
    await mainPage.click('[data-testid="nav-tweaks"]')
    await mainPage.waitForSelector('[data-testid="theme-dark"]')
    await sleep(150)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '09-dashboard-tweaks-light.png') })

    await mainPage.click('[data-testid="theme-dark"]')
    await mainPage.waitForFunction(
      () =>
        (globalThis as unknown as BrowserWindowShape).document.documentElement.classList.contains(
          'dark'
        ),
      { timeout: 5_000 }
    )
    await sleep(200)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '10-dashboard-tweaks-dark.png') })

    await mainPage.click('[data-testid="theme-light"]')
    await mainPage.waitForFunction(
      () =>
        !(globalThis as unknown as BrowserWindowShape).document.documentElement.classList.contains(
          'dark'
        ),
      { timeout: 5_000 }
    )
  })

  it('renders all 38 TinyASR language packs in Models and filters via search', async () => {
    await mainPage.click('[data-testid="nav-models"]')
    await mainPage.waitForSelector('[data-testid="model-pack-row"]')

    const totalRows = await mainPage.$$eval(
      '[data-testid="model-pack-row"]',
      (els) => els.length
    )
    expect(totalRows).toBe(38)
    await sleep(150)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '11-dashboard-models.png') })

    await mainPage.type('[data-testid="models-search-input"]', 'hindi')
    await mainPage.waitForFunction(
      () =>
        (globalThis as unknown as BrowserWindowShape).document.querySelectorAll(
          '[data-testid="model-pack-row"]'
        ).length === 1,
      { timeout: 5_000 }
    )
  })

  it('renders Scratchpad with live local telemetry', async () => {
    await mainPage.click('[data-testid="nav-scratchpad"]')
    await mainPage.waitForSelector('[data-testid="scratchpad-textarea"]')
    await mainPage.type(
      '[data-testid="scratchpad-textarea"]',
      'Testing PitchFlow local offline dictation telemetry.'
    )
    await sleep(150)
    await mainPage.screenshot({ path: join(SCREENSHOT_DIR, '12-dashboard-scratchpad.png') })
  })

  it('renders all key Floating Resonance Pill micro-states cleanly', async () => {
    const pushPillState = async (payload: PillStatePayload) => {
      await mainPage.evaluate(async (state) => {
        const win = globalThis as unknown as BrowserWindowShape
        await win.pitchflow.e2e?.setPillState(state)
      }, payload)
      await pillPage.waitForFunction(
        (expected: string) =>
          (globalThis as unknown as BrowserWindowShape).document
            .querySelector('[data-pill-status]')
            ?.getAttribute('data-pill-status') === expected,
        { timeout: 5_000 },
        payload.status
      )
      await sleep(220)
    }

    await pushPillState({
      status: 'listening',
      language: 'en',
      codeSpeakActive: false,
      whisperActive: false,
      ghostText: 'Ship PitchFlow at eighty milliseconds flat',
      levels: [0.22, 0.48, 0.85, 0.96, 0.72, 0.88, 0.56, 0.34, 0.18],
      showGhostSubtitles: true,
      showLatencyBadge: true
    })
    await pillPage.screenshot({
      path: join(SCREENSHOT_DIR, '13-pill-listening.png'),
      omitBackground: true
    })

    await pushPillState({
      status: 'handsfree',
      language: 'en',
      codeSpeakActive: false,
      whisperActive: false,
      ghostText: 'Hands-free continuous studio dictation mode',
      startedAt: Date.now() - 12_000,
      levels: [0.3, 0.65, 0.9, 0.75, 0.82, 0.5, 0.28, 0.4, 0.2],
      showGhostSubtitles: true,
      showLatencyBadge: true
    })
    await pillPage.screenshot({
      path: join(SCREENSHOT_DIR, '14-pill-handsfree.png'),
      omitBackground: true
    })

    await pushPillState({
      status: 'processing',
      language: 'en',
      codeSpeakActive: false,
      whisperActive: false,
      ghostText: ''
    })
    await pillPage.screenshot({
      path: join(SCREENSHOT_DIR, '15-pill-processing.png'),
      omitBackground: true
    })

    await pushPillState({
      status: 'injected',
      language: 'en',
      codeSpeakActive: false,
      whisperActive: false,
      ghostText: '',
      inferenceMs: 78,
      showLatencyBadge: true
    })
    await pillPage.screenshot({
      path: join(SCREENSHOT_DIR, '16-pill-injected.png'),
      omitBackground: true
    })

    await pushPillState({
      status: 'copied-fallback',
      language: 'en',
      codeSpeakActive: false,
      whisperActive: false,
      ghostText: ''
    })
    await pillPage.screenshot({
      path: join(SCREENSHOT_DIR, '17-pill-copied-fallback.png'),
      omitBackground: true
    })
  })

  it('has zero console.error and zero pageerror across Dashboard and Pill windows', () => {
    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
  })
})
