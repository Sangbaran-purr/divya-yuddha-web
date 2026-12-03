"use strict";
// VEST-100-1 PHASE 2, PART 3 (owner's prompt 2026-11-30) — THE ADMIN PAGES FOR PORTAL PURCHASES INTO LOCKERS, proven on the
// REAL admin page (jsdom, admin.html's markup and scripts in page order — the vesteddrop harness) against the REAL DYCoinSale,
// VestingVault, LockerFactory, Locker, AccessNFT, ToranaIcoClaim and ToranaLockerClaim on a throwaway anvil chain.
//   AS · THE THREE STATES — everything off: the admin page byte-identical to the committed sources; phase 1 on (the factory
//        named) with phase 2 off (four ways): the committed phase-1 page, and the Registry, Torana and Approve panels'
//        own output identical to the committed code's
//   AR · the Purchase Registry: each wallet's locker, what the locker bought, its total and released; the CSV's columns; a
//        locker never a row of its own
//   AT · the Torana panel: buyers mapped from locker to person (LockerCreated); a drop alone never a buyer; the standing
//        from the new claim; claimFor(person) to the NEW claim with its gas limit; nothing ever sent to the old claim
//   AA · Approve Buyers (owner ruling R1, 30 Nov 2026): in phase 2 the heading and one line — the robot signs; nothing can
//        be signed from the panel
//   AG · the Registry gate (owner ruling R2): it also unlocks for factory.master(); any other wallet stays locked; phase 2
//        off, the committed gate
//   AD · the Access Drop: a deployed locker refused in plain words; a wallet still goes through
//   AB · planted bugs: a locker listed as a buyer · the old claim used · the sign button still reachable in phase 2 (AA2 red)
//        · the Registry giving a pasted locker its own row (AR5 red) · the Access Drop letting a deployed locker through (AD1
//        red) · the Registry unlocking for everyone (AG2 red)
// Part 3b (owner's fixes): a wallet with no locker yet reads "—" (CSV: empty cells); no line breaks in the locker address or
//        the total label; the set-aside line as bright as the status line; the Torana intro names the new claim
// Part 3c (owner rulings R1–R3, 30 Nov 2026): Approve Buyers' signing path removed in phase 2; the Registry opens for the
//        master; the Registry table compacted so its ten columns fit a 1366-pixel desktop (measured in the screenshots —
//        jsdom has no layout; AR9 checks the rules that do it)
// Part 4 (owner rulings 1 Dec 2026): the Registry's locked line as ruled (no "Expected" address); the Approve Buyers line in the
//        status line's colour; the Registry intro's code-styled phrase breaks between words, never mid-word; planted bug AB7
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const { ethers } = require("ethers");
const H = require("../lib");

