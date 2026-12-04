"use strict";
// HALL-WALKOVER-1 — THE RECEIVING-CLIENT PROOF IN TWO REAL BROWSERS (two headless Chrome instances, two profiles) on the
// staked road and the free road: the shipped mp/hall.html served locally, the REAL match server (the web3 checkout's hub,
// absence clock 6 s), the REAL StakeEscrow on anvil and the REAL keeper (its clock injected). Each browser's wallet is a
// stand-in that forwards to anvil, whose own dev accounts sign (a local test chain — never a real key, never a real network).
// Nothing leaves the machine: every request outside 127.0.0.1 is refused, except the ethers library, served from disk.
//   C1 staked: B's browser closes → A's browser shows the server's countdown → the walkover reaches A's browser, the
//      keeper pays it, A's browser says paid → B's browser, reopened, shows B's loss
//   C2 free: the same road, a free table — A's browser shows the win, B's the loss
//   C3 the #35 road in real browsers: A's page reloads during B's absence and still gets the win, nothing pressed
//   round 3 — (c) a walkover DURING THE MULLIGAN: the battle frame is hidden (still loaded), the strip stands alone;
//      (b) ethers is added ONCE (sign-in, a staked match, the keeper watch), and a first download that fails is retried
//      without a reload (exactly one download succeeds)
// With DY_HW_SHOTS=<dir> it also writes the phone (390) and desktop (1280) pictures of every screen.
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http");
const { spawn } = require("child_process");
const { ethers } = require("ethers");
const H = require("../lib.js");
const WS = require(path.join(H.SITE, "tests", "node_modules", "ws"));
const MS = H.MS, OUT = H.OUT, RPC = H.RPC, DEC = 10n ** 18n, S = 10n * DEC;
const CHROME = process.env.DY_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SHOTS = process.env.DY_HW_SHOTS || null;
const ABS = 6000;
const ACC = { owner: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" };   // anvil's own dev account 0 (deploys)
const A_ADDR = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", B_ADDR = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";   // anvil dev accounts 1 and 2
const C_ADDR = "0x90F79bf6EB2c4f870365E785982E1f101E93b906", D_ADDR = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";   // anvil dev accounts 3 and 4
function art(n) { const j = JSON.parse(fs.readFileSync(path.join(OUT, n + ".sol", n + ".json"), "utf8")); return { abi: j.abi, bytecode: j.bytecode.object }; }
let pass = 0, fail = 0;
const ok = (n, c, d) => { c ? (pass++, console.log("  ✓ " + n)) : (fail++, console.log("  ✖ " + n + (d ? "\n      " + d : ""))); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let STEP = "boot";
const WATCHDOG = setTimeout(() => { console.log("  ✖ WATCHDOG: stalled at [" + STEP + "]"); process.exit(2); }, Number(process.env.DY_WD_MS || 480000));

const WO_WIN = "Your opponent did not come back in time - you win by walkover.";
const WO_LOSE = "You were away too long - your opponent wins by walkover.";
const payingWin = "The pot is yours - 19 DYC. Nothing to press: it reaches your wallet in 2 to 3 minutes.";
const paidWin = "Paid - 19 DYC is in your wallet.";

async function main() {
  if (!fs.existsSync(CHROME)) throw new Error("MISSING Google Chrome at " + CHROME + " (set DY_CHROME) — NOTHING WAS PROVEN");
  const provider = new ethers.JsonRpcProvider(RPC);
  const chainId = Number((await provider.getNetwork()).chainId);
  const owner = new ethers.NonceManager(new ethers.Wallet(ACC.owner, provider));
  const referee = ethers.Wallet.createRandom(), keeperW = ethers.Wallet.createRandom();
  const dyc = await (new ethers.ContractFactory(art("MockDYC").abi, art("MockDYC").bytecode, owner)).deploy(); await dyc.waitForDeployment();
  const escC = await (new ethers.ContractFactory(art("StakeEscrow").abi, art("StakeEscrow").bytecode, owner)).deploy(await dyc.getAddress(), ethers.Wallet.createRandom().address, referee.address, 10n * DEC, 10000n * DEC, 24n * 3600n, await owner.getAddress());
  await escC.waitForDeployment();
  const escAddr = await escC.getAddress(), dycAddr = await dyc.getAddress();
  for (const a of [A_ADDR, B_ADDR, C_ADDR, D_ADDR]) await (await dyc.mint(a, 1000n * DEC)).wait();
  await (await owner.sendTransaction({ to: keeperW.address, value: 5n * DEC })).wait();
  const esc = new ethers.Contract(escAddr, ["function matches(uint256) view returns (address,address,uint256,uint8,uint8,address,uint64,uint8)"], provider);

  // the match server (the web3 hub) with the keeper
  const { makeServer } = require(path.join(MS, "src/server")); const { makeHub } = require(path.join(MS, "src/wshub"));
  const { makeLobby } = require(path.join(MS, "src/lobby")); const { loadGuardedEngine } = require(path.join(MS, "src/engineguard"));
  const { createRoom } = require(path.join(MS, "src/match")); const { makeMatchStore } = require(path.join(MS, "src/matchstore"));
  const { makeEscrowReader } = require(path.join(MS, "src/escrow")); const { makeRefereeSigner } = require(path.join(MS, "src/signer"));
  const { makeKeeper } = require(path.join(MS, "src/keeper")); const { makeResultBook } = require(path.join(MS, "src/resultbook"));
  const rng = require(path.join(MS, "src/rng"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dy-hallwalk2-"));
  let clock = Date.now();
  const kp = makeKeeper({ rpcUrl: RPC, escrowAddress: escAddr, privateKey: keeperW.privateKey, storeFile: path.join(dir, "matches.jsonl"), delayMs: 15 * 60000, maxGwei: 1000, lowPol: 1, log: () => {}, now: () => clock, sendWaitMs: 15000 });
  await kp.boot();
  const store = makeMatchStore({ file: path.join(dir, "matches.jsonl") });
  const cfg = { PORT: 0, ALLOW_ORIGIN: "*", DEV_ADDRESS_MODE: false, NONCE_TTL_MS: 300000, TIERS: [0, 10, 50, 200, 1000], TIER_STAKES: { 10: S, 50: 50n * DEC, 200: 200n * DEC, 1000: 1000n * DEC },
    STAKE_MIN: 10n * DEC, STAKE_MAX: 10000n * DEC, MATCH_RPC_URL: RPC, STAKE_ESCROW_ADDRESS: escAddr, DYC_ADDRESS: dycAddr, STAKING_ENABLED: true,
    THINK_MS: 90000, THINK_WARN_MS: 60000, ABSENCE_MS: ABS, KEEPALIVE_MS: 25000 };
  const msrv = makeServer(cfg);
  makeHub(msrv, cfg, makeLobby(cfg.TIERS), () => {}, { E: loadGuardedEngine().engine, rng, createRoom, access: require(path.join(MS, "test/accessstub")).HOLDER_STUB, store: store,
    escrow: makeEscrowReader({ rpcUrl: RPC, escrowAddress: escAddr }), signer: makeRefereeSigner({ privateKey: referee.privateKey, escrowAddress: escAddr, chainId: chainId }),
    keeper: kp, results: makeResultBook({ file: path.join(dir, "results.json"), storeFile: path.join(dir, "matches.jsonl") }) });
  await new Promise((r) => msrv.listen(0, "127.0.0.1", r));
  const WSURL = "ws://127.0.0.1:" + msrv.address().port;

  // the site, served from disk; config.js names the test chain (as every page harness does), ethers comes from disk
  const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".json": "application/json", ".mp3": "audio/mpeg", ".ogg": "audio/ogg" };
  const site = http.createServer((req, rsp) => {
    const u = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const f = path.join(H.SITE, u);
    if (!f.startsWith(H.SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
    let b = fs.readFileSync(f);
    if (u === "/config.js") b = Buffer.from(b.toString("utf8") + "\n;window.DY_CONFIG.chain.id=" + chainId + ";window.DY_CONFIG.chain.idHex='0x" + chainId.toString(16) + "';\n");
    rsp.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); rsp.end(b);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const HALL = "http://127.0.0.1:" + site.address().port + "/mp/hall.html";
  const ETHERS = fs.readFileSync(path.join(H.SITE, "tests", "node_modules", "ethers", "dist", "ethers.umd.min.js"));
  const rpcPort = new URL(RPC).port;

  async function browser(label, addr, bopts) {
    bopts = bopts || {}; const ethersNet = { failed: 0, served: 0 };
    const prof = fs.mkdtempSync(path.join(os.tmpdir(), "dy-hw2-" + label + "-"));
    const port = 9300 + Math.floor(Math.random() * 600);
    const ch = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=" + port, "--user-data-dir=" + prof, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    let up = false; ch.stderr.on("data", (d) => { if (/ws:\/\//.test(String(d))) up = true; });
    for (let i = 0; i < 75 && !up; i++) await sleep(200);
    if (!up) throw new Error("Chrome did not start");
    const pg = (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).find((t) => t.type === "page");
    const ws = new WS(pg.webSocketDebuggerUrl); await new Promise((r) => ws.on("open", r));
    let id = 0; const pend = {}; const errs = [];
    const send = (m, p) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method: m, params: p || {} })); });
    ws.on("message", (raw) => {
      const j = JSON.parse(raw); if (j.id && pend[j.id]) { pend[j.id](j.result || j); delete pend[j.id]; return; }
      if (j.method === "Runtime.exceptionThrown") { const d = j.params.exceptionDetails; errs.push({ url: String(d.url || (d.stackTrace && d.stackTrace.callFrames[0] && d.stackTrace.callFrames[0].url) || ""), text: String((d.exception && d.exception.description) || d.text).slice(0, 160) }); }
      if (j.method !== "Fetch.requestPaused") return;
      const q = j.params.request, rid = j.params.requestId, u = new URL(q.url);
      if (u.hostname === "127.0.0.1") return send("Fetch.continueRequest", { requestId: rid });
      if (/ethers@6\.\d+\.\d+\/dist\/ethers\.umd\.min\.js/.test(q.url)) {
        if (bopts.failEthersOnce && !ethersNet.failed) { ethersNet.failed++; return send("Fetch.failRequest", { requestId: rid, errorReason: "ConnectionFailed" }); }   // round 3 (b): the first download fails
        ethersNet.served++;
        return send("Fetch.fulfillRequest", { requestId: rid, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "text/javascript" }], body: ETHERS.toString("base64") });
      }
      return send("Fetch.failRequest", { requestId: rid, errorReason: "BlockedByClient" });   // nothing leaves the machine
    });
    await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }); await send("Page.enable"); await send("Runtime.enable");
    // the stand-in wallet: anvil's own dev account signs (personal_sign, sendTransaction) — a local test chain only
    const STUB = `(()=>{const A=${JSON.stringify(addr)};const RPC="http://127.0.0.1:${rpcPort}";const L={};
      const call=async(method,params)=>{const r=await fetch(RPC,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params:params||[]})});const j=await r.json();if(j.error)throw j.error;return j.result;};
      window.ethereum={isMetaMask:true,selectedAddress:A.toLowerCase(),on:(e,f)=>{(L[e]=L[e]||[]).push(f);},removeListener:()=>{},
        request:async({method,params})=>{ if(method==="eth_accounts"||method==="eth_requestAccounts")return[A];
          if(method==="personal_sign")return call("personal_sign",[params[0],A]);
          if(method==="eth_sendTransaction"){const t=Object.assign({},params[0],{from:A});return call("eth_sendTransaction",[t]);}
          return call(method,params);}};
      try{localStorage.setItem("dyhall::matchServerUrl",${JSON.stringify(WSURL)});localStorage.setItem("dyhall::stakeEscrowAddress",${JSON.stringify(escAddr)});
        localStorage.setItem("dyhall::dycAddress",${JSON.stringify(dycAddr)});localStorage.setItem("dyhall::readRpcUrl",RPC);localStorage.setItem("dy::readRpcUrl",RPC);
        localStorage.setItem("dyhall::devAccess","1");localStorage.setItem("dyhall::wireReadyMs","1500");localStorage.setItem("dy_site_entered","1");}catch(e){}})();`;
    await send("Page.addScriptToEvaluateOnNewDocument", { source: STUB });
    const ev = async (e) => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); return r.result ? r.result.value : undefined; };
    const size = async (w) => send("Emulation.setDeviceMetricsOverride", { width: w, height: w < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: w < 600 });
    await size(390);
    const api = {
      label, addr, errs, ev, size, ethersNet,
      open: async () => { await send("Page.navigate", { url: HALL + "?r=" + Date.now() }); },
      leave: async () => { await send("Page.navigate", { url: "about:blank" }); },   // the page goes away: its socket closes
      text: () => ev("(document.getElementById('hall-root')||document.body).textContent.replace(/\\s+/g,' ')"),
      click: (sel) => ev("(()=>{const e=document.querySelector(" + JSON.stringify(sel) + ");if(!e)return false;e.click();return true;})()"),
      state: () => ev("window.DYHall&&window.DYHall._state?JSON.parse(JSON.stringify({feed:window.DYHall._state().feedState,me:window.DYHall._state().me,signed:window.DYHall._state().signedInAs,tables:window.DYHall._state().tables,match:!!window.DYHall._state().matchView})):null"),
      until: async (fn, ms, label2) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(250); }
        let seen = ""; try { seen = String(await api.text()).slice(0, 400); } catch (e) {}
        throw new Error("[" + label + "] timed out waiting for " + label2 + " — the page reads: " + seen); },
      shot: async (name) => {
        if (!SHOTS) return;
        for (const w of [390, 1280]) {
          await size(w); await sleep(500);
          const s = await send("Page.captureScreenshot", { format: "png" });
          fs.writeFileSync(path.join(SHOTS, name + "_" + (w < 600 ? "phone390" : "desktop1280") + ".png"), Buffer.from(s.data, "base64"));
        }
        await size(390);
      },
      close: () => { try { ws.close(); } catch (e) {} ch.kill(); },
    };
    return api;
  }
  async function enter(b) { await b.open(); await b.until(async () => { const s = await b.state(); return s && s.signed && s.feed === "live"; }, 30000, "the Hall live (" + b.label + ")"); }
  async function toLobby(b) { if (await b.ev("!!document.querySelector('[data-leave]')")) { await b.click("[data-leave]"); await sleep(800); } }
  async function openTable(b, tier) {
    await toLobby(b);
    await b.click('[data-act="open-sheet"]'); await sleep(300); await b.click('[data-tier-row="' + tier + '"]'); await sleep(200); await b.click('[data-faction="devas"]'); await sleep(200); await b.click("[data-open-do]");
  }
  async function takeSeat(b, opener, staked) {
    await toLobby(b);
    const t = await b.until(async () => { const s = await b.state(); return s && (s.tables || []).filter((x) => !!x.staked === staked && String(x.opener).toLowerCase() === opener.toLowerCase())[0]; }, 60000, "the table on " + b.label + "'s floor");
    await b.click('[data-act="seat"][data-tid="' + t.id + '"]'); await sleep(300); await b.click('[data-faction="nagas"]'); await sleep(200); await b.click("[data-join-do]");
    return t;
  }
  const inMatch = async (b) => { const s = await b.state(); return s && s.match; };
  const lastFor = (eid) => store.recent(30).filter((r) => String(r.escrowMatchId) === String(eid)).pop();
  const stateOf = async (eid) => Number((await esc.matches(BigInt(eid)))[7]);

  const A = await browser("A", A_ADDR), B = await browser("B", B_ADDR);
  try {
    // ═══ C1 — the staked road ═══
    console.log("\n── C1 · the staked road, two real browsers ──");
    STEP = "C1 seat";
    await enter(A); await enter(B);
    await openTable(A, "bronze");
    const t = await takeSeat(B, A_ADDR, true);
    await A.until(() => inMatch(A), 90000, "A in the staked match"); await B.until(() => inMatch(B), 90000, "B in the staked match");
    await sleep(2500);
    await A.shot("01_battle_before");
    STEP = "C1 countdown";
    await B.leave();                                             // B's browser closes the page
    const cdText = await A.until(async () => { const x = await A.text(); return /Opponent disconnected\. The win is yours in \d:\d\d\./.test(x) ? x : null; }, 10000, "A's countdown");
    ok("C1 · A's browser shows the server's countdown: \"Opponent disconnected. The win is yours in m:ss.\"", /Opponent disconnected\. The win is yours in 0:0[0-6]\./.test(cdText), cdText.slice(0, 160));
    // the countdown must be READ: at 390 and at 1280 its line sits wholly above the battle frame, never under or over it
    const geo = [];
    for (const w of [390, 1280]) {
      await A.size(w); await sleep(500);
      geo.push(await A.ev(`(()=>{const l=document.querySelector(".hall-walkover-cd"),f=document.querySelector("#hall-frame-host"),fr=document.querySelector("#hall-frame-host iframe");
        if(!l)return {w:${w},line:null};const r=l.getBoundingClientRect(),h=(fr||f)?(fr||f).getBoundingClientRect():null,host=f&&!f.hidden;
        const cs=getComputedStyle(l);return {w:${w},top:Math.round(r.top),bottom:Math.round(r.bottom),left:Math.round(r.left),right:Math.round(r.right),vw:innerWidth,frameTop:h?Math.round(h.top):null,framed:!!host&&!!fr,clipped:l.scrollWidth>l.clientWidth+1,bg:cs.backgroundColor};})()`));
    }
    await A.size(390);
    console.log("    countdown geometry: " + JSON.stringify(geo));
    // (while a match is live the strip is an overlay at the top of the board by design — S-HALL-STRIPS-1; so the line must
    //  be READABLE over it: whole, inside the screen, near the top, on its own solid plate)
    ok("C1 · the countdown is readable over the live board at 390 and 1280: whole, inside the screen, at the top, on a solid plate",
       geo.every((g) => g.top != null && g.top >= 0 && g.top < 80 && !g.clipped && g.left >= 0 && g.right <= g.vw && /^rgb\(7, 4, 2\)$/.test(g.bg)), JSON.stringify(geo));
    await A.shot("02_countdown_present_player");
    STEP = "C1 return";
    await B.open();                                              // B comes back inside the clock
    const back = await B.until(async () => { const x = await B.text(); return x.indexOf("You're back - the match goes on.") >= 0 ? x : null; }, 30000, "B's 'you're back'");
    ok("C1 · B's browser, back in time, is in the match again and reads \"You're back - the match goes on.\"", /You're back - the match goes on\. Away 1 of 3 times - 0:0\d of 3:00 used\./.test(back), back.slice(0, 200));
    await B.shot("03_back_in_time");
    await sleep(1500);
    STEP = "C1 walkover";
    const phaseBefore = await A.ev("window.DYHall._state().matchView && window.DYHall._state().matchView.phase");   // nobody has pressed the mulligan
    await B.leave();
    const win = await A.until(async () => { const x = await A.text(); return x.indexOf(WO_WIN) >= 0 && x.indexOf(payingWin) >= 0 ? x : null; }, ABS + 15000, "A's walkover");
    ok("C1 · the walkover REACHES A's browser: \"" + WO_WIN + "\" + \"" + payingWin + "\" — no button", !!win && !(await A.ev("!!document.querySelector('[data-settle]')")));
    await A.shot("04_walkover_winner_paying");
    // round 3 (c) — the walkover came during the mulligan: the game's own result face cannot show (its mulligan overlay sits
    //   above it), so the Hall hides the frame — still loaded — and its strip stands alone
    const fc = await A.ev(`(()=>{const h=document.getElementById("hall-frame-host"),fr=h&&h.querySelector("iframe.hall-frame");
      return {hidden:!!h&&h.hidden,loaded:!!fr&&!!fr.getAttribute("src"),rects:fr?fr.getClientRects().length:-1,leave:!!document.querySelector(".hall-frame-settle [data-leave]"),
        live:document.documentElement.classList.contains("hall-match-live"),strip:(document.querySelector(".hall-frame-settle")||{}).textContent||""};})()`);
    ok("C1 · (round 3, c) the walkover came during the mulligan (" + phaseBefore + "): A's battle frame is hidden but still loaded, and the strip — the win and \"back to the Hall\" — stands alone",
       phaseBefore === "mulligan" && fc.hidden && fc.loaded && fc.leave && fc.strip.indexOf(WO_WIN) >= 0, JSON.stringify(fc));
    ok("C1 · (round 3, c) nothing of the game's mulligan shows under the strip: the frame takes no space on the screen and the Hall's own screen is back",
       fc.rects === 0 && !fc.live, JSON.stringify(fc));
    const rec = lastFor(t.escrowMatchId);
    clock = Date.parse(rec.ts) + 121000; await kp.tick();
    ok("C1 · the keeper settled it 2 minutes after signing (escrow SETTLED)", (await stateOf(t.escrowMatchId)) === 3);
    await A.until(async () => (await A.text()).indexOf(paidWin) >= 0, 30000, "A's paid line");
    ok("C1 · A's browser turns to \"" + paidWin + "\" by itself", true);
    const ethersTags = await A.ev("document.querySelectorAll('script[src*=\"ethers\"]').length");
    ok("C1 · (round 3, b) ethers was added ONCE on A's page — after the sign-in, a staked match and the keeper watch (" + ethersTags + " script, " + A.ethersNet.served + " download)",
       ethersTags === 1 && A.ethersNet.served === 1, JSON.stringify({ tags: ethersTags, net: A.ethersNet }));
    await A.shot("05_walkover_winner_paid");
    STEP = "C1 loser";
    await B.open();
    const lose = await B.until(async () => { const x = await B.text(); return x.indexOf(WO_LOSE) >= 0 ? x : null; }, 30000, "B's loss line");
    ok("C1 · B's browser, reopened later, shows B's loss: \"" + WO_LOSE + "\"", !!lose);
    await B.shot("06_walkover_loser_staked");

    // ═══ C3 — the #35 road in real browsers ═══
    console.log("\n── C3 · #35 in real browsers: A's page reloads while B is away ──");
    STEP = "C3";
    await openTable(A, "bronze");
    const t3 = await takeSeat(B, A_ADDR, true);
    await A.until(() => inMatch(A), 90000, "A in match 2"); await B.until(() => inMatch(B), 90000, "B in match 2");
    await sleep(2000);
    await B.leave();
    await A.until(async () => /Opponent disconnected/.test(await A.text()), 10000, "the countdown");
    await sleep(1500);
    await A.leave();                                            // the survivor's page reloads…
    await sleep(ABS - 1500 + 500);                              // …the opponent's clock runs out while it is gone
    await A.open();
    const w35 = await A.until(async () => { const x = await A.text(); return x.indexOf(WO_WIN) >= 0 && x.indexOf(payingWin) >= 0 ? x : null; }, 30000, "the win on the reloaded page");
    ok("C3 · the reloaded page in a real browser shows the WIN and \"nothing to press\" — no button", !!w35 && !(await A.ev("!!document.querySelector('[data-settle]')")));
    await A.shot("07_reloaded_survivor_wins");
    const r3 = lastFor(t3.escrowMatchId); clock = Date.parse(r3.ts) + 121000; await kp.tick();
    ok("C3 · the keeper pays it (escrow SETTLED)", (await stateOf(t3.escrowMatchId)) === 3);
    await A.until(async () => (await A.text()).indexOf(paidWin) >= 0, 30000, "paid after reload");
    ok("C3 · the reloaded page says \"" + paidWin + "\"", true);
    await B.open(); await B.until(async () => (await B.text()).indexOf(WO_LOSE) >= 0, 30000, "B's loss 2");

    // ═══ C2 — the free road ═══
    console.log("\n── C2 · the free road, two real browsers ──");
    STEP = "C2";
    await openTable(A, "free");
    await takeSeat(B, A_ADDR, false);
    await A.until(() => inMatch(A), 60000, "A in the free match"); await B.until(() => inMatch(B), 60000, "B in the free match");
    await sleep(2500);
    await B.leave();
    await A.until(async () => /Opponent disconnected\. The win is yours in/.test(await A.text()), 10000, "the free countdown");
    const fw = await A.until(async () => { const x = await A.text(); return x.indexOf(WO_WIN) >= 0 ? x : null; }, ABS + 15000, "A's free win");
    ok("C2 · the free walkover reaches A's browser as a WIN: \"" + WO_WIN + "\" — no money line", !!fw && fw.indexOf("Nothing to press") < 0);
    await A.shot("08_free_walkover_winner");
    await B.open();
    const fl = await B.until(async () => { const x = await B.text(); return x.indexOf(WO_LOSE) >= 0 ? x : null; }, 30000, "B's free loss");
    ok("C2 · B's browser, reopened, shows the loss: \"" + WO_LOSE + "\"", !!fl);
    await B.shot("09_free_walkover_loser");

    // ═══ round 3 (b) — the first ethers download fails; the Hall tries again without a reload ═══
    console.log("\n── round 3 (b) · the first ethers download fails: the Hall reads again, no reload ──");
    STEP = "ethers retry";
    const E = await browser("E", C_ADDR, { failEthersOnce: true });
    try {
      await enter(E);                                            // the Hall's feed and its reads need ethers: live = a later read succeeded
      await sleep(1500);
      const er = await E.ev("({ethers:!!(window.ethers&&window.ethers.Contract),tags:document.querySelectorAll('script[src*=\"ethers\"]').length,nav:performance.getEntriesByType('navigation').length})");
      const mineE = E.errs.filter((e) => /\/mp\/(hall|matchclient)\.(js|html)/.test(e.url));
      ok("round 3 (b) · the first ethers download failed, the Hall went live on the SAME page (no reload) — one download failed, exactly one succeeded, ethers is there, the Hall threw nothing",
         E.ethersNet.failed === 1 && E.ethersNet.served === 1 && er.ethers && er.nav === 1 && mineE.length === 0, JSON.stringify({ net: E.ethersNet, page: er, errs: mineE.slice(0, 2) }));
    } finally { E.close(); }

    // ═══ pictures only: the DRAW, the limit, the lobby bar ═══
    if (SHOTS) {
      console.log("\n── pictures: the draw, the limit reached, the lobby bar ──");
      STEP = "draw pictures";
      await openTable(A, "bronze");
      const td = await takeSeat(B, A_ADDR, true);
      await A.until(() => inMatch(A), 90000, "A in match 3"); await B.until(() => inMatch(B), 90000, "B in match 3");
      await sleep(1500); await B.leave(); await sleep(400); await A.leave();
      await sleep(ABS * 2 + 1500);
      await A.open();
      await A.until(async () => (await A.text()).indexOf("Both players were away too long - the match is a draw.") >= 0, 30000, "the draw lines");
      await A.shot("10_draw_refund_paying");
      const rd = lastFor(td.escrowMatchId); clock = Date.parse(rd.ts) + 121000; await kp.tick();
      await A.until(async () => (await A.text()).indexOf("Refunded - both stakes are back in full.") >= 0, 30000, "refunded");
      await A.shot("11_draw_refunded");
      STEP = "limit pictures";
      await B.open(); await B.until(async () => { const s = await B.state(); return s && s.feed === "live"; }, 30000, "B live");
      await openTable(A, "free");
      await takeSeat(B, A_ADDR, false);
      await A.until(() => inMatch(A), 60000, "A in match 4"); await B.until(() => inMatch(B), 60000, "B in match 4");
      for (let i = 0; i < 3; i++) { await B.leave(); await sleep(500); await B.open(); await B.until(async () => (await B.text()).indexOf("Away " + (i + 1) + " of 3") >= 0, 30000, "back " + (i + 1)); }
      await B.leave(); await sleep(800); await B.open();
      await B.until(async () => (await B.text()).indexOf("You left the match more than 3 times - your opponent wins by walkover.") >= 0, 30000, "the limit line");
      await B.shot("12_limit_reached_loser");
      STEP = "bar pictures";
      await openTable(A, "free");
      await takeSeat(B, A_ADDR, false);
      await A.until(() => inMatch(A), 60000, "A in match 5");
      const A2 = await browser("A2", A_ADDR);
      await enter(A2);
      await A2.until(async () => (await A2.text()).indexOf("Return to your match") >= 0, 15000, "the Return bar");
      await A2.shot("13_lobby_return_bar");
      await A2.click('[data-act="return-match"]');
      await A.until(async () => (await A.text()).indexOf("Your match moved to your other window.") >= 0, 15000, "the moved line");
      await A.shot("14_match_moved_other_window");
      A2.close();
    }
  } finally {
    clearTimeout(WATCHDOG);
    // the Hall's own scripts (mp/hall.js, mp/matchclient.js, mp/hall.html) must throw nothing; anything from the game's
    //   battle frame is reported, not judged here (the game copy is not changed by this task)
    const all = A.errs.concat(B.errs), mine = all.filter((e) => /\/mp\/(hall|matchclient)\.(js|html)/.test(e.url)), other = all.filter((e) => mine.indexOf(e) < 0);
    ok("the Hall's own scripts threw nothing in either browser (" + other.length + " error(s) from elsewhere, listed below)", mine.length === 0, mine.slice(0, 4).map((e) => e.url + " " + e.text).join(" | "));
    if (other.length) console.log("    elsewhere: " + Array.from(new Set(other.map((e) => (e.url || "?").replace(/^http:\/\/127\.0\.0\.1:\d+/, "") + " — " + e.text))).slice(0, 4).join(" | "));
    A.close(); B.close(); site.close(); msrv.close();
  }
  console.log("\n" + (fail === 0 ? "ALL GREEN" : "FAILURES") + " — " + pass + "/" + (pass + fail));
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.log("  ✖ HARNESS ERROR at [" + STEP + "]: " + (e && e.stack ? e.stack : e)); process.exit(1); });
