"use strict";
// COMMUNITY-1 stage 1b — THE LEADERBOARD, in real browsers. The shipped mp/leaderboard.html and mp/hall.html served from
// disk; the REAL match server from the web3 checkout (its board, its name book, its HTTP routes and its hub) on 127.0.0.1
// with test records; headless Chrome at 390 and 1280. Nothing leaves 127.0.0.1.
//   L · the rows are GET /board's rows exactly (rank, name, short address, faction emblem, wins); the Free/Staked switch;
//       the faction filter; the top three in gold
//   Y · your row: the wallet is only READ (eth_accounts — zero eth_requestAccounts and zero signing calls); pinned at the
//       TOP and also in its place in the list; "Find my rank" scrolls to it
//   S · each state's exact words: no wallet · an empty week (one line only) · no counted match (with a filter, the
//       faction named) · the server unreachable
//   N · nothing that is not live: no Season, no Quests/Giveaways, no bottom tab bar, never a sample row
//   H · the Hall sends {type:"name"} once per session per address after sign-in, reading dyw::dy_profile; never before
//       sign-in; never on a road that never signs in
//   O · no horizontal overflow at 390; no page errors
//   M · planted bugs, each caught: the page asks for accounts · the name sent twice in a session · sample rows when the
//       server cannot be reached
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http");
const { spawn } = require("child_process");
const { ethers } = require("ethers");
const H = require("../lib.js");
const WS = require(path.join(H.SITE, "tests", "node_modules", "ws"));
const MS = H.MS, OUT = H.OUT, RPC = H.RPC, DEC = 10n ** 18n;
const CHROME = process.env.DY_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ACC = { owner: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" };
function art(n) { const j = JSON.parse(fs.readFileSync(path.join(OUT, n + ".sol", n + ".json"), "utf8")); return { abi: j.abi, bytecode: j.bytecode.object }; }
let pass = 0, fail = 0;
const ok = (n, c, d) => { c ? (pass++, console.log("  ✓ " + n)) : (fail++, console.log("  ✖ " + n + (d ? "\n      " + String(d).slice(0, 300) : ""))); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let STEP = "boot";
const WATCHDOG = setTimeout(() => { console.log("  ✖ WATCHDOG: stalled at [" + STEP + "]"); process.exit(2); }, Number(process.env.DY_WD_MS || 600000));

// the owner's words (LOBBY_DESIGN amendment 2026-12-07) — quoted here so a drift shows in THIS suite too
const W_NO_WALLET = "Connect your wallet in the Hall to see your rank.";
const W_NO_MATCH = "You have no counted match this week.";
const W_NO_MATCH_F = (f) => "You have no counted " + f + " match this week.";
const W_EMPTY = "No matches yet this week.";
const W_DEAD = "The leaderboard can't be reached just now.";
const W_FIND = "Find my rank";

// ── the test records: 12 players, a round robin on 7 Dec (IST) — player i beats every j > i, so wins = 11 - i ──
const addr = (i) => "0x" + (0xa11ce0 + i).toString(16) + "c0ffee".repeat(5) + "00" + String(i).padStart(2, "0");
const NAMES = ["Arjun", "Meera", "Vikram", "Ananya", "Rohan", "Kavya", "Dev", "Sangbaran", "Isha", "Kabir", "Tara", "Nikhil"];
const FAC = ["devas", "asuras", "vanaras", "nagas", "nagas", "devas", "asuras", "vanaras", "asuras", "devas", "vanaras", "nagas"];
const WORD = { devas: "Devas", asuras: "Asuras", vanaras: "Vanaras", nagas: "Nagas" };
const P = NAMES.map((n, i) => ({ address: addr(i), name: n, faction: FAC[i] }));
const ME = P[7].address;                                     // rank 8 on the Free Hall, a Vanaras player
const STRANGER = "0x5eed" + "00".repeat(18);                 // a wallet with no counted match
// records stamped an hour ago — or, early on a Monday, a minute after the IST week began — so they fall in the CURRENT week
const WEEK0 = (function () { const IST = 19800000, DAY = 86400000, now = Date.now(), d = new Date(now + IST);
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)) - IST;
  return Math.max(now - 3600000, monday + 60000) + 3600000; })();
function rec(i, j, n, staked) {
  return { reason: "complete", seats: [P[i].address, P[j].address], factions: [P[i].faction, P[j].faction], winner: 0, turns: [9, 8],
    ts: new Date(WEEK0 - 3600000 + n * 1000).toISOString(), escrowMatchId: staked ? String(1000 + n) : undefined };
}
function records() {
  const out = []; let n = 0;
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) out.push(rec(i, j, n++));
  out.push(rec(2, 7, n++, true), rec(2, 5, n++, true), rec(7, 5, n++, true));   // the Staked Hall: 3 rows
  return out;
}
const shortAddr = (a) => a.slice(0, 6) + "…" + a.slice(-4);

