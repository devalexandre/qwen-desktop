#!/usr/bin/env node
// Ports the extracted macOS Qwen Electron app (app.asar contents) to Linux.
// Usage: node patch-linux.mjs <extracted-app-dir> <mac-Resources-dir>
//
// Every patch matches an exact anchor and aborts if it is missing, so a new
// upstream release that changes the code fails loudly instead of half-working.
import fs from "node:fs";
import path from "node:path";

const [appDir, macRes] = process.argv.slice(2);
if (!appDir || !macRes) {
  console.error("usage: patch-linux.mjs <app-dir> <mac-Resources-dir>");
  process.exit(2);
}

function patchFile(rel, patches) {
  const file = path.join(appDir, rel);
  let src = fs.readFileSync(file, "utf8");
  for (const [name, from, to] of patches) {
    if (src.includes(to)) continue; // already applied
    const hits = src.split(from).length - 1;
    if (hits !== 1) {
      console.error(`[patch] ${rel}: anchor "${name}" found ${hits}x (expected 1)`);
      process.exit(1);
    }
    src = src.replace(from, () => to);
    console.log(`[patch] ${rel}: ${name}`);
  }
  fs.writeFileSync(file, src);
}

const LINUX_HELPERS = `
// --- linux port ---
function __linuxWhich(bin) {
  const dirs = ["/usr/bin", "/usr/local/bin", ...(process.env.PATH || "").split(":")];
  for (const d of dirs) {
    if (!d) continue;
    const p = path.join(d, bin);
    try { require("fs").accessSync(p, require("fs").constants.X_OK); return p; } catch {}
  }
  return bin;
}
const __linuxTelemetry = process.env.QWEN_TELEMETRY === "1";
// Started by the VS Code extension in the background: keep the window hidden
// until the user opens Qwen from the menu (second-instance).
let __linuxHidden = process.argv.includes("--qwen-hidden");
// --- end linux port ---
`;

patchFile("out/main/index.js", [
  ["platform dir",
    `  if (platform === "win32") {\n    return "win-x64";\n  }\n  throw new Error`,
    `  if (platform === "win32") {\n    return "win-x64";\n  }\n  if (platform === "linux") {\n    return "linux-" + arch;\n  }\n  throw new Error`],
  // System electron runs the app unpackaged, so bundled-binary lookups would
  // point inside app.asar. Use the distro's bun / uvx instead.
  ["system bun/uvx",
    `function getResourcePath(type, binName) {\n`,
    `${LINUX_HELPERS}function getResourcePath(type, binName) {\n  if (process.platform === "linux") return __linuxWhich(binName);\n`],
  ["linux PATH",
    `const extraPaths = process.platform === "win32" ? [] : ["/usr/local/bin", "/opt/homebrew/bin"];`,
    `const extraPaths = process.platform === "win32" ? [] : process.platform === "linux" ? ["/usr/local/bin", "/usr/bin"] : ["/usr/local/bin", "/opt/homebrew/bin"];`],
  // Upstream has no Linux feed; updates come from the package manager.
  ["no autoupdate",
    `const autoUpdate = () => {\n`,
    `const autoUpdate = () => {\n  if (process.platform === "linux") return;\n`],
  // Telemetry to Alibaba AES is opt-in on Linux (QWEN_TELEMETRY=1).
  ["telemetry opt-in",
    `const sendLog = (type, payload) => {\n`,
    `const sendLog = (type, payload) => {\n  if (!__linuxTelemetry) return;\n`],
  ["window icon",
    `    minHeight: 600,\n    webPreferences: {`,
    `    minHeight: 600,\n    ...process.platform === "linux" ? { icon: path.join(resourcesPath(), "assets", "icon.png"), autoHideMenuBar: true } : {},\n    webPreferences: {`],
  // TCP probe for loopback MCP servers, used by the preload "heal" below.
  ["mcp loopback probe",
    `electron.app.on("window-all-closed", () => {\n  if (process.platform !== "darwin") {`,
    `electron.ipcMain.handle("linux_port_probe_local_mcp", (_e, rawUrl) => new Promise((resolve) => {
  let u;
  try { u = new URL(rawUrl); } catch { return resolve(false); }
  if (!["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) return resolve(false);
  const sock = require("net").connect({ host: u.hostname.replace(/^\\[|\\]$/g, ""), port: Number(u.port) || 80 });
  const done = (ok) => { sock.destroy(); resolve(ok); };
  sock.setTimeout(800, () => done(false));
  sock.once("connect", () => done(true));
  sock.once("error", () => done(false));
}));
electron.app.on("window-all-closed", () => {\n  if (process.platform !== "darwin") {`],
]);

