import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = resolve(__dirname, '..')
const SRC_PNG = join(ROOT_DIR, 'build', 'icon-1024.png')
const OUT_ICO = join(ROOT_DIR, 'build', 'icon.ico')
const OUT_TRAY_WIN = join(ROOT_DIR, 'resources', 'tray', 'trayWin.png')
const SIZES = [16, 24, 32, 48, 64, 128, 256]

function buildIcoFromPngBuffers(entries) {
  // Standard ICO header (6 bytes) + N directory entries (16 bytes each) + PNG payloads
  const headerSize = 6
  const dirEntrySize = 16
  const dirTotalSize = entries.length * dirEntrySize
  let offset = headerSize + dirTotalSize

  const header = Buffer.alloc(headerSize)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: 1 = icon
  header.writeUInt16LE(entries.length, 4)

  const dirBuffers = []
  const payloadBuffers = []

  for (const { size, data } of entries) {
    const dir = Buffer.alloc(dirEntrySize)
    dir.writeUInt8(size >= 256 ? 0 : size, 0) // width (0 means 256)
    dir.writeUInt8(size >= 256 ? 0 : size, 1) // height (0 means 256)
    dir.writeUInt8(0, 2) // color count
    dir.writeUInt8(0, 3) // reserved
    dir.writeUInt16LE(1, 4) // color planes
    dir.writeUInt16LE(32, 6) // bits per pixel
    dir.writeUInt32LE(data.length, 8) // image size
    dir.writeUInt32LE(offset, 12) // image offset

    dirBuffers.push(dir)
    payloadBuffers.push(data)
    offset += data.length
  }

  return Buffer.concat([header, ...dirBuffers, ...payloadBuffers])
}

function main() {
  if (!existsSync(SRC_PNG)) {
    console.error(`Error: ${SRC_PNG} not found`)
    process.exit(1)
  }

  const workDir = mkdtempSync(join(tmpdir(), 'pitchflow-ico-'))
  try {
    const entries = []
    for (const size of SIZES) {
      const outPng = join(workDir, `icon-${size}.png`)
      execFileSync('sips', ['-s', 'format', 'png', '-z', String(size), String(size), SRC_PNG, '--out', outPng], {
        stdio: 'ignore'
      })
      entries.push({ size, data: readFileSync(outPng) })
    }

    const icoBuf = buildIcoFromPngBuffers(entries)
    writeFileSync(OUT_ICO, icoBuf)

    // Also generate a crisp 32x32 full-color tray icon for Windows system tray
    execFileSync('sips', ['-s', 'format', 'png', '-z', '32', '32', SRC_PNG, '--out', OUT_TRAY_WIN], {
      stdio: 'ignore'
    })

    console.log(`✓ Built ${OUT_ICO} (${icoBuf.length} bytes, sizes: ${SIZES.join(',')}) and ${OUT_TRAY_WIN}`)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

main()
