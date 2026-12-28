#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

if [ ! -d dist ]; then
  echo "Building fossai frontend..."
  npm run build
fi

if [ -x "$APP_DIR/fossai-desktop" ]; then
  exec "$APP_DIR/fossai-desktop"
fi

echo "fossai-desktop binary not found. Compile it with:"
echo "  gcc -O2 native-shell/fossai-shell.c -o fossai-desktop \$(pkg-config --cflags --libs gtk+-3.0 webkit2gtk-4.1)"
exit 1
