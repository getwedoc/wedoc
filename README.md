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

Grab the latest native macOS installer from **[Releases](https://github.com/getwedoc/wedoc/releases/tag/v2.0.0)** or **[getwedoc.github.io](https://getwedoc.github.io/)** — **no Docker or server required**:

| Platform | Architecture | Download |
| --- | --- | --- |
| macOS 12+ | Apple Silicon (M1–M4) | [WeDoc-2.0.0-arm64.dmg](https://github.com/getwedoc/wedoc/releases/download/v2.0.0/WeDoc-2.0.0-arm64.dmg) |
| macOS 12+ | Intel (x64) | [WeDoc-2.0.0.dmg](https://github.com/getwedoc/wedoc/releases/download/v2.0.0/WeDoc-2.0.0.dmg) |

> **First Launch on macOS (Unsigned Community Build):** After moving `WeDoc.app` to Applications, right-click `WeDoc.app` → **Open** once (or run `xattr -cr /Applications/WeDoc.app`).

---

## Key Features (v2.0)

- **Zero-Setup Instant Local Workspace:** Double-click `WeDoc.app` and write immediately — works 100% offline with automatic Markdown mirrors in `~/Documents/WeDoc`. No Docker or login required.
- **Visual Knowledge Graph (`⌘G`):** Interactive 60fps force-directed graph mapping every connected page across spaces with drag, zoom, space filters, and neighborhood highlighting.
- **Bidirectional `[[Wikilinks]]` & Backlinks:** Live `[[` autocomplete, automatic linked mentions with snippets, ghost nodes for planned pages, and automatic link updates on rename.
- **Hybrid Team Server Mode (`⌘⇧S`):** Connect anytime to a hosted or self-hosted WeDoc server for real-time multiplayer editing, comments, and Mermaid/Draw.io/Excalidraw diagrams.
- **Fast Native macOS App:** Instant `⌘K` command palette, `/` slash command blocks, and 1-click Markdown export.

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
