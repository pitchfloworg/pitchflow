import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const WASM_DIR = join(process.cwd(), 'resources', 'wasm')

const ARTIFACTS = [
  {
    name: 'tinyasr-relaxed.wasm',
    url: 'https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr-relaxed.wasm',
    bytes: 1082719,
    sha256: '6e5703984f7df7751ee7a5e937fe02cfc422d8df75a2dde40fbc4f4ad2548e15'
  },
  {
    name: 'tinyasr-mt-relaxed.wasm',
    url: 'https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr-mt-relaxed.wasm',
    bytes: 1141222,
    sha256: '781369aef8abf6e08b7f17ef3d709f70840de10626db454adfffb78d79816d4a'
  }
]

const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex')

const verifyBuffer = (artifact, buf) => {
  if (buf.byteLength !== artifact.bytes) {
    throw new Error(
      `${artifact.name}: byte length mismatch (expected ${artifact.bytes}, got ${buf.byteLength})`
    )
  }
  const actualHash = sha256Hex(buf)
  if (actualHash !== artifact.sha256) {
    throw new Error(
      `${artifact.name}: SHA-256 mismatch (expected ${artifact.sha256}, got ${actualHash})`
    )
  }
  if (!WebAssembly.validate(buf)) {
    throw new Error(`${artifact.name}: WebAssembly.validate() returned false`)
  }
}

const main = async () => {
  mkdirSync(WASM_DIR, { recursive: true })

  for (const artifact of ARTIFACTS) {
    const dest = join(WASM_DIR, artifact.name)
    if (existsSync(dest)) {
      const existing = readFileSync(dest)
      try {
        verifyBuffer(artifact, existing)
        console.log(`✓ ${artifact.name} already present and verified (${artifact.bytes} bytes)`)
        continue
      } catch {
        console.log(`! Existing ${artifact.name} failed verification; re-downloading...`)
      }
    }

    console.log(`↓ Downloading ${artifact.name} from ${artifact.url}...`)
    const res = await fetch(artifact.url)
    if (!res.ok) {
      throw new Error(`Failed to fetch ${artifact.url}: HTTP ${res.status}`)
    }
    const buf = Buffer.from(await res.arrayBuffer())
    const partPath = `${dest}.part`
    try {
      verifyBuffer(artifact, buf)
      writeFileSync(partPath, buf)
      renameSync(partPath, dest)
      console.log(`✓ Verified & saved ${artifact.name} (${buf.byteLength} bytes, SHA-256 OK)`)
    } catch (err) {
      rmSync(partPath, { force: true })
      throw err
    }
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
