const express = require('express')
const { WebSocketServer } = require('ws')
const http = require('http')
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const { execFile } = require('child_process')

// When packaged as a single executable the pages are embedded assets and data lives next to the .exe.
const sea = (() => {
  try {
    const mod = require('node:sea')
    return mod.isSea() ? mod : null
  } catch (_err) {
    return null
  }
})()
const APP_DIR = sea ? path.dirname(process.execPath) : __dirname

function argValue(name) {
  const idx = process.argv.indexOf(name)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

const PORT = Number(argValue('--port') || process.env.PORT || 3000)
const OPEN_BROWSER = sea ? !process.argv.includes('--no-browser') : process.argv.includes('--open')
const DATA_DIR = process.env.DATA_DIR || path.join(APP_DIR, 'data')
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads')
const STATE_FILE = path.join(DATA_DIR, 'state.json')

fs.mkdirSync(UPLOAD_DIR, { recursive: true })

function defaultSettings() {
  return {
    mode: 'duration',
    durHours: '0',
    durMinutes: '5',
    durSeconds: '0',
    targetTime: '',
    timeFormat: 'hh:mm:ss',
    bgColor: '#000000',
    textColor: '#ffffff',
    fontFamily: 'system',
    fontCustom: '',
    timerSize: 20,
    timerBold: true,
    fadeToBlackSeconds: 5,
    fadeTo: 'background',
    backgroundImageUrl: '',
    centerBlockEnabled: true,
    obsTransparent: true,
    showStatus: false,
    messageText: '',
    messageSize: 4,
    messageUseTextColor: true,
    messageColor: '#ffffff',
    messageBold: false,
    messageItalic: false,
    subMessageText: '',
    subMessageSize: 4,
    subMessageUseTextColor: true,
    subMessageColor: '#ffffff',
    subMessageBold: false,
    subMessageItalic: false,
    subMessageGap: 1,
    logoEnabled: false,
    logoUrl: '',
    logoPosition: 'above-timer',
    logoSize: 20,
    logoOffsetX: 50,
    logoOffsetY: 50,
    logoMargin: 3,
    logoOpacity: 100,
    overlayMargin: 3,
    overlays: [],
    alert1Enabled: false,
    alert1Minutes: 10,
    alert1Seconds: 0,
    alert1Bg: '#880000',
    alert1Text: '#ffffff',
    alert2Enabled: false,
    alert2Minutes: 5,
    alert2Seconds: 0,
    alert2Bg: '#ff0000',
    alert2Text: '#ffffff',
  }
}

const MAX_OVERLAYS = 8

function defaultOverlay() {
  return {
    enabled: true,
    text: '',
    position: 'top-left',
    offsetX: 50,
    offsetY: 50,
    margin: 3,
    size: 4,
    useTextColor: true,
    color: '#ffffff',
    bold: false,
    italic: false,
    showClock: false,
    clockTimeZone: '',
    clockFormat: '24h',
    clockSeconds: false,
    clockSize: 4,
    clockSameLine: false,
  }
}

function normalizeSettings(incoming) {
  const s = Object.assign(defaultSettings(), incoming)
  s.overlays = (Array.isArray(s.overlays) ? s.overlays : [])
    .filter((o) => o && typeof o === 'object')
    .slice(0, MAX_OVERLAYS)
    .map((o) => Object.assign(defaultOverlay(), { margin: Number(s.overlayMargin) || 3 }, o))
  // Older versions embedded the background image as a data URL under a different key.
  if (!s.backgroundImageUrl && typeof s.backgroundImageDataUrl === 'string') {
    s.backgroundImageUrl = s.backgroundImageDataUrl
  }
  delete s.backgroundImageDataUrl
  return s
}

let settings = defaultSettings()
let presets = []

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    if (raw.settings && typeof raw.settings === 'object') settings = normalizeSettings(raw.settings)
    if (Array.isArray(raw.presets)) {
      presets = raw.presets.map((p) => ({ name: p.name, settings: normalizeSettings(p.settings) }))
    }
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`Could not read ${STATE_FILE}: ${err.message}`)
  }
}