const SITE = H.SITE, DEC = H.DEC, DEC6 = H.DEC6;
const { JSDOM, VirtualConsole } = require(path.join(SITE, "tests", "node_modules", "jsdom"));
const { makeSigner } = require(path.join(H.W3, "services", "approval-bot", "src", "signer.js"));
let pass = 0, fail = 0;
function ok(name, cond, detail) { LAST = name; QUIET.t0 = Date.now(); if (cond) { pass++; console.log("  ✓ " + name); } else { fail++; console.log("  ✖ " + name + (detail ? "\n      " + detail : "")); } }
const T = (w, sel) => { const e = w.document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, " ").trim() : ""; };
function art(n) { const j = JSON.parse(fs.readFileSync(path.join(H.OUT, n + ".sol", n + ".json"), "utf8")); return { abi: j.abi, bytecode: j.bytecode.object }; }
const HEAD = (f) => execSync("git show HEAD:" + f, { cwd: SITE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const READ = (f) => fs.readFileSync(path.join(SITE, f), "utf8");
const TIMELOCK = "0xe684a6888F024C551DadEDAc193283174C2b828E";
const OWNER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";   // anvil's public dev key #0 (H.chainPresale's owner)
// ── the read host: every request the page sends to rpc.divyayuddha.games, recorded in order, answered by anvil ──
const baseGetUrl = ethers.FetchRequest.createGetUrlFunc();
const REC = { items: [] };
ethers.FetchRequest.registerGetUrl(async (req, signal) => {
  const u = new URL(req.url);
  if (u.hostname === "rpc.divyayuddha.games") {
    let j = null; try { j = JSON.parse(Buffer.from(req.body).toString("utf8")); } catch (e) {}
    for (const it of (Array.isArray(j) ? j : [j])) if (it) REC.items.push(JSON.stringify({ m: it.method, p: it.params }));
    const r2 = new ethers.FetchRequest(H.RPC); r2.method = req.method; r2.body = req.body; for (const [k, v] of req) r2.setHeader(k, v);
    return baseGetUrl(r2, signal);
  }
  if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return baseGetUrl(req, signal);
  throw new Error("refused by the suite: " + u.host);
});

// ── HARNESS TIME LIMITS (the 2026-11-30 stall): nothing in this suite waits without a limit. A receipt is read directly
//    (ethers' waitForTransaction never answered for a raw eth_sendTransaction on anvil — the screenshot script's stall);
//    every page visit has its own limit; a watchdog names the last progress line if the suite goes quiet for 4 minutes. ──
let LAST = "start";
function progress(label) { LAST = label; QUIET.t0 = Date.now(); console.log("  … " + label); }
const QUIET = { t0: Date.now(), ms: Number(process.env.DY_QUIET_MS) || 240000 };
setInterval(() => { if (Date.now() - QUIET.t0 > QUIET.ms) { console.log("  ✖ STALL — no progress for " + QUIET.ms / 1000 + " s after: " + LAST); process.exit(1); } }, Math.min(5000, Math.max(100, QUIET.ms / 4))).unref();
async function mined(provider, hash, label, ms) {
  const t0 = Date.now(), lim = ms || 30000;
  while (Date.now() - t0 < lim) { const r = await provider.getTransactionReceipt(hash); if (r) { if (r.status !== 1) throw new Error("REVERTED: " + label); return r; } await H.sleep(100); }
  throw new Error("NO RECEIPT in " + lim / 1000 + " s: " + label);
}
const done = async (txp, label) => { const tx = await txp; return mined(tx.provider || CHAIN.provider, tx.hash, label); };
const CHAIN = { provider: null };
const limit = (label, p, ms) => H.step(label, p, ms);
// ── the admin page in jsdom: admin.html's markup + its scripts in page order, then its inline mount() ──
async function adminPage(c, wallet, opts) {
  opts = opts || {};
  const errs = [];
  const vc = new VirtualConsole(); vc.on("jsdomError", (e) => errs.push(String(e && e.message)));
  const html = opts.htmlSrc != null ? opts.htmlSrc : READ("admin.html");
  const order = [];
  const markup = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/g, (m, attrs) => {
    const src = /\bsrc="([^"?]+)/.exec(attrs);
    if (src && !/^https?:/.test(src[1])) order.push(src[1]);
    return "";
  });
  const dom = new JSDOM(markup, { url: "https://divyayuddha.games/admin.html", pretendToBeVisual: true, runScripts: "outside-only", virtualConsole: vc });
  const w = dom.window;
  w.matchMedia = (q) => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  w.__fetches = [];
  w.fetch = (u) => { w.__fetches.push(String(u)); return Promise.reject(new Error("no fetch in the suite")); };
  w.ethers = ethers; w.TextEncoder = TextEncoder;
  // the download: capture what the page hands the browser to save (jsdom has no object URLs)
  w.__blobs = [];
  w.Blob = function (parts, o) { this.parts = parts; this.type = o && o.type; w.__blobs.push(this); };
  w.URL.createObjectURL = () => "blob:suite";
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () { w.__saved = { name: this.download, href: this.href }; };
  const eth = H.makeEthereum(wallet || { address: ethers.ZeroAddress }, c.provider);
  if (!wallet) eth.__wallet = null;
  eth.__log = [];
  const real = eth.request.bind(eth);
  eth.request = (a) => {
    eth.__log.push(JSON.stringify({ m: a.method, p: a.params || [] }));
    if (eth.__reject && a.method === "eth_sendTransaction") { eth.__reject = false; const e = new Error("User rejected the request."); e.code = 4001; return Promise.reject(e); }
    return real(a);
  };
  w.ethereum = eth;
  const chainId = Number((await c.provider.getNetwork()).chainId);
  const src = { "admin-config.js": opts.cfgSrc, "js/admin.js": opts.adminSrc };
  for (const f of order) {
    w.eval(src[f] != null ? src[f] : READ(f));
    if (f === "config.js") { w.DY_CONFIG.chain.id = chainId; w.DY_CONFIG.chain.idHex = "0x" + chainId.toString(16); }
    if (f === "admin-config.js") {
      w.DY_ADMIN_CONFIG.contracts.dycoin = c.addrs.dyc;   // the console's DYC is the test chain's (as on mainnet: the factory's own)
      if (opts.factory !== undefined) w.DY_ADMIN_CONFIG.contracts.lockerFactory = opts.factory;
      if (opts.factory) w.DY_ADMIN_CONFIG.contracts.timelock = opts.timelock || TIMELOCK;
      if (opts.patch) opts.patch(w.DY_ADMIN_CONFIG);   // phase 2: the claim, the switch, the test chain's contracts
    }
    if (f === "js/wallet.js") w.DYWallet.loadEthers = () => Promise.resolve(ethers);
  }
  w.DYAdmin.mount();
  return { dom, w, eth, errs };
}
const settledAdmin = async (h) => {
  await H.until(() => !/Checking wallet/.test(T(h.w, "#admin-status")) && !/Reading ownership/.test(T(h.w, "#gate-banner")), 25000, "the admin page to settle");
  if (h.w.document.querySelector("#vd-gate")) await H.until(() => !/Checking|Reading/.test(T(h.w, "#vd-gate")), 25000, "the Vested Drop gate");
  await H.sleep(2500);
};
let VISITS = 0;
async function visitAdmin(c, wallet, opts) {
  REC.items = [];
  const n = ++VISITS; progress("visit " + n + " (" + (opts && opts.htmlSrc ? "committed page" : "working page") + ", " + (wallet ? "owner" : "no wallet") + ")");
  const h = await limit("admin-page visit " + n, () => adminPage(c, wallet, opts), 60000);
  await limit("admin-page visit " + n + " settling", () => settledAdmin(h), 60000);
  const ls = {}; for (let i = 0; i < h.w.localStorage.length; i++) { const k = h.w.localStorage.key(i); ls[k] = h.w.localStorage.getItem(k); }
  return { h, snap: { dom: h.w.document.body.innerHTML.replace(/\?v=[\w.-]+/g, "?v=*"), wallet: h.eth.__log.slice(), reads: REC.items.slice(), ls: JSON.stringify(ls, Object.keys(ls).sort()), fetches: h.w.__fetches.map((u) => u.replace(/([?&]nb=)\d+/, "$1*")) } };   // the cache-buster is the clock (committed code)
}
const firstDiff = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i + ": " + String(a[i]).slice(0, 160) + "  ≠  " + String(b[i]).slice(0, 160); return "none"; };
const setVal = (w, sel, v) => { const e = w.document.querySelector(sel); e.value = v; };
async function chainP2() {
  const c = await H.chainPresale();
  const F = (n) => { const a = art(n); return new ethers.ContractFactory(a.abi, a.bytecode, c.owner); };
  const chainId = Number((await c.provider.getNetwork()).chainId);
  const factory = await F("LockerFactory").deploy(c.addrs.sale, c.addrs.owner); await factory.waitForDeployment();
  const fAddr = await factory.getAddress();
  const deployBlock = await c.provider.getBlockNumber();
  const nft = await F("AccessNFT").deploy(c.addrs.owner, "ipfs://torana/"); await nft.waitForDeployment();
  const old = await F("ToranaIcoClaim").deploy(c.addrs.sale, await nft.getAddress()); await old.waitForDeployment();
  const claim = await F("ToranaLockerClaim").deploy(await nft.getAddress(), fAddr, await old.getAddress()); await claim.waitForDeployment();
  CHAIN.provider = c.provider;
  await done(nft.setMinter(await old.getAddress(), true), "setMinter(old claim)"); await done(nft.setMinter(await claim.getAddress(), true), "setMinter(new claim)");
  await done(c.sale.setAllowlistSigner(c.addrs.owner), "setAllowlistSigner");   // the admin's connected wallet is the sale's signer (the Registry/Approve gate)
  const sign = (a) => makeSigner(OWNER_KEY, chainId, c.addrs.sale).sign(a);
  await c.provider.send("anvil_impersonateAccount", [c.addrs.owner]);
  const mk = async (hex) => { const w = new ethers.Wallet("0x" + hex.repeat(64), c.provider); await done(c.owner.sendTransaction({ to: w.address, value: 10n ** 18n }), "fund " + w.address);
    await c.provider.send("anvil_impersonateAccount", [w.address]); await done(c.usdt.mint(w.address, 1000n * DEC6), "mint USDT " + w.address); return w; };
  const send = async (from, to, data) => { const h = await c.provider.send("eth_sendTransaction", [{ from, to, data }]); await mined(c.provider, h, "send " + data.slice(0, 10) + " to " + to); };
  const IE = new ethers.Interface(["function approve(address,uint256)"]), IS = new ethers.Interface(["function buyWithStable(address,uint256,bytes,string)"]);
  const direct = async (w, usd) => { await send(w.address, c.addrs.usdt, IE.encodeFunctionData("approve", [c.addrs.sale, usd * DEC6])); await send(w.address, c.addrs.sale, IS.encodeFunctionData("buyWithStable", [c.addrs.usdt, usd * DEC6, await sign(w.address), ""])); };
  const viaLocker = async (w, usd) => { await send(w.address, c.addrs.usdt, IE.encodeFunctionData("approve", [fAddr, usd * DEC6])); await send(w.address, fAddr, factory.interface.encodeFunctionData("buyWithStable", [c.addrs.usdt, usd * DEC6, await sign(await factory.lockerOf(w.address))])); };
  const W1 = await mk("1"), W2 = await mk("2"), W3 = await mk("3"), W4 = await mk("4"), D = await mk("5"), W5 = await mk("6");
  await direct(W1, 150n);                    // a wallet-only buyer
  await viaLocker(W2, 120n);                 // a locker-only buyer
  await direct(W3, 50n); await viaLocker(W3, 80n);   // both ways: USD 130 together
  await direct(W4, 200n); await send(W4.address, await old.getAddress(), old.interface.encodeFunctionData("claimFor", [W4.address]));   // claimed at the OLD claim
  await done(c.dyc.mint(c.addrs.owner, 1000n * DEC), "mint DYC");
  await send(c.addrs.owner, c.addrs.dyc, IE.encodeFunctionData("approve", [fAddr, 500n * DEC]));
  await send(c.addrs.owner, fAddr, factory.interface.encodeFunctionData("drop", [D.address, 500n * DEC, ethers.encodeBytes32String("VD-20261201-01")]));   // a drop only
  return Object.assign(c, { chainId, factory, fAddr, deployBlock, nft, nAddr: await nft.getAddress(), old, oAddr: await old.getAddress(), claim, cAddr: await claim.getAddress(), sign, W1, W2, W3, W4, D, W5 });
}
function patchOf(c, opts) {
  return function (A) {
    A.contracts.dycoinSale = c.addrs.sale; A.contracts.vestingVault = c.addrs.vault; A.contracts.holderStaking = null;
    A.contracts.accessNFT = c.nAddr; A.contracts.toranaClaim = c.oAddr; A.deployBlock = 1; A.lockerDeployBlock = c.deployBlock;
    // VEST-100-1 PHASE 2 (runbook S7, 2026-12-03): the SHIPPED admin-config.js names the mainnet ToranaLockerClaim and switches
    // phase 2 on. Like every other mainnet address in the shipped config it is a fixture this harness replaces: a page built here
    // gets phase 2 OFF (no claim, the switch false) unless the test names its own — and `absent` removes both keys outright.
    if (opts.absent) { delete A.contracts.toranaLockerClaim; delete A.lockersBuy; return; }
    A.contracts.toranaLockerClaim = opts.claim !== undefined ? opts.claim : null;
    A.lockersBuy = opts.buy !== undefined ? opts.buy : false;
  };
}
async function findTorana(h) {
  H.click(h.w, "#torana-find");
  await H.until(() => /Read complete|Could not|busy/.test(T(h.w, "#torana-status")), 60000, "the Torana list");
}
async function loadReg(h, extra) {
  h.w.document.getElementById("registry-input").value = extra.join("\n");
  H.click(h.w, "#registry-load");
  await H.until(() => /wallet\(s\) read|Could not/.test(T(h.w, "#registry-count") + T(h.w, "#registry-results")), 90000, "the Registry");
}
async function approve(h, lines) {
  h.w.document.getElementById("approve-input").value = lines.join("\n");
  H.click(h.w, "#approve-sign");
  await H.until(() => /Done:/.test(T(h.w, "#approve-results")), 30000, "the approvals");
}
const sendsTo = (h) => h.eth.__log.map((s) => JSON.parse(s)).filter((o) => o.m === "eth_sendTransaction").map((o) => o.p[0]);

