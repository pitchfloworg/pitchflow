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

  // Deep ad-hoc sign embedded frameworks and Electron helper apps first.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' })

  // Sign bundled Swift native helpers with explicit stable identifier requirements AFTER --deep
  // so macOS TCC never logs "no signing identifier (-67062)" or breaks on rebuild.
  if (existsSync(binDir)) {
    for (const entry of readdirSync(binDir)) {
      const binPath = join(binDir, entry)
      const helperId = `com.pitchflow.app.${entry}`
      const helperReq = `=designated => identifier "${helperId}"`
      execFileSync(
        'codesign',
        ['--force', '--sign', '-', '--identifier', helperId, '-r', helperReq, binPath],
        { stdio: 'inherit' }
      )
    }
  }

  // Re-sign the main .app wrapper with a stable identifier designated requirement
  // (`designated => identifier "com.pitchflow.app"`) instead of an ephemeral CDHash so
  // macOS Accessibility permissions persist across app restarts, days of uptime, and updates.
  const appId = context.packager.appInfo.id || 'com.pitchflow.app'
  const appReq = `=designated => identifier "${appId}"`
  execFileSync(
    'codesign',
    ['--force', '--sign', '-', '--identifier', appId, '-r', appReq, appPath],
    { stdio: 'inherit' }
  )

  // Immediately verify strict deep signature integrity before DMG/ZIP packaging.
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' })
  console.log(`✓ Ad-hoc signed (identifier=${appId}) & strictly verified ${appPath}`)
}

export default adHocSign
