# Qwen Desktop para Linux

Port **não oficial** do app desktop do [Qwen Chat](https://chat.qwen.ai/) para Linux. Os scripts deste repositório
baixam o build oficial para macOS, aplicam patches para Linux e o executam no Electron, sempre dentro de um
sandbox [bubblewrap](https://github.com/containers/bubblewrap).

> Este projeto não tem relação com a Alibaba/Qwen. O app da Qwen é proprietário; este repositório contém apenas os
> scripts de port e empacotamento.

## O que muda em relação ao app do macOS

- **Roda no Linux:** binários do bun/uvx do sistema para servidores MCP, `PATH` do Linux, sem auto-update
  (atualizações vêm pelo pacote), ícone e integração com o desktop (Wayland/X11, `qwen://`).
- **Sandbox:** o app só enxerga uma home privada (`~/Boxes/Qwen`) e as pastas que você compartilhar explicitamente.
  O D-Bus é filtrado (portais, notificações).
- **Telemetria desligada:** os beacons extras do shell desktop são removidos. Use `QWEN_TELEMETRY=1` para religar.
- **Servidores MCP locais:** um servidor marcado como "failed" volta a conectar sozinho quando a porta responde.
- **Ponte com o VS Code:** um relay local permite que a extensão
  [Qwen Code Bridge](https://github.com/devalexandre/qwen-code) (VS Code) envie mensagens para este chat e acompanhe as respostas
  (veja [Integração com o VS Code](#integração-com-o-vs-code)).

## Instalação

Baixe o pacote da sua distro na [página de releases](https://github.com/devalexandre/qwen-desktop/releases/latest).
Os pacotes já trazem o Electron.

| Distro | Comando |
|---|---|
| Ubuntu 22.04+ / Debian 12+ | `sudo apt install ./qwen-desktop_*_amd64.deb` |
| Fedora / openSUSE | `sudo dnf install ./qwen-desktop-*.x86_64.rpm` |
| Arch / Manjaro | `sudo pacman -U ./qwen-desktop-*-x86_64.pkg.tar.zst` |

Para conferir o download, baixe também o `SHA256SUMS` da mesma release e rode, na pasta dos arquivos:

```bash
sha256sum --check --ignore-missing SHA256SUMS
```

Depois abra **Qwen** pelo menu de aplicativos ou rode `qwen-desktop`.

No Ubuntu 23.10+, o `.deb` instala perfis do AppArmor que liberam user namespaces para o `bwrap` e o Electron do app,
porque sem eles o sandbox não sobe.

### Compilar a partir do código

Dependências: `electron39` (ou `QWEN_ELECTRON` apontando para outro Electron 37+), `bubblewrap`, `xdg-dbus-proxy`,
`asar`, `7zip`, `nodejs` ≥ 22, `imagemagick` 7 e `curl`.

```bash
make install      # instala só para o seu usuário em ~/.local (não precisa de root)
make run          # roda direto de ./build, sem instalar
make uninstall    # remove; seus dados em ~/Boxes/Qwen ficam
```

No Arch: `makepkg -si`, que usa o [PKGBUILD](PKGBUILD) e depende do `electron39` do repositório.

## Uso

### Pastas compartilhadas

O app (e os servidores MCP locais que ele roda) só vê `~/Boxes/Qwen`. Para dar acesso a um projeto, adicione o caminho
em `~/.config/qwen-desktop/shared-folders`, um por linha, e reinicie o Qwen:

```
~/projects/meu-app
```

A pasta é montada com leitura **e escrita**, no mesmo caminho dentro do sandbox.

### Variáveis de ambiente

| Variável | Padrão | Para quê |
|---|---|---|
| `QWEN_ELECTRON` | Electron do pacote, ou `electron39` | binário do Electron |
| `QWEN_BOX` | `~/Boxes/Qwen` | home privada do app |
| `QWEN_TELEMETRY` | `0` | `1` religa a telemetria do shell desktop |
| `QWEN_NO_SANDBOX` | `0` | `1` roda sem bubblewrap (só para depuração) |

## Integração com o VS Code

Com a extensão [**Qwen Code Bridge**](https://github.com/devalexandre/qwen-code), você conversa com o Qwen dentro do VS Code usando a sua conta, e ele lê, edita e
testa o projeto aberto por ferramentas MCP, com cada alteração aprovada por você.

1. Instale a extensão e abra o projeto no VS Code.
2. Na primeira vez, rode **Qwen: Conectar ao chat** e cole o JSON em *Configurações → MCP → Adicionar → JSON* do app.
3. Use o painel **Qwen** do VS Code. Se o app não estiver aberto, a extensão o inicia em segundo plano.

Como funciona:

- O app escreve `~/Boxes/Qwen/.config/Qwen/vscode-relay.json` com a porta e um token. O relay só escuta em `127.0.0.1`
  e exige esse token.
- O relay digita a mensagem no chat como se fosse você e devolve a resposta em streaming. O código está em
  [relay/](relay/).
- Para diagnóstico, existem `GET /status`, `GET /screenshot` e `GET /dom`, todos exigindo o token.

## Problemas conhecidos

- **"página do chat não está carregada" / `ERR_NETWORK_CHANGED`:** o Chromium aborta carregamentos quando interfaces
  de rede aparecem e somem. A causa mais comum é um container Docker reiniciando em loop (veja `docker ps` e procure
  um `Up X seconds` que nunca cresce). O app recarrega a página sozinho, mas não consegue funcionar enquanto o loop
  continuar.
- **Ferramentas rodando no projeto errado:** só uma janela do VS Code atende a porta do MCP (7331). A janela em que você
  envia a mensagem assume a porta automaticamente; janelas com versões antigas da extensão precisam ser recarregadas.
- **Mudanças no site:** o relay depende da estrutura da página `chat.qwen.ai`. Se a Qwen mudar o layout, o
  `GET /dom` mostra quais seletores sumiram.

## Para mantenedores

| Arquivo | Para quê |
|---|---|
| [patch-linux.mjs](patch-linux.mjs) | patches aplicados ao app extraído do macOS |
| [relay/](relay/) | ponte com o VS Code (processo main + preload da página do chat) |
| [qwen-desktop](qwen-desktop) | launcher com o sandbox bubblewrap |
| [packaging/build-packages.sh](packaging/build-packages.sh) | gera `.deb`, `.rpm` e pacote Arch em `dist/`, com o Electron embutido |
| [.github/workflows/release.yml](.github/workflows/release.yml) | build, teste de instalação em 4 distros e publicação da release |

Para publicar uma versão, crie uma tag `v<VER>-<revisão>`, em que `VER` é o do [Makefile](Makefile):

```bash
git tag v1.0.5.163-1 && git push origin v1.0.5.163-1
```

Para atualizar para uma versão nova do app da Qwen, mude `VER` no Makefile e `pkgver` e o `sha512sums` do zip no
PKGBUILD. O CI recusa um zip cujo checksum não confere.
