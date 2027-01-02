import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import puppeteer from 'puppeteer-core'

const ROOT_DIR = resolve(import.meta.dirname, '..')
const UNPACKED_DIR = join(ROOT_DIR, 'dist', 'win-unpacked')
const EXE_PATH = join(UNPACKED_DIR, 'PitchFlow.exe')
const KEY_HOOK_EXE = join(UNPACKED_DIR, 'resources', 'bin', 'pitchflow-key-hook.exe')
const PASTE_EXE = join(UNPACKED_DIR, 'resources', 'bin', 'pitchflow-paste.exe')
const WASM_DIR = join(UNPACKED_DIR, 'resources', 'wasm')
const TRAY_DIR = join(UNPACKED_DIR, 'resources', 'tray')

const assert = (cond, msg) => {
  if (!cond) {
    throw new Error(`Windows smoke test failed: ${msg}`)
  }
}

async function testKeyHookProtocol() {
  console.log('1) Testing pitchflow-key-hook.exe --check-only...')
  const checkOut = execFileSync(KEY_HOOK_EXE, ['--check-only'], {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true
  }).trim()
  const checkJson = JSON.parse(checkOut)
  assert(checkJson.event === 'permissions', `unexpected check-only event: ${checkOut}`)
  assert(checkJson.accessibility === true, `expected accessibility:true, got ${checkOut}`)
  assert(checkJson.inputMonitoring === true, `expected inputMonitoring:true, got ${checkOut}`)
  console.log('   ✓ --check-only:', checkOut)

  console.log('2) Testing pitchflow-key-hook.exe live stdin/stdout JSON protocol...')
  await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(KEY_HOOK_EXE, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    let gotReady = false
    let gotPermissions = false

    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // ignore
      }
      rejectPromise(new Error(`Timed out waiting for key-hook protocol (stdout=${stdout})`))
    }, 8000)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      for (const rawLine of stdout.split(/\r?\n/)) {
        const line = rawLine.trim()
        if (!line) continue
        try {
          const ev = JSON.parse(line)
          if (ev.event === 'ready' && !gotReady) {
            gotReady = true
            child.stdin.write(JSON.stringify({ cmd: 'configure', hotkey: 'right_alt' }) + '\n')
            child.stdin.write(JSON.stringify({ cmd: 'check_permissions' }) + '\n')
          } else if (ev.event === 'permissions' && !gotPermissions) {
            gotPermissions = true
            child.stdin.write(JSON.stringify({ cmd: 'quit' }) + '\n')
            child.stdin.end()
          }
        } catch {
          // Wait for complete line
        }
      }
    })

    child.on('error', (err) => {
      clearTimeout(timer)
      rejectPromise(err)
    })

    child.on('exit', (code) => {
      clearTimeout(timer)
      if (!gotReady || !gotPermissions || code !== 0) {
        rejectPromise(
          new Error(
            `key-hook protocol failed: code=${code} gotReady=${gotReady} gotPermissions=${gotPermissions} stdout=${stdout}`
          )
        )
        return
      }
      console.log('   ✓ key-hook ready + configure + check_permissions + clean quit (exit 0)')
      resolvePromise()
    })
  })
}

function testPasteHelper() {
  console.log('3) Testing pitchflow-paste.exe context & empty inject...')
  const ctxOut = execFileSync(PASTE_EXE, ['context'], {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true
  }).trim()
  const ctxJson = JSON.parse(ctxOut)
  assert(ctxJson.accessibility === true, `expected accessibility:true, got ${ctxOut}`)
  assert(typeof ctxJson.isEditable === 'boolean', `expected boolean isEditable, got ${ctxOut}`)
  assert(typeof ctxJson.caretSource === 'string', `expected string caretSource, got ${ctxOut}`)
  console.log('   ✓ context:', ctxOut)

  const injectOut = execFileSync(PASTE_EXE, ['inject', '--mode', 'auto'], {
    input: '',
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true
  }).trim()
  const injectJson = JSON.parse(injectOut)
  assert(injectJson.ok === true && injectJson.chars === 0, `unexpected empty inject: ${injectOut}`)
  console.log('   ✓ empty inject:', injectOut)
}

async function waitForCdp(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`)
      if (res.ok) {
        return await res.json()
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for packaged PitchFlow.exe CDP on port ${port}`)
}

