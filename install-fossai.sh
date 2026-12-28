#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="${HOME}/.local/bin"
DESKTOP_DIR="${HOME}/.local/share/applications"
ICON_DIR="${HOME}/.local/share/icons/hicolor/scalable/apps"

echo "Installing fossai for $(whoami)..."
cd "$APP_DIR"

# Build frontend & compile native GTK3/WebKitGTK shell
npm run build
if pkg-config --exists ayatana-appindicator3-0.1; then
  gcc -O2 -DHAVE_APPINDICATOR "$APP_DIR/native-shell/fossai-shell.c" -o "$APP_DIR/fossai-desktop" \
    $(pkg-config --cflags --libs gtk+-3.0 webkit2gtk-4.1 ayatana-appindicator3-0.1)
else
  gcc -O2 "$APP_DIR/native-shell/fossai-shell.c" -o "$APP_DIR/fossai-desktop" \
    $(pkg-config --cflags --libs gtk+-3.0 webkit2gtk-4.1)
fi

if command -v g++ >/dev/null 2>&1; then
  if pkg-config --exists vulkan; then
    g++ -O3 -std=c++20 -march=native -fopenmp -DFOSSAI_HAVE_VULKAN "$APP_DIR/native-engine/fossai_infer.cpp" -o "$APP_DIR/fossai-infer" -lvulkan
  else
    g++ -O3 -std=c++20 -march=native -fopenmp "$APP_DIR/native-engine/fossai_infer.cpp" -o "$APP_DIR/fossai-infer"
  fi
fi

if pkg-config --exists x11; then
  gcc -O2 "$APP_DIR/native-shell/fossai-hotkey.c" -o "$APP_DIR/fossai-hotkey" $(pkg-config --cflags --libs x11)
fi

mkdir -p "$BIN_DIR" "$DESKTOP_DIR" "$ICON_DIR"
ln -sf "$APP_DIR/fossai-desktop" "$BIN_DIR/fossai"
if [ -x "$APP_DIR/fossai-infer" ]; then
  ln -sf "$APP_DIR/fossai-infer" "$BIN_DIR/fossai-infer"
fi
if [ -x "$APP_DIR/fossai-hotkey" ]; then
  ln -sf "$APP_DIR/fossai-hotkey" "$BIN_DIR/fossai-hotkey"
fi
cp "$APP_DIR/fossai.svg" "$ICON_DIR/fossai.svg"

cat > "$DESKTOP_DIR/fossai.desktop" <<EOF
[Desktop Entry]
Name=fossai
Comment=Local-first AI workspace for Linux
Exec=${APP_DIR}/fossai-desktop
Icon=fossai
Terminal=false
Type=Application
Categories=Utility;Development;Office;
StartupWMClass=fossai
EOF

chmod +x "$DESKTOP_DIR/fossai.desktop"
update-desktop-database "$DESKTOP_DIR" 2>/dev/null || true
echo "Installed! Launch 'fossai' from your application menu or run: fossai"
