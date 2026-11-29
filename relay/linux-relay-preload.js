// VS Code relay — chat page side (runs in the chat.qwen.ai preload, top frame).
// Receives one user-typed message from main, puts it in the composer exactly
// like typing, presses Send, and reports the answer as it renders.
//
// DOM contract (chat.qwen.ai, verified 2026-11-22):
//   composer   textarea.message-input-textarea, send button.send-button
//   MCP        div.mode-select-open → .mode-select-common-item "MCP"; on = #mcp-button;
//              off = .mode-select-current-mode-close (images need MCP off)
//   new chat   [aria-label="New Chat"]
//   answer     .qwen-chat-message-assistant (last); text in
//              .response-message-content.phase-answer .custom-qwen-markdown;
//              tools .qwen-mcp-tool-call-panel; thinking
//              .qwen-chat-thinking-status-card-title-text; finished when
//              .response-message-footer exists.
"use strict";

module.exports = function relayPreload(ipcRenderer) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const emit = (id, msg) => ipcRenderer.send("linux_relay:event", { id, ...msg });

  const waitFor = async (fn, ms = 10000) => {
    const end = Date.now() + ms;
    for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) return null; await sleep(100); }
  };

  const setComposer = (text) => {
    const ta = $("textarea.message-input-textarea");
    if (!ta) return false;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, text);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  };

  // Attach files exactly like pasting them (Ctrl+V) into the composer, then
  // wait until the site finished uploading/parsing them.
  //   cards: .file-card-list > (.vision-item-container[-uploading] | .fileitem-btn "Parsing...")
  const attach = async (files) => {
    const ta = $("textarea.message-input-textarea");
    if (!ta) return "a caixa de mensagem não está visível";
    const count = () => ($(".file-card-list")?.children.length || 0);
    const before = count();
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(new File([f.data], f.name, { type: f.mime || "application/octet-stream" }));
    ta.focus();
    ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    if (!(await waitFor(() => count() >= before + files.length, 10000))) {
      const why = toast();
      return `o chat não aceitou o anexo${why ? `: ${why}` : " (tipo ou tamanho não suportado?)"}`;
    }
    const busy = () => {
      const list = $(".file-card-list");
      if (!list) return false;
      if (list.querySelector("[class*=uploading]")) return true;
      return /parsing|uploading|上传中|解析中|carregando/i.test(list.textContent || "");
    };
    let quiet = 0;
    const end = Date.now() + 180000;
    while (Date.now() < end) {
      if (busy()) quiet = 0; else if (++quiet >= 4) break;
      await sleep(250);
    }
    if (busy()) return "o upload do anexo não terminou em 3 min";
    const failed = $$(".file-card-list [class*=error], .file-card-list [class*=fail]");
    return failed.length ? "um anexo falhou no upload" : null;
  };

  const ensureMcp = async () => {
    if ($("#mcp-button")) return true;
    const open = $("div.mode-select-open");
    if (!open) return false;
    open.click();
    const item = await waitFor(() => $$(".mode-select-common-item").find(
      (e) => (e.querySelector(".mode-select-dropdown-item-name")?.textContent || "").trim() === "MCP"), 3000);
    if (!item) { document.body.click(); return false; }
    item.click();
    return !!(await waitFor(() => $("#mcp-button"), 3000));
  };

  // Turns MCP mode off: its chip (.mode-select-current-mode "MCP") has a close
  // button. Images need it: the site's config allows only documents while MCP
  // is on (configs feature_file.mcp = ["file"]), so a pasted image is refused.
  const disableMcp = async () => {
    if (!$("#mcp-button")) return true;
    const chips = $$(".mode-select-current-mode");
    const chip = chips.find((e) => /mcp/i.test(e.textContent || "")) || chips[0];
    const close = chip && chip.querySelector(".mode-select-current-mode-close");
    if (!close) return false;
    close.click();
    return !!(await waitFor(() => !$("#mcp-button"), 3000));
  };

  // Text of the site's last toast ("The selected model or feature does not support…").
  const toast = () => $$(".ant-message-notice-content, .ant-message-custom-content")
    .map((e) => (e.textContent || "").trim()).filter(Boolean).pop() || "";

  const newChat = async () => {
    const btn = $('[aria-label="New Chat"]');
    if (!btn) return false;
    btn.click();
    return !!(await waitFor(() => location.pathname === "/" && $("textarea.message-input-textarea"), 8000));
  };

  // MCP permission prompt ("Allow <tool> (local) to run?" with Deny / Allow
  // once / Allow in this chat). Found by its buttons so it survives class
  // renames; the order on screen is deny, once, chat.
  const PERM_RX = /^(deny|allow once|allow in this chat|negar|permitir( uma vez| nesta conversa)?|拒绝|允许.*)$/i;
  // Clicking the moment the panel shows up makes the site fail with "The chat
  // is in progress!"; a person never clicks that fast, so keep a minimum gap.
  let permSeenAt = 0;
  const PERM_MIN_MS = 2000;
  const findPermission = (el) => {
    const buttons = $$("button", el).filter((b) => b.offsetParent !== null && PERM_RX.test((b.textContent || "").trim()));
    if (buttons.length < 2) return null;
    let panel = buttons[0].parentElement;
    while (panel && !buttons.every((b) => panel.contains(b))) panel = panel.parentElement;
    const labels = buttons.map((b) => b.textContent.trim());
    const lines = (panel ? panel.innerText : "").split("\n").map((l) => l.trim()).filter((l) => l && !labels.includes(l));
    return { buttons, title: lines[0] || "Permitir?", detail: lines.slice(1).join(" ") };
  };

  const snapshot = (el) => {
    const answer = $$(".response-message-content.phase-answer .custom-qwen-markdown", el).map((n) => n.innerHTML).join("");
    const tools = $$(".qwen-mcp-tool-call-panel", el).map((p) => {
      const names = $$(".qwen-mcp-tool-call-name", p).map((n) => n.textContent.trim());
      const steps = $$(".qwen-mcp-tool-call-panel-detail-content-title", p).map((n) => n.textContent.trim());
      return { tool: names[0] || "", server: names[1] || "", finished: steps.some((s) => /finish/i.test(s)) };
    });
    const thinking = ($(".qwen-chat-thinking-status-card-title-text", el)?.textContent || "").trim();
    const done = !!$(".response-message-footer", el);
    // Service errors render as a red box inside the assistant message
    // ("Oops! There was an issue connecting to <model>. <reason>") and never
    // fill the answer: match the text, which survives class renames.
    const raw = answer ? "" : (el.innerText || "");
    const em = /Oops!?[^\n]*issue connecting[^\n]*(?:\n+\s*([^\n]+))?/i.exec(raw);
    const error = em ? em[0].replace(/\s*\n+\s*/g, " ").trim() : null;
    const perm = findPermission(el);
    const permission = perm ? { title: perm.title, detail: perm.detail, options: perm.buttons.map((b) => b.textContent.trim()) } : null;
    if (perm && !permSeenAt) permSeenAt = Date.now();
    return { answer, tools, thinking, done, permission, error };
  };

  const send = async (id, { text, files, newChat: fresh, mcp }) => {
    if (fresh && !(await newChat())) return emit(id, { type: "error", error: "não consegui abrir uma conversa nova" });
    if (!$("textarea.message-input-textarea")) {
      return emit(id, { type: "error", error: "abra uma conversa no app Qwen (a caixa de mensagem não está visível)" });
    }
    const images = (files || []).some((f) => /^image\//.test(f.mime || ""));
    if (images) {
      if (!(await disableMcp())) return emit(id, { type: "error", error: "o chat não aceita imagem com o MCP ligado e não consegui desligá-lo" });
      if (mcp) emit(id, { type: "warning", warning: "imagem anexada: MCP desligado nesta mensagem (o chat não aceita imagem com MCP)" });
    } else if (mcp && !(await ensureMcp())) emit(id, { type: "warning", warning: "não consegui ligar o MCP nesta conversa" });

    if (files && files.length) {
      const err = await attach(files);
      if (err) return emit(id, { type: "error", error: err });
      emit(id, { type: "attached", count: files.length });
    }

    const before = $$(".qwen-chat-message-assistant").length;
    setComposer(text);
    const sendBtn = await waitFor(() => $("button.send-button"), 3000);
    if (!sendBtn) return emit(id, { type: "error", error: "o botão de enviar não apareceu (o chat pode estar ocupado)" });
    sendBtn.click();
    emit(id, { type: "sent" });

    // The site may split one answer over several assistant elements (e.g. the
    // text after an MCP permission continues in a new one), so always look at
    // every assistant message created since we pressed Send.
    const mine = () => $$(".qwen-chat-message-assistant").slice(before);
    if (!(await waitFor(() => mine().length, 30000))) return emit(id, { type: "error", error: "a resposta não começou em 30 s" });
    emit(id, { type: "started", path: location.pathname });

    let last = "", quietSince = 0, lastContent = "", stableSince = Date.now();
    const end = Date.now() + 15 * 60_000;
    while (Date.now() < end) {
      const els = mine();
      const parts = els.map(snapshot);
      const snap = {
        answer: parts.map((x) => x.answer).join(""),
        tools: parts.flatMap((x) => x.tools),
        thinking: [...parts].reverse().find((x) => x.thinking)?.thinking || "",
        permission: parts.map((x) => x.permission).find(Boolean) || null,
        done: false,
      };
      // Finished = last element has its footer, nothing waiting for the user,
      // and no new element appeared for a moment. The footer sometimes never
      // renders (seen 2026-11-23), so also accept: the send button is back
      // (it is gone while generating), there is an answer, and nothing changed
      // for a few seconds.
      const failed = parts.map((x) => x.error).find(Boolean);
      if (failed && !snap.answer && !snap.permission) {
        emit(id, { type: "update", ...snap });
        return emit(id, { type: "error", error: `chat.qwen.ai: ${failed}`, serviceError: true, path: location.pathname });
      }
      const content = JSON.stringify([snap.answer, snap.tools, snap.thinking]);
      if (content !== lastContent) { lastContent = content; stableSince = Date.now(); }
      const idle = !!$("button.send-button") && !!snap.answer && !snap.permission && Date.now() - stableSince > 4000;
      const lastDone = parts.length > 0 && (parts[parts.length - 1].done || idle) && !snap.permission;
      if (lastDone) { quietSince ||= Date.now(); } else quietSince = 0;
      snap.done = lastDone && Date.now() - quietSince > 1200;
      if (snap.permission && !snap.permission.title.includes(" ") && snap.tools.length) {
        snap.permission.title = `Permitir ${snap.tools[snap.tools.length - 1].tool}?`;
      }
      const key = JSON.stringify(snap);
      if (key !== last) { last = key; emit(id, { type: "update", ...snap }); }
      if (snap.done) return emit(id, { type: "done", path: location.pathname });
      await sleep(250);
    }
    emit(id, { type: "error", error: "tempo esgotado (15 min)" });
  };

  // choice: index into permission.options as reported in the last update.
  const answerPermission = async (id, { choice }) => {
    const el = $$(".qwen-chat-message-assistant").pop();
    const perm = el && findPermission(el);
    if (!perm) return emit(id, { type: "error", error: "não há pedido de permissão aberto" });
    const b = perm.buttons[choice];
    if (!b) return emit(id, { type: "error", error: "opção inválida" });
    const wait = PERM_MIN_MS - (Date.now() - (permSeenAt || Date.now()));
    if (wait > 0) await sleep(wait);
    permSeenAt = 0;
    b.click();
    emit(id, { type: "done", clicked: b.textContent.trim() });
  };

  const stop = async (id) => {
    const b = $$("button").find((x) => /stop/i.test(x.className) || /stop/i.test(x.getAttribute("aria-label") || ""));
    if (b) b.click();
    emit(id, { type: "done", stopped: !!b });
  };

  ipcRenderer.on("linux_relay:cmd", (_e, msg) => {
    // e.g. chrome-error:// after a failed load (webContents.getURL() still says
    // chat.qwen.ai then). Main reloads the page when it sees `unexpectedPage`.
    if (!/^https:\/\/(pre-)?chat\.qwen\.ai$/.test(location.origin)) {
      return emit(msg.id, { type: "error", unexpectedPage: true,
        error: `a página do chat não está carregada (${String(location.href).split("?")[0].slice(0, 80)}) — recarregando, tente de novo em alguns segundos` });
    }
    const run = msg.cmd === "send" ? send(msg.id, msg)
      : msg.cmd === "stop" ? stop(msg.id)
      : msg.cmd === "permission" ? answerPermission(msg.id, msg)
      : msg.cmd === "new" ? newChat().then((ok) => emit(msg.id, ok ? { type: "done" } : { type: "error", error: "não consegui abrir uma conversa nova" }))
      : Promise.resolve(emit(msg.id, { type: "error", error: "comando desconhecido" }));
    run.catch((e) => emit(msg.id, { type: "error", error: String(e && e.message || e) }));
  });
};
