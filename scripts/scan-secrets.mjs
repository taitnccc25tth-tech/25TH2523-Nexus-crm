#!/usr/bin/env node
/**
 * Scans the workspace for likely secrets before packaging.
 * Guard rail only: revoking a leaked credential is still mandatory.
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptPath = fileURLToPath(import.meta.url)
const root = path.resolve(path.dirname(scriptPath), '..')
const SKIP_DIRS = new Set(['node_modules', 'dist', 'lib', '.git', 'uploads', 'submission', 'coverage', '.vscode'])
const ALLOWED_EXT = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.md', '.sql', '.html', '.css', '.yml', '.yaml', '.ps1', '.sh', '.example'])
const ALLOWED_NAMES = new Set(['.gitignore', '.env.example'])
const SKIP_FILES = new Set(['.env', '.env.local', '.secret.local'])
const PATTERNS = [
  { name: 'Google API key', regex: /AIza[0-9A-Za-z_-]{35}/ },
  { name: 'Gemini key prefix', regex: /AQ\.[A-Za-z0-9_-]{20,}/ },
  { name: 'Private key block', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'Gemini secret assignment', regex: /GEMINI_API_KEY\s*=\s*(?!your-|<|$)[A-Za-z0-9_-]{16,}/ },
]

function shouldScan(base) {
  if (base === path.basename(scriptPath)) return false
  if (SKIP_FILES.has(base)) return false
  if (base.endsWith('.log')) return false
  if (ALLOWED_NAMES.has(base)) return true
  return ALLOWED_EXT.has(path.extname(base).toLowerCase())
}

async function walk(directory, files = []) {
  const entries = await readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await walk(path.join(directory, entry.name), files)
    } else if (entry.isFile() && shouldScan(entry.name)) {
      files.push(path.join(directory, entry.name))
    }
  }
  return files
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length
}

const findings = []
const files = await walk(root)
for (const file of files) {
  const info = await stat(file)
  if (info.size > 2_000_000) continue
  const text = await readFile(file, 'utf8')
  for (const pattern of PATTERNS) {
    const match = pattern.regex.exec(text)
    if (!match) continue
    findings.push({ file: path.relative(root, file), line: lineOf(text, match.index), kind: pattern.name })
  }
}

for (const localFile of ['.env', '.env.local', path.join('server', '.env')]) {
  try {
    await stat(path.join(root, localFile))
    console.warn(`WARN local-only file present (must never be packaged): ${localFile}`)
  } catch {
    // absent is fine
  }
}

if (findings.length === 0) {
  console.log(`PASS scanned ${files.length} files; no high-confidence secret pattern found.`)
  process.exit(0)
}

console.error(`FAIL ${findings.length} potential secret(s):`)
for (const finding of findings) {
  console.error(`  ${finding.kind} at ${finding.file}:${finding.line}`)
}
console.error('Revoke/rotate the credential; deleting the line alone is not enough.')
process.exit(1)
