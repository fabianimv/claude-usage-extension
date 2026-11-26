# Claude Usage Monitor

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Manifest V3](https://img.shields.io/badge/Extension-Manifest%20V3-blue.svg)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-green.svg)](#architecture)
[![Node Tests](https://img.shields.io/badge/Tests-10%20Passing-brightgreen.svg)](#testing)

A lightweight, zero-dependency **Manifest V3 Chrome Extension** that monitors your **Claude.ai** subscription quotas right from the browser toolbar—rendering a live progress ring and percentage badge for your **Current Session** (`five_hour`) on the extension icon, and an instant breakdown of your **Weekly**, **Model-Specific**, **Product**, and **Extra Usage** limits when clicked.

---

## Features

- **Live Toolbar Ring & Badge**: Draws a dynamic `OffscreenCanvas` progress ring on the extension icon and displays your **Current Session** utilization (`%`) with color-coded thresholds:
  - **Claude Terracotta (`#d97757`, `< 80%`)**: Normal usage
  - **Deep Orange (`#e06a45`, `80% – 89%`)**: Approaching limit
  - **Red (`#e5484d`, `>= 90%`)**: Near or at limit
- **Current Session Hero Card**: Shows exact utilization percentage, local reset time (`Resets at …`), a live countdown pill (`in 1h 16m`), and a stale-window indicator once the reset time has elapsed.
- **Weekly & Model Limits**: Displays your 7-day rolling limit (`seven_day`) along with any active model- or feature-specific limits (such as Sonnet, Opus, or Cowork) when present on your plan.
- **Weekly Usage by Product**: Compact breakdown across `Claude Code`, `Chats`, `Cowork`, and `Other` (`seven_day_breakdown`).
- **Extra Usage Credits**: Shows current spend vs. monthly cap when Extra Usage is enabled.
- **Instant Paint & Theme Support**: Renders cached metrics immediately from `chrome.storage.local`, triggers a non-blocking refresh on popup open, and adapts automatically to `prefers-color-scheme: light` and `dark`.

---

## Architecture

The extension operates **100% locally** inside your browser using your existing authenticated `claude.ai` session—no backend servers, proxies, or API keys are required:

```text
claude.ai tab (MAIN world)         claude.ai tab (ISOLATED world)         Extension Service Worker
┌────────────────────────┐         ┌────────────────────────────┐         ┌─────────────────────────┐
│ page_hook.js           │ Custom  │ content.js                 │ Chrome  │ background.js           │
│ Intercepts /api/org... ├────────►│ Normalizes via parser.js   ├────────►│ Updates OffscreenCanvas │
│ fetch responses        │ Event   │ + DOM fallback on /usage   │ Runtime │ icon, badge & storage   │
└────────────────────────┘         └────────────────────────────┘         └────────────┬────────────┘
                                                                                       │
                                                                          chrome.storage.local
                                                                                       │
                                                                                       ▼
                                                                          ┌─────────────────────────┐
                                                                          │ popup.html / popup.js   │
                                                                          │ Instant UI + Refresh    │
                                                                          └─────────────────────────┘
```

1. **Real-Time Fetch Hook ([`page_hook.js`](page_hook.js))**: Runs in `world: "MAIN"` at `document_start` on `https://claude.ai/*`, clones responses from `/api/organizations` and `/api/organizations/*/usage`, and forwards parsed JSON without interfering with Claude's requests.
2. **Page Sync & DOM Fallback ([`content.js`](content.js))**: Normalizes payloads using [`shared/parser.js`](shared/parser.js), responds to on-demand refresh requests from the service worker, and observes `/settings/usage` meter elements as a DOM fallback.
3. **Background Worker ([`background.js`](background.js))**: Polls periodically via `chrome.alarms`, falls back to direct credentialed fetches when no `claude.ai` tab is open, persists state in `chrome.storage.local`, and updates the dynamic toolbar icon, badge, and tooltip.
4. **Popup Interface ([`popup.html`](popup.html), [`popup.css`](popup.css), [`popup.js`](popup.js))**: Strict MV3 CSP-compliant UI with zero inline scripts or external assets.

---

## Installation (Unpacked Extension)

1. Clone or download this repository locally.
2. Open Chrome (or Brave, Edge, Arc, Vivaldi) and navigate to:
   ```text
   chrome://extensions
   ```
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the project root directory containing `manifest.json`.
5. Pin **Claude Usage Monitor** to your toolbar, sign in to [claude.ai](https://claude.ai), and click the extension icon to view your live usage details.

---

## Testing

The shared parser, plan detector, formatters, manifest asset references, MV3 CSP compliance, and cross-script message contracts are verified using Node's built-in test runner (no `npm install` required):

```bash
node --test tests/parser.test.js
```

---

## Permissions

| Permission | Purpose |
| :--- | :--- |
| `storage` | Persists normalized usage metrics (`claudeUsageData`) and sync errors (`claudeUsageError`) locally for instant popup rendering. |
| `alarms` | Schedules periodic 1-minute background syncs via the MV3 service worker. |
| `tabs` | Locates open `claude.ai` tabs for active syncing and opens `https://claude.ai/settings/usage` on click. |
| `cookies` | Reads active `claude.ai` organization cookie state (`lastActiveOrg`) during background fallback fetches. |
| `scripting` | Injects the content script into already-open `claude.ai` tabs if the extension is installed or reloaded mid-session. |
| `https://claude.ai/*` | Scopes all host permissions and content scripts strictly to `claude.ai`. |

---

## Privacy & Security

- **Local-only execution**: No usage metrics, cookies, organization IDs, or chat data ever leave your browser.
- **Zero external requests or telemetry**: All scripts and assets are bundled locally under Chrome's strict Manifest V3 Content Security Policy.
- **Read-only access**: Only queries your active organization and usage endpoints on `claude.ai`.

---

## License

Released under the [MIT License](LICENSE).
