import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../../', import.meta.url))
function python(...args) {
  execFileSync('python3', ['-IB', ...args], { cwd, stdio: 'inherit' })
}

python('scripts/evidence.py', '--output', 'site/dist/replay')
python('scripts/package.py')
for (const name of ['baton.pyz', 'baton.pyz.sha256']) copyFileSync('../dist/' + name, 'dist/' + name)
mkdirSync('dist/licenses', {recursive: true})
for (const name of ['space-grotesk', 'jetbrains-mono']) {
  copyFileSync('node_modules/@fontsource-variable/' + name + '/LICENSE', 'dist/licenses/' + name + '.txt')
}
