# WeDoc Desktop (macOS)

Electron desktop client for **WeDoc**, packaged as native macOS `.dmg` and `.zip` installers for both Apple Silicon (`arm64`) and Intel (`x64`) Macs.

## Development

```bash
cd desktop
npm install
npm start
```

## Build macOS Installers (`.dmg`)

```bash
# Both Intel (x64) and Apple Silicon (arm64)
npm run dist:mac

# Single architecture
npm run dist:mac:x64
npm run dist:mac:arm64
```

Installers are generated in `desktop/dist/`.

## Publishing for Public Download

### 1. Distribute via GitHub Releases (Recommended)
1. Push the repository to GitHub (this also satisfies **AGPL-3.0** source availability).
2. Add your GitHub repo to `build.publish` in `desktop/package.json`:
   ```json
   "publish": {
     "provider": "github",
     "owner": "YOUR_GITHUB_ORG_OR_USER",
     "repo": "wedoc"
   }
   ```
3. Run with a GitHub personal access token (`GH_TOKEN`):
   ```bash
   GH_TOKEN=ghp_... npm run publish:mac
   ```
4. Users can download the `.dmg` directly from your GitHub Releases page.

### 2. macOS Code Signing & Notarization (Removing Gatekeeper Warnings)
Unsigned `.dmg` builds work locally, though macOS Gatekeeper will warn other users on first launch unless signed with an **Apple Developer ID Application** certificate ($99/yr Apple Developer Program):

1. Export your `Developer ID Application` certificate (`.p12`) and set:
   - `CSC_LINK` (path or base64 of `.p12`)
   - `CSC_KEY_PASSWORD`
   - `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`
2. Enable `"hardenedRuntime": true` and `"notarize": true` in `desktop/package.json` under `build.mac`.
3. Run `npm run dist:mac` — `electron-builder` will sign and notarize the `.dmg` automatically.