async function main() {
  if (!fs.existsSync(CHROME)) throw new Error("MISSING Google Chrome at " + CHROME + " (set DY_CHROME) — NOTHING WAS PROVEN");
  if (!fs.existsSync(path.join(MS, "src", "board.js")) || !fs.existsSync(path.join(MS, "src", "names.js")))
    throw new Error("the web3 checkout has no src/board.js / src/names.js (COMMUNITY-1 stage 1a, web3 65cb1b3 or later) — NOTHING WAS PROVEN");
  const { makeServer } = require(path.join(MS, "src/server")); const { makeHub } = require(path.join(MS, "src/wshub"));
  const { makeLobby } = require(path.join(MS, "src/lobby")); const { loadGuardedEngine } = require(path.join(MS, "src/engineguard"));
  const { createRoom } = require(path.join(MS, "src/match")); const { makeMatchStore } = require(path.join(MS, "src/matchstore"));
  const { makeEscrowReader } = require(path.join(MS, "src/escrow")); const { makeRefereeSigner } = require(path.join(MS, "src/signer"));
  const { makeBoard } = require(path.join(MS, "src/board")); const { makeNames } = require(path.join(MS, "src/names"));
  const rng = require(path.join(MS, "src/rng"));
  const E = loadGuardedEngine().engine;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dy-leaderboard-"));

  // ── the board servers: FULL (the records above) and EMPTY; an UNREACHABLE port (a server opened, then closed) ──
  async function boardServer(recs, tag) {
    const f = path.join(dir, tag + ".jsonl");
    fs.writeFileSync(f, recs.map((r) => JSON.stringify(r)).join("\n") + (recs.length ? "\n" : ""));
    const names = makeNames({ file: path.join(dir, tag + "-names.json") });
    P.forEach((p) => names.set(p.address, p.name));
    const board = makeBoard({ file: f, names });
    const srv = makeServer({ PORT: 0, ALLOW_ORIGIN: "*" }, { board });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const base = "http://127.0.0.1:" + srv.address().port;
    return { srv, board, ws: "ws://127.0.0.1:" + srv.address().port, get: async (q) => (await fetch(base + q)).json() };
  }
  STEP = "board servers";
  const FULL = await boardServer(records(), "full"), EMPTY = await boardServer([], "empty");
  const dead = http.createServer(); await new Promise((r) => dead.listen(0, "127.0.0.1", r));
  const DEAD_WS = "ws://127.0.0.1:" + dead.address().port; await new Promise((r) => dead.close(r));
  ok("B0 · the full board counted every test record (" + FULL.board.stats().counted + " of " + records().length + ")", FULL.board.stats().counted === records().length);

  // ── the hub (for the Hall's name): the REAL hub with a name book whose set() is recorded ──
  STEP = "hub";
  const provider = new ethers.JsonRpcProvider(RPC);
  const chainId = Number((await provider.getNetwork()).chainId);
  const owner = new ethers.NonceManager(new ethers.Wallet(ACC.owner, provider));
  const referee = ethers.Wallet.createRandom();
  const dyc = await (new ethers.ContractFactory(art("MockDYC").abi, art("MockDYC").bytecode, owner)).deploy(); await dyc.waitForDeployment();
  const escC = await (new ethers.ContractFactory(art("StakeEscrow").abi, art("StakeEscrow").bytecode, owner)).deploy(await dyc.getAddress(), ethers.Wallet.createRandom().address, referee.address, 10n * DEC, 10000n * DEC, 24n * 3600n, await owner.getAddress());
  await escC.waitForDeployment();
  const escAddr = await escC.getAddress(), dycAddr = await dyc.getAddress();
  const realNames = makeNames({ file: path.join(dir, "hub-names.json") });
  const nameCalls = [];
  const names = { get: realNames.get, all: realNames.all, set: function (a, n) { nameCalls.push({ a: String(a).toLowerCase(), n: n, t: Date.now() }); return realNames.set(a, n); } };
  const cfg = { PORT: 0, ALLOW_ORIGIN: "*", DEV_ADDRESS_MODE: false, NONCE_TTL_MS: 300000, TIERS: [0, 10, 50, 200, 1000], TIER_STAKES: { 10: 10n * DEC, 50: 50n * DEC, 200: 200n * DEC, 1000: 1000n * DEC },
    STAKE_MIN: 10n * DEC, STAKE_MAX: 10000n * DEC, MATCH_RPC_URL: RPC, STAKE_ESCROW_ADDRESS: escAddr, DYC_ADDRESS: dycAddr, STAKING_ENABLED: true,
    THINK_MS: 600000, THINK_WARN_MS: 590000, ABSENCE_MS: 600000, KEEPALIVE_MS: 25000 };
  const hsrv = makeServer(cfg);
  makeHub(hsrv, cfg, makeLobby(cfg.TIERS), () => {}, { E, rng, createRoom, access: require(path.join(MS, "test/accessstub")).HOLDER_STUB, store: makeMatchStore({ file: path.join(dir, "m.jsonl") }),
    escrow: makeEscrowReader({ rpcUrl: RPC, escrowAddress: escAddr }), signer: makeRefereeSigner({ privateKey: referee.privateKey, escrowAddress: escAddr, chainId }), names });
  await new Promise((r) => hsrv.listen(0, "127.0.0.1", r));
  const HUB_WS = "ws://127.0.0.1:" + hsrv.address().port;

  // ── the site, from disk. MUT: a planted bug — [file, from, to] (one exact replacement) ──
  let MUT = null;
  const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".json": "application/json" };
  const site = http.createServer((req, rsp) => {
    const u = decodeURIComponent(new URL(req.url, "http://x").pathname); const f = path.join(H.SITE, u);
    if (!f.startsWith(H.SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
    let b = fs.readFileSync(f);
    if (u === "/config.js") b = Buffer.from(b.toString("utf8") + "\n;window.DY_CONFIG.chain.id=" + chainId + ";window.DY_CONFIG.chain.idHex='0x" + chainId.toString(16) + "';\n");
    if (MUT && u === MUT[0]) { const s = b.toString("utf8"); if (s.split(MUT[1]).length !== 2) { rsp.writeHead(500); return rsp.end("planted bug anchor not unique"); } b = Buffer.from(s.replace(MUT[1], MUT[2])); }
    rsp.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); rsp.end(b);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const ORIGIN = "http://127.0.0.1:" + site.address().port;
  const LB = ORIGIN + "/mp/leaderboard.html", HALL = ORIGIN + "/mp/hall.html";
  const ETHERS = fs.readFileSync(path.join(H.SITE, "tests", "node_modules", "ethers", "dist", "ethers.umd.min.js"));
  const rpcPort = new URL(RPC).port;

  // ── one headless Chrome; each scene installs its own wallet stand-in + storage before the page's scripts run ──
  STEP = "chrome";
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), "dy-lb-chrome-"));
  const ch = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", "--remote-debugging-port=0", "--user-data-dir=" + prof, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let port = null, errBuf = ""; ch.stderr.on("data", (d) => { errBuf += String(d); const m = errBuf.match(/ws:\/\/127\.0\.0\.1:(\d+)\//); if (m) port = Number(m[1]); });
  for (let i = 0; i < 75 && !port; i++) await sleep(200);
  if (!port) throw new Error("Chrome did not start");
  const pg = (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).find((t) => t.type === "page");
  const ws = new WS(pg.webSocketDebuggerUrl); await new Promise((r) => ws.on("open", r));
  let id = 0; const pend = {}; const errs = []; let signer = null, holdSign = false; const heldSigns = [];
  const send = (m, p) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method: m, params: p || {} })); });
  function doSign(p) { signer.signMessage(ethers.getBytes(p.hex)).then((sig) => send("Runtime.evaluate", { expression: "window.__dySigned(" + JSON.stringify(p.id) + "," + JSON.stringify(sig) + ")" })); }
  ws.on("message", (raw) => {
    const j = JSON.parse(raw); if (j.id && pend[j.id]) { pend[j.id](j.result || j); delete pend[j.id]; return; }
    if (j.method === "Runtime.exceptionThrown") errs.push(String((j.params.exceptionDetails.exception && j.params.exceptionDetails.exception.description) || j.params.exceptionDetails.text).slice(0, 160));
    if (j.method === "Runtime.bindingCalled" && j.params.name === "dySign") { const p = JSON.parse(j.params.payload); if (holdSign) heldSigns.push(p); else doSign(p); return; }
    if (j.method !== "Fetch.requestPaused") return;
    const q = j.params.request, rid = j.params.requestId, u = new URL(q.url);
    if (u.hostname === "127.0.0.1") return send("Fetch.continueRequest", { requestId: rid });
    if (/ethers@6\.\d+\.\d+\/dist\/ethers\.umd\.min\.js/.test(q.url)) return send("Fetch.fulfillRequest", { requestId: rid, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "text/javascript" }], body: ETHERS.toString("base64") });
    return send("Fetch.failRequest", { requestId: rid, errorReason: "BlockedByClient" });
  });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }); await send("Page.enable"); await send("Runtime.enable");
  await send("Runtime.addBinding", { name: "dySign" });
  const ev = async (e) => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); return r.result ? r.result.value : undefined; };
  const size = (w) => send("Emulation.setDeviceMetricsOverride", { width: w, height: w < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: w < 600 });
  let scriptId = null;
  // wallet: null (no provider) | an address. clear: wipe both storages first (a new session). profileName: dyw::dy_profile.name
  async function scene(server, wallet, o) {
    o = o || {};
    if (scriptId) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
    const src = `(()=>{try{if(${!!o.clear})(localStorage.clear(),sessionStorage.clear());
        localStorage.setItem("dyhall::matchServerUrl",${JSON.stringify(server)});localStorage.setItem("dy_site_entered","1");
        ${o.hall ? `localStorage.setItem("dyhall::stakeEscrowAddress",${JSON.stringify(escAddr)});localStorage.setItem("dyhall::dycAddress",${JSON.stringify(dycAddr)});
        localStorage.setItem("dyhall::readRpcUrl","http://127.0.0.1:${rpcPort}");localStorage.setItem("dy::readRpcUrl","http://127.0.0.1:${rpcPort}");localStorage.setItem("dyhall::devAccess","1");` : ""}
        ${o.profileName !== undefined ? `localStorage.setItem("dyw::dy_profile",${JSON.stringify(JSON.stringify({ name: o.profileName, matches: 3, wins: 2 }))});` : ""}}catch(e){}
      window.__wallet=[];window.__wsOut=[];
      const RealWS=window.WebSocket;
      window.WebSocket=function(u,p){const s=p?new RealWS(u,p):new RealWS(u);const send=s.send.bind(s);
        s.send=function(d){try{window.__wsOut.push(JSON.parse(d));}catch(e){}return send(d);};return s;};
      window.WebSocket.prototype=RealWS.prototype;window.WebSocket.OPEN=1;window.WebSocket.CLOSED=3;window.WebSocket.CONNECTING=0;window.WebSocket.CLOSING=2;
      ${wallet ? `const A=${JSON.stringify(wallet)};const RPC="http://127.0.0.1:${rpcPort}";let n=0;const W={};
      window.__dySigned=(i,s)=>{if(W[i]){W[i](s);delete W[i];}};
      const call=async(method,params)=>{const r=await fetch(RPC,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params:params||[]})});const j=await r.json();if(j.error)throw j.error;return j.result;};
      window.ethereum={isMetaMask:true,selectedAddress:A.toLowerCase(),on:()=>{},removeListener:()=>{},
        request:async({method,params})=>{window.__wallet.push(method);
          if(method==="eth_accounts"||method==="eth_requestAccounts")return[A];
          if(method==="eth_chainId")return "0x${chainId.toString(16)}";
          if(method==="personal_sign")return new Promise((res)=>{const i=String(++n);W[i]=res;window.dySign(JSON.stringify({id:i,hex:params[0]}));});
          if(method==="eth_sendTransaction")throw new Error("no transactions in this suite");
          return call(method,params);}};` : ""}})();`;
    scriptId = (await send("Page.addScriptToEvaluateOnNewDocument", { source: src })).identifier;
  }
  const until = async (fn, ms, what) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(150); } throw new Error("timed out waiting for " + what); };
  const lbState = () => ev("window.DYLeaderboard?JSON.parse(JSON.stringify(window.DYLeaderboard._state())):null");
  async function openLb(w) {
    await size(w); await send("Page.navigate", { url: LB + "?r=" + Date.now() });
    await until(async () => { const s = await lbState(); return s && s.boardState !== "loading" && s.walletKnown && (!s.me || s.mineState !== "loading"); }, 20000, "the leaderboard settled");
    await sleep(300);
  }
  const rowsOf = (sel) => ev(`Array.from(document.querySelectorAll(${JSON.stringify(sel)})).map(r=>({rank:Number(r.querySelector('.lb-rank').textContent),
    name:r.querySelector('.lb-name').firstChild.textContent.trim(),addr:r.querySelector('.lb-addr').textContent,
    sigil:((r.querySelector('.lb-fac img')||{}).getAttribute?r.querySelector('.lb-fac img').getAttribute('src'):null),
    word:(r.querySelector('.lb-fac-word')||{}).textContent||null,wordShown:!!r.querySelector('.lb-fac-word')&&getComputedStyle(r.querySelector('.lb-fac-word')).display!=='none',
    wins:Number(r.querySelector('.lb-wins').textContent),top:r.classList.contains('lb-top'),me:r.classList.contains('lb-row-me'),
    rankColor:getComputedStyle(r.querySelector('.lb-rank')).color}))`);
  function sameRows(dom, api) {
    if (dom.length !== api.length) return "count " + dom.length + " vs " + api.length;
    for (let i = 0; i < api.length; i++) {
      const a = api[i], d = dom[i];
      if (d.rank !== a.rank || d.name !== a.name || d.addr !== shortAddr(a.address) || d.wins !== a.wins || d.sigil !== "../assets/hall/sigil_" + a.faction + ".jpg" || d.word !== WORD[a.faction])
        return "row " + i + ": " + JSON.stringify(d) + " vs " + JSON.stringify(a);
    }
    return null;
  }
  const meText = () => ev("document.getElementById('lb-me').textContent.replace(/\\s+/g,' ').trim()");
  const boardText = () => ev("document.getElementById('lb-board').textContent.replace(/\\s+/g,' ').trim()");
  const lines = () => ev("Array.from(document.querySelectorAll('.lb-line')).map(e=>e.textContent)");
  const overflow = () => ev("document.documentElement.scrollWidth - document.documentElement.clientWidth");
  const click = (sel) => ev("(()=>{const e=document.querySelector(" + JSON.stringify(sel) + ");if(!e)return false;e.click();return true;})()");
  const askedAccounts = () => ev("window.__wallet.filter(m=>m==='eth_requestAccounts'||/sign/i.test(m)||m==='eth_sendTransaction'||/^wallet_/.test(m))");
  const GOLD = "rgb(232, 200, 116)";
  const overflows = [];

  // ═══ L / Y — the full board, at 390 and 1280 ═══
  for (const w of [390, 1280]) {
    console.log("\n── L · the rows are GET /board's rows (" + w + ") ──");
    STEP = "full board " + w;
    await scene(FULL.ws, ME, { clear: true }); await openLb(w);
    const api = await FULL.get("/board?kind=free&limit=100");
    const list = await rowsOf("#lb-board .lb-row");
    ok("L1 · " + w + " · 12 rows, each rank · name · short address · emblem · faction word · wins exactly as GET /board", api.rows.length === 12 && !sameRows(list, api.rows), sameRows(list, api.rows));
    ok("L2 · " + w + " · the top three — and only they — are gold (ranks 1–3 drawn " + GOLD + ")",
       list.every((r) => r.top === (r.rank <= 3)) && list.filter((r) => r.top).every((r) => r.rankColor === GOLD) && list.filter((r) => !r.top).every((r) => r.rankColor !== GOLD),
       JSON.stringify(list.map((r) => [r.rank, r.top, r.rankColor])));
    ok("L3 · " + w + " · the faction's word shows " + (w < 600 ? "NOT on the phone (emblem only)" : "on desktop"), list.every((r) => r.wordShown === (w >= 600)));
    ok("L4 · " + w + " · the week line is the server's IST week, Monday to Sunday", (await ev("document.getElementById('lb-week').textContent")) === weekLine(api.week), await ev("document.getElementById('lb-week').textContent"));

    console.log("\n── Y · your row (" + w + ") ──");
    const me = await FULL.get("/board/me?kind=free&address=" + ME);
    const pinned = await rowsOf("#lb-me .lb-row");
    ok("Y1 · " + w + " · pinned at the TOP (above the list) as GET /board/me's row — rank 8, \"Sangbaran · You\"",
       pinned.length === 1 && !sameRows(pinned, [me.row]) && me.rank === 8 && (await ev("!!(document.getElementById('lb-me').compareDocumentPosition(document.getElementById('lb-board')) & 4)")) &&
       (await ev("document.querySelector('#lb-me .lb-name').textContent")) === "Sangbaran · You", JSON.stringify(pinned));
    ok("Y2 · " + w + " · and ALSO in its place in the list (the 8th row, marked as yours)", list[7] && list[7].me && list.filter((r) => r.me).length === 1);
    ok("Y3 · " + w + " · \"" + W_FIND + "\" is shown", (await ev("(document.getElementById('lb-find')||{}).textContent")) === W_FIND);
    await ev("window.scrollTo(0,0)");
    await click("#lb-find"); await sleep(1200);
    const vis = await ev("(()=>{const r=document.querySelector('#lb-board .lb-row-me').getBoundingClientRect();return {top:r.top,bottom:r.bottom,h:innerHeight,y:scrollY};})()");
    ok("Y4 · " + w + " · \"Find my rank\" scrolls your row in the list into view", vis.y > 0 && vis.top >= 0 && vis.bottom <= vis.h, JSON.stringify(vis));
    const asked = await askedAccounts(), all = await ev("window.__wallet");
    ok("Y5 · " + w + " · the wallet is only READ: eth_accounts asked, ZERO eth_requestAccounts / signing / sending calls", all.indexOf("eth_accounts") >= 0 && asked.length === 0, JSON.stringify(all));
    overflows.push(["full " + w, await overflow()]);

    console.log("\n── L · the switch and the filter (" + w + ") ──");
    await click('[data-kind="staked"]'); await until(async () => { const s = await lbState(); return s.kind === "staked" && s.boardState === "ok" && s.mineState !== "loading"; }, 10000, "the Staked Hall");
    await sleep(200);
    const sApi = await FULL.get("/board?kind=staked&limit=100"), sList = await rowsOf("#lb-board .lb-row");
    ok("L5 · " + w + " · Staked Hall: its 3 rows exactly as GET /board?kind=staked, the switch marked", sApi.rows.length === 3 && !sameRows(sList, sApi.rows) &&
       (await ev("document.querySelector('[data-kind=staked]').getAttribute('aria-selected')")) === "true", sameRows(sList, sApi.rows));
    await click('[data-kind="free"]'); await until(async () => { const s = await lbState(); return s.kind === "free" && s.boardState === "ok"; }, 10000, "the Free Hall again");
    await click('[data-faction="devas"]'); await until(async () => { const s = await lbState(); return s.faction === "devas" && s.boardState === "ok" && s.mineState !== "loading"; }, 10000, "the Devas filter");
    await sleep(200);
    const dApi = await FULL.get("/board?kind=free&faction=devas&limit=100"), dList = await rowsOf("#lb-board .lb-row");
    ok("L6 · " + w + " · the Devas filter: its rows exactly as GET /board?faction=devas (3), the chip on", dApi.rows.length === 3 && !sameRows(dList, dApi.rows) &&
       (await ev("document.querySelector('[data-faction=devas]').classList.contains('on')")), sameRows(dList, dApi.rows));
    ok("S3 · " + w + " · with the Devas filter and no counted Devas match: \"" + W_NO_MATCH_F("Devas") + "\"", (await meText()) === W_NO_MATCH_F("Devas"), await meText());
    overflows.push(["devas " + w, await overflow()]);
  }
  ok("O0 · the filter chips read \"All\" and the four factions", JSON.stringify(await ev("Array.from(document.querySelectorAll('.lb-chip')).map(c=>c.getAttribute('aria-label')||c.textContent)")) === JSON.stringify(["All", "Devas", "Asuras", "Vanaras", "Nagas"]));

  // ═══ S — the states, at 390 (and 1280 for the words) ═══
  console.log("\n── S · each state's exact words ──");
  for (const w of [390, 1280]) {
    STEP = "states " + w;
    await scene(FULL.ws, null, { clear: true }); await openLb(w);
    ok("S1 · " + w + " · no wallet: \"" + W_NO_WALLET + "\" and the rows still shown", (await meText()) === W_NO_WALLET && (await rowsOf("#lb-board .lb-row")).length === 12, await meText());
    overflows.push(["no wallet " + w, await overflow()]);
    await scene(FULL.ws, STRANGER, { clear: true }); await openLb(w);
    ok("S2 · " + w + " · a wallet with no counted match, no filter: \"" + W_NO_MATCH + "\"", (await meText()) === W_NO_MATCH, await meText());
    await scene(EMPTY.ws, ME, { clear: true }); await openLb(w);
    const eLines = await lines();
    ok("S4 · " + w + " · an empty week: ONLY \"" + W_EMPTY + "\" — one line, no line about your row, zero rows",
       eLines.length === 1 && eLines[0] === W_EMPTY && (await meText()) === "" && (await rowsOf(".lb-row")).length === 0, JSON.stringify(eLines));
    overflows.push(["empty " + w, await overflow()]);
    await scene(DEAD_WS, ME, { clear: true }); await openLb(w);
    const dLines = await lines();
    ok("S5 · " + w + " · the server unreachable: ONLY \"" + W_DEAD + "\" — zero rows, no line about your row", dLines.length === 1 && dLines[0] === W_DEAD && (await rowsOf(".lb-row")).length === 0 && (await meText()) === "", JSON.stringify(dLines));
    overflows.push(["dead " + w, await overflow()]);
  }

  // ═══ N — nothing that is not live ═══
  console.log("\n── N · nothing that is not live ──");
  await scene(FULL.ws, ME, { clear: true }); await openLb(390);
  const body = await ev("document.body.innerText");
  ok("N1 · no Season, no Quests, no Giveaways anywhere on the page", !/season|quest|giveaway/i.test(body) && !/season|quest|giveaway/i.test(fs.readFileSync(path.join(H.SITE, "mp/leaderboard.html"), "utf8")));
  const fixed = await ev("Array.from(document.querySelectorAll('body *')).filter(e=>{const s=getComputedStyle(e);return s.position==='fixed'||s.position==='sticky';}).map(e=>e.tagName+'.'+e.className)");
  ok("N2 · no bottom tab bar (no fixed or sticky element at all)", fixed.length === 0, JSON.stringify(fixed));
  const src = fs.readFileSync(path.join(H.SITE, "mp/leaderboard.js"), "utf8");
  ok("N3 · no sample rows anywhere: every name and address on the page comes from the server (none of the test names is in the page's files)",
     NAMES.every((n) => !new RegExp("\\b" + n + "\\b").test(src) && !new RegExp("\\b" + n + "\\b").test(fs.readFileSync(path.join(H.SITE, "mp/leaderboard.html"), "utf8"))) && !/0x[0-9a-fA-F]{6,}/.test(src));

  // ═══ O — overflow and errors ═══
  console.log("\n── O · the phone width and the console ──");
  const over = overflows.filter((o) => o[1] > 0);
  ok("O1 · no horizontal overflow in any scene (" + overflows.length + " scenes, 390 and 1280)", over.length === 0, JSON.stringify(over));
  ok("O2 · no page error on the leaderboard", errs.length === 0, errs.join(" | "));

  // ═══ H — the Hall's name ═══
  console.log("\n── H · the Hall sends the name once per session per address, after sign-in ──");
  STEP = "hall name";
  const hallSigned = () => ev("!!(window.DYHall&&window.DYHall._state&&window.DYHall._state().signedInAs)");
  const nameFrames = () => ev("window.__wsOut.filter(m=>m.type==='name')");
  const hallFresh = async (wallet, o) => { await scene(HUB_WS, wallet ? wallet.address : null, Object.assign({ hall: true }, o)); await size(390); await send("Page.navigate", { url: HALL + "?r=" + Date.now() }); };
  // H1/H2 — sign-in held: no name before; released: exactly one, the profile's name, for the recovered address
  const w1 = ethers.Wallet.createRandom(); signer = w1; holdSign = true;
  await hallFresh(w1, { clear: true, profileName: "Sangbaran" });
  await until(async () => heldSigns.length > 0, 20000, "the Hall's sign-in request");
  await sleep(1200);
  ok("H1 · before sign-in (the signature still pending): no {type:\"name\"} frame sent, nothing reached the name book", (await nameFrames()).length === 0 && nameCalls.length === 0);
  holdSign = false; heldSigns.splice(0).forEach(doSign);
  await until(hallSigned, 20000, "the Hall signed in"); await until(async () => nameCalls.length > 0, 8000, "the name at the server").catch(() => {});
  await sleep(800);
  const f1 = await nameFrames();
  ok("H2 · after sign-in: exactly ONE {type:\"name\", name:\"Sangbaran\"} (from dyw::dy_profile), set for the signed-in address",
     f1.length === 1 && f1[0].name === "Sangbaran" && nameCalls.length === 1 && nameCalls[0].a === w1.address.toLowerCase() && realNames.get(w1.address) === "Sangbaran", JSON.stringify({ f1, nameCalls }));
  // H3 — the same session (a reload keeps sessionStorage): not sent again
  async function reloadSame() { await hallFresh(w1, { clear: false, profileName: "Sangbaran" }); await until(hallSigned, 20000, "the Hall signed in again"); await sleep(1500); }
  await reloadSame();
  const h3 = { frames: (await nameFrames()).length, calls: nameCalls.length };
  ok("H3 · the same session (the page reloaded and signed in again): NOT sent again", h3.frames === 0 && h3.calls === 1, JSON.stringify(h3));
  // H4 — another address in the same session: sent once, for that address
  const w2 = ethers.Wallet.createRandom(); signer = w2;
  await hallFresh(w2, { clear: false, profileName: "Sangbaran" }); await until(hallSigned, 20000, "the Hall signed in as the second address"); await sleep(1500);
  ok("H4 · another address in the same session: sent once, for that address", (await nameFrames()).length === 1 && nameCalls.length === 2 && nameCalls[1].a === w2.address.toLowerCase(), JSON.stringify(nameCalls));
  // H5 — a road that never signs in (no wallet: the free road): nothing sent
  await hallFresh(null, { clear: true, profileName: "Sangbaran" }); await sleep(4500);
  ok("H5 · a road that never signs in (no wallet — free play): no {type:\"name\"} frame, nothing at the server", (await nameFrames()).length === 0 && nameCalls.length === 2 && !(await hallSigned()));
  // H6 — no name in the profile: nothing sent
  const w3 = ethers.Wallet.createRandom(); signer = w3;
  await hallFresh(w3, { clear: true, profileName: "" }); await until(hallSigned, 20000, "the Hall signed in (no profile name)"); await sleep(1500);
  ok("H6 · an empty profile name: nothing sent", (await nameFrames()).length === 0 && nameCalls.length === 2);

  // ═══ M — planted bugs, each caught ═══
  console.log("\n── M · planted bugs, each must be caught ──");
  STEP = "planted bugs";
  // M1 — the page asks the wallet for accounts
  MUT = ["/mp/leaderboard.js", "  load();\n", "  try { window.ethereum && window.ethereum.request({ method: \"eth_requestAccounts\" }); } catch (e) {}\n  load();\n"];
  await scene(FULL.ws, ME, { clear: true }); await openLb(390);
  ok("M1 · PLANTED: the page asks for eth_requestAccounts → CAUGHT (Y5 would fail)", (await askedAccounts()).length > 0);
  // M2 — the name sent twice in one session (the per-session guard removed)
  MUT = ["/mp/hall.js", "    try { if (window.sessionStorage.getItem(key)) return; } catch (e) { return; }\n", ""];
  const before = nameCalls.length; signer = w1;
  await hallFresh(w1, { clear: true, profileName: "Sangbaran" }); await until(hallSigned, 20000, "M2 sign-in"); await sleep(1500);
  await hallFresh(w1, { clear: false, profileName: "Sangbaran" }); await until(hallSigned, 20000, "M2 sign-in again"); await sleep(1500);
  ok("M2 · PLANTED: the session guard removed → the name goes twice in one session → CAUGHT (H3 would fail)", nameCalls.length - before === 2, "sent " + (nameCalls.length - before));
  // M3 — sample rows shown when the server cannot be reached
  MUT = ["/mp/leaderboard.js", "if (boardState === \"dead\") { host.innerHTML = '<p class=\"lb-line\">' + esc(WORDS.unreachable) + '</p>'; return; }",
    "if (boardState === \"dead\") { host.innerHTML = '<p class=\"lb-line\">' + esc(WORDS.unreachable) + '</p><ol class=\"lb-list\">' + rowHtml({ rank: 1, name: \"Arjun\", address: \"0x1111111111111111111111111111111111111111\", faction: \"devas\", wins: 9 }, false) + '</ol>'; return; }"];
  await scene(DEAD_WS, ME, { clear: true }); await openLb(390);
  ok("M3 · PLANTED: sample rows when unreachable → CAUGHT (S5 would fail: " + (await rowsOf(".lb-row")).length + " row shown)", (await rowsOf(".lb-row")).length > 0);
  MUT = null;

  try { ws.close(); } catch (e) {} ch.kill();
  FULL.srv.close(); EMPTY.srv.close(); hsrv.close(); site.close();
}

