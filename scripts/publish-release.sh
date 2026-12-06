#!/usr/bin/env bash
set -euo pipefail

ORG="${WEDOC_ORG:-getwedoc}"
REPO="${ORG}/wedoc"
SITE_REPO="${ORG}/${ORG}.github.io"
WEDOC_DIR="/Users/siyabonga/.gemini/antigravity/scratch/wedoc"
SITE_DIR="/Users/siyabonga/.gemini/antigravity/scratch/wedoc-site"
DIST_DIR="${WEDOC_DIR}/desktop/dist"

export PATH="$HOME/.local/bin:$PATH"

echo "1/6 Checking GitHub authentication..."
gh auth status

echo "2/6 Verifying organization '${ORG}' exists..."
gh api "orgs/${ORG}" --silent

echo "3/6 Creating and pushing ${REPO}..."
if ! gh repo view "${REPO}" >/dev/null 2>&1; then
  gh repo create "${REPO}" \
    --public \
    --description "WeDoc — Open-Source Collaborative Wiki, Knowledge Base & Native macOS Desktop App" \
    --homepage "https://${ORG}.github.io/"
fi

git -C "${WEDOC_DIR}" remote set-url origin "https://github.com/${REPO}.git"
git -C "${WEDOC_DIR}" push -u origin main

gh repo edit "${REPO}" \
  --homepage "https://${ORG}.github.io/" \
  --add-topic wedoc \
  --add-topic wiki \
  --add-topic knowledge-base \
  --add-topic documentation \
  --add-topic collaborative-editor \
  --add-topic macos \
  --add-topic electron \
  --add-topic docker \
  --add-topic self-hosted \
  --add-topic open-source

echo "4/6 Creating and pushing ${SITE_REPO} (GitHub Pages)..."
if ! gh repo view "${SITE_REPO}" >/dev/null 2>&1; then
  gh repo create "${SITE_REPO}" \
    --public \
    --description "WeDoc official website & macOS download portal" \
    --homepage "https://${ORG}.github.io/"
fi

git -C "${SITE_DIR}" remote set-url origin "https://github.com/${SITE_REPO}.git"
git -C "${SITE_DIR}" push -u origin main

echo "5/6 Enabling GitHub Pages on https://${ORG}.github.io/ ..."
gh api -X POST "repos/${SITE_REPO}/pages" \
  -f build_type=legacy \
  -f source[branch]=main \
  -f source[path]=/ >/dev/null 2>&1 || true

echo "6/6 Publishing Release v1.0.0 with all macOS installers & checksums..."
RELEASE_NOTES=$(cat <<EOF
## WeDoc v1.0.0 — Initial Release

Download the native **WeDoc Desktop** app for macOS and connect to your local or self-hosted WeDoc workspace.

### Downloads
- **Apple Silicon (M1–M4):** \`WeDoc-1.0.0-arm64.dmg\`
- **Intel Mac (x64):** \`WeDoc-1.0.0.dmg\`
- **Verification:** \`SHA256SUMS.txt\`

### Highlights
- Rebranded collaborative wiki & knowledge base (AGPL-3.0, based on Docmost)
- Native macOS Electron desktop client with workspace server switcher (\`⌘⇧S\`), native menus, and local server auto-detection
- Built-in dark & light WeDoc brand assets, icons, and Docker Compose self-hosting

> **macOS Gatekeeper Note:** Community builds are currently unsigned. After dragging \`WeDoc.app\` to Applications, right-click \`WeDoc.app\` → **Open** once (or run \`xattr -cr /Applications/WeDoc.app\`).
EOF
)

if gh release view v1.0.0 --repo "${REPO}" >/dev/null 2>&1; then
  gh release upload v1.0.0 --repo "${REPO}" --clobber \
    "${DIST_DIR}/WeDoc-1.0.0-arm64.dmg" \
    "${DIST_DIR}/WeDoc-1.0.0.dmg" \
    "${DIST_DIR}/WeDoc-1.0.0-arm64-mac.zip" \
    "${DIST_DIR}/WeDoc-1.0.0-mac.zip" \
    "${DIST_DIR}/WeDoc-1.0.0-arm64.dmg.blockmap" \
    "${DIST_DIR}/WeDoc-1.0.0.dmg.blockmap" \
    "${DIST_DIR}/WeDoc-1.0.0-arm64-mac.zip.blockmap" \
    "${DIST_DIR}/WeDoc-1.0.0-mac.zip.blockmap" \
    "${DIST_DIR}/SHA256SUMS.txt"
else
  gh release create v1.0.0 \
    --repo "${REPO}" \
    --title "WeDoc v1.0.0" \
    --notes "${RELEASE_NOTES}" \
    "${DIST_DIR}/WeDoc-1.0.0-arm64.dmg" \
    "${DIST_DIR}/WeDoc-1.0.0.dmg" \
    "${DIST_DIR}/WeDoc-1.0.0-arm64-mac.zip" \
    "${DIST_DIR}/WeDoc-1.0.0-mac.zip" \
    "${DIST_DIR}/WeDoc-1.0.0-arm64.dmg.blockmap" \
    "${DIST_DIR}/WeDoc-1.0.0.dmg.blockmap" \
    "${DIST_DIR}/WeDoc-1.0.0-arm64-mac.zip.blockmap" \
    "${DIST_DIR}/WeDoc-1.0.0-mac.zip.blockmap" \
    "${DIST_DIR}/SHA256SUMS.txt"
fi

echo ""
echo "All done!"
echo "  Marketing Site : https://${ORG}.github.io/"
echo "  Repository     : https://github.com/${REPO}"
echo "  Release v1.0.0 : https://github.com/${REPO}/releases/tag/v1.0.0"
