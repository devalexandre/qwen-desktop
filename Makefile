# Local test without installing: builds into ./build and runs from there.
VER    := 1.0.5.163
ZIP    := Qwen-$(VER)-release-mac-x64.zip
BUILD  := build
ASAR   ?= asar

.PHONY: all run run-nobox pkg packages clean install uninstall
all: $(BUILD)/app.asar

$(BUILD)/$(ZIP):
	mkdir -p $(BUILD)
	curl -fL -o $@ https://download.qwen.ai/macos/x64/$(ZIP)

$(BUILD)/app.asar: $(BUILD)/$(ZIP) patch-linux.mjs relay/linux-relay-main.js relay/linux-relay-preload.js
	rm -rf $(BUILD)/mac $(BUILD)/app
	7z x -y -o$(BUILD)/mac $(BUILD)/$(ZIP) 'Qwen.app/Contents/Resources/*' >/dev/null
	$(ASAR) extract $(BUILD)/mac/Qwen.app/Contents/Resources/app.asar $(BUILD)/app
	node patch-linux.mjs $(BUILD)/app $(BUILD)/mac/Qwen.app/Contents/Resources
	node -e 'const f=process.argv[1],p=require(f);p.desktopName="qwen-desktop.desktop";require("fs").writeFileSync(f,JSON.stringify(p,null,2))' $(abspath $(BUILD))/app/package.json
	mkdir -p $(BUILD)/bin && cp xdg-open $(BUILD)/bin/
	$(ASAR) pack $(BUILD)/app $@

run: all
	QWEN_APP=$(abspath $(BUILD))/app.asar QWEN_LIBDIR=$(abspath $(BUILD)) ./qwen-desktop

run-nobox: all
	QWEN_NO_SANDBOX=1 QWEN_APP=$(abspath $(BUILD))/app.asar ./qwen-desktop

pkg:
	makepkg -f

# ---- release packages: .deb, .rpm, Arch (Electron bundled) -----------------
# Same as CI (.github/workflows/release.yml); needs fpm and rpmbuild.
packages:
	./packaging/build-packages.sh

clean:
	rm -rf ./build ./src ./pkg ./dist ./deb-build ./*.pkg.tar.* ./*.deb ./Qwen-*.zip

# ---- per-user install (no root): ~/.local -------------------------------
PREFIX ?= $(HOME)/.local
LIB     = $(PREFIX)/lib/qwen-desktop

install: all
	./make-icons.sh $(BUILD)/app/resources/assets/icon.png $(BUILD)/icons
	install -Dm644 $(BUILD)/app.asar $(LIB)/app.asar
	install -Dm755 xdg-open $(LIB)/bin/xdg-open
	sed -e 's#^APP=.*#APP=$${QWEN_APP:-$(LIB)/app.asar}#' \
	    -e 's#^LIBDIR=.*#LIBDIR=$${QWEN_LIBDIR:-$(LIB)}#' qwen-desktop > $(BUILD)/qwen-desktop.sh
	install -Dm755 $(BUILD)/qwen-desktop.sh $(PREFIX)/bin/qwen-desktop
	sed 's#^Exec=qwen-desktop#Exec=$(PREFIX)/bin/qwen-desktop#' qwen-desktop.desktop > $(BUILD)/qwen-desktop.desktop
	install -Dm644 $(BUILD)/qwen-desktop.desktop $(PREFIX)/share/applications/qwen-desktop.desktop
	cd $(BUILD)/icons && for d in *x*; do install -Dm644 $$d/apps/qwen-desktop.png $(PREFIX)/share/icons/hicolor/$$d/apps/qwen-desktop.png; done
	-gtk-update-icon-cache -qtf $(PREFIX)/share/icons/hicolor 2>/dev/null
	-update-desktop-database -q $(PREFIX)/share/applications 2>/dev/null
	-xdg-mime default qwen-desktop.desktop x-scheme-handler/qwen
	@echo "Qwen instalado. Abra pelo menu ou rode: qwen-desktop"

# Removes only the files `install` created; data in ~/Boxes/Qwen is kept.
uninstall:
	rm -f $(LIB)/app.asar $(LIB)/bin/xdg-open
	-rmdir $(LIB)/bin $(LIB)
	rm -f $(PREFIX)/bin/qwen-desktop $(PREFIX)/share/applications/qwen-desktop.desktop
	rm -f $(PREFIX)/share/icons/hicolor/*/apps/qwen-desktop.png
	@echo "Removido. Seus dados continuam em ~/Boxes/Qwen."
