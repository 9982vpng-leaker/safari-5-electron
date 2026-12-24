# Safari 5 Electron

A faithful recreation of Windows Safari 5.1.7 running on modern Chromium (Electron 43).

## Features

- **Windows Safari 5.1.7 Chrome**: Brushed metallic silver toolbar, Aqua gel buttons, crisp inline SVG icons, full-width draggable tab strip, blue glossy address-bar progress indicator, and bottom status bar.
- **Multi-Window & Private Browsing**: Independent window instances and isolated ephemeral Private Browsing sessions (`Ctrl+Shift+N`) with dark slate theme.
- **Omnibox & Search Engines**: Floating `WebContentsView` suggestion overlay ranking direct URLs, `safari://` internal pages, bookmarks, history, and configurable search engines (Google, Bing, DuckDuckGo, Baidu, Yahoo!).
- **Built-in `safari://` Pages**:
  - `safari://topsites` — Classic Safari 5 3D curved Top Sites wall with pin/unpin/remove/reset.
  - `safari://bookmarks` — Persistent bookmarks & folders manager.
  - `safari://history` — Searchable chronological browsing history.
  - `safari://downloads` — Live download progress, pause/resume/cancel, and folder reveal.
  - `safari://settings` — Tabbed Preferences panel (General, Appearance, Privacy, About).
  - `safari://error` — Custom Safari-styled network error page.
- **Browser Controls**: Persistent JSON storage under `userData/safari5-data`, Find in Page (`Ctrl+F`), zoom controls, tab mute/duplicate/reopen closed (`Ctrl+Shift+T`), back/forward history menus, native context menus, and keyboard shortcuts.

## Quick Start

```bash
pnpm install
pnpm start
```

### Development & Testing

```bash
pnpm run dev
pnpm test
```

### Packaging

```bash
pnpm run pack:dir
pnpm run dist
```

## Project Structure

```text
safari-5-electron/
├── src/
│   ├── main/
│   │   ├── index.js            # App lifecycle, session hardening, bootstrap
│   │   ├── window-manager.js   # Multi-window & Private Browsing management
│   │   ├── ipc-handlers.js     # Window-scoped & internal IPC routing
│   │   ├── store.js            # Persistent JSON store (bookmarks, history, settings, downloads, session)
│   │   ├── protocol.js         # Custom safari:// protocol handler
│   │   ├── downloads.js        # Session download manager
│   │   ├── shortcuts.js        # Keyboard shortcut dispatcher
│   │   ├── context-menu.js     # Native menus (page, settings, tab, bookmarks, web content)
│   │   ├── tabs/tab-manager.js # WebContentsView tab lifecycle & state patching
│   │   └── omnibox/            # Floating suggestion overlay & ranking
│   ├── preload/                # Sandboxed contextBridge preloads (chrome, omnibox, internal)
│   ├── renderer/               # Safari 5.1.7 chrome & omnibox UI
│   ├── pages/                  # Built-in safari:// pages & shared assets
│   └── shared/                 # Constants, URL utilities, IPC channel names
├── test/                       # node:test unit tests
├── assets/ & build/            # Safari compass icons & NSIS installer scripts
└── package.json
```

## License

MIT
