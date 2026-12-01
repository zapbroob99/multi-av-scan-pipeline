import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

// Reuse the contract generator's isolated TypeScript 5 parser.
const require = createRequire(new URL('./contracts/package.json', import.meta.url))
const ts = require('typescript')
const root = path.resolve(import.meta.dirname, '../src')
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'lib/tr.json'), 'utf8'))
const failures = []

function inspect(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) { inspect(file); continue }
    if (!/\.tsx?$/.test(file) || /\.test\./.test(file) || file.endsWith('api.generated.ts')) continue
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't') {
        const first = node.arguments[0]
        if (first && ts.isStringLiteral(first) && typeof catalog[first.text] !== 'string') {
          failures.push(`${path.relative(root, file)}: missing ${JSON.stringify(first.text)}`)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
}

for (const [english, translation] of Object.entries(catalog)) {
  if (!english || typeof translation !== 'string' || !translation.trim()) failures.push(`Empty translation: ${english}`)
}
inspect(root)
if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1 }
else console.log(`${Object.keys(catalog).length} console translations checked.`)