async function regRead(h, c, L2, LD) {
  await loadReg(h, [c.W1.address, c.W2.address, c.W3.address, L2, LD]);
  const rows = Array.from(h.w.document.querySelectorAll("#registry-results tbody tr")).filter((r) => !r.classList.contains("tot")).map((r) => Array.from(r.children).map((x) => x.textContent.trim()));
  const ar5 = rows.length === 3 && /Set aside/.test(T(h.w, "#registry-results")) && T(h.w, ".reg-setaside").indexOf("a locker — its purchases are shown on its person's row") >= 0;
  return { rows, ar5, ar5why: rows.length + " rows | " + T(h.w, ".reg-setaside") };
}
const APPROVE_LINE = "Presale passes are signed by the robot, for each buyer's own locker. Nothing is signed on this page.";
const MASTER_LINE = "Registry unlocked — you are the master. Reads on-chain only; nothing is signed.";
const LOCKED_LINE = "Registry locked — connect the master wallet, or the sale's allowlist signer wallet, to view purchases.";   // owner ruling 12, 1 Dec 2026
const SIGN_METHODS = /^(eth_signTypedData(_v[34])?|personal_sign|eth_sign)$/;
// AA2's reading: the panel offers no way to sign — no input, no button — and pressing everything it offers asks the wallet
// to sign nothing
async function approveRead(h) {
  const p = h.w.document.getElementById("panel-approve");
  const ctrls = Array.from(p.querySelectorAll("input,textarea,select,button"));
  const ta = p.querySelector("textarea"); if (ta) ta.value = "0x" + "11".repeat(20);
  const before = h.eth.__log.length;
  ctrls.filter((n) => n.tagName === "BUTTON").forEach((b) => { b.disabled = false; H.click(h.w, "#" + b.id); });
  await H.sleep(1500);
  const signs = h.eth.__log.slice(before).map((x) => JSON.parse(x).m).filter((m) => SIGN_METHODS.test(m));
  return { ok: ctrls.length === 0 && signs.length === 0, why: ctrls.length + " control(s): " + ctrls.map((n) => n.id || n.tagName).join(",") + " · sign requests " + signs.length };
}
const regGate = (h) => ({ status: T(h.w, "#registry-status"), load: !h.w.document.getElementById("registry-load").disabled, csv: !h.w.document.getElementById("registry-csv").disabled });
async function dropRead(h, c, LD) {
  await H.until(() => !h.w.document.getElementById("acc-review").disabled, 30000, "the Access Drop panel").catch(() => {});
  h.w.document.getElementById("acc-batch").value = [LD, c.W5.address].join("\n");
  H.click(h.w, "#acc-review");
  await H.until(() => T(h.w, "#acc-confirm").length > 0, 20000, "the review");
  const cf = T(h.w, "#acc-confirm");
  return { cf, ad1: cf.indexOf("this is a locker, not a wallet — a Torana goes to the person's own wallet") >= 0 && /Drop an Access NFT to 1 address/.test(cf) && cf.indexOf(c.W5.address) >= 0 };
}
async function run() {
  console.log("\n── VEST-100-1 · phase 2 part 3 · the admin pages ──");
  await H.preflight();
  for (const n of ["LockerFactory", "Locker", "ToranaLockerClaim", "ToranaIcoClaim", "AccessNFT"]) if (!fs.existsSync(path.join(H.OUT, n + ".sol", n + ".json"))) throw new Error("MISSING the " + n + " artifact — NOTHING WAS PROVEN");
  progress("building the test chain");
  const c = await limit("chainP2()", chainP2, 300000);
  progress("test chain ready");
  const OWNER = new ethers.Wallet(OWNER_KEY, c.provider);
  const OLD = { htmlSrc: HEAD("admin.html"), cfgSrc: HEAD("admin-config.js"), adminSrc: HEAD("js/admin.js") };
  const NEW = READ("js/admin.js");
  const LK = async (w) => ethers.getAddress(await c.factory.lockerOf(w.address));
  const BOTH = { factory: c.fAddr, patch: patchOf(c, { claim: c.cAddr, buy: true }) };

  // ═══ AS · THE THREE STATES ═══
  console.log("\n── AS · the three states ──");
  // PHASE 1 SITE STAGE 1 (2026-12-01): the shipped admin-config.js names the mainnet factory; "everything off" (AS1, AS2) is the
  // factory switched OFF (null) on both sides — the committed page vs the working code
  // VEST-100-1 PHASE 2 (runbook S7, 2026-12-03): the shipped admin-config.js names the ToranaLockerClaim and switches phase 2 on
  ok("AS0 · the shipped admin-config.js names the mainnet factory, the ToranaLockerClaim 0xd3287aF0…0831, and its phase-2 switch is on (S7)", /lockerFactory: "0x210b8e2B763Cda120e00D0ec527b183c00b1e45b",/.test(READ("admin-config.js")) && /toranaLockerClaim: "0xd3287aF09d2bAFc118abC97e4183043A9B770831",/.test(READ("admin-config.js")) && /lockersBuy: true,/.test(READ("admin-config.js")));
  // the chain reads are compared as a sorted list: every read, each the same number of times. Their ORDER is not compared —
  // the committed page sends some reads together (e.g. AccessNFT.owner() beside eth_blockNumber) and the order they reach the
  // chain is a race (measured: 1 run in 7, the committed page vs the off page, the same reads in a different order).
  const sortedReads = (r) => r.map((x) => JSON.stringify(x)).sort();
  const sameSnap = (a, b) => a.dom === b.dom && JSON.stringify(a.wallet) === JSON.stringify(b.wallet) && JSON.stringify(sortedReads(a.reads)) === JSON.stringify(sortedReads(b.reads)) && a.ls === b.ls && JSON.stringify(a.fetches) === JSON.stringify(b.fetches);
  const why = (a, b) => "dom " + (a.dom === b.dom) + " wallet " + firstDiff(a.wallet, b.wallet) + " reads " + firstDiff(sortedReads(a.reads), sortedReads(b.reads)) + " (" + a.reads.length + " vs " + b.reads.length + ") ls " + (a.ls === b.ls) + " fetches " + firstDiff(a.fetches, b.fetches);
  for (const [who, wallet] of [["the owner (sale signer + factory master)", OWNER], ["no wallet connected", null]]) {
    const base = await visitAdmin(c, wallet, Object.assign({}, OLD, { factory: null, patch: patchOf(c, {}) })); H.teardown(base.h);
    const now = await visitAdmin(c, wallet, { factory: null, patch: patchOf(c, {}) }); H.teardown(now.h);
    ok("AS1 · everything off, " + who + ": the admin page is the committed page (DOM, wallet requests, reads, storage)", sameSnap(base.snap, now.snap), why(base.snap, now.snap));
    const off2 = await visitAdmin(c, wallet, { factory: null, patch: patchOf(c, { claim: c.cAddr, buy: true }) }); H.teardown(off2.h);
    ok("AS2 · phase 2 asked for with no factory named, " + who + ": still the committed page", sameSnap(base.snap, off2.snap), why(base.snap, off2.snap));
  }
  const P1V = [["lockersBuy false", { claim: c.cAddr, buy: false }], ["no locker claim", { claim: null, buy: true }], ["lockersBuy not exactly true", { claim: c.cAddr, buy: "true" }], ["the keys absent", { absent: true }]];
  {
    const base = await visitAdmin(c, OWNER, Object.assign({}, OLD, { factory: c.fAddr, patch: patchOf(c, {}) })); H.teardown(base.h);
    const r = [];
    for (const [vn, o] of P1V) { const v = await visitAdmin(c, OWNER, { factory: c.fAddr, patch: patchOf(c, o) }); H.teardown(v.h); r.push(sameSnap(base.snap, v.snap) ? "" : vn + ": " + why(base.snap, v.snap)); }
    ok("AS3 · phase 1 on (the factory named), phase 2 off (four ways): the committed phase-1 admin page", r.every((x) => !x), r.filter(Boolean).join(" | "));
  }
  {
    // the panels' own output, phase 1 on and phase 2 off, against the committed code — the Registry, the Torana list, Approve
    const outOf = async (opts) => {
      const h = (await visitAdmin(c, OWNER, opts)).h;
      await loadReg(h, [c.W1.address, c.W2.address, await LK(c.W2)]);
      await findTorana(h);
      await approve(h, [c.W5.address]);
      const o = { reg: h.w.document.getElementById("registry-results").innerHTML, tl: h.w.document.getElementById("torana-list").innerHTML, tc: T(h.w, "#torana-count"),
        ap: h.w.document.getElementById("approve-results").innerHTML.replace(/0x[0-9a-f]{130}/g, "SIG"), sends: JSON.stringify(sendsTo(h)) };
      H.teardown(h); return o;
    };
    const base = await outOf(Object.assign({}, OLD, { factory: c.fAddr, patch: patchOf(c, {}) }));
    const now = await outOf({ factory: c.fAddr, patch: patchOf(c, { claim: c.cAddr, buy: false }) });
    ok("AS4 · phase 1 on, phase 2 off: the Registry rows, the Torana list and its counts, and Approve Buyers' output are the committed code's",
       base.reg === now.reg && base.tl === now.tl && base.tc === now.tc && base.ap === now.ap && base.sends === now.sends, JSON.stringify([base.reg === now.reg, base.tl === now.tl, base.tc === now.tc, base.ap === now.ap]));
  }

  // ═══ AR · THE PURCHASE REGISTRY ═══
  console.log("\n── AR · the Purchase Registry, both on ──");
  const L2 = await LK(c.W2), L3 = await LK(c.W3), LD = await LK(c.D);
  {
    const h = (await visitAdmin(c, OWNER, BOTH)).h;
    const R = await regRead(h, c, L2, LD), rows = R.rows;
    const hdr = Array.from(h.w.document.querySelectorAll("#registry-results thead th")).map((x) => x.textContent.trim());
    const byShort = (a) => rows.find((r) => r[0] === a.slice(0, 6) + "…" + a.slice(-4)) || rows.find((r) => r[0].indexOf(a.slice(2, 6)) >= 0);
    const r1 = byShort(c.W1.address), r2 = byShort(c.W2.address), r3 = byShort(c.W3.address);
    ok("AR1 · the table gains Locker · Locker bought · Locker total · Locker released", hdr.slice(6).join("|") === "Locker|Locker bought|Locker total|Locker released", hdr.join("|"));
    ok("AR2 · a wallet-only buyer (USD 150 direct, no locker yet): its own Bought 18,750; Locker, Locker bought, Locker total and Locker released all read \"—\", not a would-be address",
       r1 && r1[1] === "18,750" && r1.slice(6, 10).every((x) => x === "—") && (await c.factory.isLocker(await LK(c.W1))) === false, JSON.stringify(r1));
    ok("AR3 · a locker-only buyer (USD 120 through its locker): its own Bought 0; its locker bought 15,000 and holds 15,000 total, 0 released", r2 && r2[1] === "0" && r2[7] === "15,000" && r2[8] === "15,000" && r2[9] === "0", JSON.stringify(r2));
    ok("AR4 · both ways (USD 50 + USD 80): Bought 6,250 on the wallet, 10,000 in the locker", r3 && r3[1] === "6,250" && r3[7] === "10,000", JSON.stringify(r3));
    ok("AR5 · a locker is never a buyer row of its own: the two lockers pasted are set aside with the plain reason; three rows", R.ar5, R.ar5why);
    H.click(h.w, "#registry-csv");
    const csv = String(h.w.__blobs[h.w.__blobs.length - 1].parts.join(""));
    const lines = csv.trim().split("\n");
    ok("AR6 · the CSV gains locker, locker_bought_dyc, locker_total_dyc, locker_released_dyc — with the full locker address", lines[0] === "wallet,bought_dyc,liquid_dyc,vested_dyc,staked_dyc,rewards_dyc,locker,locker_bought_dyc,locker_total_dyc,locker_released_dyc"
       && lines.some((l) => l.indexOf(c.W2.address + ",0.0,") === 0 && l.indexOf("," + L2 + ",15000.0,15000.0,0.0") > 0) && lines.length === 4, lines.join(" / "));
    const tot = Array.from(h.w.document.querySelectorAll("#registry-results tr.tot td")).map((x) => x.textContent.trim());
    const w1line = lines.find((l) => l.indexOf(c.W1.address + ",") === 0) || "";
    ok("AR7 · the CSV gives the no-locker wallet four empty locker cells; the totals are unchanged (Bought 25,000 · locker bought 25,000 · locker total 25,000 · released 0)",
       /,18750\.0,[^,]*,[^,]*,[^,]*,[^,]*,,,,$/.test(w1line) && tot[1] === "25,000" && tot.slice(7, 10).join("|") === "25,000|25,000|0", w1line + " || " + tot.join("|"));
    const lockCells = Array.from(h.w.document.querySelectorAll("#registry-results td.reg-locker")), totLabel = h.w.document.querySelector("#registry-results tr.tot td");
    const sa = h.w.document.querySelector(".reg-setaside"), rs = h.w.document.getElementById("registry-status");
    ok("AR8 · the locker address and the total label never break across lines; the set-aside line is as bright as the status line (var(--flame-core)), not the dim note",
       lockCells.length === 3 && lockCells.every((x) => x.style.whiteSpace === "nowrap") && totLabel.style.whiteSpace === "nowrap" && /^TOTAL · 3 wallet\(s\)$/.test(totLabel.textContent)
       // jsdom drops a var() colour set through style.color, so the status line's unlocked colour is read from the code that sets it
       && !!sa && !sa.classList.contains("reg-note") && /(^|;)color:var\(--flame-core\)/.test(sa.getAttribute("style").replace(/\s+/g, ""))
       && /rst\.innerHTML = isMaster \? P2_COPY\.registryMaster : [^\n]*\n\s*rst\.style\.color = "var\(--flame-core\)";/.test(NEW) && /Registry unlocked/.test(T(h.w, "#registry-status")),
       (sa ? sa.getAttribute("style") : "no line") + " vs " + rs.getAttribute("style"));
    const st9 = h.w.document.getElementById("reg-p2-style"), css9 = st9 ? st9.textContent.replace(/\s+/g, "") : "";
    ok("AR9 · ten columns at 1366 wide: the phase-2 Registry drops the table's 640 px floor, tightens the cells, lets headings wrap — and the locker address and total label still never break",
       h.w.document.getElementById("panel-registry").classList.contains("reg-p2") && /table\.reg-table\{min-width:0;font-size:0\.72rem\}/.test(css9) && /th\{white-space:normal;padding:0\.3rem0\.25rem/.test(css9)
       && /#panel-registry\.reg-p2p\.hint\.mono,#panel-registry\.reg-p2#registry-status\{word-break:normal\}/.test(css9)   // part 4: the intro's code-styled phrase and the status line never break mid-word
       && /td\{padding:0\.35rem0\.25rem\}/.test(css9) && hdr.length === 10 && lockCells.every((x) => x.style.whiteSpace === "nowrap") && totLabel.style.whiteSpace === "nowrap", css9);
    H.teardown(h);
  }

  // ═══ AT · THE TORANA PANEL ═══
  console.log("\n── AT · the Torana panel, both on ──");
  {
    const h = (await visitAdmin(c, OWNER, BOTH)).h;
    await H.until(() => /Claims are/.test(T(h.w, "#torana-status")), 30000, "the claim switch");
    ok("AT0 · the switch line reads the NEW claim's minter (on)", /Claims are ON/.test(T(h.w, "#torana-status")));
    const intro = T(h.w, "#panel-torana p.hint");
    ok("AT5 · the panel's intro names the new claim: wallet and locker spend counted together, the Torana always to the person's own wallet never a locker, the off switch the new claim's minter",
       /ToranaLockerClaim/.test(intro) && /wallet and the person's locker are counted together/.test(intro) && /always goes to the person's own wallet, never to a locker/.test(intro)
       && /setMinter\(new claim, false\)/.test(intro) && !/ToranaIcoClaim mints/.test(intro), intro.slice(0, 200));
    await findTorana(h);
    const rows = Array.from(h.w.document.querySelectorAll("#torana-list tbody tr")).map((r) => ({ a: (r.querySelector(".torana-tick") || {}).getAttribute ? r.querySelector(".torana-tick") && r.querySelector(".torana-tick").getAttribute("data-addr") : null, t: r.textContent.replace(/\s+/g, " ") }));
    const txt = T(h.w, "#torana-list");
    const low = txt.toLowerCase(), has = (w) => low.indexOf(w.slice(0, 6).toLowerCase()) >= 0 && low.indexOf(w.slice(-4).toLowerCase()) >= 0;   // the list shows short lowercase addresses
    ok("AT1 · the people listed: W1, W2, W3, W4 — no locker address, and the drop-only person (a LockerCreated alone) is not a buyer",
       rows.length === 4 && [c.W1, c.W2, c.W3, c.W4].every((w) => has(w.address)) && !has(L2) && !has(L3) && !has(c.D.address) && !has(LD), rows.map((r) => r.t).join(" | "));
    const tick = Array.from(h.w.document.querySelectorAll(".torana-tick")).map((e) => e.getAttribute("data-addr").toLowerCase()).sort();
    ok("AT2 · the standing is the NEW claim's: W1 (USD 150), W2 (USD 120 through its locker) and W3 (USD 130 across both) eligible; W4 'claimed at the old claim'",
       JSON.stringify(tick) === JSON.stringify([c.W1.address, c.W2.address, c.W3.address].map((a) => a.toLowerCase()).sort()) && /claimed at the old claim/.test(txt) && /\$120\.00/.test(txt) && /\$130\.00/.test(txt), T(h.w, "#torana-count"));
    // claim for W2 only
    Array.from(h.w.document.querySelectorAll(".torana-tick")).forEach((e) => { e.checked = e.getAttribute("data-addr").toLowerCase() === c.W2.address.toLowerCase(); e.dispatchEvent(new h.w.Event("change")); });
    h.w.confirm = () => true;
    H.click(h.w, "#torana-claim-these");
    await H.until(() => /Done:/.test(T(h.w, "#torana-results")), 60000, "the claim");
    const s = sendsTo(h);
    ok("AT3 · Claim for these sends claimFor(W2) — the PERSON — to the NEW claim, with the gas limit 502,658 (135,105 × 1.5 + the 300,000 routed envelope)",
       s.length === 1 && s[0].to.toLowerCase() === c.cAddr.toLowerCase() && s[0].data.toLowerCase().indexOf(c.W2.address.slice(2).toLowerCase()) > 0 && BigInt(s[0].gas) === 502658n
       && (await c.nft.balanceOf(c.W2.address)) === 1n && (await c.nft.balanceOf(L2)) === 0n, JSON.stringify(s.map((x) => [x.to, x.gas])));
    ok("AT4 · nothing is ever sent to the old claim, and no transaction carries a locker address", !sendsTo(h).some((x) => x.to.toLowerCase() === c.oAddr.toLowerCase()) && !sendsTo(h).some((x) => x.data.toLowerCase().indexOf(L2.slice(2).toLowerCase()) >= 0));
    H.teardown(h);
  }

  // ═══ AA · APPROVE BUYERS (owner ruling R1) ═══
  console.log("\n── AA · Approve Buyers, both on ──");
  {
    const h = (await visitAdmin(c, OWNER, BOTH)).h;
    const p = h.w.document.getElementById("panel-approve");
    const kids = Array.from(p.children).map((n) => n.tagName + ":" + n.textContent.replace(/\s+/g, " ").trim());
    const head0 = /<h2>([^<]*)<\/h2>/.exec(HEAD("admin.html").slice(HEAD("admin.html").indexOf('id="panel-approve"')))[1];
    const line1 = p.querySelector("p.ap2-robot");
    ok("AA1 · the panel keeps its heading and says one line: \"" + APPROVE_LINE + "\" — in the status line's colour (var(--flame-core))",
       kids.length === 2 && kids[0] === "H2:" + head0.replace(/&amp;/g, "&") && kids[1] === "P:" + APPROVE_LINE && !!line1 && line1.getAttribute("style") === "color:var(--flame-core)", kids.join(" | ") + " | " + (line1 && line1.getAttribute("style")));
    const A = await approveRead(h);
    ok("AA2 · no sign request can be made from the panel: no input and no button in it, and nothing asked of the wallet", A.ok, A.why);
    ok("AA3 · the phase-2 signing path and its words are gone from the code (no runApproveP2, approveLocker, \"Its locker (the pass is for this)\", \"signed for the locker\", \"signed for their lockers\")",
       !/runApproveP2|approveLocker|Its locker \(the pass is for this\)|signed for the locker|signed for their lockers/.test(NEW), "");
    H.teardown(h);
  }

  // ═══ AG · THE REGISTRY GATE (owner ruling R2) — the sale's signer is now someone else, as on mainnet (the robot's key) ═══
  console.log("\n── AG · the Registry gate: the master, not the signer ──");
  await mined(c.provider, await c.provider.send("eth_sendTransaction", [{ from: c.addrs.owner, to: c.addrs.sale, data: c.sale.interface.encodeFunctionData("setAllowlistSigner", [c.W5.address]) }]), "setAllowlistSigner(another key)");
  {
    const h = (await visitAdmin(c, OWNER, BOTH)).h;
    const g = regGate(h), intro = T(h.w, "#panel-registry p.hint");
    const R = await regRead(h, c, L2, LD);
    ok("AG1 · the master (not the signer) opens the Registry: \"" + MASTER_LINE + "\"; the intro's gate sentence names the signer or the master; the rows read",
       g.status === MASTER_LINE && g.load && /Gated on this wallet == the sale's allowlistSigner or this wallet == the locker factory's master\./.test(intro) && !/same as Approve Buyers/.test(intro) && R.ar5,
       JSON.stringify(g) + " | " + intro.slice(-160));
    H.teardown(h);
  }
  const agOther = async (adminSrc) => {
    const h = (await visitAdmin(c, c.W1, Object.assign({}, BOTH, adminSrc ? { adminSrc } : {}))).h;
    const g = regGate(h); H.teardown(h); return g;
  };
  {
    const g = await agOther();
    ok("AG2 · any other wallet (neither the signer nor the master) stays locked: the Registry's buttons off, and the ruled line \"" + LOCKED_LINE + "\" (no \"Expected\" address)", !g.load && !g.csv && g.status === LOCKED_LINE, JSON.stringify(g));
  }
  {
    // phase 1 on, phase 2 off, the master is not the signer: the committed gate (locked), byte for byte
    const base = await visitAdmin(c, OWNER, Object.assign({}, OLD, { factory: c.fAddr, patch: patchOf(c, {}) })); H.teardown(base.h);
    const now = await visitAdmin(c, OWNER, { factory: c.fAddr, patch: patchOf(c, { claim: c.cAddr, buy: false }) }); H.teardown(now.h);
    ok("AG3 · phase 2 off: the master who is not the signer sees the committed page (the Registry and Approve Buyers locked, as before)",
       sameSnap(base.snap, now.snap) && /Registry locked/.test(base.snap.dom), why(base.snap, now.snap));
  }

  // ═══ AD · THE ACCESS DROP ═══
  console.log("\n── AD · the Access Drop, both on ──");
  {
    const h = (await visitAdmin(c, OWNER, BOTH)).h;
    const D = await dropRead(h, c, LD);
    ok("AD1 · a deployed locker is refused with the plain reason; the wallet beside it still goes to the confirm step (1 address)", D.ad1, D.cf.slice(0, 300));
    H.teardown(h);
    const p1 = (await visitAdmin(c, OWNER, { factory: c.fAddr, patch: patchOf(c, {}) })).h;
    await H.until(() => !p1.w.document.getElementById("acc-review").disabled, 30000, "the Access Drop panel").catch(() => {});
    p1.w.document.getElementById("acc-batch").value = [LD, c.W5.address].join("\n");
    H.click(p1.w, "#acc-review");
    await H.until(() => T(p1.w, "#acc-confirm").length > 0, 20000, "the review");
    ok("AD2 · with phase 2 off the Access Drop is as before (both addresses go to the confirm step; nothing else changes)", /Drop an Access NFT to 2 addresses/.test(T(p1.w, "#acc-confirm")));
    H.teardown(p1);
  }

  // ═══ AB · PLANTED BUGS ═══
  console.log("\n── AB · planted bugs ──");
  const mutate = (from, to) => { if (NEW.indexOf(from) < 0) throw new Error("mutation anchor missing: " + from.slice(0, 70)); return NEW.replace(from, to); };
  {
    const h = (await visitAdmin(c, OWNER, Object.assign({}, BOTH, { adminSrc: mutate("people[owners[b] || b] = 1;", "people[b] = 1;") }))).h;
    await findTorana(h);
    ok("AB1 · a locker listed as a buyer (the mapping removed) is caught: the list shows a locker address — AT1 would be red", T(h.w, "#torana-list").toLowerCase().indexOf(L2.slice(0, 6).toLowerCase()) >= 0 && T(h.w, "#torana-list").toLowerCase().indexOf(L2.slice(-4).toLowerCase()) >= 0);
    H.teardown(h);
  }
  {
    const h = (await visitAdmin(c, OWNER, Object.assign({}, BOTH, { adminSrc: mutate("var claim = P2_ON ? new ethersRef.Contract(P2_CLAIM, TCLAIM2_ABI, signer) :", "var claim = P2_ON ? new ethersRef.Contract(c.toranaClaim, TCLAIM2_ABI, signer) :") }))).h;
    await findTorana(h);
    Array.from(h.w.document.querySelectorAll(".torana-tick")).forEach((e) => { e.checked = e.getAttribute("data-addr").toLowerCase() === c.W3.address.toLowerCase(); e.dispatchEvent(new h.w.Event("change")); });
    h.w.confirm = () => true;
    H.click(h.w, "#torana-claim-these");
    await H.until(() => /Done:/.test(T(h.w, "#torana-results")), 60000, "the claim").catch(() => {});
    const toOld = h.eth.__log.map((s) => JSON.parse(s)).filter((o) => (o.m === "eth_sendTransaction" || o.m === "eth_call") && o.p[0] && String(o.p[0].to).toLowerCase() === c.oAddr.toLowerCase() && String(o.p[0].data).slice(0, 10) === c.old.interface.getFunction("claimFor").selector);
    ok("AB2 · the old claim used for the claims is caught: claimFor goes to the old claim — AT4 would be red", toOld.length > 0);
    H.teardown(h);
  }
  {
    progress("AB3 — Approve Buyers given a planted bug");
    const h = (await visitAdmin(c, OWNER, Object.assign({}, BOTH, { adminSrc: mutate('if (n.tagName !== "H2") ap.removeChild(n);', 'if (n.tagName !== "H2" && !n.querySelector("#approve-sign")) ap.removeChild(n);') }))).h;
    const A = await approveRead(h);
    ok("AB3 · the sign button still reachable in phase 2 is caught: AA2 turns red (" + A.why + ")", !A.ok && !!h.w.document.querySelector("#panel-approve #approve-sign"), A.why);
    H.teardown(h);
  }
  {
    progress("AB4 — the Registry given a planted bug");
    const h = (await visitAdmin(c, OWNER, Object.assign({}, BOTH, { adminSrc: mutate("wallets = wallets.filter(function (w, i) { return !isL[i]; });", "/* planted: lockers kept as rows */") }))).h;
    const R = await regRead(h, c, L2, LD);
    ok("AB4 · the Registry giving a pasted locker its own row is caught: AR5 turns red (" + R.rows.length + " rows)", !R.ar5 && R.rows.length === 5, R.ar5why);
    H.teardown(h);
  }
  {
    progress("AB5 — the Access Drop given a planted bug");
    const h = (await visitAdmin(c, OWNER, Object.assign({}, BOTH, { adminSrc: mutate("if (P2_ON && kind === \"access\") {", "if (false && P2_ON && kind === \"access\") {") }))).h;
    const D = await dropRead(h, c, LD);
    ok("AB5 · the Access Drop letting a deployed locker through is caught: AD1 turns red (the locker reaches the confirm step)", !D.ad1 && D.cf.indexOf(LD) >= 0 && /Drop an Access NFT to 2 addresses/.test(D.cf), D.cf.slice(0, 200));
    H.teardown(h);
  }
  {
    progress("AB6 — the Registry gate given a planted bug");
    const g = await agOther(mutate("isMaster = !!master && eq(master, me);", "isMaster = true;"));
    ok("AB6 · the Registry unlocking for everyone is caught: AG2 turns red (another wallet's Load button on)", g.load && !/^Registry locked/.test(g.status), JSON.stringify(g));
  }
  {
    progress("AB7 — the Registry's locked line given a planted bug");
    const g = await agOther(mutate("rst.innerHTML = P2_COPY.registryLocked;", "rst.innerHTML = \"<span class='bad'>Registry locked</span> — connect the sale's allowlist signer wallet to view purchases. Expected: <span class='mono'>\" + shortAddr(signer) + \"</span>.\";"));
    ok("AB7 · the old locked line (signer only, with an \"Expected\" address) back in phase 2 is caught: AG2 turns red", g.status !== LOCKED_LINE && /Expected/.test(g.status), g.status);
  }
  console.log("\n" + (fail === 0 ? "ALL GREEN" : "FAILURES") + " — " + pass + "/" + (pass + fail));
  process.exit(fail === 0 ? 0 : 1);
}
run().catch((e) => { console.error(e); process.exit(1); });