async function testPackagedElectronApp() {
  console.log('4) Testing packaged PitchFlow.exe real launch on Windows...')
  const userDataDir = mkdtempSync(join(tmpdir(), 'pitchflow-win-smoke-'))
  const debugPort = 9337
  const child = spawn(EXE_PATH, [`--remote-debugging-port=${debugPort}`], {
    env: {
      ...process.env,
      PITCHFLOW_USER_DATA: userDataDir,
      PITCHFLOW_E2E: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let stderr = ''
  child.stderr.on('data', (d) => {
    stderr += d.toString()
  })

  let browser = null
  try {
    const version = await waitForCdp(debugPort)
    browser = await puppeteer.connect({ browserWSEndpoint: version.webSocketDebuggerUrl })

    const deadline = Date.now() + 15000
    let mainPage = null
    let pillPage = null
    while (Date.now() < deadline && (!mainPage || !pillPage)) {
      const pages = await browser.pages()
      for (const p of pages) {
        const url = p.url()
        if (url.includes('index.html')) mainPage = p
        if (url.includes('pill.html')) pillPage = p
      }
      if (!mainPage || !pillPage) {
        await new Promise((r) => setTimeout(r, 250))
      }
    }

    assert(mainPage !== null, 'Dashboard index.html window did not open')
    assert(pillPage !== null, 'Floating pill.html window did not open')

    const errors = []
    mainPage.on('pageerror', (err) => errors.push(`main pageerror: ${err.message}`))
    pillPage.on('pageerror', (err) => errors.push(`pill pageerror: ${err.message}`))

    await mainPage.waitForFunction(
      () => Boolean(window.pitchflow) && document.body.innerText.trim().length > 20,
      { timeout: 15000 }
    )

    const info = await mainPage.evaluate(async () => {
      const api = window.pitchflow
      const settings = await api.settings.get()
      const perms = await api.system.getPermissions()
      const catalog = await api.models.catalog()
      return {
        platform: api.platform,
        defaultHotkey: settings.hotkey,
        accessibility: perms.accessibility,
        packCount: catalog.filter((e) => e.kind === 'asr').length,
        hasEnPack: catalog.some((e) => e.id === 'en' && e.rawFile === 'en.tzf'),
        bodyText: document.body.innerText.slice(0, 300)
      }
    })

    console.log('   ✓ Packaged Windows app runtime state:', JSON.stringify(info))
    assert(info.platform === 'win32', `expected platform=win32, got ${info.platform}`)
    assert(info.defaultHotkey === 'right_alt', `expected defaultHotkey=right_alt, got ${info.defaultHotkey}`)
    assert(info.accessibility === true, `expected accessibility=true on Windows, got ${info.accessibility}`)
    assert(info.packCount === 39, `expected 39 ASR packs, got ${info.packCount}`)
    assert(info.hasEnPack === true, 'missing default en.tzf pack')
    assert(info.bodyText.includes('PC'), `expected Windows PC copy in welcome screen, got: ${info.bodyText}`)
    assert(errors.length === 0, `page errors detected: ${errors.join('; ')}`)
    console.log('   ✓ Dashboard + Pill rendered cleanly on Windows with zero errors!')
  } finally {
    if (browser) {
      await browser.disconnect().catch(() => {})
    }
    try {
      child.kill()
    } catch {
      // ignore
    }
    await new Promise((r) => setTimeout(r, 500))
    rmSync(userDataDir, { recursive: true, force: true })
    if (stderr.includes('Uncaught Exception') || stderr.includes('FATAL')) {
      throw new Error(`Electron main stderr reported crash: ${stderr}`)
    }
  }
}

async function main() {
  for (const required of [
    EXE_PATH,
    KEY_HOOK_EXE,
    PASTE_EXE,
    join(WASM_DIR, 'tinyasr-relaxed.wasm'),
    join(WASM_DIR, 'tinyasr-mt-relaxed.wasm'),
    join(TRAY_DIR, 'trayWin.png')
  ]) {
    assert(existsSync(required), `Missing packaged Windows asset: ${required}`)
  }

  await testKeyHookProtocol()
  testPasteHelper()
  await testPackagedElectronApp()
  console.log('✓ ALL WINDOWS PACKAGED RUNTIME SMOKE TESTS PASSED!')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
