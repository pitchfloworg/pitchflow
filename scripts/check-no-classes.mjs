import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const violations = []
const inspectFile = (filePath) => {
  const source = readFileSync(filePath, 'utf8')
  const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind)
  const visit = (node) => {
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
      violations.push(`${filePath}:${line + 1}: Class syntax is forbidden in PitchFlow`)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (full.includes('public/worklets')) continue
    if (statSync(full).isDirectory()) walk(full)
    else if (/\.(ts|tsx)$/.test(entry)) inspectFile(full)
  }
}

walk('src')
if (violations.length > 0) {
  console.error(violations.join('\n'))
  process.exit(1)
}
console.log('✓ Zero classes found in src/**/*.{ts,tsx} (TypeScript AST verified)')