let saveTimeout = null
function scheduleSave() {
  if (saveTimeout) clearTimeout(saveTimeout)
  saveTimeout = setTimeout(() => {
    saveTimeout = null
    const tmp = `${STATE_FILE}.tmp`
    fs.writeFile(tmp, JSON.stringify({ settings, presets }, null, 2), (err) => {
      if (err) return console.error(`Failed to save state: ${err.message}`)
      fs.rename(tmp, STATE_FILE, (renameErr) => {
        if (renameErr) console.error(`Failed to save state: ${renameErr.message}`)
      })
    })
  }, 300)
}

loadState()

// ---------------------------------------------------------------------------
// Timer (authoritative on the server so every display stays in sync)
// ---------------------------------------------------------------------------

// state: idle | running | paused | stopped | finished
let timer = { state: 'idle', endsAt: null, remainingMs: null, finishedAt: null }

function durationMsFromSettings(s) {
  const h = parseInt(s.durHours, 10) || 0
  const m = parseInt(s.durMinutes, 10) || 0
  const sec = parseInt(s.durSeconds, 10) || 0
  return ((h * 60 + m) * 60 + sec) * 1000
}

function targetTimestampFromTime(s, now) {
  if (!s.targetTime) return now
  const [h, m, sec] = s.targetTime.split(':').map((v) => parseInt(v, 10) || 0)
  const target = new Date(now)
  target.setHours(h, m, sec || 0, 0)
  if (target.getTime() <= now) target.setDate(target.getDate() + 1)
  return target.getTime()
}

function freshRemainingMs(now) {
  return settings.mode === 'time' ? targetTimestampFromTime(settings, now) - now : durationMsFromSettings(settings)
}

function remainingMs(now = Date.now()) {
  switch (timer.state) {
    case 'running':
      return Math.max(timer.endsAt - now, 0)
    case 'paused':
    case 'stopped':
      return timer.remainingMs
    case 'finished':
      return 0
    default:
      return freshRemainingMs(now)
  }
}

function alertLevel(ms) {
  const sec = Math.floor(ms / 1000)
  const t1 = Number(settings.alert1Minutes) * 60 + Number(settings.alert1Seconds)
  const t2 = Number(settings.alert2Minutes) * 60 + Number(settings.alert2Seconds)
  if (settings.alert2Enabled && t2 > 0 && sec <= t2) return 2
  if (settings.alert1Enabled && t1 > 0 && sec <= t1) return 1
  return 0
}

