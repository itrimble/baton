#!/usr/bin/env bash
set -euo pipefail

export PATH="/Users/ian/.bun/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/dist/gumroad"

detect_target() {
  local os arch
  case "$(uname -s)" in
    Darwin) os="darwin" ;;
    Linux) os="linux" ;;
    *) echo "Unsupported OS: $(uname -s)" >&2; exit 1 ;;
  esac
  case "$(uname -m)" in
    arm64|aarch64) arch="arm64" ;;
    x86_64|amd64) arch="x64" ;;
    *) echo "Unsupported arch: $(uname -m)" >&2; exit 1 ;;
  esac
  echo "${os}-${arch}"
}

TARGET="${TARGET:-$(detect_target)}"
SKIP_ART="${SKIP_ART:-0}"
ONLY_MEDIA="${ONLY_MEDIA:-0}"
BIN_PATH="${BIN_PATH:-$ROOT/dist/baton-build/cli-${TARGET}/bin/baton}"

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$@"
    return
  fi
  shasum -a 256 "$@"
}

sha256_check() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c "$@"
    return
  fi
  shasum -a 256 -c "$@"
}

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

cd "$ROOT"
mkdir -p "$OUT"
rm -rf "$OUT/_stage"
mkdir -p "$OUT/_stage"

if [ "$SKIP_ART" != "1" ]; then
  echo "1) Building python zipapp (dist/baton.pyz)..."
  python3 -IB scripts/package.py

  echo "2) Rendering Gumroad cover and thumbnail artwork..."
  python3 scripts/render-gumroad-art.py

  echo "3) Assembling Tier 1: baton-free-starter.zip"
  T1="$OUT/_stage/baton-free-starter"
  mkdir -p "$T1"
  cp dist/baton.pyz dist/baton.pyz.sha256 "$T1/"
  cp docs/gumroad/QUICKSTART.md "$T1/QUICKSTART.md"
  cp README.md LICENSE "$T1/"
  (cd "$OUT/_stage" && zip -r -q "$OUT/baton-free-starter.zip" baton-free-starter)

  echo "4) Staging Gumroad media bundle..."
  rm -rf "$OUT/media"
  mkdir -p "$OUT/media"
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
  (cd "$OUT" && zip -r -q "$OUT/baton-gumroad-media.zip" media GUMROAD.md)
fi

if [ "$ONLY_MEDIA" != "1" ]; then
  if [ ! -f dist/baton.pyz ] || [ ! -f dist/baton.pyz.sha256 ]; then
    python3 -IB scripts/package.py
  fi

  if [ ! -x "$BIN_PATH" ]; then
    echo "Building portable single-file ${TARGET} baton binary..."
    (cd packages/cli && bun run script/build.ts --single --skip-web-ui --skip-install --binary=baton --outdir=../../dist/baton-build)
  else
    echo "Reusing existing baton binary at $BIN_PATH"
  fi

  echo "Assembling Tier 2: baton-supporter-${TARGET}.zip"
  SUP_DIR="baton-supporter-${TARGET}"
  T2="$OUT/_stage/$SUP_DIR"
  mkdir -p "$T2"
  cp "$BIN_PATH" "$T2/baton"
  chmod 755 "$T2/baton"
  (cd "$T2" && sha256_file baton > baton.sha256)
  write_installer "$T2"
  cp dist/baton.pyz dist/baton.pyz.sha256 "$T2/"
  cp docs/gumroad/QUICKSTART.md "$T2/QUICKSTART.md"
  cp README.md LICENSE "$T2/"
  (cd "$OUT/_stage" && zip -r -q "$OUT/baton-supporter-${TARGET}.zip" "$SUP_DIR")

  echo "Assembling Tier 3: baton-pro-cluster-pack-${TARGET}.zip"
  PRO_DIR="baton-pro-cluster-pack-${TARGET}"
  T3="$OUT/_stage/$PRO_DIR"
  mkdir -p "$T3/pro-cluster-configs"
  cp "$BIN_PATH" "$T3/baton"
  chmod 755 "$T3/baton"
  (cd "$T3" && sha256_file baton > baton.sha256)
  write_installer "$T3"
  cp dist/baton.pyz dist/baton.pyz.sha256 "$T3/"
  cp docs/gumroad/QUICKSTART.md "$T3/QUICKSTART.md"
  cp README.md LICENSE "$T3/"
  cp docs/gumroad/pro-cluster-configs/* "$T3/pro-cluster-configs/"
  chmod 755 "$T3/pro-cluster-configs/llama-server-384k.sh"
  (cd "$OUT/_stage" && zip -r -q "$OUT/baton-pro-cluster-pack-${TARGET}.zip" "$PRO_DIR")
fi

rm -rf "$OUT/_stage"

if [ "$ONLY_MEDIA" = "1" ]; then
  (cd "$OUT" && sha256_file baton-free-starter.zip baton-gumroad-media.zip > SHA256SUMS-media.txt && sha256_check SHA256SUMS-media.txt)
elif [ "$SKIP_ART" = "1" ]; then
  (cd "$OUT" && sha256_file "baton-supporter-${TARGET}.zip" "baton-pro-cluster-pack-${TARGET}.zip" > "SHA256SUMS-${TARGET}.txt" && sha256_check "SHA256SUMS-${TARGET}.txt")
else
  (cd "$OUT" && sha256_file baton-free-starter.zip baton-gumroad-media.zip "baton-supporter-${TARGET}.zip" "baton-pro-cluster-pack-${TARGET}.zip" > SHA256SUMS.txt && sha256_check SHA256SUMS.txt)
fi

ls -lh "$OUT"
