"use strict";
// REWARDS-UI-1 (owner rulings 2026-12-01) — THE STAKING PARTS, SHOWN ONLY TO WHOEVER CAN USE THEM, proven on the REAL dashboard
// page (jsdom) against the REAL HolderStaking, RoiRedemption, VestingVault and DYCoinSale on a throwaway anvil chain.
//
// One gate for the STAKED card, the REWARDS card, the Reward Pool Runway panel and the sidebar's Stake and Rewards links.
// They show, exactly as before, for a connected wallet with (a) a staking position, credited rewards or pending rewards;
// (b) a vested grant from an earlier purchase not yet activated; (c) at least 10,000 liquid DYC (the Top Up floor).
// Otherwise — a connected wallet with none of the three, and the page before any wallet connects — they are absent and the
// page closes up ("YOUR BALANCES", Buy DYC 3, Transaction Feed 4). A read those tests need that FAILS shows the parts.
//
//   S0 · rule a is byte-identical to HEAD: DOM (?v= stamps aside), the ordered read requests, the wallet's requests, storage
//   S1 · no new request: a wallet with nothing sends exactly the reads HEAD sends for it
//   S2–S7 · nothing · before connect · a (position) · a (credited rewards only) · b · c, and c's floor exact
//   S8 · each read the tests need, failed alone, shows the parts (and the whole read failed)
//   S9 · a wallet that gains a position during the visit · S10 · one that cashes out its last credited rewards
//   S11 · Activate is enabled only with a vested grant to activate · S12 · the closed-up layout restores the page exactly
//   B1–B5 · planted bugs: a holder's parts hidden · shown to a wallet with nothing · shown before connect · a failed read
//            hides · Activate enabled with no grant
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const { ethers } = require("ethers");
const H = require("../lib");

