# Countdown Timer

## Overview

The countdown timer runs as a small local server. The server keeps the countdown itself, so every display (a browser on a projector, an OBS browser source, the settings preview) shows exactly the same time and can be controlled from the settings page, the display's own buttons, or Bitfocus Companion.

Settings, presets and uploaded images are saved in the `data/` folder next to the server and survive restarts.

This is based on the original [HTML only version](https://github.com/gavinwmartin/simple-countdown-timer-html) of the countdown timer but adapted to be used with Bitfocus Companion.

## Download and run (Windows)

1. Download `countdown-timer-<version>-windows.exe` from the [Releases page](https://github.com/gavinwmartin/simple-countdown-timer-server/releases).
2. Put it in its own folder (e.g. `Documents\Countdown Timer`) – settings, presets and uploaded images are saved in a `data` folder next to it.
3. Double-click it. A console window shows the addresses to use and the settings page opens in your browser. Close the window to stop the timer.

No Node.js install is needed. The first time, Windows may show "Windows protected your PC" because the app isn't code-signed – click **More info → Run anyway**. Windows Firewall may also ask whether to allow it on your network; allow it if OBS or displays run on other computers.

Options (add them to a shortcut's target):

- `--port 3001` – use a different port
- `--no-browser` – don't open the settings page on start

To upgrade, replace the `.exe` with the new one; the `data` folder is kept.

## Running from source

1. Install dependencies and start the server:
   ```bash
   npm install
   npm start
   ```
   The server starts on port `3000` by default (set the `PORT` environment variable to change it).
2. Open the settings UI at `http://localhost:3000/` to configure your timer.
3. Launch the display at `http://localhost:3000/display` (or with the "Open countdown" button in the settings UI).

| Page | URL |
| --- | --- |
| Settings and controls | `http://localhost:3000/` |
| Display (projector / screen) | `http://localhost:3000/display` |
| OBS browser source | `http://localhost:3000/obs` |
| This help page | `http://localhost:3000/help` |

## Settings

The settings page has Start / Pause / Stop / Reset and ±1 minute buttons at the top and a live 16:9 preview of the output. All changes are saved automatically and appear on every display straight away.

### Timer

- **Duration** or **To time** (count down to a time of day; if it has passed today it counts down to tomorrow)
- **Time format** — `HH:MM:SS`, auto (hide hours when under an hour) or `MM:SS`

Changes to the duration apply when the timer is reset.

### Appearance

- Text and background colour, font (including any font installed on the computer), timer size and weight
- Optional centre block background or full-background image
- Status line toggle
- Fade out after completion — the text, clocks and logo fade away after a delay, leaving the background colour (or black)

### Messages

- **Top message** above the timer, with its own size, colour (or the timer colour), bold and italic
- **Bottom message** below the timer, with the same options plus the gap from the timer

Both support multiple lines.

### Custom text & clocks

Add up to 8 extra text items (titles, labels, sponsor lines…). Each one has:

- Its own position — above/below the timer, any corner or edge, or a custom X/Y position. Items in the same corner stack neatly.
- Size, bold, italic and colour (or the timer colour)
- An optional **live clock** for any time zone (e.g. "Local time in London" + Europe/London), in 12 or 24 hour format, with or without seconds, on the same line or underneath, at its own size

### Logo

Upload a logo (PNG or SVG with transparency works best) and choose where it sits:

- **Above / below the timer** — the logo moves with the timer block, good for a branded timer
- **Fixed on screen** — any corner, edge centre or behind the timer, with a distance-from-edge setting
- **Custom** — horizontal and vertical position sliders

Size is a percentage of the screen width, and opacity can be adjusted (e.g. for a faint watermark).

### Alerts

Two alerts can be configured to change background/text colour as the countdown approaches zero.

### Presets

Presets store every setting (including logo, messages and fonts):

1. Configure the timer
2. Enter a preset name and click **Save preset**
3. Load or delete presets via the dropdown (Companion can also load presets by name)

### Reset

Use **Reset to defaults** to restore all settings to the built-in defaults. Presets are kept.

## Usage

Once you are ready to use the timer, click **Open countdown (opens in new tab)**. The display page includes quick controls in the top bar:

- `Start` - starts the countdown
- `Pause` - holds the timer with the current countdown; starting again resumes from the paused time
- `Reset` - resets the countdown based on the latest saved settings
- `Fullscreen` - toggles fullscreen mode for the display

Keyboard shortcuts on the display:

- `Space` - start/pause toggle
- `F` - toggle fullscreen
- `R` - reset the timer to the latest saved settings

Every display is connected to the server, so pressing Start on one starts them all.

## OBS

1. In OBS, add a source: **Sources → + → Browser**.
2. Set the URL to `http://localhost:3000/obs`, width `1920`, height `1080`.
3. Clear the **Custom CSS** box (OBS's default CSS is harmless, but not needed).

The `/obs` page has no top bar and, with **Transparent background in OBS** ticked on the settings page, a transparent background so the timer, messages and logo can sit on top of your video. Untick it to use the background colour/image as a full-screen slide. The centre block and alert colours still show if enabled.

To control the timer from inside OBS, add the settings page as a dock: **Docks → Custom Browser Docks**, name it "Countdown" and use `http://localhost:3000/`.

If OBS runs on a different computer, replace `localhost` with the IP address of the computer running the server.

## Bitfocus Companion

1. Ensure the server is running (see setup above).
2. In Companion, add the **Simple Countdown Timer** module and set the host/port of the countdown server.

Companion gets live variables (time remaining, state, alert level) and feedbacks, and has actions for start/pause/stop/reset, adding or removing time, setting the duration or target time, changing the top/bottom messages, showing/hiding the logo and loading presets.

## HTTP API

| Method | Path | Body |
| --- | --- | --- |
| `GET` | `/api/status` | – returns the timer state and time remaining |
| `POST` | `/api/action` | `{ "action": "start" \| "pause" \| "toggle" \| "stop" \| "reset" \| "adjust" \| "fullscreen", "seconds": 60 }` (`seconds` only for `adjust`) |
| `GET` | `/api/settings` | – |
| `PATCH` | `/api/settings` | `{ "settings": { "subMessageText": "Hello" } }` (merges) |
| `POST` | `/api/settings` | `{ "settings": { ... } }` (replaces) |
| `GET`/`POST` | `/api/presets` | `{ "presets": [{ "name": "...", "settings": { ... } }] }` |
| `POST` | `/api/presets/load` | `{ "name": "..." }` |
| `GET` | `/api/health` | – |

Live updates are pushed over a WebSocket at `/control`.

## Building the app

`npm run build` creates `dist/countdown-timer.exe` (Node.js 25.5 or newer is needed to build it; the finished `.exe` needs nothing installed).

Releases are built automatically by GitHub Actions: update the version in `package.json`, commit, then push a tag:

```bash
git tag v1.2.0
git push origin v1.2.0
```

The workflow builds the `.exe` and publishes it on the Releases page.

## License
This project is licensed under the MIT License — see the LICENSE file for details.