// VS Code relay: the user's VS Code types into this chat window (see relay/).
for (const [f, dir] of [["linux-relay-main.js", "main"], ["linux-relay-preload.js", "preload"]]) {
  fs.copyFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "relay", f), path.join(appDir, "out", dir, f));
}
patchFile("out/main/index.js", [
  ["hidden start",
    `    if (exports.mainWindow && !exports.mainWindow.isDestroyed()) {\n      exports.mainWindow.show();\n    }\n  });\n  const defaultUA`,
    `    if (exports.mainWindow && !exports.mainWindow.isDestroyed() && !__linuxHidden) {\n      exports.mainWindow.show();\n    }\n  });\n  const defaultUA`],
  // A hidden instance must never show() its window: on Wayland a window that
  // was created hidden and shown later never reaches the compositor (Electron
  // says visible, KWin has nothing) and that ghost upset the Lingmo dock.
  // Opening Qwen stops the hidden instance and starts a normal one instead
  // (see the launcher), so here it only ignores the request.
  ["no show for hidden instance",
    `      exports.mainWindow.focus();\n    }\n  });\n};\nconst version`,
    `      if (!__linuxHidden) exports.mainWindow.focus();\n    }\n  });\n};\nconst version`],
  ["no background throttling (window)",
    `      allowRunningInsecureContent: false\n    }\n  });`,
    `      allowRunningInsecureContent: false,\n      backgroundThrottling: false\n    }\n  });`],
  ["no background throttling (webview)",
    `    webPreferences.sandbox = false;\n`,
    `    webPreferences.sandbox = false;\n    webPreferences.backgroundThrottling = false;\n`],
  // Tool calls from the chat use the MCP SDK default of 60 s, too short for a
  // person reviewing a diff in VS Code. Allow 10 minutes.
  ["mcp tool timeout",
    `      const result = await client.callTool({\n        name: toolName,\n        arguments: toolArguments\n      });`,
    `      const result = await client.callTool({\n        name: toolName,\n        arguments: toolArguments\n      }, void 0, { timeout: 10 * 60 * 1000 });`],
  ["vscode relay",
    `    createWindow();\n    callClient();\n`,
    `    createWindow();\n    if (process.platform === "linux") require("./linux-relay-main.js")(electron);\n    callClient();\n`],
]);

// The chat marks an MCP server "failed" in localStorage when a connection
// fails (e.g. the app started before VS Code) and then never retries it, so
// the user had to re-enable it every time. For *loopback* servers that are
// enabled, flip "failed" back to "connecting" as soon as the port answers;
// the site reads localStorage on each send and reconnects.
patchFile("out/preload/index.js", [
  ["heal local mcp",
    `electron.ipcRenderer.on("event_from_main", (_, { type, payload }) => {`,
    `if (isTopLevelFrame) {
  const KEY = "LOCAL_MCP_SERVER";
  const heal = async () => {
    try {
      if (location.origin !== "https://chat.qwen.ai") return;
      const list = JSON.parse(localStorage.getItem(KEY) || "[]");
      let changed = false;
      for (const s of list) {
        const url = s && s.params && s.params.url;
        if (!s || !s.enabled || s.connectionStatus !== "failed" || !url) continue;
        if (await electron.ipcRenderer.invoke("linux_port_probe_local_mcp", url)) {
          s.connectionStatus = "connecting";
          s.errorMessage = "";
          changed = true;
        }
      }
      if (changed) localStorage.setItem(KEY, JSON.stringify(list));
    } catch {}
  };
  setInterval(heal, 4000);
  window.addEventListener("focus", heal);
  window.addEventListener("DOMContentLoaded", heal);
  require("./linux-relay-preload.js")(electron.ipcRenderer);
}
electron.ipcRenderer.on("event_from_main", (_, { type, payload }) => {`],
]);

// Wrapper page telemetry (aplus + AES from g.alicdn.com). The chat site itself
// is untouched; this only removes the extra beacons the desktop shell adds.
{
  const file = path.join(appDir, "out/renderer/index.html");
  let html = fs.readFileSync(file, "utf8");
  if (!html.includes("linux port: telemetry removed")) {
    const before = html.length;
    html = html.replace(/<script>\s*\/\/ aplus sdk[\s\S]*?<\/script>\s*/, "");
    html = html.replace(/<script src="https:\/\/g\.alicdn\.com\/aes\/[^"]*"><\/script>\s*/, "");
    html = html.replace(/<script>\s*const aes = new AES[\s\S]*?<\/script>\s*/,
      "<script>/* linux port: telemetry removed */ window.aesSendError = function () {}</script>\n    ");
    if (html.length === before) {
      console.error("[patch] index.html: telemetry blocks not found");
      process.exit(1);
    }
    fs.writeFileSync(file, html);
    console.log("[patch] out/renderer/index.html: telemetry removed");
  }
}

// Unpackaged apps resolve resources from <app>/resources (see resourcesPath()).
for (const d of ["i18n", "assets"]) {
  const dst = path.join(appDir, "resources", d);
  fs.mkdirSync(dst, { recursive: true });
  for (const f of fs.readdirSync(path.join(macRes, d))) {
    if (f.includes(":")) continue; // macOS code-signature xattr files
    fs.copyFileSync(path.join(macRes, d, f), path.join(dst, f));
  }
}
console.log("[patch] done");
