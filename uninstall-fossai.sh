#!/usr/bin/env bash
set -euo pipefail
rm -f "${HOME}/.local/bin/fossai" \
      "${HOME}/.local/share/applications/fossai.desktop" \
      "${HOME}/.local/share/icons/hicolor/scalable/apps/fossai.svg"
update-desktop-database "${HOME}/.local/share/applications" 2>/dev/null || true
echo "Uninstalled fossai desktop integration. Project files and data/ remain untouched."