// the week line, computed independently from the server's ISO week name (Monday 00:00 IST)
function weekLine(name) {
  const IST = 19800000, DAY = 86400000, M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const m = /^(\d{4})-W(\d{2})$/.exec(name); const y = Number(m[1]), w = Number(m[2]);
  const jan4 = Date.UTC(y, 0, 4), mon1 = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY;
  const a = new Date(mon1 + (w - 1) * 7 * DAY), b = new Date(a.getTime() + 6 * DAY);
  return "This week · " + (a.getUTCMonth() === b.getUTCMonth() ? a.getUTCDate() + "–" + b.getUTCDate() + " " + M[b.getUTCMonth()] : a.getUTCDate() + " " + M[a.getUTCMonth()] + " – " + b.getUTCDate() + " " + M[b.getUTCMonth()]);
}

main().then(() => {
  clearTimeout(WATCHDOG);
  console.log("\n" + (fail === 0 ? "ALL GREEN" : "FAILURES") + " — " + pass + "/" + (pass + fail));
  process.exit(fail === 0 ? 0 : 1);
}, (e) => { clearTimeout(WATCHDOG); console.log("  ✖ CRASH at [" + STEP + "]: " + (e && e.stack || e)); console.log("\nFAILURES — " + pass + "/" + (pass + fail + 1)); process.exit(1); });
