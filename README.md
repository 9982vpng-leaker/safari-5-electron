# Safari 5 Electron

> A faithful recreation of Windows Safari 5.1.7 running on modern Chromium (Electron)

![Version](https://img.shields.io/badge/version-0.1.0-blue)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey)
![License](https://img.shields.io/badge/license-MIT-green)

## ✨ Features

- 🌐 **Multi-tab browsing** - Create, switch, and close tabs
- 🔖 **Bookmark management** - View and add bookmarks dynamically
- 🎨 **Aqua theme** - Classic Mac OS X Safari 5 styling with gradient gel buttons
- 🔍 **Address bar** - URL navigation and search integration
- ⚡ **Modern engine** - Powered by Chromium via Electron 43.3.0
- 🪟 **Frameless window** - Custom window controls
- 📦 **Ready to distribute** - Windows installer included

## 🖼️ Screenshots

Classic Safari 5.1.7 interface with Aqua theme styling, bookmark bar, and multi-tab support.

## 🚀 Quick Start

### Prerequisites

- Node.js >= 22.12.0
- npm or yarn

### Installation

```bash
# Clone the repository
git clone <repository-url>
cd safari-5-electron

# Install dependencies
npm install

# Run the application
npm start
```

### Development Mode

```bash
npm run dev
```

## 📦 Building

### Windows

```bash
# Build installer (current architecture)
npm run dist -- --win

# Build for x64
npm run dist -- --win --x64
```

### macOS

```bash
npm run dist -- --mac
```

### Linux

```bash
npm run dist -- --linux
```

Built packages will be in the `release/` directory.

## 🎯 Core Features

### Implemented

- ✅ Multi-tab browsing with tab management
- ✅ Address bar navigation (URL + search)
- ✅ Back/forward navigation buttons
- ✅ Reload/stop page loading
- ✅ Bookmark bar with preset bookmarks
- ✅ Add bookmark functionality
- ✅ Aqua-styled buttons with gradient effects
- ✅ Progress bar indicator
- ✅ Window controls (minimize, maximize, close)

### Architecture

- **Main Process**: Electron app lifecycle, IPC handlers, tab management
- **Renderer Process**: Safari UI chrome, user interactions
- **Preload Scripts**: Secure IPC bridge via contextBridge
- **WebContentsView**: Isolated tab content rendering

## 🛠️ Technology Stack

- **Electron** 43.3.0 - Cross-platform desktop framework
- **Node.js** 22+ - JavaScript runtime
- **HTML/CSS/JavaScript** - Pure vanilla implementation
- **electron-builder** - Application packaging

## 📁 Project Structure

```
safari-5-electron/
├── src/
│   ├── main/           # Main process
│   │   ├── index.js
│   │   ├── window.js
│   │   ├── ipc-handlers.js
│   │   ├── tabs/       # Tab management
│   │   └── omnibox/    # Address bar suggestions
│   ├── preload/        # Preload scripts
│   ├── renderer/       # Renderer process
│   │   ├── css/
│   │   ├── js/
│   │   └── index.html
│   └── shared/         # Shared constants
├── assets/             # Icons and images
├── release/            # Built applications
└── package.json
```

## ⚙️ Configuration

### Security

- Context Isolation: ✅ Enabled
- Node Integration: ❌ Disabled
- Sandbox: ✅ Enabled
- Content Security Policy: ✅ Strict

### CSP Policy

```
default-src 'none';
script-src 'self';
style-src 'self';
img-src 'self' data:;
```

## 📖 Documentation

- [Verification Report](./docs/VERIFICATION_REPORT.md) - Technical validation details
- [Windows Release Notes](./docs/Windows发行版说明.md) - Windows build information
- [Complete Summary](./docs/完整工作总结.md) - Full development summary
- [User Guide](./docs/验证总结.md) - User verification guide
- [Bookmark Fix Report](./docs/添加书签修复报告.md) - Bookmark feature implementation

## 🐛 Known Limitations

### Bookmarks

- Not persistent (memory only, lost on restart)
- No bookmark management UI (edit, delete, sort)
- No bookmark folders
- Titles truncated at 20 characters

### Other

- No history management
- No download manager
- No extensions/plugins support
- No developer tools (use `--remote-debugging-port` flag)

## 🗺️ Roadmap

- [ ] Persistent bookmark storage (localStorage/file)
- [ ] Bookmark management interface
- [ ] History tracking
- [ ] Download manager
- [ ] Settings panel
- [ ] Keyboard shortcuts
- [ ] Multiple window support

## 🤝 Contributing

This is a private project. Contributions are not currently accepted.

## 📄 License

MIT License - see LICENSE file for details.

## 🙏 Acknowledgments

- Inspired by the classic Windows Safari 5.1.7 browser
- Built with Electron and modern web technologies
- Aqua theme based on Mac OS X design language

## 📞 Support

For issues or questions, refer to the documentation files in the repository.

---

**Note:** This is a UI recreation project for educational purposes. It is not affiliated with Apple Inc.

**Version:** 0.1.0  
**Last Updated:** 2026-08-09
