# Repackages the official macOS build of Qwen Chat for Linux.
# The app is a pure-JS Electron shell around chat.qwen.ai (no native modules),
# so it runs on the system Electron after patch-linux.mjs.
pkgname=qwen-desktop
pkgver=1.0.5.163
pkgrel=1
pkgdesc="Qwen Chat desktop client with local MCP tools (sandboxed with bubblewrap)"
arch=('any')
url="https://chat.qwen.ai/"
license=('LicenseRef-proprietary')
_electron=electron39  # electron37 was dropped from [extra]; the app runs on 37-39
depends=("$_electron" 'bubblewrap' 'xdg-dbus-proxy' 'glib2' 'bun' 'uv')
makedepends=('asar' '7zip' 'nodejs' 'imagemagick')
optdepends=('npm: MCP servers configured with "system-npx"')
options=('!strip' '!debug')
source=("https://download.qwen.ai/macos/x64/Qwen-${pkgver}-release-mac-x64.zip"
        'patch-linux.mjs' 'make-icons.sh' 'qwen-desktop' 'qwen-desktop.desktop' 'xdg-open')
noextract=("Qwen-${pkgver}-release-mac-x64.zip")
sha512sums=('75b7058fa48421067fe2f051141283881763688650d10e7066086809f2e62296fd7f0ce1e71f566e011fe82c9051ffa92336f9b18d8ef2a269a3df92143f3850'
            'SKIP' 'SKIP' 'SKIP' 'SKIP' 'SKIP')

prepare() {
  rm -rf mac app
  7z x -y -omac "Qwen-${pkgver}-release-mac-x64.zip" 'Qwen.app/Contents/Resources/*' >/dev/null
  local res=mac/Qwen.app/Contents/Resources
  asar extract "$res/app.asar" app
  # patch-linux.mjs reads relay/ next to its real path (the repo checkout;
  # makepkg symlinks local sources), so this PKGBUILD builds from the git repo.
  test -f "$(dirname "$(readlink -f patch-linux.mjs)")/relay/linux-relay-main.js"
  node patch-linux.mjs app "$res"
  # Wayland app_id / StartupWMClass + XDG desktop entry name
  node -e 'const f=process.argv[1],p=require(f);p.desktopName="qwen-desktop.desktop";require("fs").writeFileSync(f,JSON.stringify(p,null,2))' "$PWD/app/package.json"
}

package() {
  install -Dm644 /dev/null "$pkgdir/usr/lib/qwen-desktop/.keep"
  asar pack app "$pkgdir/usr/lib/qwen-desktop/app.asar"
  install -Dm755 xdg-open "$pkgdir/usr/lib/qwen-desktop/bin/xdg-open"
  sed "s/^ELECTRON=.*/ELECTRON=\${QWEN_ELECTRON:-$_electron}/" qwen-desktop > qwen-desktop.out
  install -Dm755 qwen-desktop.out "$pkgdir/usr/bin/qwen-desktop"
  install -Dm644 qwen-desktop.desktop "$pkgdir/usr/share/applications/qwen-desktop.desktop"
  bash make-icons.sh app/resources/assets/icon.png icons
  local d
  for d in icons/*x*; do
    install -Dm644 "$d/apps/qwen-desktop.png" "$pkgdir/usr/share/icons/hicolor/${d#icons/}/apps/qwen-desktop.png"
  done
  rm "$pkgdir/usr/lib/qwen-desktop/.keep"
}
