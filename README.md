<p align="center">
  <img src="docs/assets/wedoc-logo-dark.png" alt="WeDoc" width="200" />
</p>

<h1 align="center">WeDoc</h1>

<p align="center">
  <strong>Open-Source Collaborative Wiki, Knowledge Base &amp; Native macOS Desktop App</strong>
</p>

<p align="center">
  <a href="https://getwedoc.github.io/">Website &amp; Downloads</a> ·
  <a href="https://github.com/getwedoc/wedoc/releases/latest">Latest Release (macOS .dmg)</a> ·
  <a href="./LICENSE">AGPL-3.0 License</a> ·
  <a href="./NOTICE.md">Attribution Notice</a>
</p>

---

## Download WeDoc Desktop (macOS)

Grab the latest native macOS installer from **[Releases](https://github.com/getwedoc/wedoc/releases/tag/v2.5.0)** or **[getwedoc.github.io](https://getwedoc.github.io/)** — **no Docker or server required**:

| Platform | Architecture | Download |
| --- | --- | --- |
| macOS 12+ | Apple Silicon (M1–M4) | [WeDoc-2.5.0-arm64.dmg](https://github.com/getwedoc/wedoc/releases/download/v2.5.0/WeDoc-2.5.0-arm64.dmg) |
| macOS 12+ | Intel (x64) | [WeDoc-2.5.0.dmg](https://github.com/getwedoc/wedoc/releases/download/v2.5.0/WeDoc-2.5.0.dmg) |

> **First Launch on macOS (Unsigned Community Build):** After moving `WeDoc.app` to Applications, right-click `WeDoc.app` → **Open** once (or run `xattr -cr /Applications/WeDoc.app`).

---

## Key Features (v2.5)

- **Zero-Setup Instant Local Workspace:** Double-click `WeDoc.app` and write immediately — works 100% offline with automatic Markdown mirrors in `~/Documents/WeDoc`.
- **Local LAN Wi-Fi Live Collaboration (`📡 Wi-Fi Share`):** Co-edit live over your local Wi-Fi with a 6-digit PIN and scannable QR code — zero cloud, zero internet, and zero install needed for guests on any device. Toggle Read-Only Presentation vs. Live Co-Edit anytime.
- **Connected Knowledge (`⌘G`):** Interactive 60fps Visual Knowledge Graph (1-hop Local Focus, label toggle, PNG export), bidirectional `[[Wikilinks]]`, automatic **Unlinked Mentions** with 1-click linking, and 1-click **Outline → SVG Diagram** generation.
- **Private AI (`⌘J`) + Built-In MCP Server:** Use free local **Ollama** or BYOK **Gemini / Claude / OpenAI** with Workspace RAG — plus a built-in **MCP Server** with 1-click setup for **Claude Code, Gemini CLI, Cursor, Antigravity, and Claude Desktop**.
- **Native macOS Superpowers:** Menu Bar **Quick Capture** (`⌘⇧Space`), Side-by-Side **Split View** (`⌘\`), **Zen Focus Mode** (`⌘⇧F`), drag-and-drop images & Markdown files, and inline Voice Memos.
- **Effortless Sharing & Templates:** 1-click export to **Styled PDF**, **Standalone Shareable HTML**, **Markdown**, or full **Space folders**, plus 5 starter templates and Daily Notes (`⌘D`).
- **Roadmap — v3.0:** Optional WeDoc Cloud sync & hosted team workspaces.

---

## Self-Host WeDoc Server (Docker)

```bash
git clone https://github.com/getwedoc/wedoc.git
cd wedoc
cp .env.example .env
# Set strong values for APP_SECRET and POSTGRES_PASSWORD in .env
docker compose up -d --build
```

Then open **WeDoc Desktop** (or visit `http://localhost:3000`) to set up your workspace.

---

## Building Desktop Installers from Source

```bash
cd desktop
npm install
npm run dist:mac
```

Generated `.dmg` and `.zip` artifacts appear in `desktop/dist/`. See [desktop/README.md](./desktop/README.md) for signing, notarization, and publishing instructions.

---

## License & Attribution

WeDoc is a rebranded distribution and desktop client built on top of [Docmost](https://github.com/docmost/docmost).
- The core server, web app, and desktop client are licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](./LICENSE) and [NOTICE.md](./NOTICE.md).
- Original Docmost Enterprise Edition directories (`apps/*/src/ee`, `packages/ee`) remain unmodified and subject to their original Docmost Enterprise License.
