#!/usr/bin/env bash
set -euo pipefail

export PATH="/Users/ian/.bun/bin:$PATH"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="dist/gumroad"

detect_target() {
  local os arch
  case "$(uname -s)" in
    Darwin) os="darwin" ;;
    Linux) os="linux" ;;
    MINGW*|MSYS*|CYGWIN*) os="windows" ;;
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

if [[ "$TARGET" == windows-* ]]; then
  EXE_NAME="baton.exe"
  ARCHIVE_NAME="baton-${TARGET}.zip"
else
  EXE_NAME="baton"
  ARCHIVE_NAME="baton-${TARGET}.tar.gz"
fi

BIN_PATH="${BIN_PATH:-dist/baton-build/cli-${TARGET}/bin/${EXE_NAME}}"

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

zip_dir() {
  local src_dir="$1"
  local out_zip="$2"
  local item="$3"
  if command -v zip >/dev/null 2>&1; then
    (cd "$src_dir" && zip -r -q - "$item") > "$out_zip"
    return
  fi
  python3 - "$src_dir" "$out_zip" "$item" <<'PY'
import os, sys, zipfile
src_dir, out_zip, item = sys.argv[1], sys.argv[2], sys.argv[3]
target = os.path.join(src_dir, item)
with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    if os.path.isfile(target):
        zf.write(target, item)
    else:
        for root, _dirs, files in os.walk(target):
            for name in sorted(files):
                full = os.path.join(root, name)
                arc = os.path.relpath(full, src_dir)
                zf.write(full, arc)
PY
}

write_sh_installer() {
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

write_ps_installer() {
  local dest="$1/install-local.ps1"
  cat > "$dest" <<'EOF'
$ErrorActionPreference = 'Stop'
$Dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$DestDir = if ($env:BATON_INSTALL_DIR) { $env:BATON_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\Baton' }
New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
$Target = Join-Path $DestDir 'baton.exe'
Copy-Item -Force (Join-Path $Dir 'baton.exe') $Target
Write-Host "Installed baton.exe -> $Target"
if (-not ($env:Path -split ';' | Where-Object { $_ -eq $DestDir })) {
  Write-Host "Add to PATH if needed: setx PATH `"$DestDir;`$env:PATH`""
}
EOF
}

write_installer() {
  if [[ "$TARGET" == windows-* ]]; then
    write_ps_installer "$1"
    return
  fi
  write_sh_installer "$1"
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
  zip_dir "$OUT/_stage" "$OUT/baton-free-starter.zip" "baton-free-starter"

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
  zip_dir "$OUT" "$OUT/baton-gumroad-media.zip" "media"
  if command -v zip >/dev/null 2>&1; then
    (cd "$OUT" && zip -q "baton-gumroad-media.zip" "GUMROAD.md")
  else
    python3 - "$OUT" <<'PY'
import os, sys, zipfile
out = sys.argv[1]
with zipfile.ZipFile(os.path.join(out, "baton-gumroad-media.zip"), "a", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write(os.path.join(out, "GUMROAD.md"), "GUMROAD.md")
PY
  fi
fi

if [ "$ONLY_MEDIA" != "1" ]; then
  if [ ! -f dist/baton.pyz ] || [ ! -f dist/baton.pyz.sha256 ]; then
    python3 -IB scripts/package.py
  fi

  if [ ! -f "$BIN_PATH" ]; then
    echo "Building portable single-file ${TARGET} baton binary..."
    (cd packages/cli && bun run script/build.ts --single --skip-web-ui --skip-install --binary=baton --outdir=../../dist/baton-build)
  else
    echo "Reusing existing baton binary at $BIN_PATH"
  fi

  echo "Assembling standalone binary archive: $ARCHIVE_NAME"
  if [[ "$TARGET" == windows-* ]]; then
    zip_dir "$(dirname "$BIN_PATH")" "$OUT/$ARCHIVE_NAME" "$EXE_NAME"
  else
    tar -czf "$OUT/$ARCHIVE_NAME" -C "$(dirname "$BIN_PATH")" "$EXE_NAME"
  fi

  echo "Assembling Tier 2: baton-supporter-${TARGET}.zip"
  SUP_DIR="baton-supporter-${TARGET}"
  T2="$OUT/_stage/$SUP_DIR"
  mkdir -p "$T2"
  cp "$BIN_PATH" "$T2/$EXE_NAME"
  chmod 755 "$T2/$EXE_NAME" || true
  (cd "$T2" && sha256_file "$EXE_NAME" > "${EXE_NAME}.sha256")
  write_installer "$T2"
  cp dist/baton.pyz dist/baton.pyz.sha256 "$T2/"
  cp docs/gumroad/QUICKSTART.md "$T2/QUICKSTART.md"
  cp README.md LICENSE "$T2/"
  zip_dir "$OUT/_stage" "$OUT/baton-supporter-${TARGET}.zip" "$SUP_DIR"

  echo "Assembling Tier 3: baton-pro-cluster-pack-${TARGET}.zip"
  PRO_DIR="baton-pro-cluster-pack-${TARGET}"
  T3="$OUT/_stage/$PRO_DIR"
  mkdir -p "$T3/pro-cluster-configs"
  cp "$BIN_PATH" "$T3/$EXE_NAME"
  chmod 755 "$T3/$EXE_NAME" || true
  (cd "$T3" && sha256_file "$EXE_NAME" > "${EXE_NAME}.sha256")
  write_installer "$T3"
  cp dist/baton.pyz dist/baton.pyz.sha256 "$T3/"
  cp docs/gumroad/QUICKSTART.md "$T3/QUICKSTART.md"
  cp README.md LICENSE "$T3/"
  cp docs/gumroad/pro-cluster-configs/* "$T3/pro-cluster-configs/"
  chmod 755 "$T3/pro-cluster-configs/llama-server-384k.sh" || true
  zip_dir "$OUT/_stage" "$OUT/baton-pro-cluster-pack-${TARGET}.zip" "$PRO_DIR"
fi

rm -rf "$OUT/_stage"

if [ "$ONLY_MEDIA" = "1" ]; then
  (cd "$OUT" && sha256_file baton-free-starter.zip baton-gumroad-media.zip > SHA256SUMS-media.txt && sha256_check SHA256SUMS-media.txt)
elif [ "$SKIP_ART" = "1" ]; then
  (cd "$OUT" && sha256_file "$ARCHIVE_NAME" "baton-supporter-${TARGET}.zip" "baton-pro-cluster-pack-${TARGET}.zip" > "SHA256SUMS-${TARGET}.txt" && sha256_check "SHA256SUMS-${TARGET}.txt")
else
  (cd "$OUT" && sha256_file "$ARCHIVE_NAME" baton-free-starter.zip baton-gumroad-media.zip "baton-supporter-${TARGET}.zip" "baton-pro-cluster-pack-${TARGET}.zip" > SHA256SUMS.txt && sha256_check SHA256SUMS.txt)
fi

ls -lh "$OUT"
