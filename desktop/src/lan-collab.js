const http = require("http");
const os = require("os");
const crypto = require("crypto");

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const PEER_COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#06b6d4"];

function detectLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [name, addrs] of Object.entries(nets)) {
    for (const info of addrs || []) {
      if (info.family === "IPv4" && !info.internal) {
        const priority = name.startsWith("en") ? 0 : 1;
        candidates.push({ ip: info.address, priority, name });
      }
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  return candidates[0]?.ip || "127.0.0.1";
}

function encodeWsFrame(text, opcode = 0x1) {
  const payload = Buffer.from(text, "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buffer) {
  const messages = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const secondByte = buffer[offset + 1];
    const opcode = firstByte & 0x0f;
    const masked = (secondByte & 0x80) !== 0;
    let payloadLen = secondByte & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(cursor));
      cursor += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buffer.length) break;

    let maskKey = null;
    if (masked) {
      maskKey = buffer.subarray(cursor, cursor + 4);
      cursor += 4;
    }

    const payload = Buffer.alloc(payloadLen);
    for (let i = 0; i < payloadLen; i++) {
      payload[i] = masked
        ? buffer[cursor + i] ^ maskKey[i % 4]
        : buffer[cursor + i];
    }

    messages.push({ opcode, text: payload.toString("utf8") });
    offset = cursor + payloadLen;
  }

  return { messages, remaining: buffer.subarray(offset) };
}

function buildLanWebClientHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>WeDoc LAN — Live Wi-Fi Collaboration</title>
  <style>
    :root { --bg:#0b0f19; --side:#0f1422; --card:#131929; --border:rgba(148,163,184,0.16); --text:#f1f5f9; --muted:#94a3b8; --accent:#3b82f6; --accent-soft:rgba(59,130,246,0.16); }
    * { box-sizing: border-box; }
    html, body { margin:0; height:100%; font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",sans-serif; background:var(--bg); color:var(--text); }
    .gate { min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px; }
    .gate-card { width:100%; max-width:390px; background:var(--card); border:1px solid var(--border); border-radius:16px; padding:28px; }
    .gate-card h1 { margin:0 0 6px; font-size:22px; }
    .gate-card p { margin:0 0 18px; color:var(--muted); font-size:13.5px; }
    label { display:block; font-size:12px; font-weight:600; color:var(--muted); margin:12px 0 5px; }
    input { width:100%; padding:10px 12px; border-radius:9px; border:1px solid var(--border); background:var(--bg); color:var(--text); font-size:14px; outline:none; }
    input:focus { border-color:var(--accent); }
    button.primary { width:100%; margin-top:16px; padding:11px; border:none; border-radius:9px; background:var(--accent); color:#fff; font-size:14px; font-weight:700; cursor:pointer; }
    .err { color:#f87171; font-size:12.5px; margin-top:10px; min-height:18px; }
    .app { display:none; grid-template-columns:250px 1fr; height:100vh; }
    .app.active { display:grid; }
    .sidebar { background:var(--side); border-right:1px solid var(--border); padding:14px 10px; overflow-y:auto; }
    .side-title { font-weight:800; font-size:15px; padding:6px 8px 12px; display:flex; align-items:center; justify-content:space-between; }
    .pill { font-size:11px; padding:2px 8px; border-radius:999px; background:rgba(16,185,129,0.16); color:#34d399; font-weight:700; }
    .pill.ro { background:rgba(245,158,11,0.16); color:#fbbf24; }
    .pg-item { padding:8px 10px; border-radius:8px; cursor:pointer; font-size:13.5px; color:var(--muted); display:flex; align-items:center; gap:8px; }
    .pg-item:hover { background:rgba(255,255,255,0.05); color:var(--text); }
    .pg-item.active { background:var(--accent-soft); color:var(--text); font-weight:600; }
    .main { display:flex; flex-direction:column; height:100vh; overflow:hidden; }
    .top { height:52px; padding:0 20px; border-bottom:1px solid var(--border); display:flex; align-items:center; justify-content:space-between; gap:12px; }
    .peers { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
    .peer { font-size:12px; padding:3px 9px; border-radius:999px; background:var(--card); border:1px solid var(--border); display:inline-flex; align-items:center; gap:6px; }
    .dot { width:7px; height:7px; border-radius:50%; }
    .doc-scroll { flex:1; overflow-y:auto; padding:32px 24px 64px; }
    .doc { max-width:760px; margin:0 auto; }
    .title-in { width:100%; border:none; outline:none; background:transparent; color:var(--text); font-size:32px; font-weight:800; margin-bottom:16px; }
    .editor { min-height:360px; outline:none; font-size:15.5px; line-height:1.72; }
    .editor code { background:#060911; padding:2px 6px; border-radius:5px; font-size:0.88em; }
    .editor pre { background:#060911; padding:14px; border-radius:10px; overflow-x:auto; }
    .wd-callout { display:flex; gap:10px; padding:12px 14px; border-radius:10px; background:var(--accent-soft); margin:12px 0; }
    .wd-wikilink { display:inline-block; padding:1px 8px; border-radius:6px; background:var(--accent-soft); color:#93c5fd; font-weight:600; cursor:pointer; }
    .status { font-size:12px; color:var(--muted); }
    @media (max-width:740px) { .app.active { grid-template-columns:1fr; } .sidebar { display:none; } }
  </style>
</head>
<body>
  <div id="gate" class="gate">
    <form id="join-form" class="gate-card">
      <h1>📡 Join WeDoc Wi-Fi Session</h1>
      <p>Collaborate live over your local Wi-Fi network — zero cloud required.</p>
      <label for="name">Your Name</label>
      <input id="name" type="text" placeholder="e.g. Alex" required />
      <label for="pin">6-Digit Session PIN</label>
      <input id="pin" type="text" inputmode="numeric" maxlength="6" placeholder="123456" required />
      <button class="primary" type="submit">Join Workspace</button>
      <div id="err" class="err"></div>
    </form>
  </div>

  <div id="app" class="app">
    <aside class="sidebar">
      <div class="side-title">
        <span>WeDoc LAN</span>
        <span id="mode-pill" class="pill">Live Co-Edit</span>
      </div>
      <div id="pages"></div>
    </aside>
    <main class="main">
      <header class="top">
        <div id="status" class="status">Connected</div>
        <div id="peers" class="peers"></div>
      </header>
      <div class="doc-scroll">
        <div class="doc">
          <input id="title-in" class="title-in" type="text" />
          <div id="editor" class="editor" contenteditable="true"></div>
        </div>
      </div>
    </main>
  </div>

  <script>
    let ws = null;
    let state = null;
    let activePageId = null;
    let readOnly = false;
    let sendTimer = null;
    let suppressInput = false;

    const gate = document.getElementById("gate");
    const app = document.getElementById("app");
    const errEl = document.getElementById("err");
    const pagesEl = document.getElementById("pages");
    const peersEl = document.getElementById("peers");
    const statusEl = document.getElementById("status");
    const modePill = document.getElementById("mode-pill");
    const titleIn = document.getElementById("title-in");
    const editor = document.getElementById("editor");

    // Pre-fill PIN if present in query string (from QR scan)
    const qsPin = new URLSearchParams(location.search).get("pin");
    if (qsPin) document.getElementById("pin").value = qsPin;

    function applyReadOnly() {
      titleIn.readOnly = readOnly;
      editor.contentEditable = readOnly ? "false" : "true";
      modePill.textContent = readOnly ? "Read-Only" : "Live Co-Edit";
      modePill.className = readOnly ? "pill ro" : "pill";
    }

    function renderPages() {
      if (!state) return;
      pagesEl.innerHTML = "";
      for (const p of state.pages) {
        const row = document.createElement("div");
        row.className = "pg-item" + (p.id === activePageId ? " active" : "");
        row.innerHTML = "<span></span><span></span>";
        row.children[0].textContent = p.icon || "📄";
        row.children[1].textContent = p.title;
        row.addEventListener("click", () => selectPage(p.id));
        pagesEl.appendChild(row);
      }
    }

    function renderPeers(peers) {
      peersEl.innerHTML = "";
      for (const peer of peers || []) {
        const b = document.createElement("span");
        b.className = "peer";
        b.innerHTML = '<span class="dot"></span><span></span>';
        b.children[0].style.background = peer.color || "#3b82f6";
        b.children[1].textContent = peer.name;
        peersEl.appendChild(b);
      }
    }

    function selectPage(id) {
      activePageId = id;
      const p = state.pages.find((x) => x.id === id);
      if (!p) return;
      suppressInput = true;
      titleIn.value = p.title;
      editor.innerHTML = p.content || "";
      suppressInput = false;
      renderPages();
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: "presence", pageId: id }));
      }
    }

    function pushEdit() {
      if (suppressInput || readOnly || !activePageId || !ws || ws.readyState !== 1) return;
      statusEl.textContent = "Syncing…";
      clearTimeout(sendTimer);
      sendTimer = setTimeout(() => {
        ws.send(JSON.stringify({
          type: "page-update",
          id: activePageId,
          title: titleIn.value,
          content: editor.innerHTML
        }));
        statusEl.textContent = "Synced live";
      }, 180);
    }

    titleIn.addEventListener("input", pushEdit);
    editor.addEventListener("input", pushEdit);
    editor.addEventListener("click", (e) => {
      const chip = e.target.closest(".wd-wikilink");
      if (!chip || !state) return;
      const target = (chip.getAttribute("data-wikilink") || chip.textContent || "").trim().toLowerCase();
      const found = state.pages.find((p) => p.title.trim().toLowerCase() === target);
      if (found) selectPage(found.id);
    });

    document.getElementById("join-form").addEventListener("submit", (e) => {
      e.preventDefault();
      errEl.textContent = "";
      const name = document.getElementById("name").value.trim() || "Guest";
      const pin = document.getElementById("pin").value.trim();

      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(proto + "//" + location.host + "/ws");
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "auth", name, pin }));
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === "auth-error") {
          errEl.textContent = msg.error || "Invalid PIN";
          ws.close();
        } else if (msg.type === "init") {
          gate.style.display = "none";
          app.classList.add("active");
          state = msg.state;
          readOnly = Boolean(msg.readOnly);
          applyReadOnly();
          renderPeers(msg.peers);
          selectPage(msg.state.lastPageId || msg.state.pages[0]?.id);
        } else if (msg.type === "peers") {
          renderPeers(msg.peers);
        } else if (msg.type === "mode") {
          readOnly = Boolean(msg.readOnly);
          applyReadOnly();
        } else if (msg.type === "state-sync") {
          state = msg.state;
          renderPages();
          if (activePageId && msg.updatedPageId === activePageId) {
            const p = state.pages.find((x) => x.id === activePageId);
            if (p && document.activeElement !== editor && document.activeElement !== titleIn) {
              suppressInput = true;
              titleIn.value = p.title;
              editor.innerHTML = p.content || "";
              suppressInput = false;
            } else if (p && msg.fromHost) {
              suppressInput = true;
              titleIn.value = p.title;
              editor.innerHTML = p.content || "";
              suppressInput = false;
            }
          }
          statusEl.textContent = "Updated live";
        }
      };
      ws.onclose = () => {
        statusEl.textContent = "Disconnected from host";
      };
    });
  </script>
</body>
</html>`;
}

class LanCollabServer {
  constructor(vaultStore, callbacks = {}) {
    this.vaultStore = vaultStore;
    this.callbacks = callbacks;
    this.server = null;
    this.port = 0;
    this.pin = null;
    this.readOnly = false;
    this.clients = new Map(); // socket -> { id, name, color, authed, buffer, pageId }
    this.running = false;
  }

  getStatus() {
    const ip = detectLanIp();
    const url = this.running ? `http://${ip}:${this.port}` : null;
    const joinUrl = this.running ? `http://${ip}:${this.port}/?pin=${this.pin}` : null;
    return {
      running: this.running,
      ip,
      port: this.port,
      pin: this.pin,
      url,
      joinUrl,
      readOnly: this.readOnly,
      peers: this.getAuthedPeers(),
    };
  }

  getAuthedPeers() {
    const list = [{ id: "host", name: "Host (This Mac)", color: "#3b82f6", isHost: true }];
    for (const c of this.clients.values()) {
      if (c.authed) {
        list.push({ id: c.id, name: c.name, color: c.color, pageId: c.pageId, isHost: false });
      }
    }
    return list;
  }

  sendJson(socket, obj) {
    if (socket.destroyed) return;
    try {
      socket.write(encodeWsFrame(JSON.stringify(obj)));
    } catch {}
  }

  broadcast(obj, excludeSocket = null) {
    const frame = encodeWsFrame(JSON.stringify(obj));
    for (const [sock, client] of this.clients.entries()) {
      if (!client.authed || sock === excludeSocket || sock.destroyed) continue;
      try {
        sock.write(frame);
      } catch {}
    }
  }

  broadcastHostUpdate(state, updatedPageId) {
    if (!this.running) return;
    this.broadcast({
      type: "state-sync",
      state,
      updatedPageId,
      fromHost: true,
    });
  }

  setReadOnly(readOnly) {
    this.readOnly = Boolean(readOnly);
    if (this.running) {
      this.broadcast({ type: "mode", readOnly: this.readOnly });
      this.callbacks.onStatusChange?.(this.getStatus());
    }
    return this.getStatus();
  }

  async start({ port = 0, readOnly = false } = {}) {
    if (this.running) return this.getStatus();

    this.pin = String(crypto.randomInt(100000, 999999));
    this.readOnly = Boolean(readOnly);
    const htmlPage = buildLanWebClientHtml();

    this.server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      if (reqPath === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, app: "WeDoc LAN" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(htmlPage);
    });

    this.server.on("upgrade", (req, socket) => {
      const key = req.headers["sec-websocket-key"];
      if (!key) {
        socket.destroy();
        return;
      }
      const accept = crypto
        .createHash("sha1")
        .update(key + WS_GUID)
        .digest("base64");
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
          "Upgrade: websocket\r\n" +
          "Connection: Upgrade\r\n" +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );

      const client = {
        id: `peer_${crypto.randomBytes(4).toString("hex")}`,
        name: "Guest",
        color: PEER_COLORS[this.clients.size % PEER_COLORS.length],
        authed: false,
        pageId: null,
        buffer: Buffer.alloc(0),
      };
      this.clients.set(socket, client);

      socket.on("data", (chunk) => {
        client.buffer = Buffer.concat([client.buffer, chunk]);
        const { messages, remaining } = decodeWsFrames(client.buffer);
        client.buffer = remaining;

        for (const frame of messages) {
          if (frame.opcode === 0x8) {
            socket.end();
            return;
          }
          if (frame.opcode === 0x9) {
            // Ping -> Pong
            socket.write(encodeWsFrame(frame.text, 0xA));
            continue;
          }
          if (frame.opcode !== 0x1) continue;
          this.handleMessage(socket, client, frame.text);
        }
      });

      const cleanup = () => {
        const wasAuthed = client.authed;
        this.clients.delete(socket);
        if (wasAuthed) {
          this.broadcast({ type: "peers", peers: this.getAuthedPeers() });
          this.callbacks.onStatusChange?.(this.getStatus());
        }
      };

      socket.on("close", cleanup);
      socket.on("error", cleanup);
    });

    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(port, "0.0.0.0", () => {
        this.port = this.server.address().port;
        this.running = true;
        resolve();
      });
    });

    const status = this.getStatus();
    this.callbacks.onStatusChange?.(status);
    return status;
  }

  handleMessage(socket, client, rawText) {
    let msg;
    try {
      msg = JSON.parse(rawText);
    } catch {
      return;
    }

    if (msg.type === "auth") {
      if (String(msg.pin || "").trim() !== this.pin) {
        this.sendJson(socket, { type: "auth-error", error: "Incorrect 6-digit PIN." });
        return;
      }
      client.authed = true;
      client.name = String(msg.name || "Guest").trim().slice(0, 32) || "Guest";
      this.sendJson(socket, {
        type: "init",
        state: this.vaultStore.getState(),
        readOnly: this.readOnly,
        peers: this.getAuthedPeers(),
      });
      this.broadcast({ type: "peers", peers: this.getAuthedPeers() }, socket);
      this.callbacks.onStatusChange?.(this.getStatus());
      return;
    }

    if (!client.authed) return;

    if (msg.type === "presence") {
      client.pageId = msg.pageId || null;
      this.broadcast({ type: "peers", peers: this.getAuthedPeers() });
      return;
    }

    if (msg.type === "page-update") {
      if (this.readOnly) return;
      try {
        const res = this.vaultStore.updatePage({
          id: msg.id,
          title: msg.title,
          content: msg.content,
        });
        this.broadcast(
          { type: "state-sync", state: res.state, updatedPageId: msg.id, fromHost: false },
          socket,
        );
        this.callbacks.onRemoteEdit?.({
          pageId: msg.id,
          peerName: client.name,
          state: res.state,
        });
      } catch (err) {
        console.error("LAN remote edit error:", err);
      }
    }
  }

  async stop() {
    if (!this.running) return this.getStatus();
    for (const sock of this.clients.keys()) {
      try {
        sock.destroy();
      } catch {}
    }
    this.clients.clear();

    await new Promise((resolve) => {
      this.server.close(() => resolve());
    });
    this.server = null;
    this.running = false;
    this.port = 0;
    this.pin = null;
    const status = this.getStatus();
    this.callbacks.onStatusChange?.(status);
    return status;
  }
}

module.exports = { LanCollabServer, detectLanIp };
