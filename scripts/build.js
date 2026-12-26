// Builds dist/countdown-timer.exe (or dist/countdown-timer on macOS/Linux): a single executable containing
// Node.js, the server and its pages. Requires Node.js 25.5 or newer (for --build-sea).
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const esbuild = require('esbuild')

const root = path.join(__dirname, '..')
const dist = path.join(root, 'dist')
const exeName = process.platform === 'win32' ? 'countdown-timer.exe' : 'countdown-timer'
const ASSETS = ['index.html', 'display.html', 'help.html', 'README.md']

const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 25 || (major === 25 && minor < 5)) {
  console.error(`Node.js 25.5 or newer is required to build the executable (found ${process.versions.node}).`)
  process.exit(1)
}

fs.rmSync(dist, { recursive: true, force: true })
fs.mkdirSync(dist, { recursive: true })

esbuild.buildSync({
  entryPoints: [path.join(root, 'control-server.js')],
  outfile: path.join(dist, 'server.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: `node${major}`,
  // Optional native speed-ups for ws; it works without them.
  external: ['bufferutil', 'utf-8-validate'],
  logLevel: 'warning',
})

const seaConfig = {
  main: path.join(dist, 'server.cjs'),
  output: path.join(dist, exeName),
  disableExperimentalSEAWarning: true,
  useCodeCache: false,
  assets: Object.fromEntries(ASSETS.map((name) => [name, path.join(root, name)])),
}
const configPath = path.join(dist, 'sea-config.json')
fs.writeFileSync(configPath, JSON.stringify(seaConfig, null, 2))

execFileSync(process.execPath, ['--build-sea', configPath], { stdio: 'inherit' })

fs.rmSync(configPath)
fs.rmSync(path.join(dist, 'server.cjs'))

const sizeMb = (fs.statSync(path.join(dist, exeName)).size / 1024 / 1024).toFixed(0)
console.log(`Built dist/${exeName} (${sizeMb} MB)`)
