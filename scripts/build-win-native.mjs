import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = resolve(__dirname, '..')
const SRC_DIR = join(ROOT_DIR, 'native', 'windows')
const OUT_DIR = join(ROOT_DIR, 'resources', 'bin', 'win32-x64')

const TARGETS = [
  {
    name: 'pitchflow-key-hook',
    src: 'pitchflow-key-hook.cpp',
    libs: ['-luser32', '-lshell32'],
    msvcLibs: ['user32.lib', 'shell32.lib']
  },
  {
    name: 'pitchflow-paste',
    src: 'pitchflow-paste.cpp',
    libs: ['-luser32', '-lgdi32', '-lshell32', '-lole32', '-loleaut32', '-luuid'],
    msvcLibs: ['user32.lib', 'gdi32.lib', 'shell32.lib', 'ole32.lib', 'oleaut32.lib']
  }
]

function hasCommand(cmd) {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function findZig() {
  if (hasCommand('zig')) {
    return 'zig'
  }
  const localZig = join(homedir(), '.local', 'bin', 'zig')
  if (existsSync(localZig)) {
    return localZig
  }
  return null
}

function detectCompiler() {
  if (process.env.WIN_CXX && hasCommand(process.env.WIN_CXX)) {
    return { kind: 'mingw', bin: process.env.WIN_CXX }
  }
  if (hasCommand('x86_64-w64-mingw32-g++')) {
    return { kind: 'mingw', bin: 'x86_64-w64-mingw32-g++' }
  }
  if (process.platform === 'win32') {
    if (hasCommand('cl')) {
      return { kind: 'msvc', bin: 'cl' }
    }
    if (hasCommand('g++')) {
      return { kind: 'mingw', bin: 'g++' }
    }
  }
  const zigBin = findZig()
  if (zigBin) {
    return { kind: 'zig', bin: zigBin }
  }
  return null
}

function isUpToDate(srcPath, outPath) {
  if (!existsSync(outPath)) return false
  try {
    return statSync(outPath).mtimeMs >= statSync(srcPath).mtimeMs && statSync(outPath).size > 0
  } catch {
    return false
  }
}

function main() {
  mkdirSync(OUT_DIR, { recursive: true })
  const force = process.argv.includes('--force') || process.env.FORCE_REBUILD === '1'

  const pendingTargets = TARGETS.filter((target) => {
    const srcPath = join(SRC_DIR, target.src)
    const outPath = join(OUT_DIR, `${target.name}.exe`)
    if (!existsSync(srcPath)) {
      console.error(`Error: missing Windows source file: ${srcPath}`)
      process.exit(1)
    }
    if (!force && isUpToDate(srcPath, outPath)) {
      console.log(`✓ Up-to-date ${outPath}`)
      return false
    }
    return true
  })

  if (pendingTargets.length === 0) {
    return
  }

  const compiler = detectCompiler()
  if (!compiler) {
    console.error(
      'Error: No Windows x64 C++ compiler found.\n' +
        '  - On macOS: install Zig (https://ziglang.org/download/) or `brew install mingw-w64`\n' +
        '  - On Linux: sudo apt install g++-mingw-w64-x86-64 (or install Zig)\n' +
        '  - On Windows: install Visual Studio Build Tools (cl.exe) or MinGW-w64 (g++)'
    )
    process.exit(1)
  }

  for (const target of pendingTargets) {
    const srcPath = join(SRC_DIR, target.src)
    const outPath = join(OUT_DIR, `${target.name}.exe`)

    if (compiler.kind === 'zig') {
      const args = [
        'c++',
        '-target',
        'x86_64-windows-gnu',
        '-std=c++17',
        '-O2',
        '-s',
        '-Wall',
        '-Wextra',
        '-municode',
        '-Wl,--subsystem,windows',
        srcPath,
        '-o',
        outPath,
        ...target.libs
      ]
      console.log(`→ Compiling ${target.name}.exe with ${compiler.bin} c++ (x86_64-windows-gnu)...`)
      execFileSync(compiler.bin, args, { stdio: 'inherit' })
    } else if (compiler.kind === 'mingw') {
      const args = [
        '-std=c++17',
        '-O2',
        '-Wall',
        '-Wextra',
        '-municode',
        '-mwindows',
        '-static',
        '-static-libgcc',
        '-static-libstdc++',
        '-D_WIN32_WINNT=0x0A00',
        srcPath,
        '-o',
        outPath,
        ...target.libs
      ]
      console.log(`→ Compiling ${target.name}.exe with ${compiler.bin}...`)
      execFileSync(compiler.bin, args, { stdio: 'inherit' })
    } else {
      const args = [
        '/nologo',
        '/std:c++17',
        '/O2',
        '/EHsc',
        '/MT',
        '/DUNICODE',
        '/D_UNICODE',
        '/D_WIN32_WINNT=0x0A00',
        srcPath,
        `/Fe:${outPath}`,
        '/link',
        '/SUBSYSTEM:WINDOWS',
        ...target.msvcLibs
      ]
      console.log(`→ Compiling ${target.name}.exe with MSVC cl.exe...`)
      execFileSync(compiler.bin, args, { stdio: 'inherit', cwd: OUT_DIR })
      const objPath = join(OUT_DIR, `${target.name}.obj`)
      if (existsSync(objPath)) {
        unlinkSync(objPath)
      }
    }

    console.log(`✓ Built ${outPath}`)
  }
}

main()
