# Taboom - Tabs Manager - Chrome & Firefox Extension

[Install](#installation) · [Support](#buy-me-pizzacoffeetea) · [Features](docs/FEATURES.md) · [Privacy](#privacy-first) · [Permissions](#permissions) · [Screenshots](#screenshots) · [Docs](#documentation) · [Licence](#licence)

Search, protect, and snooze inactive tabs — in Chrome and in Firefox.

Taboom - Tabs Manager frees memory by snoozing (discarding) tabs you haven't used in a while — they stay in the tab strip and reload when clicked, nothing is ever closed automatically. A side panel lists all your tabs with instant search, filters, and bulk actions; sites that lose state on reload can be protected from snoozing. TypeScript, no runtime dependencies, runs fully locally with no telemetry.

<p align="center">
  <img src="docs/assets/demo/chrome/taboom-demo.gif" alt="Taboom in 30 seconds: tags, the side panel, search, windows" width="480">
</p>

<p align="center">
  <a href="https://www.youtube.com/watch?v=BqvDx4-nas0"><img src="docs/assets/demo/chrome/youtube-cover.png" alt="Watch the full Taboom demo on YouTube" width="480"></a>
</p>

* **[Watch the full demo on YouTube](https://www.youtube.com/watch?v=BqvDx4-nas0)** (~13 minutes, with chapters).

## Buy me Pizza/Coffee/Tea
* Like what I do? Taboom is free and stays free. If it saved you time or memory, you can support the next release: **[Buy me a coffee ☕](https://buymeacoffee.com/ariva)** — or scan the code.

<p align="center"><a href="https://buymeacoffee.com/ariva"><img src="docs/assets/bmc_qr.png" alt="Buy me a coffee — QR code" width="140"></a></p>

## Support
* Have a question, found a bug, or want to suggest a feature? Send me a message: **arunas.work.hg [ AT ] [g] [m] [a] [i] [l] [.] [c] [o] [m]**.

## Installation

### Chrome Web Store
1. **[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/taboom-tabs-manager-by-ar/dllcchbdnomgagjlongoanjgolnjnegg?hl=en)** — click **Add to Chrome**, confirm.
2. **Pin it**: click the puzzle-piece 🧩 icon at the right of Chrome's toolbar, then the pin next to **Taboom - Tabs Manager**. The moon icon stays in the toolbar.
3. **Open it**: click the moon icon. The side panel opens with every tab of every window; it stays open while you switch tabs.

### Firefox
1. **[Install from Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/taboom/)** — click **Add to Firefox**, confirm. Firefox 140+.
2. **Open it**: click the toolbar button. The panel lives in Firefox's sidebar.

Three Chrome-only things are not there: split view (Chrome 155+), cached favicons — Firefox rows show the site's initial instead, because showing the site's own icon would mean a request to the site — and reopening the panel in other windows after an extension update or a browser restart: Firefox opens its sidebar in the active window only, so open it again per window.

### Local Installation
* Developers: [docs/LOCAL_DEV.md](docs/LOCAL_DEV.md) — build from source and load unpacked in Chrome or as a temporary add-on in Firefox, requirements, troubleshooting

## Features

- **Side panel tab manager** — search across title/URL/hostname, filter by Awake / Snoozed / Protected, sort, and bulk snooze/protect/close.
- **Automatic snooze** — periodically discards tabs inactive past a configurable threshold, skipping pinned, audible, active, and protected tabs. **Snooze inactive tabs now** in Settings or the side panel's ☰ menu (or the page menu's **Snooze all inactive tabs**) snooze on demand every tab those rules allow, ignoring the inactivity threshold, timer on or off.
- **Site protection** — exclude sites (`mail.google.com`, `*.github.com`, `localhost:9000` for that port only) or one exact page (`https://app.example.com/board`) from snoozing, also shielding them from Chrome's own Memory Saver — for good, or for a while: the row menu's **Protect domain ▸** / **Protect URL ▸** submenu takes 1 hour to 1 week, the row reads *temporary protected* with the time left on hover, and Settings → Protected Sites lists every rule with its **Expires** and **Time left**, an **On** box to switch it off without losing it (the panel then shows the badge struck through) and drag-to-reorder.
- **Duplicates cleanup** — the quick launch lists every page open more than once; keep one copy across all windows or one per window, pinned copies and one New Tab per window always stay.
- **Park windows** — park a window: its tabs (order, pins, groups) and its name are saved and the window closes; restore it later as a new window or into the current one. Parked windows appear in the side panel's **Parked windows** scope with search and grouping and in the quick launch's Windows list, single tabs can be parked into a parked window or a new one (**Park tab ▸**) and moved back out, and parked windows can be renamed.
- **Split view** (experimental, Chrome 155+) — tick two tabs, or pick a partner from a row's menu, and Taboom puts them side by side in Chrome's split view (moving the partner next to the first tab if needed); **Unsplit** separates them. The layout itself (left / right or top / bottom) is Chrome's own split-view setting.
- **Tab audio** — the 🔊 of a playing tab is a mute button (🔇 while muted), the row menu has **Mute** / **Unmute** for one tab or a selection, a 🔊 filter chip appears while any tab plays or is muted and lists them, and `:audio` / `:muted` in the search find them. No new permission.
- **Keep tabs alive** — some sites log you out after a few idle minutes, dashboards go stale once the tab sleeps; mark such pages and they reload on a timer (session renewed, data fresh) and are never auto-snoozed. Mark the page (**Keep alive URL ▸**) or the whole site (**Keep alive domain ▸**, the host and its subdomains — one tab of it reloads per timer), for good or for 1 hour to 1 week (*temporary keep alive*, the time left on hover and in Settings); in Settings a mark can also be an address ending in `/` for everything under it or a pattern with `*`.
- **Previous searches** — the side panel remembers your searches (100 by default, up to 1000, or none): type the first letters and the newest match is offered in the box, click the empty box for the list. Kept in the extension's local storage on this device, never sent anywhere; **0** in Settings switches it off and deletes the list.
- **Tags** — colored labels on pages: tag a tab from its row menu or the page's right-click menu, see the tag as a badge on every tab of that page, filter the list by tag, search with `#name`, group by tag, and manage tags and tagged page rules in Settings. Tags follow the page address, so they survive restarts — with its `#fragment` by default (Settings → Tags → *Keep the #fragment*: hash-routed pages like `about:debugging#/runtime/this-firefox` are one page per route; an entry with a `#` is exact, one without covers every fragment). **Tag domain…** tags the whole host instead (the badge then reads `⌂ work`; `✱ work` for a pattern), and in Settings a tagged entry can be an address ending in `/` for everything under it, a host (`example.com`), a host with its subdomains (`*.example.com`) or a pattern with `*` anywhere (`https://github.com/ariva/*/test`); an entry can be switched off there without losing it — a switched-off tag or rule shows struck through in the side panel (rows, hover tip, Tags picker), or hides, per **Settings → Customizations**.
- **Tab names** — give a tab your own name: **Rename tab…** in its row menu, and the side panel shows that name in place of the page title (the hover tip keeps the real one, search finds both). Settings → Tab names holds the rules: a pattern (an exact page, a host, `*.example.com`, a `*` glob) and its name, an On box, how many open tabs it covers, drag to decide which rule wins. The browser's own tab strip keeps the page title.
- **Toolbar icon color** — pick one of eleven colors for Taboom's toolbar button in Settings → Customizations (in Firefox the sidebar icon follows; the browser's own extensions page keeps the yellow one).
- **Context menu and keyboard shortcuts** for quick per-tab actions — the panel's menus open (`.`) and work from the keyboard; `Ctrl+Shift+,` / `Ctrl+Shift+.` step back / forward through the tab history from any tab.

## Privacy first

- Collects nothing, tracks nothing — your browsing is yours
- Everything stays on your device
- No accounts, no analytics, no servers
- Open source

## Permissions

Taboom is a privacy-first extension. It requests the bare minimum permissions it can function with — no host permissions, no `scripting`, no content scripts, and it makes zero network requests; everything runs locally, and it never has access to the content of the pages you browse.

| Permission | Chrome | Firefox | Why it's needed |
|---|---|---|---|
| `tabs` | ✓ | ✓ | List tabs (title/URL) in the side panel, snooze (discard), activate, and close them |
| `tabGroups` | ✓ | ✓ (139+) | Show tab groups (title, color, collapsed) in the list, rename/recolor/collapse them, move tabs in or out |
| `storage` | ✓ | ✓ | Save your settings and protection rules locally (`storage.local`) |
| `alarms` | ✓ | ✓ | Run the periodic automatic-snooze check and the keep-alive reload sweep (survive background sleep) |
| `contextMenus` | ✓ | ✓ | Right-click menu: snooze this tab, protect this site, keep this tab alive |
| `sidePanel` | ✓ | — | Show the tab manager in Chrome's side panel (Firefox uses its sidebar, declared in the manifest, no permission) |
| `favicon` | ✓ | — | Show tab favicons from Chrome's local cache — no request ever goes to the site (Firefox has no such cache: rows show the site's initial) |

