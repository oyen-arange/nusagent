#!/usr/bin/env sh
# Pasang NUSAgent ke ~/.local (binary Rust + core TypeScript)
set -e
cd "$(dirname "$0")/.."
npm install && npm run build
cargo build --release --manifest-path cli-rs/Cargo.toml
DEST="${PREFIX:-$HOME/.local}"
mkdir -p "$DEST/bin" "$DEST/share/nusagent"
rm -rf "$DEST/share/nusagent/core" && cp -r packages/core/dist "$DEST/share/nusagent/core"
cp cli-rs/target/release/nusagent "$DEST/bin/nusagent"
echo "export NUSAGENT_CORE=$DEST/share/nusagent/core" > "$DEST/share/nusagent/env"
echo "Selesai. Tambahkan ke shell rc:  . $DEST/share/nusagent/env   lalu jalankan: nusagent doctor"
