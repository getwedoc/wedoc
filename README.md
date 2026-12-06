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

Grab the latest native macOS installer from **[Releases](https://github.com/getwedoc/wedoc/releases/tag/v1.0.0)** or **[getwedoc.github.io](https://getwedoc.github.io/)**:

| Platform | Architecture | Download |
| --- | --- | --- |
| macOS 12+ | Apple Silicon (M1–M4) | [WeDoc-1.0.0-arm64.dmg](https://github.com/getwedoc/wedoc/releases/download/v1.0.0/WeDoc-1.0.0-arm64.dmg) |
| macOS 12+ | Intel (x64) | [WeDoc-1.0.0.dmg](https://github.com/getwedoc/wedoc/releases/download/v1.0.0/WeDoc-1.0.0.dmg) |

> **First Launch on macOS (Unsigned Community Build):** After moving `WeDoc.app` to Applications, right-click `WeDoc.app` → **Open** once (or run `xattr -cr /Applications/WeDoc.app`).

---

## Key Features

- **Real-Time Collaborative Editor:** Multiplayer editing with CRDT sync, slash commands, tables, code blocks, callouts, and inline comments.
- **Built-In Diagramming:** Native Mermaid, Draw.io, and Excalidraw support inside pages.
- **Spaces & Permissions:** Organize teams and documentation into spaces with nested pages, groups, and history.
- **Native macOS Desktop Client:** Fast Electron app with native menus, keyboard shortcuts (`⌘[`, `⌘]`, `⌘⇧S`), multi-workspace switching, and local server auto-detection.
- **Self-Hosted with Docker:** Full data ownership with PostgreSQL + Redis + Docker Compose.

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
