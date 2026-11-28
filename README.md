# Qwen Desktop for Linux

**Unofficial** Linux port of the [Qwen Chat](https://chat.qwen.ai/) desktop app. The scripts in this repository
download the official macOS build, patch it for Linux and run it on Electron, always inside a
[bubblewrap](https://github.com/containers/bubblewrap) sandbox.

> This project is not affiliated with Alibaba/Qwen. The Qwen app is proprietary; this repository only contains the
> porting and packaging scripts.

## What changes compared to the macOS app

- **Runs on Linux:** uses the system's bun/uvx binaries for MCP servers and the Linux `PATH`, has no auto-update
  (updates come with the package), and integrates with the desktop (icon, Wayland/X11, `qwen://` links).
- **Sandbox:** the app only sees a private home (`~/Boxes/Qwen`) and the folders you explicitly share. D-Bus is
  filtered (portals and notifications only).
- **Telemetry off:** the extra beacons added by the desktop shell are removed. Set `QWEN_TELEMETRY=1` to turn them
  back on.
- **Local MCP servers:** a server marked as "failed" reconnects by itself as soon as its port answers.
- **VS Code bridge:** a local relay lets the [Qwen Code Bridge](https://github.com/devalexandre/qwen-code) VS Code
  extension send messages to this chat and stream the answers back
  (see [VS Code integration](#vs-code-integration)).

## Installation

Download the package for your distro from the
[releases page](https://github.com/devalexandre/qwen-desktop/releases/latest). Electron is bundled.

| Distro | Command |
|---|---|
| Ubuntu 22.04+ / Debian 12+ | `sudo apt install ./qwen-desktop_*_amd64.deb` |
| Fedora / openSUSE | `sudo dnf install ./qwen-desktop-*.x86_64.rpm` |
| Arch / Manjaro | `sudo pacman -U ./qwen-desktop-*-x86_64.pkg.tar.zst` |

To verify the download, also get `SHA256SUMS` from the same release and run, in the download folder:

```bash
sha256sum --check --ignore-missing SHA256SUMS
```

Then open **Qwen** from the application menu or run `qwen-desktop`.

On Ubuntu 23.10+, the `.deb` installs AppArmor profiles that allow user namespaces for `bwrap` and the app's
Electron; without them the sandbox cannot start.

### Building from source

Requirements: `electron39` (or `QWEN_ELECTRON` pointing to another Electron 37+), `bubblewrap`, `xdg-dbus-proxy`,
`asar`, `7zip`, `nodejs` 22+, `imagemagick` 7 and `curl`.

```bash
make install      # installs for your user only, into ~/.local (no root needed)
make run          # runs straight from ./build without installing
make uninstall    # removes it; your data in ~/Boxes/Qwen is kept
```

On Arch: `makepkg -si`, which uses the [PKGBUILD](PKGBUILD) and depends on `electron39` from the official repos.

## Usage

### Shared folders

The app (and the local MCP servers it runs) only sees `~/Boxes/Qwen`. To give it access to a project, add the path to
`~/.config/qwen-desktop/shared-folders`, one per line, and restart Qwen:

```
~/projects/my-app
```

The folder is mounted **read-write**, at the same path inside the sandbox.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `QWEN_ELECTRON` | the package's Electron, or `electron39` | Electron binary |
| `QWEN_BOX` | `~/Boxes/Qwen` | the app's private home |
| `QWEN_TELEMETRY` | `0` | `1` turns the desktop shell's telemetry back on |
| `QWEN_NO_SANDBOX` | `0` | `1` runs without bubblewrap (debugging only) |

## VS Code integration

With the [**Qwen Code Bridge**](https://github.com/devalexandre/qwen-code) extension you chat with Qwen inside VS Code
using your own account, and it reads, edits and tests the open project through MCP tools, with every change approved
by you.

1. Install the extension and open your project in VS Code.
2. The first time, run **Qwen: Conectar ao chat** (connect to chat) and paste the JSON into the app's
   *Settings → MCP → Add → JSON*.
3. Open the Qwen app yourself and keep it open, then use the **Qwen** panel in VS Code. If the app isn't open, the
   panel says so instead of sending.

How it works:

- The app writes `~/Boxes/Qwen/.config/Qwen/vscode-relay.json` with a port and a token. The relay only listens on
  `127.0.0.1` and requires that token.
- The relay types the message into the chat as if it were you and streams the answer back. The code is in
  [relay/](relay/).
- For diagnostics there are `GET /status`, `GET /screenshot` and `GET /dom`, all requiring the token.

## Known issues

- **"a página do chat não está carregada" (chat page not loaded) / `ERR_NETWORK_CHANGED`:** Chromium aborts page
  loads when network interfaces come and go. The most common cause is a Docker container stuck in a restart loop
  (check `docker ps` for an `Up X seconds` that never grows). The app reloads the page by itself, but it can't work
  while the loop goes on.
- **Tools running in the wrong project:** only one VS Code window can serve the MCP port (7331). The window you send
  the message from takes the port over automatically; windows running older versions of the extension must be
  reloaded.
- **Site changes:** the relay depends on the structure of the `chat.qwen.ai` page. If Qwen changes the layout,
  `GET /dom` shows which selectors are gone.

## For maintainers

| File | Purpose |
|---|---|
| [patch-linux.mjs](patch-linux.mjs) | patches applied to the app extracted from the macOS build |
| [relay/](relay/) | VS Code bridge (main process + chat page preload) |
| [qwen-desktop](qwen-desktop) | launcher with the bubblewrap sandbox |
| [packaging/build-packages.sh](packaging/build-packages.sh) | builds `.deb`, `.rpm` and the Arch package into `dist/`, with Electron bundled |
| [.github/workflows/release.yml](.github/workflows/release.yml) | build, install test on 4 distros and release publishing |

To publish a release, push a tag `v<VER>-<revision>`, where `VER` is the one in the [Makefile](Makefile):

```bash
git tag v1.0.5.163-1 && git push origin v1.0.5.163-1
```

To move to a new version of the Qwen app, update `VER` in the Makefile, and `pkgver` and the zip's `sha512sums` in
the PKGBUILD. CI refuses a zip whose checksum doesn't match.
