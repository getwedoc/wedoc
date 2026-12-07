<p align="center">
  <img src="docs/assets/wedoc-logo-dark.png" alt="WeDoc" width="200" />
</p>

<h1 align="center">WeDoc</h1>

<p align="center">
  <strong>Unified Offline &amp; Online Collaborative Wiki, Knowledge Base &amp; Native macOS Desktop App</strong>
</p>

<p align="center">
  <a href="https://getwedoc.github.io/">Website &amp; Downloads</a> ·
  <a href="https://github.com/getwedoc/wedoc/releases/latest">Latest Release (macOS .dmg)</a> ·
  <a href="./LICENSE">AGPL-3.0 License</a> ·
  <a href="./NOTICE.md">Attribution Notice</a>
</p>

---

## Download WeDoc Desktop (macOS)

Download the latest native macOS installer from **[Releases](https://github.com/getwedoc/wedoc/releases/tag/v2.6.6)** or **[getwedoc.github.io](https://getwedoc.github.io/)** — **zero Docker or terminal setup required**:

| Platform | Architecture | Download |
| --- | --- | --- |
| macOS 12+ | Apple Silicon (M1–M4) | [WeDoc-2.6.6-arm64.dmg](https://github.com/getwedoc/wedoc/releases/download/v2.6.6/WeDoc-2.6.6-arm64.dmg) |
| macOS 12+ | Intel (x64) | [WeDoc-2.6.6.dmg](https://github.com/getwedoc/wedoc/releases/download/v2.6.6/WeDoc-2.6.6.dmg) |

> **First Launch on macOS (Unsigned Community Build):** After dragging `WeDoc.app` to Applications, right-click `WeDoc.app` and select **Open** once (or run `xattr -cr /Applications/WeDoc.app`).

---

## Key Features (v2.6.6)

- **One Unified App — Offline & Online (Built on Docmost):** Double-click `WeDoc.app` to run the full WeDoc collaborative wiki 100% offline with embedded PostgreSQL 17 and Redis 7 bundled inside the app — zero Docker needed. Press `Cmd+Shift+S` anytime to switch to any remote or self-hosted WeDoc team server.
- **Responsive Docked AI & Optional Multi-Tab Edge Browser (`Cmd+Shift+A` / `Cmd+Shift+B`):** Dock WeDoc AI and a real multi-tab Chromium Edge Browser side-by-side (`[WeDoc App] | [AI Chat] | [Edge Browser]`) with automatic app-wide responsive reflow, independent tabs across different topics, zoom, find-in-page, live screenshots, and `browser-use 1.0` deep research integration.
- **Verified Images, Multimodal Vision, AI Image Generation & Crop-to-Page:** Automatic local image verification & `/api/wedoc/media/...` localization (fixing Chat & Work Page rendering, including SVG diagrams), chat image attachments & `Cmd+V` paste for vision models, provider-aware AI image generation (Gemini/Imagen & OpenAI/OpenRouter) + vector diagram generation, and interactive **Crop & Fit to Page** tools.
- **Instant Local Wi-Fi Collaboration:** Click **Wi-Fi Share** in the header to display your local network URL and scannable QR code. Anyone on the same Wi-Fi opens your workspace in their browser and co-edits live with real-time Yjs cursors.
- **Visual Knowledge Graph (`/graph`):** Interactive 60fps force-directed graph built directly on your workspace PostgreSQL database, with backlinks, parent hierarchies, unlinked mentions, full-fill colored folder filters, Local Focus, and PNG export.
- **Full-Fill Colored Folders:** Color entire Space folders (not just borders) with automatic high-contrast text and a live swatch & custom hex picker across the sidebar, dashboard, spaces directory, and graph.
- **Private AI & Built-In MCP Server:** Use free local **Ollama** or BYOK **Google Gemini / Anthropic Claude / OpenAI** with Workspace RAG citations — plus a built-in stdio **MCP Server** (`~/Library/Application Support/WeDoc/mcp-server.js`) for **Claude Code, Gemini CLI, Antigravity, Cursor, and Claude Desktop**.
- **Pro Black & Pro White Design:** Zero emoji clutter, high-contrast monochrome surfaces, clearly labeled controls, and spring-driven tactile interactions.
- **Roadmap — v3.0:** Optional managed WeDoc Cloud sync & hosted team workspaces.

---

## Self-Host WeDoc Server (Docker)

```bash
git clone https://github.com/getwedoc/wedoc.git
cd wedoc
cp .env.example .env
# Set strong values for APP_SECRET and POSTGRES_PASSWORD in .env
docker compose up -d --build
```

Then visit `http://localhost:3000` or connect from **WeDoc Desktop** (`Cmd+Shift+S`).

---

## License & Attribution

WeDoc is a rebranded distribution and native desktop application built on top of [Docmost](https://github.com/docmost/docmost).
- The core server, web app, and desktop client are licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](./LICENSE) and [NOTICE.md](./NOTICE.md).
- Original Docmost Enterprise Edition directories (`apps/*/src/ee`, `packages/ee`) remain unmodified and subject to their original Docmost Enterprise License.
