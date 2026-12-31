import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * electron-builder afterPack hook:
 * Performs clean Apple Silicon ad-hoc code signing (`codesign --sign - --force --deep`)
 * WITHOUT `--timestamp` (which macOS 15+ rejects on ad-hoc signatures) before
 * electron-builder creates the final `.dmg` and `.zip` artifacts.
 */
const adHocSign = async (context) => {
  if (context.electronPlatformName !== 'darwin') {
    return
  }

  const appName = `${context.packager.appInfo.productFilename}.app`
  const appPath = join(context.appOutDir, appName)
  const binDir = join(appPath, 'Contents', 'Resources', 'bin')

  // Clear any Finder/quarantine extended attributes before signing.
  execFileSync('xattr', ['-cr', appPath], { stdio: 'inherit' })

  // Sign bundled Swift native helpers individually first with explicit identifiers
  // so macOS Sequoia TCC never logs "no signing identifier (-67062)" for spawned helpers.
  if (existsSync(binDir)) {
    for (const entry of readdirSync(binDir)) {
      const binPath = join(binDir, entry)
      const helperId = `com.pitchflow.app.${entry}`
      execFileSync('codesign', ['--force', '--sign', '-', '--identifier', helperId, binPath], {
        stdio: 'inherit'
      })
    }
  }

  // Deep ad-hoc sign the full .app bundle (frameworks, helpers, main binary).
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' })

  // Immediately verify strict deep signature integrity before DMG/ZIP packaging.
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' })
  console.log(`✓ Ad-hoc signed & strictly verified ${appPath}`)
}

export default adHocSign
