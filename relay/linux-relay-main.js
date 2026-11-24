// VS Code relay — main process side (added by the Linux port).
//
// Lets the user's own VS Code type into *this* logged-in chat window and see
// the answer stream back. One HTTP request = one message the user typed in
// VS Code; nothing here generates prompts on its own.
//
//   POST /send   {text, files?, newChat?, mcp?} → NDJSON stream of chat updates
//                files: [{name, mime, data(base64)}], pasted into the composer
//   POST /stop                           → stop the current answer
//   POST /new                            → start a new conversation
//   POST /permission {choice}            → click an MCP permission button
//   POST /quit                           → exit (launcher swaps a hidden instance for a visible one)
//   GET  /status                         → {ok, chat: bool, urls, hidden, visible}
//   GET  /screenshot                     → PNG of the chat page (diagnostics)
//   GET  /dom[?open=<chat title>|?modes=1] → which DOM-contract selectors exist (diagnostics)
//
// Loopback only, bearer token, no browser Origin. Port + token are written to
// <userData>/vscode-relay.json (0600) for the VS Code extension to read.
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");

module.exports = function startRelay(electron) {
  const { app, ipcMain, webContents } = electron;
  const token = crypto.randomBytes(24).toString("base64url");
  const pending = new Map(); // id -> (event) => void
  let seq = 0;

  const chatContents = () => webContents.getAllWebContents().find(
    (w) => !w.isDestroyed() && w.getType() === "webview" && /^https:\/\/(pre-)?chat\.qwen\.ai\//.test(w.getURL()));

  ipcMain.on("linux_relay:event", (event, msg) => {
    const chat = chatContents();
    if (!chat || event.sender.id !== chat.id) return; // only the chat webview may answer
    const cb = msg && pending.get(msg.id);
    if (cb) cb(msg);
    if (msg && msg.unexpectedPage) reloadChat(chat, "preload reported an unexpected page");
  });

  // A failed load leaves the webview on chrome-error:// while getURL() still
  // reports chat.qwen.ai, so the relay looked "connected" but every message
  // failed until the user reloaded by hand. Reload it instead.
  let lastReload = 0;
  const reloadChat = (w, why) => {
    if (!w || w.isDestroyed() || Date.now() - lastReload < 5000) return;
    lastReload = Date.now();
    console.error(`[relay] reloading chat page: ${why}`);
    w.loadURL("https://chat.qwen.ai/").catch(() => {});
  };
  const watchLoads = (w) => {
    if (w.getType() !== "webview") return;
    w.on("did-fail-load", (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3 /* aborted by a newer navigation */) return;
      if (!/^https:\/\/(pre-)?chat\.qwen\.ai\//.test(url)) return;
      setTimeout(() => reloadChat(w, `load failed (${code} ${desc})`), 3000);
    });
  };
  webContents.getAllWebContents().forEach(watchLoads);
  app.on("web-contents-created", (_e, w) => watchLoads(w));

  const call = (cmd, args, onEvent) => {
    const chat = chatContents();
    if (!chat) return false;
    const id = ++seq;
    pending.set(id, (msg) => {
      onEvent(msg);
      if (msg.type === "done" || msg.type === "error") pending.delete(id);
    });
    chat.send("linux_relay:cmd", { id, cmd, ...args });
    return id;
  };

  const readBody = (req) => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    // attachments travel as base64; allow ~60 MB per request
    req.on("data", (c) => { size += c.length; if (size > 60 << 20) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });

  const server = http.createServer(async (req, res) => {
    const host = (req.headers.host || "").replace(/:\d+$/, "");
    if (host !== "127.0.0.1" || req.headers.origin) return res.writeHead(403).end();
    if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end();
    const url = new URL(req.url, "http://127.0.0.1");

    if (req.method === "GET" && url.pathname === "/status") {
      res.writeHead(200, { "content-type": "application/json" });
      const win = electron.BrowserWindow.getAllWindows()[0];
      const urls = webContents.getAllWebContents().filter((w) => !w.isDestroyed()).map((w) => `${w.getType()} ${w.getURL().split("?")[0]}`);
      return res.end(JSON.stringify({ ok: true, chat: !!chatContents(), urls, hidden: process.argv.includes("--qwen-hidden"), visible: !!(win && win.isVisible()) }));
    }
    if (req.method === "GET" && url.pathname === "/screenshot") {
      // Diagnostics for the hidden instance: what the chat page shows right now.
      const chat = chatContents();
      if (!chat) return res.writeHead(404).end();
      try {
        const img = await chat.capturePage();
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(img.toPNG());
      } catch (e) { return res.writeHead(500).end(String(e && e.message || e)); }
    }
    if (req.method === "GET" && url.pathname === "/dom") {
      // Diagnostics: which parts of the DOM contract the preload relies on exist.
      const chat = chatContents();
      if (!chat) return res.writeHead(404).end();
      // ?open=<sidebar title prefix> opens that conversation first (read-only look).
      const open = (url.searchParams.get("open") || "").slice(0, 80);
      if (open) {
        await chat.executeJavaScript(`(() => { const t = ${JSON.stringify(open)};
          const el = [...document.querySelectorAll("a, [role=link], div, span")].find(e => e.children.length === 0 && (e.textContent || "").trim().startsWith(t));
          if (el) el.click(); return !!el; })()`).catch(() => false);
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (url.searchParams.get("modes")) {
        const modes = await chat.executeJavaScript(`(async () => {
          const open = document.querySelector("div.mode-select-open");
          if (!open) return { error: "no mode-select-open" };
          open.click();
          await new Promise(r => setTimeout(r, 1200));
          const pop = [...document.querySelectorAll("[class*=mode-select-common], [class*=mode-select-dropdown], [role=menu] *, [role=menuitem]")];
          const items = pop.map(e => ({ cls: e.className && String(e.className).slice(0, 120), text: (e.innerText || "").trim().slice(0, 80) }))
            .filter(x => x.text).slice(0, 400);
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          document.body.click();
          return { items };
        })()`).catch((e) => ({ error: String(e) }));
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify(modes));
      }
      const probe = `(() => {
        const sels = ["textarea.message-input-textarea", "button.send-button", "div.mode-select-open", ".mode-select-common-item",
          "#mcp-button", '[aria-label="New Chat"]', ".qwen-chat-message-assistant", ".qwen-chat-message-user",
          ".response-message-content.phase-answer .custom-qwen-markdown", ".qwen-mcp-tool-call-panel",
          ".response-message-footer", ".qwen-chat-thinking-status-card-title-text", ".file-card-list", "textarea"];
        const counts = Object.fromEntries(sels.map(s => [s, document.querySelectorAll(s).length]));
        const cls = new Set();
        for (const el of document.querySelectorAll("[class*=message], [class*=chat-], [class*=mode], [class*=send], [class*=input], [class*=mcp]"))
          for (const c of el.classList) if (/message|chat-|mode|send|input|mcp|response|answer/i.test(c)) cls.add(c);
        const a = [...document.querySelectorAll(".qwen-chat-message-assistant")].pop();
        const btns = a ? [...a.querySelectorAll("button, [role=button]")].map(b => (b.className + " :: " + (b.innerText || b.getAttribute("aria-label") || "")).slice(0, 140)) : [];
        const sendArea = [...document.querySelectorAll(".message-input-right-button, .message-input-right-button *")].map(e => String(e.className).slice(0, 100)).slice(0, 20);
        return { url: location.pathname, counts, classes: [...cls].slice(0, 200), assistantButtons: btns, sendArea };
      })()`;
      try {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify(await chat.executeJavaScript(probe)));
      } catch (e) { return res.end(JSON.stringify({ error: String(e && e.message || e) })); }
    }
    if (req.method !== "POST") return res.writeHead(405).end();

    let body;
    try { body = await readBody(req); } catch { return res.writeHead(400).end(); }
    if (url.pathname === "/quit") {
      // Used by the launcher to replace a hidden instance with a visible one.
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
      setTimeout(() => app.quit(), 100);
      return;
    }
    const cmd = { "/send": "send", "/stop": "stop", "/new": "new", "/permission": "permission" }[url.pathname];
    if (!cmd) return res.writeHead(404).end();

    const files = Array.isArray(body.files) ? body.files.slice(0, 10).flatMap((f) => {
      if (!f || typeof f.name !== "string" || typeof f.data !== "string") return [];
      return [{ name: f.name.slice(0, 200), mime: typeof f.mime === "string" ? f.mime : "application/octet-stream", data: Buffer.from(f.data, "base64") }];
    }) : [];
    // Checked before the 200 header: writeHead twice threw and left the request hanging.
    if (cmd === "send" && !files.length && (typeof body.text !== "string" || !body.text.trim())) return res.writeHead(400).end("empty");
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" });
    const id = call(cmd, { text: body.text || "", files, newChat: !!body.newChat, mcp: body.mcp !== false, choice: Number(body.choice) }, (msg) => {
      res.write(JSON.stringify(msg) + "\n");
      if (msg.type === "done" || msg.type === "error") res.end();
    });
    if (!id) { res.end(JSON.stringify({ type: "error", error: "a janela do chat não está aberta" }) + "\n"); return; }
    req.on("close", () => { if (!res.writableEnded) pending.delete(id); });
  });

  server.listen(0, "127.0.0.1", () => {
    const file = path.join(app.getPath("userData"), "vscode-relay.json");
    fs.writeFileSync(file, JSON.stringify({ port: server.address().port, token, pid: process.pid }), { mode: 0o600 });
    app.on("will-quit", () => { try { fs.unlinkSync(file); } catch {} });
  });
};