function formatTime(ms) {
  const total = Math.floor(Math.max(ms, 0) / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)}`
}

const timerActions = {
  start() {
    const now = Date.now()
    if (timer.state === 'running') return
    const ms = timer.state === 'paused' || timer.state === 'stopped' ? timer.remainingMs : freshRemainingMs(now)
    timer = { state: 'running', endsAt: now + ms, remainingMs: null, finishedAt: null }
  },
  pause() {
    if (timer.state !== 'running') return
    timer = { state: 'paused', endsAt: null, remainingMs: remainingMs(), finishedAt: null }
  },
  stop() {
    if (timer.state !== 'running' && timer.state !== 'paused') return
    timer = { state: 'stopped', endsAt: null, remainingMs: remainingMs(), finishedAt: null }
  },
  reset() {
    timer = { state: 'idle', endsAt: null, remainingMs: null, finishedAt: null }
  },
  toggle() {
    if (timer.state === 'running') timerActions.pause()
    else timerActions.start()
  },
  adjust(seconds) {
    const delta = Number(seconds) * 1000
    if (!Number.isFinite(delta) || delta === 0) return
    if (timer.state === 'running') {
      timer.endsAt = Math.max(timer.endsAt + delta, Date.now())
    } else if (timer.state === 'paused' || timer.state === 'stopped') {
      timer.remainingMs = Math.max(timer.remainingMs + delta, 0)
    } else if (timer.state === 'idle' && settings.mode === 'duration') {
      const totalSec = Math.max(Math.round((durationMsFromSettings(settings) + delta) / 1000), 0)
      settings.durHours = String(Math.floor(totalSec / 3600))
      settings.durMinutes = String(Math.floor((totalSec % 3600) / 60))
      settings.durSeconds = String(totalSec % 60)
      scheduleSave()
      broadcastSettings()
    }
  },
}

// Actions that only make sense in the browser (forwarded to displays as-is).
const DISPLAY_ACTIONS = new Set(['fullscreen'])
const VALID_ACTIONS = new Set([...Object.keys(timerActions), ...DISPLAY_ACTIONS])

function timerSnapshot() {
  const now = Date.now()
  const ms = remainingMs(now)
  return {
    ...timer,
    remainingNowMs: ms,
    remainingSeconds: Math.ceil(ms / 1000),
    display: formatTime(ms),
    alert: alertLevel(ms),
    serverNow: now,
  }
}

// Server-side tick so the finished state is reached even with no display open.
setInterval(() => {
  if (timer.state === 'running' && Date.now() >= timer.endsAt) {
    timer = { state: 'finished', endsAt: null, remainingMs: 0, finishedAt: Date.now() }
    broadcastTimer()
  }
}, 100)

// ---------------------------------------------------------------------------
// HTTP + WebSocket
// ---------------------------------------------------------------------------

const app = express()
app.use(express.json({ limit: '20mb' }))

app.use((req, res, next) => {
  if (!req.path.startsWith('/uploads/')) res.setHeader('Cache-Control', 'no-store')
  next()
})

function sendPage(res, name, type) {
  const content = sea ? sea.getAsset(name, 'utf8') : fs.readFileSync(path.join(__dirname, name), 'utf8')
  res.type(type).send(content)
}

app.get('/', (_req, res) => sendPage(res, 'index.html', 'html'))
app.get(['/display', '/obs'], (_req, res) => sendPage(res, 'display.html', 'html'))
app.get('/help', (_req, res) => sendPage(res, 'help.html', 'html'))
app.get('/README.md', (_req, res) => sendPage(res, 'README.md', 'text/plain'))

app.use(
  '/uploads',
  express.static(UPLOAD_DIR, {
    immutable: true,
    maxAge: '365d',
    setHeaders: (res) => res.setHeader('Content-Security-Policy', "script-src 'none'"),
  }),
)

const server = http.createServer(app)
const wss = new WebSocketServer({ server, path: '/control' })
// Listen errors are re-emitted here too; they are reported by the server's own handler below.
wss.on('error', () => {})

function broadcastMessage(payload) {
  const raw = JSON.stringify(payload)
  wss.clients.forEach((client) => {
    if (client.readyState === client.OPEN) client.send(raw)
  })
}

function broadcastSettings() {
  broadcastMessage({ type: 'settings', settings })
}

function broadcastTimer() {
  broadcastMessage({ type: 'timer', timer: timerSnapshot() })
}

function broadcastPresets() {
  broadcastMessage({ type: 'presets', names: presets.map((p) => p.name) })
}

wss.on('connection', (socket) => {
  socket.send(JSON.stringify({ type: 'connected' }))
  socket.send(JSON.stringify({ type: 'settings', settings }))
  socket.send(JSON.stringify({ type: 'timer', timer: timerSnapshot() }))
  socket.send(JSON.stringify({ type: 'presets', names: presets.map((p) => p.name) }))
})

app.get('/api/settings', (_req, res) => {
  res.json({ settings })
})

// Replace all settings.
app.post('/api/settings', (req, res) => {
  const incoming = req.body?.settings
  if (!incoming || typeof incoming !== 'object') {
    return res.status(400).json({ error: 'Invalid settings' })
  }
  settings = normalizeSettings(incoming)
  scheduleSave()
  broadcastSettings()
  broadcastTimer()
  res.json({ ok: true, settings })
})

// Merge a partial set of settings (used by Companion).
app.patch('/api/settings', (req, res) => {
  const incoming = req.body?.settings
  if (!incoming || typeof incoming !== 'object') {
    return res.status(400).json({ error: 'Invalid settings' })
  }
  settings = normalizeSettings(Object.assign({}, settings, incoming))
  scheduleSave()
  broadcastSettings()
  broadcastTimer()
  res.json({ ok: true, settings })
})

app.get('/api/presets', (_req, res) => {
  res.json({ presets })
})

app.post('/api/presets', (req, res) => {
  const incoming = req.body?.presets
  if (!Array.isArray(incoming)) {
    return res.status(400).json({ error: 'Invalid presets' })
  }
  presets = incoming
    .filter((p) => p && typeof p.name === 'string')
    .map((p) => ({ name: p.name, settings: normalizeSettings(p.settings) }))
  scheduleSave()
  broadcastPresets()
  res.json({ ok: true, presets })
})

app.post('/api/presets/load', (req, res) => {
  const name = req.body?.name
  const preset = presets.find((p) => p.name === name)
  if (!preset) return res.status(404).json({ error: `Preset "${name}" not found` })
  settings = normalizeSettings(preset.settings)
  scheduleSave()
  broadcastSettings()
  broadcastTimer()
  res.json({ ok: true, settings })
})

const IMAGE_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
}

app.post('/api/upload', express.raw({ type: 'image/*', limit: '50mb' }), (req, res) => {
  const ext = IMAGE_EXTENSIONS[req.headers['content-type']]
  if (!ext || !Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ error: 'Unsupported image type' })
  }
  const hash = crypto.createHash('sha1').update(req.body).digest('hex').slice(0, 16)
  const filename = `${hash}.${ext}`
  fs.writeFile(path.join(UPLOAD_DIR, filename), req.body, (err) => {
    if (err) return res.status(500).json({ error: err.message })
    res.json({ ok: true, url: `/uploads/${filename}` })
  })
})

app.post('/api/action', (req, res) => {
  const { action, seconds } = req.body || {}
  if (!VALID_ACTIONS.has(action)) {
    return res.status(400).json({ error: 'Invalid action' })
  }

  if (DISPLAY_ACTIONS.has(action)) {
    broadcastMessage({ type: 'action', action })
  } else {
    timerActions[action](seconds)
    broadcastTimer()
  }
  res.json({ ok: true, timer: timerSnapshot() })
})

app.get('/api/status', (_req, res) => {
  res.json({ timer: timerSnapshot() })
})

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, actions: Array.from(VALID_ACTIONS) })
})

function openInBrowser(url) {
  if (process.platform === 'win32') execFile('cmd', ['/c', 'start', '', url], { windowsHide: true })
  else execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url])
}

function networkAddresses() {
  return Object.values(require('os').networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .map((a) => a.address)
}

// Keeps the console window open so a double-clicked .exe doesn't vanish before the message can be read.
function exitAfterKeypress(code) {
  if (!sea || !process.stdin.isTTY) process.exit(code)
  console.log('\nPress Enter to close this window.')
  process.stdin.resume()
  process.stdin.once('data', () => process.exit(code))
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use - the countdown timer is probably already running.`)
    console.error(`To run a second copy, start it with a different port, e.g. --port ${PORT + 1}`)
    if (OPEN_BROWSER) openInBrowser(`http://localhost:${PORT}/`)
  } else {
    console.error(`Could not start the server: ${err.message}`)
  }
  exitAfterKeypress(1)
})

server.listen(PORT, () => {
  if (sea) process.title = `Countdown Timer (port ${PORT})`
  console.log(`Countdown server running on http://localhost:${PORT}`)
  console.log(`  Settings:   http://localhost:${PORT}/`)
  console.log(`  Display:    http://localhost:${PORT}/display`)
  console.log(`  OBS source: http://localhost:${PORT}/obs`)
  const lan = networkAddresses()
  if (lan.length) {
    console.log('\nFrom other computers (e.g. OBS on another PC) use:')
    lan.forEach((ip) => console.log(`  http://${ip}:${PORT}/obs`))
  }
  console.log(`\nSettings and images are saved in ${DATA_DIR}`)
  if (sea) console.log('Close this window to stop the countdown timer.')
  if (OPEN_BROWSER) openInBrowser(`http://localhost:${PORT}/`)
})