const SITE = H.SITE, DEC = H.DEC, DEC6 = H.DEC6;
const { makeSigner } = require(path.join(H.W3, "services", "approval-bot", "src", "signer.js"));
let pass = 0, fail = 0;
function ok(name, cond, detail) { if (cond) { pass++; console.log("  ✓ " + name); } else { fail++; console.log("  ✖ " + name + (detail ? "\n      " + detail : "")); } }
const T = (w, sel) => { const e = w.document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, " ").trim() : ""; };
function art(n) { const j = JSON.parse(fs.readFileSync(path.join(H.OUT, n + ".sol", n + ".json"), "utf8")); return { abi: j.abi, bytecode: j.bytecode.object }; }
const HEAD = (f) => execSync("git show HEAD:" + f, { cwd: SITE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const DASH = fs.readFileSync(path.join(SITE, "js/dashboard.js"), "utf8");
const WALLET = fs.readFileSync(path.join(SITE, "js/wallet.js"), "utf8");

// ── the read road: every request the page sends to the shipped read host, recorded in order, answered by anvil ──
const baseGetUrl = ethers.FetchRequest.createGetUrlFunc();
const REC = { items: [], http: 0 };
ethers.FetchRequest.registerGetUrl(async (req, signal) => {
  const u = new URL(req.url);
  if (u.hostname === "rpc.divyayuddha.games") {
    let j = null; try { j = JSON.parse(Buffer.from(req.body).toString("utf8")); } catch (e) {}
    REC.http++;
    for (const it of (Array.isArray(j) ? j : [j])) if (it) REC.items.push(JSON.stringify({ m: it.method, p: it.params }));
    const r2 = new ethers.FetchRequest(H.RPC); r2.method = req.method; r2.body = req.body; for (const [k, v] of req) r2.setHeader(k, v);
    return baseGetUrl(r2, signal);
  }
  if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return baseGetUrl(req, signal);
  throw new Error("refused by the suite: " + u.host);
});

// a read made to FAIL (inner call { ok:false }, or "*" = the whole combined read refused) — named in localStorage before boot
const FAILING_WALLET = WALLET + `
;(function () {
  var W = window.DYWallet, real = W.multicall;
  W.multicall = function (calls) {
    var f = []; try { f = JSON.parse(window.localStorage.getItem("test::fail") || "[]"); } catch (e) {}
    if (f.indexOf("*") >= 0) return Promise.reject(new Error("refused by the test"));
    var dyc = String((window.DY_MF_CONFIG.contracts || {}).dycoin || "").toLowerCase();
    return real.call(W, calls).then(function (r) {
      return r.map(function (x, i) {
        var c = calls[i], key = c.fn === "balanceOf" ? (String(c.target).toLowerCase() === dyc ? "balanceOf@dyc" : "balanceOf@other") : c.fn;
        return f.indexOf(key) >= 0 ? { ok: false } : x;
      });
    });
  };
})();`;

// ── the chain: the presale stack, HolderStaking with its pool, the cash-out desk, and the wallets ──
async function gateChain() {
  const c = await H.chainPresale();
  const F = (n) => { const a = art(n); return new ethers.ContractFactory(a.abi, a.bytecode, c.owner); };
  const owner = c.addrs.owner, chainId = Number((await c.provider.getNetwork()).chainId);
  const hs = await F("HolderStaking").deploy(c.addrs.dyc, c.addrs.vault, owner, owner); await hs.waitForDeployment();
  const hsA = await hs.getAddress();
  await (await c.dyc.mint(owner, 150000000n * DEC)).wait();
  await (await c.dyc.approve(hsA, 150000000n * DEC)).wait();
  await (await hs.initPool()).wait();
  const rd = await F("RoiRedemption").deploy(c.addrs.dyc, c.addrs.usdt, hsA, owner); await rd.waitForDeployment();
  await (await hs.setDebitor(await rd.getAddress(), true)).wait();
  await (await hs.setDebitor(owner, true)).wait();                 // the owner credits rewards (as the escrow would)
  await (await c.usdt.mint(owner, 1000n * DEC6)).wait();
  await (await c.usdt.approve(await rd.getAddress(), 1000n * DEC6)).wait();
  await (await rd.fundDesk(1000n * DEC6)).wait();
  const wal = (k) => new ethers.Wallet("0x" + k.repeat(64), c.provider);
  const W = { A: c.player, P: wal("a"), B: wal("b"), C: wal("c"), N: wal("d"), G: wal("e"), R: wal("8"), F9: wal("9") };
  for (const k of ["P", "B", "C", "N", "G", "R", "F9"]) await (await c.owner.sendTransaction({ to: W[k].address, value: 10n ** 18n })).wait();
  const NM = {}; for (const k of Object.keys(W)) NM[k] = new ethers.NonceManager(W[k]);   // ONE nonce manager per wallet, for every send
  const buy = async (k) => {
    const who = W[k], n = NM[k];
    const amt = 120n * DEC6, sig = await makeSigner(c.signer.privateKey, chainId, c.addrs.sale).sign(who.address);
    await (await c.usdt.mint(who.address, amt)).wait();
    await (await c.usdt.connect(n).approve(c.addrs.sale, amt)).wait();
    await (await c.sale.connect(n).buyWithStable(c.addrs.usdt, amt, sig, "")).wait();
  };
  // A — rule a: bought (a vested grant), activated it, and staked liquid → positions, pending, and a vested grant registered
  await buy("A");
  { const n = NM.A;
    await (await hs.connect(n).registerVested()).wait();
    await (await c.dyc.mint(W.A.address, 20000n * DEC)).wait();
    await (await c.dyc.connect(n).approve(hsA, 10000n * DEC)).wait();
    await (await hs.connect(n).stake(10000n * DEC)).wait(); }
  // P — rule a: staked liquid only (no purchase, no grant): a position, never Activate
  await (await c.dyc.mint(W.P.address, 500n * DEC)).wait();
  { const n = NM.P; await (await c.dyc.connect(n).approve(hsA, 500n * DEC)).wait(); await (await hs.connect(n).stake(500n * DEC)).wait(); }
  // B — rule b: bought (a vested grant), never activated; 2,250 liquid (below the floor)
  await buy("B");
  // C — rule c: exactly the floor, liquid, nothing else
  await (await c.dyc.mint(W.C.address, 10000n * DEC)).wait();
  // F9 — just under the floor, nothing else (a wallet with nothing)
  await (await c.dyc.mint(W.F9.address, 10000n * DEC - 1n)).wait();
  // R — credited rewards only (won at the tables): 100 DYC of roi, no position, no grant, no DYC
  await (await c.dyc.mint(owner, 100n * DEC)).wait();
  await (await c.dyc.approve(hsA, 100n * DEC)).wait();
  await (await hs.creditRoi(W.R.address, 100n * DEC)).wait();
  // G — nothing at first; gains 100 DYC (to stake during the visit)
  await (await c.dyc.mint(W.G.address, 100n * DEC)).wait();
  await c.provider.send("evm_increaseTime", [86400 * 2]); await c.provider.send("evm_mine", []);   // pending rewards accrue
  Object.assign(c, { hs, rd, W, NM });
  Object.assign(c.addrs, { hs: hsA, rd: await rd.getAddress() });
  return c;
}

function page(c, wallet, opts) {
  opts = opts || {};
  const ls = Object.assign({ "dymf::config": JSON.stringify({ deployBlock: 1 }) }, opts.fail ? { "test::fail": JSON.stringify(opts.fail) } : {});
  return H.dashboardPage(c, wallet, Object.assign({
    shippedRoads: true,
    contracts: { dycoinSale: c.addrs.sale, vestingVault: c.addrs.vault, holderStaking: c.addrs.hs, roiRedemption: c.addrs.rd, usdt: c.addrs.usdt, usdc: c.addrs.usdc },
    ls,
  }, opts.fail ? { walletSrc: FAILING_WALLET } : {}, opts));
}
const settled = async (w, connected) => {
  if (connected === false) { await H.until(() => /Connect your wallet/.test(T(w, "#stake-body")), 25000, "the page before connect"); await H.sleep(1500); return; }
  await H.until(() => /\d|—/.test(T(w, "#liq-amt")) && !/Reading|Loading|Scanning/i.test(T(w, "#tx-status")) && T(w, "#tx-body").length > 0
    && !/Connect your wallet/.test(T(w, "#stake-body")), 25000, "the dashboard to settle");
  await H.sleep(2500);
};
async function visit(c, wallet, opts) {
  REC.items = []; REC.http = 0;
  const h = await page(c, wallet, opts);
  const wcalls = [];
  const real = h.eth.request.bind(h.eth);
  h.eth.request = (a) => { wcalls.push(JSON.stringify({ m: a.method, p: a.params || [] })); return real(a); };
  await settled(h.w, !(opts && opts.notConnected));
  const ls = {}; for (let i = 0; i < h.w.localStorage.length; i++) { const k = h.w.localStorage.key(i); ls[k] = h.w.localStorage.getItem(k); }
  return { h, snap: { dom: h.w.document.body.innerHTML.replace(/\?v=[\w.-]+/g, "?v=*"), reads: REC.items.slice(), http: REC.http, wallet: wcalls, ls: JSON.stringify(ls, Object.keys(ls).sort()) } };
}
const firstDiff = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i + ": " + String(a[i]).slice(0, 160) + "  ≠  " + String(b[i]).slice(0, 160); return "none"; };

// the parts, read off the page: "shown" (exactly the shipped markup), "absent" (all five hidden, the page closed up), or "mixed"
function parts(w) {
  const d = w.document, rw = d.getElementById("runway-days");
  const links = Array.prototype.filter.call(d.querySelectorAll(".side-nav a"), (a) => /^(Stake|Rewards)$/.test(a.textContent.trim()));
  const els = [d.getElementById("card-staked"), d.getElementById("card-rewards"), rw && rw.closest(".panel-box")].concat(links);
  const hid = els.map((e) => e.classList.contains("hidden"));
  const head = T(w, "#cards"), buyN = T(w, "#buy-panel .sec-num"), feedN = T(w, "#feed .sec-num");
  const two = d.querySelector("section.cards").classList.contains("two"), nr = d.querySelector(".mid-row").classList.contains("no-runway");
  if (els.length === 5 && hid.every((x) => !x) && head === "2 FOUR BALANCES" && buyN === "4" && feedN === "5" && !two && !nr) return "shown";
  if (els.length === 5 && hid.every((x) => x) && head === "2 YOUR BALANCES" && buyN === "3" && feedN === "4" && two && nr) return "absent";
  return "mixed: " + JSON.stringify({ n: els.length, hid, head, buyN, feedN, two, nr });
}

async function run() {
  console.log("\n── REWARDS-UI-1 · the staking parts, shown only to whoever can use them ──");
  await H.preflight();
  const c = await gateChain(), W = c.W;
  const OLD = { htmlSrc: HEAD("dashboard.html"), mfSrc: HEAD("mf-config.js"), dashSrc: HEAD("js/dashboard.js") };

  // S0 · rule a: byte-identical to HEAD
  // P has a position from staking liquid but never bought: HEAD enables its Activate (a send the chain refuses); the ruled fix
  // disables it — that one attribute is the only difference, and it is named here rather than hidden.
  const ACT_FIX = (dom) => dom.replace('id="act-activate" disabled=""', 'id="act-activate"');
  for (const [who, wal, fix] of [["A (bought, activated and staked)", W.A, false], ["P (staked liquid only)", W.P, true]]) {
    const base = await visit(c, wal, OLD); H.teardown(base.h);
    const now = await visit(c, wal);
    if (fix) {
      // the ruled fix shipped in c91359c, so HEAD carries it now: both disable Activate for P, and the DOM compares whole.
      // (Before that commit this check read "HEAD enables; the build disables" and set the one attribute aside — ACT_FIX.)
      ok("S0p · P: Activate is disabled with no vested grant — in HEAD (since c91359c) and in this build", /id="act-activate" disabled/.test(base.snap.dom) && /id="act-activate" disabled/.test(now.snap.dom));
    }
    const same = base.snap.dom === now.snap.dom && JSON.stringify(base.snap.reads) === JSON.stringify(now.snap.reads) && base.snap.http === now.snap.http
      && JSON.stringify(base.snap.wallet) === JSON.stringify(now.snap.wallet) && base.snap.ls === now.snap.ls;
    ok("S0 · rule a, " + who + ": DOM, " + now.snap.reads.length + " read requests in order (" + now.snap.http + " HTTP), " + now.snap.wallet.length + " wallet requests and localStorage identical to HEAD",
       same && parts(now.h.w) === "shown",
       "dom " + (base.snap.dom === now.snap.dom) + " reads " + firstDiff(base.snap.reads, now.snap.reads) + " wallet " + firstDiff(base.snap.wallet, now.snap.wallet) + " ls " + (base.snap.ls === now.snap.ls) + " parts " + parts(now.h.w));
    H.teardown(now.h);
  }

  // S1 · no new request (a wallet with nothing: the same reads as HEAD, only the page differs)
  {
    const base = await visit(c, W.N, OLD); H.teardown(base.h);
    const now = await visit(c, W.N);
    ok("S1 · no new request: a wallet with nothing sends exactly HEAD's " + now.snap.reads.length + " read requests (" + now.snap.http + " HTTP) and wallet requests",
       JSON.stringify(base.snap.reads) === JSON.stringify(now.snap.reads) && base.snap.http === now.snap.http && JSON.stringify(base.snap.wallet) === JSON.stringify(now.snap.wallet),
       "reads " + firstDiff(base.snap.reads, now.snap.reads));
    ok("S2 · a wallet with nothing: the five parts absent, the page closed up (YOUR BALANCES, Buy DYC 3, Transaction Feed 4)", parts(now.h.w) === "absent", parts(now.h.w));
    const cs = now.h.w.document.getElementById("card-staked");
    ok("S2b · …and nothing else moved: the Liquid and Vesting cards, the Withdraw card, the buy panel and the feed are as HEAD's",
       ["#card-liquid", "#card-vesting", "#winnings-panel", "#buy-panel #buy-body", "#tx-body"].every((s) => {
         const a = base.h.w.document.querySelector(s), b = now.h.w.document.querySelector(s); return a && b && a.innerHTML.replace(/\?v=[\w.-]+/g, "") === b.innerHTML.replace(/\?v=[\w.-]+/g, ""); })
       && !!cs);
    H.teardown(now.h);
  }
  // S2c · just under the floor is still nothing
  { const v = await visit(c, W.F9); ok("S2c · 9,999.999… DYC liquid and nothing else: absent (the floor is the floor)", parts(v.h.w) === "absent", parts(v.h.w)); H.teardown(v.h); }

  // S3 · before any wallet connects
  {
    const base = await visit(c, W.A, Object.assign({ notConnected: true }, OLD)); H.teardown(base.h);
    const v = await visit(c, W.A, { notConnected: true });
    ok("S3 · before any wallet connects: absent, the page closed up — and the reads are HEAD's (" + v.snap.reads.length + ")",
       parts(v.h.w) === "absent" && JSON.stringify(base.snap.reads) === JSON.stringify(v.snap.reads), parts(v.h.w));
    H.teardown(v.h);
  }
  // S4–S7 · a (position) · a (credited rewards only) · b · c
  for (const [tag, who, wal] of [["S4 · rule a (a position)", "A", W.A], ["S5 · rule a (credited rewards only, no position)", "R", W.R], ["S6 · rule b (a vested grant not activated)", "B", W.B], ["S7 · rule c (exactly 10,000 liquid DYC)", "C", W.C]]) {
    const v = await visit(c, wal);
    ok(tag + ": shown, exactly as the shipped page", parts(v.h.w) === "shown", parts(v.h.w));
    if (who === "B") ok("S6b · rule b: Activate is offered (enabled) and the Top Up door is the shipped one", !v.h.w.document.getElementById("act-activate").disabled);
    if (who === "C") ok("S7b · rule c: the Top Up door is there, Activate is not enabled (no vested grant)", !!v.h.w.document.getElementById("act-topup") && v.h.w.document.getElementById("act-activate").disabled);
    H.teardown(v.h);
  }

  // S8 · each read the tests need, failed alone → shown (a wallet with nothing would otherwise be hidden)
  for (const f of ["positionCount", "roi", "pendingRoi", "vestedRegistered", "grantedTo", "balanceOf@dyc", "*"]) {
    const v = await visit(c, W.N, { fail: [f] });
    ok("S8 · a wallet with nothing, the " + (f === "*" ? "whole combined read" : f + " read") + " failed: the parts show as today", parts(v.h.w) === "shown", parts(v.h.w));
    H.teardown(v.h);
  }

  // S9 · a wallet that gains a position during the visit
  {
    const v = await visit(c, W.G);
    const before = parts(v.h.w);
    const n = c.NM.G;
    await (await c.dyc.connect(n).approve(c.addrs.hs, 100n * DEC)).wait();
    await (await c.hs.connect(n).stake(100n * DEC)).wait();
    v.h.w.DYDash._refresh();
    await H.until(() => parts(v.h.w) === "shown", 20000, "the parts to appear").catch(() => {});
    ok("S9 · a wallet that gains a position during the visit: absent, then shown on the next read", before === "absent" && parts(v.h.w) === "shown", before + " → " + parts(v.h.w));
    H.teardown(v.h);
  }
  // S10 · one that cashes out its last credited rewards
  {
    const v = await visit(c, W.R);
    const before = parts(v.h.w);
    const roi = await c.hs.roi(W.R.address);
    await (await c.rd.connect(c.NM.R).redeem(roi)).wait();
    v.h.w.DYDash._refresh();
    await H.until(() => parts(v.h.w) === "absent", 20000, "the parts to go").catch(() => {});
    ok("S10 · a wallet that cashes out its last credited rewards (100 DYC → 1 USDT): shown, then absent on the next read",
       before === "shown" && (await c.hs.roi(W.R.address)) === 0n && parts(v.h.w) === "absent", before + " → " + parts(v.h.w));
    H.teardown(v.h);
  }

  // S11 · Activate only with a vested grant to activate
  { const v = await visit(c, W.P);
    ok("S11 · Activate is not enabled for a wallet with no vested grant (P: a position from staking liquid, never bought)", v.h.w.document.getElementById("act-activate").disabled);
    H.teardown(v.h); }
  { const v = await visit(c, W.A);
    ok("S11b · …nor once the grant is activated (A)", v.h.w.document.getElementById("act-activate").disabled);
    H.teardown(v.h); }

  // S12 · hide then show restores the shipped markup exactly (no class or attribute left behind)
  {
    const v = await visit(c, W.A);
    const shown = v.h.w.document.body.innerHTML;
    v.h.w.document.getElementById("wb-action").click();                 // Disconnect → absent
    await H.until(() => parts(v.h.w) === "absent", 10000, "absent after disconnect").catch(() => {});
    const gone = parts(v.h.w);
    const ref = await visit(c, W.A, OLD);
    ok("S12 · disconnecting hides the parts; the shown page carries no trace of the gate (its markup is HEAD's)",
       gone === "absent" && shown.replace(/\?v=[\w.-]+/g, "?v=*") === ref.snap.dom, gone);
    H.teardown(v.h); H.teardown(ref.h);
  }

  // ═══ B · planted bugs ═══
  console.log("\n── B · each rule put back wrong turns its check red ──");
  const mut = (a, b) => { if (DASH.indexOf(a) < 0) throw new Error("the planted bug's anchor is gone: " + a); return DASH.replace(a, b); };
  const DEC_LINE = "d.stakeShow = gA || gB || gC || !gKnown;";
  {
    const v = await visit(c, W.P, { dashSrc: mut(DEC_LINE, "d.stakeShow = gB || gC || !gKnown;") });
    ok("B1 · rule a dropped: a holder's parts are hidden — P, a position and nothing else (S0/S4 bite)", parts(v.h.w) === "absent", parts(v.h.w)); H.teardown(v.h);
  }
  {
    const v = await visit(c, W.N, { dashSrc: mut("applyStakeGate(data.stakeShow !== false);", "applyStakeGate(true);") });
    ok("B2 · the decision ignored: a wallet with nothing is shown the parts (S2 bites)", parts(v.h.w) === "shown", parts(v.h.w)); H.teardown(v.h);
  }
  {
    const v = await visit(c, W.A, { notConnected: true, dashSrc: mut("preConnectCards(); applyStakeGate(false); return; }", "preConnectCards(); return; }") });
    ok("B3 · the pre-connect hide removed: the parts show before any wallet connects (S3 bites)", parts(v.h.w) === "shown", parts(v.h.w)); H.teardown(v.h);
  }
  {
    const v = await visit(c, W.N, { fail: ["positionCount"], dashSrc: mut(DEC_LINE, "d.stakeShow = gA || gB || gC;") });
    ok("B4 · a failed read treated as nothing: the parts hide on a failed read (S8 bites)", parts(v.h.w) === "absent", parts(v.h.w)); H.teardown(v.h);
  }
  {
    const v = await visit(c, W.P, { dashSrc: mut("(st.canActivate && data.vest && data.vest.granted > 0n ? \"\" : \" disabled\")", "(st.canActivate ? \"\" : \" disabled\")") });
    ok("B5 · the Activate fix removed: Activate is enabled with no grant (S11 bites)", !v.h.w.document.getElementById("act-activate").disabled); H.teardown(v.h);
  }

  console.log("\n" + (fail === 0 ? "ALL GREEN" : "FAILURES") + " — " + pass + "/" + (pass + fail));
  process.exit(fail === 0 ? 0 : 1);
}
run().catch((e) => { console.error("✖ stakegate crashed:", e && e.stack || e); process.exit(1); });
