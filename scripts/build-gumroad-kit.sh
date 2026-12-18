#!/usr/bin/env bash
set -euo pipefail

export PATH="/Users/ian/.bun/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/dist/gumroad"
BIN_PATH="$ROOT/dist/baton-build/cli-darwin-arm64/bin/baton"

cd "$ROOT"

echo "1) Building python zipapp (dist/baton.pyz)..."
python3 -IB scripts/package.py

if [ ! -x "$BIN_PATH" ]; then
  echo "2) Building portable single-file macOS arm64 baton binary..."
  (cd packages/cli && bun run script/build.ts --single --skip-web-ui --skip-install --binary=baton --outdir=../../dist/baton-build)
else
  echo "2) Reusing existing baton binary at $BIN_PATH"
fi

echo "3) Rendering Gumroad cover and thumbnail artwork..."
python3 scripts/render-gumroad-art.py

rm -rf "$OUT"
mkdir -p "$OUT/media" "$OUT/_stage"

write_installer() {
  local dest="$1/install-local.sh"
  cat > "$dest" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="${BATON_INSTALL_DIR:-$HOME/.local/bin}"

mkdir -p "$DEST_DIR"
cp "$DIR/baton" "$DEST_DIR/baton"
chmod 755 "$DEST_DIR/baton"

if [ "$(uname -s)" = "Darwin" ]; then
  xattr -dr com.apple.quarantine "$DEST_DIR/baton" 2>/dev/null || true
fi

echo "Installed baton -> $DEST_DIR/baton"
if ! command -v baton >/dev/null 2>&1; then
  echo "Add to PATH if needed: export PATH=\"$DEST_DIR:\$PATH\""
fi
EOF
  chmod 755 "$dest"
}

echo "4) Assembling Tier 1: baton-free-starter.zip"
T1="$OUT/_stage/baton-free-starter"
mkdir -p "$T1"
cp dist/baton.pyz dist/baton.pyz.sha256 "$T1/"
cp docs/gumroad/QUICKSTART.md "$T1/QUICKSTART.md"
cp README.md LICENSE "$T1/"
(cd "$OUT/_stage" && zip -r -q "$OUT/baton-free-starter.zip" baton-free-starter)

echo "5) Assembling Tier 2: baton-supporter-macos-arm64.zip"
T2="$OUT/_stage/baton-supporter-macos-arm64"
mkdir -p "$T2"
cp "$BIN_PATH" "$T2/baton"
chmod 755 "$T2/baton"
(cd "$T2" && shasum -a 256 baton > baton.sha256)
write_installer "$T2"
cp dist/baton.pyz dist/baton.pyz.sha256 "$T2/"
cp docs/gumroad/QUICKSTART.md "$T2/QUICKSTART.md"
cp README.md LICENSE "$T2/"
(cd "$OUT/_stage" && zip -r -q "$OUT/baton-supporter-macos-arm64.zip" baton-supporter-macos-arm64)

echo "6) Assembling Tier 3: baton-pro-cluster-pack.zip"
T3="$OUT/_stage/baton-pro-cluster-pack"
mkdir -p "$T3/pro-cluster-configs"
cp "$BIN_PATH" "$T3/baton"
chmod 755 "$T3/baton"
(cd "$T3" && shasum -a 256 baton > baton.sha256)
write_installer "$T3"
cp dist/baton.pyz dist/baton.pyz.sha256 "$T3/"
cp docs/gumroad/QUICKSTART.md "$T3/QUICKSTART.md"
cp README.md LICENSE "$T3/"
cp docs/gumroad/pro-cluster-configs/* "$T3/pro-cluster-configs/"
chmod 755 "$T3/pro-cluster-configs/llama-server-384k.sh"
(cd "$OUT/_stage" && zip -r -q "$OUT/baton-pro-cluster-pack.zip" baton-pro-cluster-pack)

rm -rf "$OUT/_stage"

echo "7) Staging Gumroad media & copy..."
cp docs/gumroad/media/cover-1280x720.png "$OUT/media/cover-1280x720.png"
cp docs/gumroad/media/thumbnail-600x600.png "$OUT/media/thumbnail-600x600.png"
cp docs/media/baton-showcase-30s.mp4 "$OUT/media/preview-30s-jazz.mp4"
cp docs/media/tui-live-run.png "$OUT/media/01-live-handoff.png"
cp docs/media/tui-workspace.png "$OUT/media/02-workspace.png"
cp docs/media/tui-slash.png "$OUT/media/03-slash-commands.png"
cp docs/media/tui-subs.png "$OUT/media/04-subscriptions.png"
cp docs/media/tui-stats.png "$OUT/media/05-cluster-telemetry.png"
cp docs/media/tui-import.png "$OUT/media/06-skills-import.png"
cp docs/gumroad/GUMROAD.md "$OUT/GUMROAD.md"

(cd "$OUT" && shasum -a 256 baton-free-starter.zip baton-supporter-macos-arm64.zip baton-pro-cluster-pack.zip > SHA256SUMS.txt)

echo "8) Verifying ZIP checksums..."
(cd "$OUT" && shasum -a 256 -c SHA256SUMS.txt)

ls -lh "$OUT" "$OUT/media"
