# Qwen Desktop for Linux

[![release](https://github.com/devalexandre/qwen-desktop/actions/workflows/release.yml/badge.svg)](https://github.com/devalexandre/qwen-desktop/actions/workflows/release.yml)
[![latest release](https://img.shields.io/github/v/release/devalexandre/qwen-desktop?label=download)](https://github.com/devalexandre/qwen-desktop/releases/latest)

**Unofficial** Linux port of the [Qwen Chat](https://chat.qwen.ai/) desktop app. The scripts in this repository
download the official macOS build, patch it for Linux and run it on Electron, always inside a
[bubblewrap](https://github.com/containers/bubblewrap) sandbox.

> This project is not affiliated with Alibaba/Qwen. The Qwen app is proprietary; this repository only contains the
> porting and packaging scripts.

<p align="center">
  <img src="docs/images/screenshot.png" width="760" alt="Qwen Desktop running on Linux">
</p>

## What changes compared to the macOS app

![How the port is built and run: the official macOS build is patched for Linux, packaged with Electron, and runs inside a bubblewrap sandbox that only sees its private home, the shared folders and local MCP servers](docs/images/how-it-works.svg)

- **Runs on Linux:** uses the system's bun/uvx binaries for MCP servers and the Linux `PATH`, has no auto-update
  (updates come with the package), and integrates with the desktop (icon, Wayland/X11, `qwen://` links).
- **Sandbox:** the app only sees a private home (`~/Boxes/Qwen`) and the folders you explicitly share. D-Bus is
  filtered (portals and notifications only).
- **Telemetry off:** the extra beacons added by the desktop shell are removed. Set `QWEN_TELEMETRY=1` to turn them
  back on.
- **Local MCP servers:** a server marked as "failed" reconnects by itself as soon as its port answers.
- **Self-healing chat page:** if the chat page fails to load (for example after a network change), the app reloads it.

<p align="center">
  <img src="docs/images/mcp-tools.png" width="640" alt="Qwen Desktop on Linux calling a tool from a local MCP server">
  <br><sub>A tool call to a local MCP server, here the <a href="https://github.com/devalexandre/qwen-code">Qwen Code Bridge</a> for VS Code and Zed.</sub>
</p>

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

## Known issues

- **Chat page doesn't load / `ERR_NETWORK_CHANGED`:** Chromium aborts page loads when network interfaces come and go.
  The most common cause is a Docker container stuck in a restart loop (check `docker ps` for an `Up X seconds` that
  never grows). The app reloads the page by itself, but it can't stay loaded while the loop goes on.
- **"Invalid input, the first message must not assistant message":** an error from the Qwen service, usually after an
  answer was interrupted and left the conversation in a bad state. Start a new conversation.

## For maintainers

| File | Purpose |
|---|---|
| [patch-linux.mjs](patch-linux.mjs) | patches applied to the app extracted from the macOS build |
| [qwen-desktop](qwen-desktop) | launcher with the bubblewrap sandbox |
| [packaging/build-packages.sh](packaging/build-packages.sh) | builds `.deb`, `.rpm` and the Arch package into `dist/`, with Electron bundled |
| [.github/workflows/release.yml](.github/workflows/release.yml) | build, install test on 4 distros and release publishing |

Every push or pull request to `master` that touches the packaging builds the packages and tests them on Ubuntu,
Debian, Fedora and Arch, without releasing. To publish a release, either:

- **From GitHub:** Actions → **release** → **Run workflow**, set the package release number and check **publish**. It
  creates the tag `v<VER>-<release>` on the commit it built.
- **From the terminal:** push a tag `v<VER>-<release>`, where `VER` is the one in the [Makefile](Makefile):

  ```bash
  git tag v1.0.5.163-1 && git push origin v1.0.5.163-1
  ```

The release gets the three packages plus `SHA256SUMS`.

To move to a new version of the Qwen app, update `VER` in the Makefile, and `pkgver` and the zip's `sha512sums` in
the PKGBUILD. CI refuses a zip whose checksum doesn't match.
