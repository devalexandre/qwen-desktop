#!/bin/bash
# build-packages.sh [release]: .deb, .rpm and Arch .pkg.tar.zst into ./dist.
#
# Builds the patched app with the Makefile, bundles the official Electron
# build (distros don't ship the version the app needs: Arch dropped
# electron37, Debian/Fedora have none) and packages one file tree with fpm.
#
# Needs: make curl 7z asar node magick fpm rpmbuild (see .github/workflows/release.yml).
set -euo pipefail
cd "$(dirname "$0")/.."

REL=${1:-1}
VER=$(sed -n 's/^VER *:= *//p' Makefile)
ELECTRON_VERSION=${ELECTRON_VERSION:-37.5.1}
NAME=qwen-desktop
LIB=/usr/lib/$NAME
ROOT=build/pkgroot
DIST=dist
CACHE=build/cache

echo "==> $NAME $VER-$REL (Electron $ELECTRON_VERSION)"

# --- app (download, verify, patch) -------------------------------------------
ZIP=build/Qwen-$VER-release-mac-x64.zip
if [[ ! -f $ZIP ]]; then
    mkdir -p build
    curl -fsSL --retry 3 -o "$ZIP" "https://download.qwen.ai/macos/x64/Qwen-$VER-release-mac-x64.zip"
fi
# Same checksum as the PKGBUILD: fail if Qwen replaced the file behind the URL.
want=$(sed -n "s/^sha512sums=('\([0-9a-f]*\)'.*/\1/p" PKGBUILD)
echo "$want  $ZIP" | sha512sum -c -
make all

# --- Electron (official build, checksum from the release's SHASUMS256.txt) ----
EZIP=electron-v$ELECTRON_VERSION-linux-x64.zip
mkdir -p "$CACHE"
if [[ ! -f $CACHE/$EZIP ]]; then
    base=https://github.com/electron/electron/releases/download/v$ELECTRON_VERSION
    curl -fsSL --retry 3 -o "$CACHE/$EZIP" "$base/$EZIP"
    curl -fsSL --retry 3 -o "$CACHE/SHASUMS256.txt" "$base/SHASUMS256.txt"
fi
(cd "$CACHE" && grep " \*$EZIP\$" SHASUMS256.txt | sed 's/ \*/  /' | sha256sum -c -)

# --- file tree -----------------------------------------------------------------
rm -rf "$ROOT" "$DIST"
mkdir -p "$ROOT$LIB/electron" "$ROOT/usr/bin" "$ROOT/usr/share/applications" "$DIST"
7z x -y -o"$ROOT$LIB/electron" "$CACHE/$EZIP" >/dev/null
rm -f "$ROOT$LIB/electron/resources/default_app.asar"
# Runs inside bubblewrap (no_new_privs), so a setuid chrome-sandbox could never
# work; Chromium uses its user-namespace sandbox instead.
chmod 0755 "$ROOT$LIB/electron/chrome-sandbox"

install -Dm644 build/app.asar "$ROOT$LIB/app.asar"
install -Dm755 xdg-open "$ROOT$LIB/bin/xdg-open"
sed -e "s#^ELECTRON=.*#ELECTRON=\${QWEN_ELECTRON:-$LIB/electron/electron}#" \
    -e "s#^APP=.*#APP=\${QWEN_APP:-$LIB/app.asar}#" \
    -e "s#^LIBDIR=.*#LIBDIR=\${QWEN_LIBDIR:-$LIB}#" qwen-desktop > "$ROOT/usr/bin/$NAME"
chmod 755 "$ROOT/usr/bin/$NAME"
grep -q "^ELECTRON=\${QWEN_ELECTRON:-$LIB/electron/electron}$" "$ROOT/usr/bin/$NAME"
sed "s#^Exec=qwen-desktop#Exec=/usr/bin/$NAME#" qwen-desktop.desktop > "$ROOT/usr/share/applications/$NAME.desktop"
./make-icons.sh build/app/resources/assets/icon.png "$ROOT/usr/share/icons/hicolor"
install -Dm644 packaging/apparmor/qwen-desktop "$ROOT/usr/share/$NAME/apparmor/qwen-desktop"
install -Dm644 packaging/apparmor/qwen-desktop-bwrap "$ROOT/usr/share/$NAME/apparmor/qwen-desktop-bwrap"

# --- packages ------------------------------------------------------------------
common=(
    -s dir -C "$ROOT" -n "$NAME" -v "$VER" --iteration "$REL" -p "$DIST/"
    --maintainer "devalexandre" --url "https://github.com/devalexandre/qwen-desktop"
    --license "LicenseRef-proprietary"
    --description "Qwen Chat desktop (unofficial Linux port of the macOS app), sandboxed with bubblewrap, with a relay for the Qwen Code Bridge VS Code extension"
)

fpm "${common[@]}" -t deb -a amd64 \
    --after-install packaging/deb/postinst --after-remove packaging/deb/postrm \
    -d bubblewrap -d xdg-dbus-proxy -d xdg-utils \
    -d "libgtk-3-0t64 | libgtk-3-0" -d libnss3 -d libgbm1 -d "libasound2t64 | libasound2" -d libxss1 -d libxtst6 \
    -d libsecret-1-0 -d libnotify4 -d libdrm2 \
    --deb-recommends curl --deb-suggests npm \
    usr

fpm "${common[@]}" -t rpm -a x86_64 --rpm-os linux \
    -d bubblewrap -d xdg-dbus-proxy -d xdg-utils \
    -d gtk3 -d nss -d mesa-libgbm -d alsa-lib -d libXScrnSaver -d libXtst -d libsecret -d libnotify -d libdrm \
    usr

fpm "${common[@]}" -t pacman -a x86_64 \
    -d bubblewrap -d xdg-dbus-proxy -d xdg-utils \
    -d gtk3 -d nss -d mesa -d alsa-lib -d libxss -d libxtst -d libsecret -d libnotify -d libdrm \
    --pacman-optional-depends "bun: MCP servers run with bun" \
    --pacman-optional-depends "uv: MCP servers run with uvx" \
    --pacman-optional-depends "npm: MCP servers configured with system-npx" \
    usr

ls -la "$DIST"