Nothing else is requested: Taboom cannot read or modify page content, cannot see your browsing beyond open tabs' titles/URLs, and sends nothing anywhere. The Firefox listing declares `data_collection_permissions: none` — nothing is collected.

## Screenshots

Side panel:

<p>
  <img src="docs/assets/features/chrome/readme-panel.png" alt="Side panel" width="360">
  <img src="docs/assets/features/chrome/readme-quick-launch.png" alt="Side panel - Quick launch" width="360">
  <img src="docs/assets/features/chrome/readme-quick-actions.png" alt="Side panel - Quick actions menu" width="360">
</p>

Options page:

<img src="docs/assets/features/chrome/readme-settings.png" alt="Settings" width="460">

More in [Features](docs/FEATURES.md) — the demo retakes every screenshot on each build.

## Documentation

- [Local development](docs/LOCAL_DEV.md) — build from source and load unpacked in Chrome, requirements, troubleshooting.
- [Features](docs/FEATURES.md) — one picture per feature, the demo's own stills, with links into Usage.
- [Usage](docs/USAGE.md) — concepts, side panel, automatic snooze, protection rules, verifying freed memory.
- [Building](docs/BUILD.md) — every build command, what a build produces, the dev loop, the release checks, the optional minified build (with measurements).
- [Architecture](docs/ARCHITECTURE.md) — how the code is layered: service worker, side panel, options, the generic library, build and release.
- [Testing](docs/TESTING.md) — the four test tiers (unit, ui, real-browser, e2e), running them, layout and conventions.
- [Chrome and Firefox](docs/CROSS_BROWSER.md) — what differs between the two browsers for an extension developer, and how this one source builds for both.

## Licence

Free to use as a Chrome extension, personally or at work, as long as the extension itself is not monetized. Monetizing it in any form — selling it, charging for it, bundling it into a paid product or service, or publishing it on a store for a fee — requires explicit permission from Arunas Ivanauskas (arunas.work.hg [ AT ] [g] [m] [a] [i] [l] [.] [c] [o] [m]). See [LICENCE](LICENCE).
