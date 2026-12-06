"use strict";
// HALL-CARDS-1 stage 2 — A FORGE DECK AT A STAKED TABLE, in real browsers. The shipped mp/hall.html served from disk, the
// REAL match server (the web3 checkout's hub — hall-cards-1 onward: deck-check, open-refused, deck-dropped), the REAL
// StakeEscrow on anvil, headless Chrome. The server's card check is the hub's own seam, driven here by a scripted stand-in
// built on the REAL deck rules and the REAL token lock (the checker itself is proven on the real contracts in the web3
// repo's test/cardcheck.js and test/cardsfork.js). Each browser is a fresh random wallet: its sign-in is signed in this
// process (a CDP binding), its transactions are sent by anvil's auto-impersonation — a local test chain, never a real key.
// Nothing leaves 127.0.0.1 (ethers is served from disk).
//   W · each code → the owner's exact words + "Play the launch deck" / "Try again later"; the check comes BEFORE any wallet
//       call (zero wallet calls on a refusal); "Try again later" closes the sheet, nothing sent, nothing locked; "busy"
//   L · "Play the launch deck" continues with NO deck field — the table opens and the match deals the launch 22
//   R · a refused card is named from the SITE REGISTRY
//   P · a passing deck: open and join carry deck + deckCheck, the check precedes the first wallet call, the match deals it
//   O · the opener's open-refused: the SAME escrow re-opened with no deck · today's cancel road refunds
//   D · deck-dropped: only that player sees it, in the bottom half, clear of KEEP DESTINY / the cards / the line under it,
//       at 390 and 1280; the opponent's page never shows it and its socket never carries it
//   F · a free table never sends deck-check; a player with no Forge deck runs today's road exactly
//   M · planted bugs, each caught: deck-check after openMatch · a deck field after "Play the launch deck" · the notice to
//       the opponent
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http");
const { spawn } = require("child_process");
const { ethers } = require("ethers");
const H = require("../lib.js");
const WS = require(path.join(H.SITE, "tests", "node_modules", "ws"));
const MS = H.MS, OUT = H.OUT, RPC = H.RPC, DEC = 10n ** 18n, S = 10n * DEC;
const CHROME = process.env.DY_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ACC = { owner: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" };
function art(n) { const j = JSON.parse(fs.readFileSync(path.join(OUT, n + ".sol", n + ".json"), "utf8")); return { abi: j.abi, bytecode: j.bytecode.object }; }
let pass = 0, fail = 0;
const ok = (n, c, d) => { c ? (pass++, console.log("  ✓ " + n)) : (fail++, console.log("  ✖ " + n + (d ? "\n      " + String(d).slice(0, 300) : ""))); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let STEP = "boot";
const WATCHDOG = setTimeout(() => { console.log("  ✖ WATCHDOG: stalled at [" + STEP + "]"); process.exit(2); }, Number(process.env.DY_WD_MS || 900000));

// the owner's words (LOBBY_DESIGN amendment 2026-12-06) — quoted here so a drift shows in THIS suite too
const W_CHECKING = "Checking your cards…";
const W_UNCHECKED = "We couldn't check your cards just now. Play with the launch deck, or try again later.";
const W_NOT_HELD = (c) => "This wallet doesn't hold " + c + ". Play with the launch deck, or change your deck in the Forge.";
const W_NOT_BOUGHT = (c) => c + " can't go in a deck. Only wave cards bought from the Store or the card sale can be put in a deck. Cards earned in the game stay on hold.";
const W_IN_USE = (c) => c + " is already in another match. Play with the launch deck, or wait for that match to end.";
const W_SIZE = "A deck needs exactly 22 cards - fix it in the Forge, or play with the launch deck.";
const W_OPENER = "Your stake is locked, but your cards couldn't be confirmed. Open the table with the launch deck, or cancel and get your stake back.";
const W_DROPPED = "A card in your deck couldn't be confirmed, so you play the launch deck this match. Nothing else changes.";
const B_LAUNCH = "Play the launch deck", B_LATER = "Try again later", B_OPEN_LAUNCH = "Open the table with the launch deck", B_CANCEL = "Cancel and get your stake back";

async function main() {
  if (!fs.existsSync(CHROME)) throw new Error("MISSING Google Chrome at " + CHROME + " (set DY_CHROME) — NOTHING WAS PROVEN");
  if (!fs.existsSync(path.join(MS, "src", "cardcheck.js"))) throw new Error("the web3 checkout has no src/cardcheck.js (HALL-CARDS-1 stage 1, web3 hall-cards-1 or later) — NOTHING WAS PROVEN");
  const provider = new ethers.JsonRpcProvider(RPC);
  const chainId = Number((await provider.getNetwork()).chainId);
  await provider.send("anvil_autoImpersonateAccount", [true]);
  const owner = new ethers.NonceManager(new ethers.Wallet(ACC.owner, provider));
  const referee = ethers.Wallet.createRandom();
  const dyc = await (new ethers.ContractFactory(art("MockDYC").abi, art("MockDYC").bytecode, owner)).deploy(); await dyc.waitForDeployment();
  const escC = await (new ethers.ContractFactory(art("StakeEscrow").abi, art("StakeEscrow").bytecode, owner)).deploy(await dyc.getAddress(), ethers.Wallet.createRandom().address, referee.address, 10n * DEC, 10000n * DEC, 24n * 3600n, await owner.getAddress());
  await escC.waitForDeployment();
  const escAddr = await escC.getAddress(), dycAddr = await dyc.getAddress();
  const esc = new ethers.Contract(escAddr, ["function matches(uint256) view returns (address,address,uint256,uint8,uint8,address,uint64,uint8)", "function nextMatchId() view returns (uint256)"], provider);
  const dycR = new ethers.Contract(dycAddr, ["function balanceOf(address) view returns (uint256)"], provider);

  // ── the match server (the web3 hub) with the scripted card check ──
  const { makeServer } = require(path.join(MS, "src/server")); const { makeHub } = require(path.join(MS, "src/wshub"));
  const { makeLobby } = require(path.join(MS, "src/lobby")); const { loadGuardedEngine } = require(path.join(MS, "src/engineguard"));
  const { createRoom } = require(path.join(MS, "src/match")); const { makeMatchStore } = require(path.join(MS, "src/matchstore"));
  const { makeEscrowReader } = require(path.join(MS, "src/escrow")); const { makeRefereeSigner } = require(path.join(MS, "src/signer"));
  const { loadDeckGuard } = require(path.join(MS, "src/deckguard")); const { makeTokenLocks, deckKey } = require(path.join(MS, "src/cardcheck"));
  const rng = require(path.join(MS, "src/rng"));
  const E = loadGuardedEngine().engine, guard = loadDeckGuard(E);
  const script = {}; const checks = [];   // address → answers queue ("ok" | a code; the last repeats) · every check the hub asked for
  const cards = { locks: makeTokenLocks(), check: function (addr, faction, ids) {
    const a = addr.toLowerCase(); checks.push({ addr: a, at: Date.now(), ids: ids.slice() });
    const q = script[a] || ["ok"]; const want = q.length > 1 ? q.shift() : q[0];
    const allWave = new Set(E.DECKS[faction].filter((c) => c.wave).map((c) => c.id));
    const r = guard.rules.validate(E.DECKS, faction, ids, allWave);
    if (!r.valid) return Promise.resolve({ status: "refused", code: r.code });
    const wave = ids.filter((id) => allWave.has(id));
    if (want === "ok") { const tokens = {}; wave.forEach((id, i) => { tokens[id] = String(1000 + checks.length * 10 + i); }); return Promise.resolve({ status: "ok", deckKey: deckKey(faction, ids), ids: ids.slice(), tokens }); }
    if (want === "unchecked") return Promise.resolve({ status: "unchecked", code: "unchecked" });
    return Promise.resolve({ status: "refused", code: want, card: wave[0] });
  } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dy-hallcards-"));
  const cfg = { PORT: 0, ALLOW_ORIGIN: "*", DEV_ADDRESS_MODE: false, NONCE_TTL_MS: 300000, TIERS: [0, 10, 50, 200, 1000], TIER_STAKES: { 10: S, 50: 50n * DEC, 200: 200n * DEC, 1000: 1000n * DEC },
    STAKE_MIN: 10n * DEC, STAKE_MAX: 10000n * DEC, MATCH_RPC_URL: RPC, STAKE_ESCROW_ADDRESS: escAddr, DYC_ADDRESS: dycAddr, STAKING_ENABLED: true,
    THINK_MS: 600000, THINK_WARN_MS: 590000, ABSENCE_MS: 600000, KEEPALIVE_MS: 25000 };
  const msrv = makeServer(cfg);
  const hub = makeHub(msrv, cfg, makeLobby(cfg.TIERS), () => {}, { E, rng, createRoom, access: require(path.join(MS, "test/accessstub")).HOLDER_STUB, store: makeMatchStore({ file: path.join(dir, "m.jsonl") }),
    escrow: makeEscrowReader({ rpcUrl: RPC, escrowAddress: escAddr }), signer: makeRefereeSigner({ privateKey: referee.privateKey, escrowAddress: escAddr, chainId }), cards });
  await new Promise((r) => msrv.listen(0, "127.0.0.1", r));
  const WSURL = "ws://127.0.0.1:" + msrv.address().port;

  // ── the site, from disk. MUT: a planted bug in mp/hall.js (one exact replacement); REG: the registry renames one card ──
  let MUT = null, REG = null;
  const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".json": "application/json" };
  const site = http.createServer((req, rsp) => {
    const u = decodeURIComponent(new URL(req.url, "http://x").pathname); const f = path.join(H.SITE, u);
    if (!f.startsWith(H.SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
    let b = fs.readFileSync(f);
    if (u === "/config.js") b = Buffer.from(b.toString("utf8") + "\n;window.DY_CONFIG.chain.id=" + chainId + ";window.DY_CONFIG.chain.idHex='0x" + chainId.toString(16) + "';\n");
    if (u === "/mp/hall.js" && MUT) { const s = b.toString("utf8"); if (s.split(MUT[0]).length !== 2) throw new Error("planted bug anchor not unique: " + MUT[0].slice(0, 60)); b = Buffer.from(s.replace(MUT[0], MUT[1])); }
    if (u === "/js/wave-registry.js" && REG) b = Buffer.from(b.toString("utf8").replace('name: "' + REG[0] + '"', 'name: "' + REG[1] + '"'));
    rsp.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); rsp.end(b);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const HALL = "http://127.0.0.1:" + site.address().port + "/mp/hall.html";
  const ETHERS = fs.readFileSync(path.join(H.SITE, "tests", "node_modules", "ethers", "dist", "ethers.umd.min.js"));
  const rpcPort = new URL(RPC).port;

  const open = [];
  async function browser(label, decks) {
    const wallet = ethers.Wallet.createRandom(), addr = wallet.address;
    await provider.send("anvil_setBalance", [addr, "0x56BC75E2D63100000"]);
    await (await dyc.mint(addr, 1000n * DEC)).wait();
    const prof = fs.mkdtempSync(path.join(os.tmpdir(), "dy-hc-" + label + "-"));
    // port 0: Chrome picks a free port and prints it ("DevTools listening on ws://127.0.0.1:<port>/…") — two browsers can
    // never share one (a random pick once handed a new browser's handle to an older browser's page)
    const ch = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", "--remote-debugging-port=0", "--user-data-dir=" + prof, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    let port = null, errBuf = ""; ch.stderr.on("data", (d) => { errBuf += String(d); const m = errBuf.match(/ws:\/\/127\.0\.0\.1:(\d+)\//); if (m) port = Number(m[1]); });
    for (let i = 0; i < 75 && !port; i++) await sleep(200);
    if (!port) throw new Error("Chrome did not start");
    const pg = (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).find((t) => t.type === "page");
    const ws = new WS(pg.webSocketDebuggerUrl); await new Promise((r) => ws.on("open", r));
    let id = 0; const pend = {}; const errs = [];
    const send = (m, p) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method: m, params: p || {} })); });
    ws.on("message", (raw) => {
      const j = JSON.parse(raw); if (j.id && pend[j.id]) { pend[j.id](j.result || j); delete pend[j.id]; return; }
      if (j.method === "Runtime.exceptionThrown") errs.push(String((j.params.exceptionDetails.exception && j.params.exceptionDetails.exception.description) || j.params.exceptionDetails.text).slice(0, 160));
      if (j.method === "Runtime.bindingCalled" && j.params.name === "dySign") {   // the sign-in, signed here (personal_sign: hex of the message)
        const p = JSON.parse(j.params.payload);
        wallet.signMessage(ethers.getBytes(p.hex)).then((sig) => send("Runtime.evaluate", { expression: "window.__dySigned(" + JSON.stringify(p.id) + "," + JSON.stringify(sig) + ")" }));
        return;
      }
      if (j.method !== "Fetch.requestPaused") return;
      const q = j.params.request, rid = j.params.requestId, u = new URL(q.url);
      if (u.hostname === "127.0.0.1") return send("Fetch.continueRequest", { requestId: rid });
      if (/ethers@6\.\d+\.\d+\/dist\/ethers\.umd\.min\.js/.test(q.url)) return send("Fetch.fulfillRequest", { requestId: rid, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "text/javascript" }], body: ETHERS.toString("base64") });
      return send("Fetch.failRequest", { requestId: rid, errorReason: "BlockedByClient" });
    });
    await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }); await send("Page.enable"); await send("Runtime.enable");
    await send("Runtime.addBinding", { name: "dySign" });
    // the stand-in wallet + a recorder: every wallet request (method, time) and every socket frame out and in
    const STUB = `(()=>{const A=${JSON.stringify(addr)};const RPC="http://127.0.0.1:${rpcPort}";const L={};let n=0;const W={};
      window.__wallet=[];window.__wsOut=[];window.__wsIn=[];
      window.__dySigned=(i,s)=>{if(W[i]){W[i](s);delete W[i];}};
      const call=async(method,params)=>{const r=await fetch(RPC,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params:params||[]})});const j=await r.json();if(j.error)throw j.error;return j.result;};
      window.ethereum={isMetaMask:true,selectedAddress:A.toLowerCase(),on:(e,f)=>{(L[e]=L[e]||[]).push(f);},removeListener:()=>{},
        request:async({method,params})=>{ window.__wallet.push({m:method,t:Date.now()});
          if(method==="eth_accounts"||method==="eth_requestAccounts")return[A];
          if(method==="personal_sign")return new Promise((res)=>{const i=String(++n);W[i]=res;window.dySign(JSON.stringify({id:i,hex:params[0]}));});
          if(method==="eth_sendTransaction"){const t=Object.assign({},params[0],{from:A});return call("eth_sendTransaction",[t]);}
          return call(method,params);}};
      const RealWS=window.WebSocket;
      window.WebSocket=function(u,p){const s=p?new RealWS(u,p):new RealWS(u);const send=s.send.bind(s);
        s.send=function(d){try{window.__wsOut.push(Object.assign({__t:Date.now()},JSON.parse(d)));}catch(e){}return send(d);};
        s.addEventListener("message",function(ev){try{window.__wsIn.push(JSON.parse(ev.data));}catch(e){}});return s;};
      window.WebSocket.prototype=RealWS.prototype;window.WebSocket.OPEN=1;window.WebSocket.CLOSED=3;window.WebSocket.CONNECTING=0;window.WebSocket.CLOSING=2;
      try{localStorage.setItem("dyhall::matchServerUrl",${JSON.stringify(WSURL)});localStorage.setItem("dyhall::stakeEscrowAddress",${JSON.stringify(escAddr)});
        localStorage.setItem("dyhall::dycAddress",${JSON.stringify(dycAddr)});localStorage.setItem("dyhall::readRpcUrl",RPC);localStorage.setItem("dy::readRpcUrl",RPC);
        localStorage.setItem("dyhall::devAccess","1");localStorage.setItem("dyhall::wireReadyMs","6000");localStorage.setItem("dy_site_entered","1");
        if(!localStorage.getItem("dyw::dy_meta"))localStorage.setItem("dyw::dy_meta",${JSON.stringify(JSON.stringify({ decks: decks || {} }))});}catch(e){}})();`;
    await send("Page.addScriptToEvaluateOnNewDocument", { source: STUB });
    const ev = async (e) => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); return r.result ? r.result.value : undefined; };
    const size = async (w) => send("Emulation.setDeviceMetricsOverride", { width: w, height: w < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: w < 600 });
    await size(390);
    const api = { label, addr, al: addr.toLowerCase(), errs, ev, size,
      load: async () => { await send("Page.navigate", { url: HALL + "?r=" + Date.now() }); await api.until(async () => { const s = await api.state(); return s && s.signed && s.feed === "live"; }, 30000, "the Hall live"); },
      text: () => ev("document.body.textContent.replace(/\\s+/g,' ')"),
      click: (sel) => ev("(()=>{const e=document.querySelector(" + JSON.stringify(sel) + ");if(!e)return false;e.click();return true;})()"),
      setDeck: (d) => ev("localStorage.setItem('dyw::dy_meta'," + JSON.stringify(JSON.stringify({ decks: d })) + ")"),
      state: () => ev("window.DYHall&&window.DYHall._state?JSON.parse(JSON.stringify({feed:window.DYHall._state().feedState,signed:window.DYHall._state().signedInAs,tables:window.DYHall._state().tables,match:!!window.DYHall._state().matchView})):null"),
      mark: () => ev("({w:window.__wallet.length,o:window.__wsOut.length,i:window.__wsIn.length})"),
      walletSince: (m) => ev("window.__wallet.slice(" + m.w + ")"),
      outSince: (m) => ev("window.__wsOut.slice(" + m.o + ")"),
      inAll: () => ev("window.__wsIn"),
      sheetGone: () => ev("!document.getElementById('hall-sheet-overlay')"),
      deckLine: () => ev("(document.querySelector('.hall-deck-line')||{}).textContent||null"),
      buttons: () => ev("Array.from(document.querySelectorAll('.hall-deck-acts button')).map(b=>b.textContent)"),
      until: async (fn, ms, l2) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(200); } throw new Error("[" + label + "] timed out waiting for " + l2 + " — the page reads: " + String(await api.text()).slice(0, 300)); },
      close: () => { try { ws.close(); } catch (e) {} ch.kill(); },
    };
    open.push(api);
    return api;
  }
  function deckWith(faction, waveIds) {
    const defs = E.DECKS[faction], byId = {}; defs.forEach((c) => { byId[c.id] = c; });
    const ids = defs.filter((c) => !c.wave).map((c) => c.id);
    waveIds.forEach((w) => { const t = byId[w].t; const i = ids.findIndex((x) => byId[x].t === t && !byId[x].wave); ids[i] = w; });
    return ids;
  }
  const names = (faction, ids) => { const by = {}; E.DECKS[faction].forEach((c) => { by[c.id] = c.n; }); return ids.map((x) => by[x]); };
  const sorted = (a) => a.slice().sort().join("|");
  const launch = (f) => E.DECKS[f].filter((c) => !c.wave).map((c) => c.id);
  const aDeck = deckWith("devas", ["garuda", "dawnsentinel", "kalpavriksha"]);
  const nDeck = deckWith("nagas", ["padmavati", "secondthrone"]);
  async function openSheet(b, tier, faction) { await b.click('[data-act="open-sheet"]'); await sleep(300); await b.click('[data-tier-row="' + tier + '"]'); await sleep(200); await b.click('[data-faction="' + faction + '"]'); await sleep(200); }
  async function seat(b, opener, faction) {
    const t = await b.until(async () => { const s = await b.state(); return s && (s.tables || []).filter((x) => String(x.opener).toLowerCase() === opener.toLowerCase())[0]; }, 30000, "the table on the floor");
    await b.click('[data-act="seat"][data-tid="' + t.id + '"]'); await sleep(300); await b.click('[data-faction="' + faction + '"]'); await sleep(200); await b.click("[data-join-do]");
    return t;
  }
  const myTable = async (b) => ((await b.state()).tables || []).filter((t) => String(t.opener).toLowerCase() === b.al)[0] || null;
  const roomOf = (addr) => { for (const [mid, R] of hub.rooms) if (R.seats.some((s) => String(s.address).toLowerCase() === addr.toLowerCase())) return { mid, R }; return null; };
  const dealt = (R, seat) => R.room.state.players[seat].hand.concat(R.room.state.players[seat].deck).map((c) => c.n);

  // a refusal scene: open the sheet, act, and read what the Hall drew — the wallet and the socket since the act
  async function refusalScene(b, code, faction) {
    await openSheet(b, "bronze", faction || "devas");
    const m = await b.mark();
    await b.click("[data-open-do]");
    const line = await b.until(() => b.deckLine(), 15000, "the refusal line (" + code + ")");
    await sleep(300);
    return { line, buttons: await b.buttons(), wallet: await b.walletSince(m), out: await b.outSince(m), m };
  }

  try {
    // ═══ W — the words, the order, the way out ═══
    console.log("\n── W · each code → the owner's exact words; the check before any wallet call; the way out ──");
    STEP = "W";
    const A = await browser("A", { devas: aDeck }); await A.load();
    const lockBefore = cards.locks.size();
    for (const [tag, code, want] of [["W1 not-held", "not-held", W_NOT_HELD("Garuda")], ["W2 not-bought", "not-bought", W_NOT_BOUGHT("Garuda")], ["W3 in-use", "in-use", W_IN_USE("Garuda")], ["W4 unchecked", "unchecked", W_UNCHECKED]]) {
      script[A.al] = [code];
      const r = await refusalScene(A, code);
      ok(tag + " · the exact words: \"" + want.slice(0, 70) + "…\"", r.line === want, r.line);
      ok(tag + " · the two buttons: \"" + B_LAUNCH + "\" · \"" + B_LATER + "\"", JSON.stringify(r.buttons) === JSON.stringify([B_LAUNCH, B_LATER]), JSON.stringify(r.buttons));
      ok(tag + " · deck-check went out (faction + the 22 ids) and the wallet was asked NOTHING", r.out.some((f) => f.type === "deck-check" && f.faction === "devas" && JSON.stringify(f.deck) === JSON.stringify(aDeck)) && r.wallet.length === 0, JSON.stringify(r.wallet));
      await A.click("[data-deck-later]"); await sleep(300);
    }
    await A.setDeck({ devas: aDeck.slice(0, 21) }); script[A.al] = ["ok"];
    const rs = await refusalScene(A, "size");
    ok("W5 a Forge rule (size) · the Forge's own reason with its first letter capitalised: \"" + W_SIZE + "\"", rs.line === W_SIZE && JSON.stringify(rs.buttons) === JSON.stringify([B_LAUNCH, B_LATER]) && rs.wallet.length === 0, rs.line);
    // "Try again later": the sheet closes, nothing sent after, nothing locked, no escrow
    const nextBefore = await esc.nextMatchId();
    const mLater = await A.mark();
    await A.click("[data-deck-later]"); await sleep(1200);
    const outLater = await A.outSince(mLater);
    ok("W6 · \"Try again later\" closes the sheet; nothing is sent, the wallet is asked nothing, no token is locked, no escrow opens",
       (await A.sheetGone()) && outLater.length === 0 && (await A.walletSince(mLater)).length === 0 && cards.locks.size() === lockBefore && (await esc.nextMatchId()) === nextBefore, JSON.stringify(outLater));
    // busy: the hub allows 6 checks a minute per session — W1–W5 were five; a sixth (any answer), then the seventh is "busy"
    await A.setDeck({ devas: aDeck }); script[A.al] = ["not-held"];
    await refusalScene(A, "not-held"); await A.click("[data-deck-later]"); await sleep(300);
    const rb = await refusalScene(A, "busy");
    ok("W7 · busy (more than 6 checks a minute) shows the unchecked words — never a refusal of the cards", rb.line === W_UNCHECKED && (await A.inAll()).some((f) => f.type === "deck-unchecked" && f.code === "busy"), rb.line);
    await A.click("[data-deck-later]"); await sleep(300);

    // ═══ L — "Play the launch deck" ═══
    console.log("\n── L · \"Play the launch deck\" continues with NO deck field ──");
    STEP = "L";
    await A.load();                                              // a fresh session (the busy window is per session)
    script[A.al] = ["not-held"];
    const rl = await refusalScene(A, "not-held");
    const mL = await A.mark();
    await A.click("[data-deck-launch]");
    await A.until(() => myTable(A), 60000, "A's table");
    const outL = await A.outSince(mL), openL = outL.filter((f) => f.type === "open")[0];
    ok("L1 · the ceremony continues: the wallet is asked only AFTER the choice, and the table opens", rl.wallet.length === 0 && (await A.walletSince(mL)).some((w) => w.m === "eth_sendTransaction"));
    ok("L2 · the open carries NO deck field and no deckCheck", !!openL && !("deck" in openL) && !("deckCheck" in openL) && !outL.some((f) => f.type === "deck-check"), JSON.stringify(openL));
    const LJ = await browser("LJ", {}); await LJ.load();
    await seat(LJ, A.addr, "nagas");
    await A.until(async () => (await A.state()).match, 60000, "A in match");
    const rmL = roomOf(A.addr);
    ok("L3 · the match deals A the LAUNCH 22 (devas), wave-1 on (Q4)", rmL && rmL.R.room.state.wave1 === true && sorted(dealt(rmL.R, 0)) === sorted(names("devas", launch("devas"))));

    // ═══ R — the registry names the card ═══
    console.log("\n── R · a refused card is named from the site registry ──");
    STEP = "R";
    REG = ["Garuda", "Garuda of the Registry"];
    const C = await browser("C", { devas: aDeck }); await C.load();
    script[C.al] = ["not-held"];
    const rr = await refusalScene(C, "not-held");
    ok("R1 · with the registry's name changed, the line names the card by the REGISTRY's name (\"Garuda of the Registry\")", rr.line === W_NOT_HELD("Garuda of the Registry"), rr.line);
    await C.click("[data-deck-later]"); await sleep(300);
    REG = null;
    // a frame titled fuller than its card (the registry's own note: Ushas — art "UshasDawnHerald", Saranyu) has no art-stem
    // link, so its registry row is found by name: the line still names it, never by its engine id
    await C.setDeck({ devas: deckWith("devas", ["ushas"]) }); await C.load();
    script[C.al] = ["not-held"];
    const rr2 = await refusalScene(C, "not-held");
    ok("R2 · Ushas (its frame is titled fuller than the card) is named \"Ushas\" from its registry row, never \"ushas\"", rr2.line === W_NOT_HELD("Ushas"), rr2.line);
    await C.click("[data-deck-later]"); await sleep(300);
    await C.setDeck({ devas: aDeck });

    // ═══ P — a passing deck ═══
    console.log("\n── P · a passing deck: open and join carry it, the check precedes the first wallet call, the match deals it ──");
    STEP = "P";
    await C.load(); script[C.al] = ["ok"];
    await openSheet(C, "bronze", "devas");
    const mP = await C.mark(); const ck0 = checks.length;
    await C.click("[data-open-do]");
    await C.until(() => myTable(C), 60000, "C's table");
    const walletP = await C.walletSince(mP), outP = await C.outSince(mP);
    const firstTx = walletP[0];
    const c1 = checks.slice(ck0).filter((c) => c.addr === C.al)[0];
    ok("P1 · the server's check ran BEFORE the first wallet call", !!c1 && !!firstTx && c1.at <= firstTx.t, JSON.stringify({ check: c1 && c1.at, wallet: firstTx }));
    const openP = outP.filter((f) => f.type === "open")[0], okP = (await C.inAll()).filter((f) => f.type === "deck-ok").pop();
    ok("P2 · the open carries the 22 ids and the server's deckCheck", !!openP && JSON.stringify(openP.deck) === JSON.stringify(aDeck) && okP && openP.deckCheck === okP.deckCheck, JSON.stringify(openP && { deck: !!openP.deck, deckCheck: openP.deckCheck }));
    const D = await browser("D", { nagas: nDeck }); await D.load(); script[D.al] = ["ok"];
    const mD = await D.mark();
    await seat(D, C.addr, "nagas");
    await D.until(async () => (await D.state()).match, 60000, "D in match");
    const joinP = (await D.outSince(mD)).filter((f) => f.type === "join")[0], okD = (await D.inAll()).filter((f) => f.type === "deck-ok").pop();
    ok("P3 · the join carries the 22 ids and the server's deckCheck", !!joinP && JSON.stringify(joinP.deck) === JSON.stringify(nDeck) && okD && joinP.deckCheck === okD.deckCheck);
    const rmP = roomOf(C.addr);
    ok("P4 · the match deals each seat its checked deck (Garuda, Dawn Sentinel, Kalpavriksha · Padmavati, Throne of the Second King)",
       rmP && sorted(dealt(rmP.R, 0)) === sorted(names("devas", aDeck)) && sorted(dealt(rmP.R, 1)) === sorted(names("nagas", nDeck)));

    // ═══ O — the opener's open-refused ═══
    console.log("\n── O · the opener's screen after its lock ──");
    STEP = "O";
    const O = await browser("O", { devas: aDeck }); await O.load();
    script[O.al] = ["ok", "not-held"];
    await openSheet(O, "bronze", "devas");
    await O.click("[data-open-do]");
    await O.until(async () => (await O.text()).indexOf(W_OPENER) >= 0, 60000, "the opener's line");
    const eid1 = String((await O.inAll()).filter((f) => f.type === "open-refused").pop().escrowMatchId);
    ok("O1 · the exact words under the ruled 8d title, with \"" + B_OPEN_LAUNCH + "\" · \"" + B_CANCEL + "\"",
       (await O.text()).indexOf("THE TABLE HAS NOT OPENED") >= 0 && JSON.stringify(await O.buttons()) === JSON.stringify([B_OPEN_LAUNCH, B_CANCEL]) && Number((await esc.matches(BigInt(eid1)))[7]) === 1);
    const balBefore = await dycR.balanceOf(O.addr);
    const mC = await O.mark();
    await O.click("[data-deck-cancel]");
    await O.until(async () => Number((await esc.matches(BigInt(eid1)))[7]) !== 1, 60000, "the cancel");
    await sleep(800);
    ok("O2 · \"" + B_CANCEL + "\" runs today's cancel road: the escrow leaves OPEN and the stake is back; no open is sent",
       (await dycR.balanceOf(O.addr)) === balBefore + S && (await O.walletSince(mC)).some((w) => w.m === "eth_sendTransaction") && !(await O.outSince(mC)).some((f) => f.type === "open"));
    script[O.al] = ["ok", "not-held"];
    await openSheet(O, "bronze", "devas");
    await O.click("[data-open-do]");
    await O.until(async () => (await O.inAll()).filter((f) => f.type === "open-refused").length === 2 && (await O.text()).indexOf(W_OPENER) >= 0, 60000, "the opener's line again");
    const eid2 = String((await O.inAll()).filter((f) => f.type === "open-refused").pop().escrowMatchId);
    const mO = await O.mark();
    await O.click("[data-deck-open-launch]");
    const tO = await O.until(() => myTable(O), 30000, "O's table");
    const reOpen = (await O.outSince(mO)).filter((f) => f.type === "open");
    ok("O3 · \"" + B_OPEN_LAUNCH + "\" re-sends open on the SAME escrow id with NO deck — and the table opens on it, with no new wallet call",
       reOpen.length === 1 && reOpen[0].escrowMatchId === eid2 && !("deck" in reOpen[0]) && !("deckCheck" in reOpen[0]) && String(tO.escrowMatchId) === eid2 && (await O.walletSince(mO)).filter((w) => w.m === "eth_sendTransaction").length === 0, JSON.stringify(reOpen));

    // ═══ D — the dropped seat ═══
    console.log("\n── D · deck-dropped: only that player, the bottom half, clear of the mulligan ──");
    STEP = "D";
    const F = await browser("F", {}); await F.load();
    await openSheet(F, "bronze", "devas"); await F.click("[data-open-do]");
    await F.until(() => myTable(F), 60000, "F's table");
    const G = await browser("G", { nagas: nDeck }); await G.load();
    script[G.al] = ["ok", "not-held"];
    await seat(G, F.addr, "nagas");
    await G.until(async () => (await G.state()).match, 60000, "G in match"); await F.until(async () => (await F.state()).match, 60000, "F in match");
    await G.until(async () => (await G.text()).indexOf(W_DROPPED) >= 0, 15000, "the notice");
    await sleep(3500);   // the dealing beat ends; the mulligan screen is up
    const GEO = `(()=>{const n=document.querySelector(".hall-deck-dropped");const f=document.querySelector("#hall-frame-host iframe");if(!n||!f||!f.contentDocument)return null;
      const fr=f.getBoundingClientRect(),d=f.contentDocument,nr=n.getBoundingClientRect();
      const box=(e)=>{if(!e)return null;const r=e.getBoundingClientRect();return {top:r.top+fr.top,bottom:r.bottom+fr.top,left:r.left+fr.left,right:r.right+fr.right-fr.right+fr.left,h:r.height};};
      const N={top:nr.top,bottom:nr.bottom,left:nr.left,right:nr.right};
      const hit=(b)=>!!b&&b.h>0&&!(b.bottom<=N.top||b.top>=N.bottom||b.right<=N.left||b.left>=N.right);
      const t={keep:box(d.getElementById("mullconfirm")),cards:box(d.getElementById("mullhand")),help:box(d.querySelector(".mull-help")),title:box(d.querySelector(".mull-title"))};
      return {vh:innerHeight,N,text:n.textContent,lower:N.top>=innerHeight/2,hits:Object.keys(t).filter(k=>hit(t[k])),have:Object.keys(t).filter(k=>t[k]&&t[k].h>0),mull:!d.getElementById("mulligan").classList.contains("hidden")};})()`;
    const geo = [];
    for (const w of [390, 1280]) { await G.size(w); await sleep(700); geo.push(Object.assign({ w }, await G.ev(GEO))); }
    await G.size(390);
    ok("D1 · the dropped seat's own line, exact: \"" + W_DROPPED + "\"", geo[0] && geo[0].text === W_DROPPED);
    ok("D2 · in the BOTTOM HALF and clear of KEEP DESTINY, the cards, the line under the button and the title — at 390 and at 1280 (the mulligan is up)",
       geo.every((g) => g && g.mull && g.lower && g.hits.length === 0 && ["keep", "cards", "help", "title"].every((k) => g.have.indexOf(k) >= 0)), JSON.stringify(geo.map((g) => g && { w: g.w, top: Math.round(g.N.top), vh: g.vh, hits: g.hits, have: g.have })));
    ok("D3 · the OPPONENT's page never shows it, and its socket never carried a deck-dropped frame",
       !(await F.ev("!!document.querySelector('.hall-deck-dropped')")) && (await F.text()).indexOf(W_DROPPED) < 0 && !(await F.inAll()).some((f) => f.type === "deck-dropped"));
    const rmD = roomOf(G.addr);
    ok("D4 · the dropped seat plays its launch 22 and the match goes on", rmD && sorted(dealt(rmD.R, 1)) === sorted(names("nagas", launch("nagas"))) && !rmD.R.room.over);

    // ═══ F — free tables; no Forge deck ═══
    console.log("\n── F · a free table never asks; no Forge deck = today's road ──");
    STEP = "F";
    const Fr = await browser("Fr", { devas: aDeck }); await Fr.load();
    await openSheet(Fr, "free", "devas");
    const mFr = await Fr.mark();
    await Fr.click("[data-open-do]");
    await Fr.until(() => myTable(Fr), 30000, "the free table");
    const outFr = await Fr.outSince(mFr);
    ok("F1 · a FREE table, with a Forge deck stored: no deck-check, the open carries no deck", !outFr.some((f) => f.type === "deck-check") && outFr.some((f) => f.type === "open" && !("deck" in f)), JSON.stringify(outFr));
    const N0 = await browser("N0", {}); await N0.load();
    await openSheet(N0, "bronze", "devas");
    const mN = await N0.mark(); const ckN = checks.length;
    await N0.click("[data-open-do]");
    await N0.until(() => myTable(N0), 60000, "N0's table");
    const outN = await N0.outSince(mN);
    ok("F2 · NO Forge deck, a staked table: no deck-check, no card read, the open carries no deck — today's road exactly",
       !outN.some((f) => f.type === "deck-check") && checks.length === ckN && outN.some((f) => f.type === "open" && !("deck" in f) && !("deckCheck" in f)));

    // ═══ M — planted bugs ═══
    console.log("\n── M · planted bugs, each must be caught ──");
    STEP = "M";
    // M1 — deck-check sent after openMatch: the refused scene must then show wallet calls
    MUT = ["    return deckGate(ctx.faction).then(function (d) {\n      if (d === DECK_STOP) return null;\n      ctx.deck = d ? d.deck : null; ctx.deckCheck = d ? d.deckCheck : null;\n      return ceremonyOpenRun(ctx);",
           "    return ceremonyOpenRun(Object.assign({}, ctx)).then(function () { return deckGate(ctx.faction); }).then(function (d) {\n      if (d === DECK_STOP) return null;\n      return null;"];
    const M1 = await browser("M1", { devas: aDeck }); await M1.load(); MUT = null;
    script[M1.al] = ["not-held"];
    await openSheet(M1, "bronze", "devas");
    const m1 = await M1.mark();
    await M1.click("[data-open-do]");
    const dc1 = await M1.until(async () => (await M1.outSince(m1)).filter((f) => f.type === "deck-check")[0], 60000, "the planted deck-check");
    const w1 = (await M1.walletSince(m1)).filter((w) => w.t <= dc1.__t);
    ok("M1 · PLANTED: deck-check sent after openMatch → wallet transactions come BEFORE the check → CAUGHT (W1/P1 would fail)", w1.some((w) => w.m === "eth_sendTransaction"), JSON.stringify(w1.map((w) => w.m)));
    // M2 — a deck field after "Play the launch deck"
    MUT = ["    if (launch) { renderSheet(); f.resolve(null); }", "    if (launch) { renderSheet(); f.resolve({ deck: forgeDeck(\"devas\"), deckCheck: \"planted\" }); }"];
    const M2 = await browser("M2", { devas: aDeck }); await M2.load(); MUT = null;
    script[M2.al] = ["not-held", "ok"];
    await refusalScene(M2, "not-held");
    const m2 = await M2.mark();
    await M2.click("[data-deck-launch]");
    await M2.until(async () => (await M2.outSince(m2)).some((f) => f.type === "open") || (await M2.inAll()).some((f) => f.type === "open-refused"), 60000, "the planted open");
    const o2 = (await M2.outSince(m2)).filter((f) => f.type === "open")[0];
    ok("M2 · PLANTED: the deck field still sent after \"Play the launch deck\" → CAUGHT (L2's \"no deck field\" would fail)", !!o2 && ("deck" in o2), JSON.stringify(o2));
    // M3 — the notice shown to the opponent
    MUT = ['    if (!dd || !v || String(dd.matchId) !== String(v.matchId) || v.phase !== "mulligan") return "";', '    if (!v || v.phase !== "mulligan") return "";'];
    const F3 = await browser("F3", {}); await F3.load(); MUT = null;   // the OPENER (the opponent of the dropped seat) runs the planted Hall
    await openSheet(F3, "bronze", "devas"); await F3.click("[data-open-do]");
    await F3.until(() => myTable(F3), 60000, "F3's table");
    const G3 = await browser("G3", { nagas: nDeck }); await G3.load();
    script[G3.al] = ["ok", "not-held"];
    await seat(G3, F3.addr, "nagas");
    await F3.until(async () => (await F3.state()).match, 60000, "F3 in match");
    await sleep(3000);
    ok("M3 · PLANTED: the notice drawn without its own frame → the OPPONENT's page shows it → CAUGHT (D3 would fail)", (await F3.text()).indexOf(W_DROPPED) >= 0);

    const errs = open.map((b) => b.errs.length ? b.label + ": " + b.errs.join(" | ") : null).filter(Boolean);
    ok("X1 · no page error in any browser", errs.length === 0, errs.join(" ; "));
  } catch (e) {
    const rooms = []; for (const [mid, R] of hub.rooms) rooms.push(mid + ": " + R.seats.map((x) => x.address.slice(0, 8)).join(" vs "));
    console.log("  rooms at the failure: " + rooms.join(" · ") + " · browsers: " + open.map((b) => b.label + "=" + b.addr.slice(0, 8)).join(" "));
    throw e;
  } finally {
    open.forEach((b) => b.close());
    try { site.close(); msrv.close(); } catch (e) {}
  }
  clearTimeout(WATCHDOG);
  console.log("\n" + (fail === 0 ? "ALL " + pass + " CHECKS PASS ✓" : fail + " FAILURES / " + pass + " passed ✖"));
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error("hallcards crashed:", e && e.stack || e); process.exit(1); });
