"use strict";
// VEST-100-1 PHASE 2, PART 2 (owner's prompt 2026-11-30) — PORTAL PURCHASES INTO LOCKERS, proven on the REAL dashboard and
// report pages (jsdom) against the REAL DYCoinSale, VestingVault, LockerFactory (the committed recipe, web3 f9289ab), Locker,
// AccessNFT, ToranaIcoClaim and ToranaLockerClaim on a throwaway anvil chain. The approval bot's pass door is stubbed and signs
// exactly as the bot does with LOCKERS=on (its own signer module, for lockerOf(wallet), reply {wallet, locker, sig}).
//   S · THE THREE STATES — everything off: the dashboard and the report byte-identical to the committed pages (DOM, ordered
//       reads, wallet requests, storage); phase 1 on, phase 2 off (five ways): identical to the committed phase-1 pages
//   P · both on: the pass (asked for the wallet, checked against the factory's lockerOf, kept under a key naming the locker;
//       the old pass and the published list never read), Buy DYC through the factory on USDT and USDC (approve the factory
//       for the EXACT amount only if needed, simulate, buyWithStable), 100% into the locker, the ruled words, the combined
//       USD 25,000 limit, the 530,000 gas budget, no staking offer, the Torana through the new claim, the floor bypass, the
//       feed, the card (two parts; "Locked coin" for every wallet); the report (people, held incl. purchases, the vault line)
//   B · planted bugs: the pass check, the fallback, the combined limit, the exact approval — each caught
//   K · PART 4 (owner ruling 9, 1 Dec 2026) — THE KEPT PASS: a pass the sale refuses (NotAllowlisted at the buy's simulation)
//       is dropped and asked for again ONCE; the locker panel and the old 15% panel (Rollback B's road); a second refusal shows
//       the existing message with no loop; a pass the sale accepts, or a refusal for any other reason, never asks again;
//       planted bugs B5 (never dropped) and B6 (asked again on any refusal)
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
const DATE = "1 December 2026";
const HEADLINE = "100% locked. Released in 24 months from exchange listing.";
const DETAIL = "Everything you buy is held for you in your own locker. Nothing arrives liquid. After DYC lists on an exchange, one twenty-fourth becomes collectable each month for 24 months.";
// BUY-NOTE-1 (owner, 2026-12-02) — the note at the top of the buy panel with both switches on (DETAIL above is no longer shown there)
const NOTE = ["This is the DYC coin sale (ICO).",
  "Coins bought here are locked in your own locker. Nothing is released until DYC lists on an exchange. After that, one twenty-fourth is released each month for 24 months.",
  "Buying DYC to play? Use the Store instead. The Torana bundle or a Top Up gives you DYC you can use at the tables straight away.",
  "Go to the Store"];
const LIVE_PANEL = "4214006";   // the commit live when BUY-NOTE-1 was built: with phase 2 off the buy panel must be its markup, byte for byte
const VAULT_LINE = "Since " + DATE + ", every purchase made on this site is held in full in the buyer's own locker. Purchases made before " + DATE + " keep their original terms: 15% at purchase and 85% vesting across the two years after listing.";
const OLD_SPLIT = /15% Liquid|85% Vesting|15% lands in your wallet|85% into vesting|to your wallet now|Activate staking|activate staking/;
const dycOut = (usd6) => (usd6 * 10n ** 12n * DEC) / (8n * 10n ** 15n);   // the presale price: $0.008
const baseGetUrl = ethers.FetchRequest.createGetUrlFunc();
const REC = { items: [], http: 0 };
ethers.FetchRequest.registerGetUrl(async (req, signal) => {
  const u = new URL(req.url);
  if (u.hostname === "rpc.divyayuddha.games") {
    let j = null; try { j = JSON.parse(Buffer.from(req.body).toString("utf8")); } catch (e) {}
    // part 2: the read host may be told to refuse getLogs on one address (as the proxy does for an address it does not serve)
    if (REC.refuseLogsAt && j && !Array.isArray(j) && j.method === "eth_getLogs" && String(((j.params || [])[0] || {}).address || "").toLowerCase() === REC.refuseLogsAt.toLowerCase()) {
      REC.http++; REC.items.push(JSON.stringify({ m: j.method, p: j.params, refused: true }));
      const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: j.id, error: { code: -32602, message: "address not served" } }));
      return { statusCode: 200, statusMessage: "OK", headers: { "content-type": "application/json" }, body: new Uint8Array(body) };
    }
    REC.http++;
    for (const it of (Array.isArray(j) ? j : [j])) if (it) REC.items.push(JSON.stringify({ m: it.method, p: it.params }));
    const r2 = new ethers.FetchRequest(H.RPC); r2.method = req.method; r2.body = req.body; for (const [k, v] of req) r2.setHeader(k, v);
    return baseGetUrl(r2, signal);
  }
  if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return baseGetUrl(req, signal);
  throw new Error("refused by the suite: " + u.host);
});
const MC3 = new ethers.Interface(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])"]);
const SEL_STATUS = ethers.id("statusOf(address)").slice(0, 10);
function innerSelectors() {
  const out = [];
  for (const s of REC.items) {
    const o = JSON.parse(s), d = String(((o.p || [])[0] || {}).data || "");
    if (o.m === "eth_call" && d.slice(0, 10) === "0x82ad56cb") MC3.decodeFunctionData("aggregate3", d)[0].forEach((c) => out.push(c.callData.slice(0, 10)));
  }
  return out;
}
const singleCalls = () => REC.items.map((s) => JSON.parse(s)).filter((o) => o.m === "eth_call" && String(((o.p || [])[0] || {}).data || "").slice(0, 10) !== "0x82ad56cb");

// ── the chain: the presale stack, the factory, and three wallets ──
async function lockChain() {
  const c = await H.chainPresale();
  const F = (n) => { const a = art(n); return new ethers.ContractFactory(a.abi, a.bytecode, c.owner); };
  const chainId = Number((await c.provider.getNetwork()).chainId);
  const factory = await F("LockerFactory").deploy(c.addrs.sale, c.addrs.owner); await factory.waitForDeployment();
  const fAddr = await factory.getAddress();
  const passFor = (a) => makeSigner(c.signer.privateKey, chainId, c.addrs.sale).sign(a);
  const A = c.player;                                                           // an earlier purchase only
  const B = new ethers.Wallet("0x" + "7".repeat(64), c.provider);               // a locker only
  const C = new ethers.Wallet("0x" + "8".repeat(64), c.provider);               // both
  for (const w of [B, C]) {
    await (await c.owner.sendTransaction({ to: w.address, value: 10n ** 18n })).wait();
    await c.provider.send("anvil_impersonateAccount", [w.address]);   // the page's wallet shim sends through anvil (eth_sendTransaction)
  }
  await (await c.usdt.mint(C.address, 1000n * DEC6)).wait();
  const buy = async (w, usd) => {
    const n = new ethers.NonceManager(w);
    await (await c.usdt.connect(n).approve(c.addrs.sale, usd * DEC6)).wait();
    await (await c.sale.connect(n).buyWithStable(c.addrs.usdt, usd * DEC6, await passFor(w.address), "")).wait();
  };
  await buy(A, 120n); await buy(C, 200n);
  // the master's drops (the master here is the deployer), each with a ruled reference id
  await (await c.dyc.mint(c.addrs.owner, 28800n * DEC)).wait();
  await (await c.dyc.approve(fAddr, 28800n * DEC)).wait();
  await (await factory.drop(B.address, 24000n * DEC, ethers.encodeBytes32String("VD-20261127-01"))).wait();
  await (await factory.drop(C.address, 4800n * DEC, ethers.encodeBytes32String("VD-20261127-02"))).wait();
  return Object.assign(c, { factory, fAddr, A, B, C });
}
function page(c, wallet, opts) {
  opts = opts || {};
  return H.dashboardPage(c, wallet, Object.assign({
    shippedRoads: true,
    contracts: { dycoinSale: c.addrs.sale, vestingVault: c.addrs.vault, usdt: c.addrs.usdt, usdc: c.addrs.usdc },
    ls: { "dymf::config": JSON.stringify({ deployBlock: 1 }) },
  }, opts));
}
const settled = async (w) => {
  await H.until(() => /\d/.test(T(w, "#liq-amt")) && !/Reading|Loading|Scanning/i.test(T(w, "#tx-status")) && T(w, "#tx-body").length > 0
    && !/Connect your wallet/.test(T(w, "#vest-body")), 25000, "the dashboard to settle");
  await H.sleep(2500);
};
// one visit: the DOM, the ordered read requests, the wallet's requests and localStorage
async function visit(c, wallet, opts) {
  REC.items = []; REC.http = 0;
  const h = await page(c, wallet, opts);
  const wcalls = [];
  const real = h.eth.request.bind(h.eth);
  h.eth.request = (a) => { wcalls.push(JSON.stringify({ m: a.method, p: a.params || [] })); return real(a); };
  let hung = false;
  if (opts && opts.__mayHang) { await settled(h.w).catch(() => { hung = true; }); } else await settled(h.w);
  const ls = {}; for (let i = 0; i < h.w.localStorage.length; i++) { const k = h.w.localStorage.key(i); ls[k] = h.w.localStorage.getItem(k); }
  const snap = { vest: h.w.document.querySelector("#vest-body").innerHTML, dom: h.w.document.body.innerHTML.replace(/\?v=[\w.-]+/g, "?v=*"), reads: REC.items.slice(), http: REC.http, wallet: wcalls, ls: JSON.stringify(ls, Object.keys(ls).sort()), hung: hung };
  return { h, snap };
}
const firstDiff = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i + ": " + String(a[i]).slice(0, 160) + "  ≠  " + String(b[i]).slice(0, 160); return "none"; };

// ── part 2: the REPORT page in jsdom — report.html's real markup and the real scripts in page order (no wallet) ──
async function reportPage(c, opts) {
  opts = opts || {};
  const { JSDOM } = require(path.join(SITE, "tests", "node_modules", "jsdom"));
  const html = opts.htmlSrc != null ? opts.htmlSrc : fs.readFileSync(path.join(SITE, "report.html"), "utf8");
  const body = (html.split(/<body[^>]*>/)[1] || "").split("</body>")[0];
  const dom = new JSDOM(`<!doctype html><body class="dash report">${body}</body>`, { url: "https://divyayuddha.games/report.html", pretendToBeVisual: true, runScripts: "outside-only" });
  const w = dom.window;
  w.ethers = ethers; w.TextEncoder = TextEncoder;
  w.fetch = () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null), text: () => Promise.resolve("") });
  w.localStorage.setItem("dymf::config", JSON.stringify({ deployBlock: 1 }));
  const run = (p) => w.eval(fs.readFileSync(path.join(SITE, p), "utf8"));
  run("config.js");
  if (opts.mfSrc != null) w.eval(opts.mfSrc); else run("mf-config.js");
  // PHASE 1 SITE STAGE 2 (2026-12-01): the SHIPPED mf-config.js switches the lockers on with the MAINNET factory, which does not
  // exist on this test chain. Like every other mainnet address in the shipped config, it is a fixture this harness replaces:
  // a page built here gets the lockers switched OFF unless the test names its own (opts.lockers).
  w.DY_MF_CONFIG.lockers = opts.lockers || { on: false, factory: null, deployBlock: null, buy: false, claim: null, buyFrom: null };
  const chainId = Number((await c.provider.getNetwork()).chainId);
  w.DY_CONFIG.chain.id = chainId; w.DY_CONFIG.chain.idHex = "0x" + chainId.toString(16);
  w.DY_MF_CONFIG.contracts.dycoin = c.addrs.dyc;
  for (const k of ["holderStaking", "roiRedemption"]) w.DY_MF_CONFIG.contracts[k] = null;
  w.DY_MF_CONFIG.contracts.dycoinSale = c.addrs.sale; w.DY_MF_CONFIG.contracts.vestingVault = c.addrs.vault;
  run("js/wallet.js");
  if (opts.repSrc != null) w.eval(opts.repSrc); else run("js/report.js");
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  w.DYReport.mount();   // report.html's inline boot
  return { dom, w };
}
async function visitReport(c, opts) {
  REC.items = []; REC.http = 0;
  const h = await reportPage(c, opts);
  await H.until(() => /Total DYC sold/.test(T(h.w, "#sale-body")) && /Currently vesting/.test(T(h.w, "#vault-body")) && /read just now/.test(T(h.w, "#rep-updated")), 25000, "the report to settle");
  await H.sleep(1500);
  const ls = {}; for (let i = 0; i < h.w.localStorage.length; i++) { const k = h.w.localStorage.key(i); ls[k] = h.w.localStorage.getItem(k); }
  return { h, snap: { dom: h.w.document.body.innerHTML.replace(/\?v=[\w.-]+/g, "?v=*"), reads: REC.items.slice(), http: REC.http, ls: JSON.stringify(ls, Object.keys(ls).sort()) } };
}


// ── the chain: the presale stack, the factory, the Torana (AccessNFT + the old and the new claim) and five wallets ──
async function buyChain() {
  const c = await H.chainPresale();
  const F = (n) => { const a = art(n); return new ethers.ContractFactory(a.abi, a.bytecode, c.owner); };
  const chainId = Number((await c.provider.getNetwork()).chainId);
  const factory = await F("LockerFactory").deploy(c.addrs.sale, c.addrs.owner); await factory.waitForDeployment();
  const fAddr = await factory.getAddress();
  const nft = await F("AccessNFT").deploy(c.addrs.owner, "ipfs://torana/"); await nft.waitForDeployment();
  const oldClaim = await F("ToranaIcoClaim").deploy(c.addrs.sale, await nft.getAddress()); await oldClaim.waitForDeployment();
  const claim = await F("ToranaLockerClaim").deploy(await nft.getAddress(), fAddr, await oldClaim.getAddress()); await claim.waitForDeployment();
  await (await nft.setMinter(await oldClaim.getAddress(), true)).wait();
  await (await nft.setMinter(await claim.getAddress(), true)).wait();
  const signFor = (a) => makeSigner(c.signer.privateKey, chainId, c.addrs.sale).sign(a);
  const mk = async (hex) => { const w = new ethers.Wallet("0x" + hex.repeat(64), c.provider); await (await c.owner.sendTransaction({ to: w.address, value: 10n ** 18n })).wait();
    await c.provider.send("anvil_impersonateAccount", [w.address]); await (await c.usdt.mint(w.address, 30000n * DEC6)).wait(); await (await c.usdc.mint(w.address, 1000n * DEC6)).wait(); return w; };
  const P = await mk("9");        // buys through the page (phase 2)
  const Q = await mk("a");        // an earlier direct purchase, then a locker purchase
  const R = await mk("b");        // near the combined limit (a direct USD 24,850)
  const N = await mk("c");        // nothing at all
  const direct = async (w, usd) => { const n = new ethers.NonceManager(w);
    await (await c.usdt.connect(n).approve(c.addrs.sale, usd * DEC6)).wait();
    await (await c.sale.connect(n).buyWithStable(c.addrs.usdt, usd * DEC6, await signFor(w.address), "")).wait(); };
  await direct(Q, 120n); await direct(R, 24850n);
  return Object.assign(c, { chainId, factory, fAddr, nft, nAddr: await nft.getAddress(), oldClaim, oAddr: await oldClaim.getAddress(), claim, cAddr: await claim.getAddress(), signFor, direct, P, Q, R, N });
}
const P1 = (c) => ({ on: true, factory: c.fAddr, deployBlock: 1 });
const BOTH = (c) => Object.assign(P1(c), { buy: true, claim: c.cAddr, buyFrom: DATE });
// the pass door, as the approval bot answers with LOCKERS=on (mode: ok | wrongLocker | refuse | down), and two PART 4 modes:
// "wallet" — the bot with LOCKERS=off ({wallet, sig} for the raw wallet: the old panel, Rollback B) · "stale" — a locker pass
// signed by a key the sale does not name (what a pass kept from before a signer change looks like)
const OTHER_KEY = "0x" + "7".repeat(64);
function passDoor(c, mode, seen) {
  return { "/presale/voucher": async (init) => {
    seen.calls++;
    if (mode === "down") return { __throw: true };
    if (mode === "refuse") return { __status: 403, body: { refused: "NOT_ELIGIBLE" } };
    const wallet = JSON.parse(init.body).wallet;
    if (mode === "wallet") return { wallet, sig: await c.signFor(wallet) };
    if (mode === "stale") { const locker = await c.factory.lockerOf(wallet); return { wallet, locker, sig: await makeSigner(OTHER_KEY, c.chainId, c.addrs.sale).sign(locker) }; }
    const locker = mode === "wrongLocker" ? await c.factory.lockerOf(ethers.Wallet.createRandom().address) : await c.factory.lockerOf(wallet);
    return { wallet, locker, sig: await c.signFor(locker) };
  } };
}
function contractsOf(c) { return { dycoinSale: c.addrs.sale, vestingVault: c.addrs.vault, usdt: c.addrs.usdt, usdc: c.addrs.usdc, toranaClaim: c.oAddr, accessNFT: c.nAddr }; }
const DOOR = "https://bot.test/presale/voucher";
async function buyPage(c, wallet, opts) {
  opts = opts || {};
  const seen = { calls: 0 };
  const svc = Object.assign({}, passDoor(c, opts.mode || "ok", seen), opts.allowlist ? { "allowlist": () => opts.allowlist } : {});
  REC.items = []; REC.http = 0;
  const h = await page(c, wallet, Object.assign({ svc, presaleVoucherUrl: DOOR, contracts: contractsOf(c), lockers: opts.lockers || BOTH(c) }, opts.page || {}));
  return { h, w: h.w, eth: h.eth, seen };
}
const buyBody = (w) => T(w, "#buy-body");
async function calcReady(w) { await w.DYWallet.connect(); await H.until(() => !!w.document.getElementById("buy-go") || !!w.document.getElementById("buy-unreachable") || !!w.document.getElementById("buy-refused"), 25000, "the buy panel"); }
function typeAmt(w, v) { const i = w.document.getElementById("buy-amt"); i.value = v; i.dispatchEvent(new w.Event("input")); }
const sends = (eth) => eth.__calls.filter((m) => m === "eth_sendTransaction").length;

let S6_PANEL = null;   // S6's panel reader, reused by the planted bug B7
async function run() {
  console.log("\n── VEST-100-1 · phase 2 part 2 · portal purchases into lockers ──");
  await H.preflight();
  for (const n of ["Locker", "LockerFactory", "ToranaLockerClaim", "ToranaIcoClaim", "AccessNFT"]) if (!fs.existsSync(path.join(H.OUT, n + ".sol", n + ".json"))) throw new Error("MISSING the " + n + " artifact (run `forge build` in the web3 contracts/) — NOTHING WAS PROVEN");
  const c = await buyChain();
  const NEW = fs.readFileSync(path.join(SITE, "js/dashboard.js"), "utf8");
  const OLDD = { htmlSrc: HEAD("dashboard.html"), mfSrc: HEAD("mf-config.js"), dashSrc: HEAD("js/dashboard.js") };
  const ROLD = { htmlSrc: HEAD("report.html"), mfSrc: HEAD("mf-config.js"), repSrc: HEAD("js/report.js") };
  const fullContracts = contractsOf(c);
  const sameSnap = (a, b) => a.dom === b.dom && JSON.stringify(a.reads) === JSON.stringify(b.reads) && a.http === b.http && JSON.stringify(a.wallet) === JSON.stringify(b.wallet) && a.ls === b.ls;
  const why = (a, b) => "dom " + (a.dom === b.dom) + " reads " + firstDiff(a.reads, b.reads) + " wallet " + firstDiff(a.wallet || [], b.wallet || []) + " ls " + (a.ls === b.ls);

  // ═══ S · THE THREE STATES ═══
  console.log("\n── S · the three states ──");
  const P2OFF = [["buy false", Object.assign(P1(c), { buy: false, claim: c.cAddr, buyFrom: DATE })], ["no claim", Object.assign(P1(c), { buy: true, claim: null, buyFrom: DATE })],
    ["no date", Object.assign(P1(c), { buy: true, claim: c.cAddr, buyFrom: "" })], ["buy not exactly true", Object.assign(P1(c), { buy: "true", claim: c.cAddr, buyFrom: DATE })], ["the keys absent", P1(c)]];
  for (const [who, wallet] of [["Q (an earlier purchase)", c.Q], ["N (nothing)", c.N]]) {
    const base = await visit(c, wallet, Object.assign({}, OLDD, { contracts: fullContracts })); H.teardown(base.h);
    const now = await visit(c, wallet, { contracts: fullContracts }); H.teardown(now.h);
    ok("S1 · everything off, " + who + ": the dashboard is the committed page (DOM, " + now.snap.reads.length + " reads in order, wallet requests, storage)", sameSnap(base.snap, now.snap), why(base.snap, now.snap));
    const off2 = await visit(c, wallet, { contracts: fullContracts, lockers: Object.assign({ on: false, factory: c.fAddr, deployBlock: 1 }, { buy: true, claim: c.cAddr, buyFrom: DATE }) }); H.teardown(off2.h);
    ok("S2 · phase 2 asked for while phase 1 is off, " + who + ": still the committed page", sameSnap(base.snap, off2.snap), why(base.snap, off2.snap));
    const base1 = await visit(c, wallet, Object.assign({}, OLDD, { contracts: fullContracts, lockers: P1(c) })); H.teardown(base1.h);
    const r = [];
    for (const [vn, L] of P2OFF) { const v = await visit(c, wallet, { contracts: fullContracts, lockers: L }); H.teardown(v.h); r.push(sameSnap(base1.snap, v.snap) ? "" : vn + ": " + why(base1.snap, v.snap)); }
    ok("S3 · phase 1 on, phase 2 off (buy false · no claim · no date · buy not exactly true · the keys absent), " + who + ": the committed phase-1 dashboard", r.every((x) => !x), r.filter(Boolean).join(" | "));
  }
  // S6 · BUY-NOTE-1: with lockers.buy false (and with everything off) the buy panel's markup is the live commit's, byte for byte
  {
    const LIVE = (f) => execSync("git show " + LIVE_PANEL + ":" + f, { cwd: SITE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const LV = { htmlSrc: LIVE("dashboard.html"), mfSrc: LIVE("mf-config.js"), dashSrc: LIVE("js/dashboard.js") };
    const panelOf = async (lockers, src) => { const p = await buyPage(c, c.N, { mode: "wallet", lockers: lockers, page: src || {} }); await calcReady(p.w); await H.sleep(800);
      const html = p.w.document.getElementById("buy-panel").innerHTML; H.teardown(p.h); return html; };
    const r = [];
    for (const [vn, L] of [["buy false", Object.assign(P1(c), { buy: false, claim: c.cAddr, buyFrom: DATE })], ["everything off", { on: false, factory: c.fAddr, deployBlock: 1 }]]) {
      const live = await panelOf(L, LV), now = await panelOf(L);
      r.push(live === now && /15% Liquid/.test(now) && now.indexOf("buy-ico-note") < 0 ? "" : vn + ": " + (live === now ? "same but not the 15/85 panel" : "differs at " + [...now].findIndex((ch, i) => ch !== live[i])));
    }
    ok("S6 · BUY-NOTE-1: phase 2 off (buy false · everything off), the buy panel's markup is " + LIVE_PANEL + "'s byte for byte — the 15/85 panel, no note", r.every((x) => !x), r.filter(Boolean).join(" | "));
    S6_PANEL = panelOf;
  }
  {
    const base = await visitReport(c, ROLD); H.teardown(base.h);
    const now = await visitReport(c, {}); H.teardown(now.h);
    ok("S4 · everything off: the report is the committed page (DOM, " + now.snap.reads.length + " reads, storage)", sameSnap(base.snap, now.snap), why(base.snap, now.snap));
    const base1 = await visitReport(c, Object.assign({}, ROLD, { lockers: P1(c) })); H.teardown(base1.h);
    const r = [];
    for (const [vn, L] of P2OFF) { const v = await visitReport(c, { lockers: L }); H.teardown(v.h); r.push(sameSnap(base1.snap, v.snap) ? "" : vn + ": " + why(base1.snap, v.snap)); }
    ok("S5 · phase 1 on, phase 2 off (five ways): the committed phase-1 report", r.every((x) => !x), r.filter(Boolean).join(" | "));
  }

  // ═══ P · BOTH ON ═══
  console.log("\n── P · both switches on: the buy panel ──");
  const L_P = ethers.getAddress(await c.factory.lockerOf(c.P.address));
  {
    // an OLD per-wallet pass (valid for the raw wallet) and a published list entry are planted: neither may be read
    const oldKey = "dy::presaleVoucher:" + c.P.address.toLowerCase();
    const oldPass = JSON.stringify({ wallet: c.P.address, sig: await c.signFor(c.P.address) });
    const p = await buyPage(c, c.P, { allowlist: [{ wallet: c.P.address, sig: await c.signFor(c.P.address) }], page: { ls: { "dymf::config": JSON.stringify({ deployBlock: 1 }), [oldKey]: oldPass } } });
    const w = p.w;
    await calcReady(w);
    const b = buyBody(w);
    ok("P1 · the pass is asked for the WALLET (one call) although an old pass is held; the published list is never fetched; the calculator shows the ruled headline and none of the 15/85 words",
       p.seen.calls === 1 && !w.__fetches.some((u) => /allowlist/.test(u)) && b.indexOf(HEADLINE) >= 0 && !OLD_SPLIT.test(b), b.slice(0, 300));
    // BUY-NOTE-1: the note, its four parts in order, all above the headline; the old detail line gone from the panel
    const note = w.document.getElementById("buy-ico-note");
    const parts = note ? [T(w, "#buy-ico-note .buy-reg-title")].concat([...note.querySelectorAll("p")].map((e) => e.textContent.replace(/\s+/g, " ").trim()), [T(w, "#buy-ico-store")]) : [];
    const order = b.indexOf(NOTE[0]) >= 0 && NOTE.every((x, i) => i === 0 || b.indexOf(x) > b.indexOf(NOTE[i - 1])) && b.indexOf(NOTE[3]) < b.indexOf(HEADLINE);
    ok("P1b · BUY-NOTE-1: the note heads the panel — \"" + NOTE[0] + "\", the locker sentence, \"Buying DYC to play? …\", \"Go to the Store\" — in that order, above the headline; the detail line is gone from the panel",
       note && note === w.document.getElementById("buy-body").firstElementChild && JSON.stringify(parts) === JSON.stringify(NOTE) && order && b.indexOf(DETAIL) < 0 && !w.document.querySelector("#buy-body .buy-narrate"), JSON.stringify(parts));
    const lk = w.document.getElementById("buy-ico-store"), bq = note && note.querySelector("b");
    ok("P1c · BUY-NOTE-1: the link opens the Store (store.html#bundle, in this tab); the first line and \"Buying DYC to play?\" stand out (the title face, the burnished gold)",
       !!lk && lk.tagName === "A" && lk.getAttribute("href") === "store.html#bundle" && !lk.getAttribute("target") && !!bq && bq.textContent === "Buying DYC to play?" && /--gold-burnished/.test(bq.getAttribute("style") || "")
       && w.document.querySelector("#buy-ico-note .buy-reg-title") !== null, lk && lk.outerHTML);
    const stored = JSON.parse(w.localStorage.getItem("dymf::lockerPass::" + L_P.toLowerCase()) || "null");
    ok("P2 · the pass is kept under a key that names the LOCKER the factory reports ({wallet, locker, sig}); the old key is left as it was",
       stored && stored.wallet === c.P.address && stored.locker === L_P && ethers.verifyTypedData({ name: "DYCoinSale", version: "1", chainId: c.chainId, verifyingContract: c.addrs.sale },
         { Allowlisted: [{ name: "wallet", type: "address" }] }, { wallet: L_P }, stored.sig) === c.signer.address && w.localStorage.getItem(oldKey) === oldPass);
    const chips = [...w.document.querySelectorAll(".buy-coin-chip")].map((e) => e.getAttribute("data-coin")).join(",");
    ok("P3 · the coins are USDT and USDC only (no POL road)", chips === "usdt,usdc" && !/POL/.test(T(w, ".buy-coin")), chips);
    typeAmt(w, "100");
    ok("P4 · USD 100 → the single tile shows the whole 12,500 DYC (nothing liquid)", T(w, "#split-lock") === T(w, "#buy-dyc") && /12,500/.test(T(w, "#split-lock")), T(w, "#split-lock"));
    const before = { u: await c.usdt.balanceOf(c.P.address), d: await c.dyc.balanceOf(c.P.address) };
    H.click(w, "#buy-go");
    await H.until(() => !!w.document.getElementById("buy-done"), 40000, "the purchase");
    const st = await c.factory.statusOf(c.P.address);
    const allow = await c.usdt.allowance(c.P.address, c.fAddr);
    const out = dycOut(100n * DEC6);
    ok("P5 · Buy DYC: two prompts (approve the factory, buy); 100% into the locker — the wallet's DYC unchanged, the locker holds 12,500 DYC, the sale counts the LOCKER's spend",
       sends(p.eth) === 2 && (await c.dyc.balanceOf(c.P.address)) === before.d && st[1] === out && (await c.sale.presaleSpentUsdE18(L_P)) === 100n * DEC && (await c.sale.presaleSpentUsdE18(c.P.address)) === 0n
       && before.u - (await c.usdt.balanceOf(c.P.address)) === 100n * DEC6, "prompts " + sends(p.eth) + " locker total " + st[1]);
    ok("P6 · the approval was EXACT: the factory's allowance is 0 after the buy", allow === 0n, String(allow));
    const after = buyBody(w);
    ok("P7 · after the buy: no staking offer at all; the Torana line reads the NEW claim (USD 100 through the locker: on its way)",
       !w.document.getElementById("buy-stake") && !/Activate|activate staking|earning/.test(after) && /Your Torana is on its way/.test(after), after);
    await H.until(() => /into your locker/.test(T(w, "#feed-body") + T(w, "#feed")), 30000, "the feed row").catch(() => {});
    const feed = T(w, "#feed-body") + T(w, "#feed");
    ok("P8 · the feed shows the purchase into the locker ('Received 12,500.00 DYC into your locker')", /Received 12,500(\.00)? DYC into your locker/.test(feed), feed.slice(0, 300));
    H.teardown(p.h);
  }
  {
    // the approve only if needed: a wallet that already allowed the factory enough gets ONE prompt; the allowance it set is used exactly
    await (await c.usdt.connect(c.N).approve(c.fAddr, 300n * DEC6)).wait();
    const p = await buyPage(c, c.N);
    await calcReady(p.w); typeAmt(p.w, "100"); H.click(p.w, "#buy-go");
    await H.until(() => !!p.w.document.getElementById("buy-done"), 40000, "the purchase");
    ok("P9 · approve only if needed: an existing allowance means ONE prompt (the buy), and the factory took exactly USD 100 of it",
       sends(p.eth) === 1 && (await c.usdt.allowance(c.N.address, c.fAddr)) === 200n * DEC6, "prompts " + sends(p.eth));
    H.teardown(p.h);
    const q = await buyPage(c, c.N);
    await calcReady(q.w); H.click(q.w, ".buy-coin-chip[data-coin='usdc']"); await H.sleep(200); typeAmt(q.w, "150"); H.click(q.w, "#buy-go");
    await H.until(() => !!q.w.document.getElementById("buy-done"), 40000, "the USDC purchase");
    const stN = await c.factory.statusOf(c.N.address);
    ok("P10 · USDC through the factory: approve (exact) + buy; the locker now holds both purchases (12,500 + 18,750 DYC); USDC allowance 0",
       sends(q.eth) === 2 && stN[1] === dycOut(100n * DEC6) + dycOut(150n * DEC6) && (await c.usdc.allowance(c.N.address, c.fAddr)) === 0n, "prompts " + sends(q.eth) + " total " + stN[1]);
    H.teardown(q.h);
  }
  {
    // the combined limit: R bought USD 24,850 directly — 150 remain for the wallet and its locker together
    const p = await buyPage(c, c.R);
    await calcReady(p.w); typeAmt(p.w, "200");
    const go = p.w.document.getElementById("buy-go");
    ok("P11 · the combined limit on the page: USD 200 over the USD 150 left disables Buy DYC and says so (draft line)",
       go.disabled && T(p.w, "#buy-min") === "Your wallet and your locker together can buy up to USD 25,000 in this round. You can buy up to USD 150.00 more.", T(p.w, "#buy-min"));
    typeAmt(p.w, "150");
    ok("P12 · USD 150 (the room exactly) is allowed", !p.w.document.getElementById("buy-go").disabled && T(p.w, "#buy-min") === "");
    let refused = null;
    const asR = async (to, data) => { const h = await c.provider.send("eth_sendTransaction", [{ from: c.R.address, to, data }]); await c.provider.waitForTransaction(h); };
    const iE = new ethers.Interface(["function approve(address,uint256) returns (bool)"]);
    await asR(c.addrs.usdt, iE.encodeFunctionData("approve", [c.fAddr, 200n * DEC6]));
    const fI = new ethers.Interface(["function buyWithStable(address,uint256,bytes) returns (uint256)", "error AboveCombinedMax(uint256 combinedUsdE18, uint256 maxUsdE18)"]);
    let name = null;
    try { await c.provider.call({ from: c.R.address, to: c.fAddr, data: fI.encodeFunctionData("buyWithStable", [c.addrs.usdt, 200n * DEC6, await c.signFor(await c.factory.lockerOf(c.R.address))]) }); }
    catch (e) { refused = e; try { name = fI.parseError(e.data || (e.info && e.info.error && e.info.error.data)).name; } catch (_) {} }
    ok("P13 · the factory itself refuses the same USD 200 (AboveCombinedMax) — the page's limit is the chain's", !!refused && name === "AboveCombinedMax", String(name));
    await asR(c.addrs.usdt, iE.encodeFunctionData("approve", [c.fAddr, 0n]));
    H.teardown(p.h);
  }
  {
    const p = await buyPage(c, c.Q, { mode: "wrongLocker" });
    await calcReady(p.w);
    ok("P14 · THE PASS CHECK: a reply whose locker is not the factory's lockerOf(wallet) is refused — no Buy button, nothing stored, nothing signed",
       !p.w.document.getElementById("buy-go") && !!p.w.document.getElementById("buy-unreachable") && !p.w.localStorage.getItem("dymf::lockerPass::" + (await c.factory.lockerOf(c.Q.address)).toLowerCase()) && sends(p.eth) === 0, buyBody(p.w));
    H.teardown(p.h);
    const d = await buyPage(c, c.Q, { mode: "down", allowlist: [{ wallet: c.Q.address, sig: await c.signFor(c.Q.address) }] });
    await calcReady(d.w);
    ok("P15 · NO FALLBACK: the door down and a published pass for the wallet — the page does not buy with it (unreachable, Try again; the list never fetched)",
       !d.w.document.getElementById("buy-go") && T(d.w, "#buy-unreachable") === "We couldn't reach the presale service — please try again in a moment." && !d.w.__fetches.some((u) => /allowlist/.test(u)));
    H.teardown(d.h);
  }
  const SRC_GAS = NEW;
  ok("P16 · the gas: the locker buy sends with 530,000 — the approval bot's LOCKER_BUY_GAS, one number",
     /var GAS_LOCKER_BUY = 530000;/.test(SRC_GAS) && /fac\.buyWithStable\(coin\.addr, amt, sig, gasOv\(fo, GAS_LOCKER_BUY\)\)/.test(SRC_GAS) && /buyGas: GAS_LOCKER_BUY/.test(SRC_GAS)
     && /const LOCKER_BUY_GAS = 530000n;/.test(fs.readFileSync(path.join(H.W3, "services", "approval-bot", "src", "gas.js"), "utf8")));

  console.log("\n── P · both on: the card, the floor bypass, the Torana card ──");
  {
    // Q: an earlier direct purchase, now a locker purchase through the page
    const p = await buyPage(c, c.Q);
    await calcReady(p.w); typeAmt(p.w, "100"); H.click(p.w, "#buy-go");
    await H.until(() => !!p.w.document.getElementById("buy-done"), 40000, "Q's purchase");
    H.teardown(p.h);
    const v = await visit(c, c.Q, { contracts: fullContracts, lockers: BOTH(c) });
    const vb = T(v.h.w, "#vest-body"), sub = T(v.h.w, "#card-vesting .bcard-sub");
    ok("P17 · the card for a wallet with an earlier purchase AND a locker purchase: two parts ('Earlier purchase', 'Locker' with the locked amount), subtitle 'Locked coin'",
       /Earlier purchase/.test(vb) && /Locker/.test(vb) && /12,500/.test(vb) && /Locked\. Released in 24 months from exchange listing\./.test(vb) && sub === "Locked coin", sub + " | " + vb.slice(0, 260));
    H.teardown(v.h);
    const n = await visit(c, c.N, { contracts: fullContracts, lockers: BOTH(c) }); H.teardown(n.h);
    const nn = await visit(c, ethers.Wallet.createRandom().connect(c.provider), { contracts: fullContracts, lockers: BOTH(c) });
    ok("P18 · the PROPOSAL for a wallet with no locker once phase 2 is on: the subtitle reads 'Locked coin' too (every new purchase is locked in full); phase 1 alone keeps the page's own words",
       T(nn.h.w, "#card-vesting .bcard-sub") === "Locked coin", T(nn.h.w, "#card-vesting .bcard-sub"));
    H.teardown(nn.h);
    const p1v = await visit(c, ethers.Wallet.createRandom().connect(c.provider), { contracts: fullContracts, lockers: P1(c) });
    ok("P19 · …and with phase 1 alone a wallet with no locker keeps 'Presale purchase lockup (85%)'", T(p1v.h.w, "#card-vesting .bcard-sub") === "Presale purchase lockup (85%)");
    H.teardown(p1v.h);
    const fb = await visit(c, c.P, { contracts: fullContracts, lockers: BOTH(c) });
    const fbOff = await visit(c, c.P, { contracts: fullContracts, lockers: P1(c) });
    ok("P20 · the staking-floor bypass counts a locker purchase: P bought only through its locker — an ICO buyer with phase 2 on, not with phase 1 alone",
       fb.h.w.DYDash._isIcoBuyer() === true && fbOff.h.w.DYDash._isIcoBuyer() === false, fb.h.w.DYDash._isIcoBuyer() + " / " + fbOff.h.w.DYDash._isIcoBuyer());
    H.teardown(fb.h); H.teardown(fbOff.h);
    const tq = await visit(c, c.Q, { contracts: fullContracts, lockers: BOTH(c) });
    const tqt = T(tq.h.w, "#torana-body");
    ok("P21 · the Torana card reads the NEW claim: Q (USD 120 direct + USD 100 locker, never claimed) is offered its own claim", /Claim my Torana/.test(tqt) && !!tq.h.w.document.getElementById("torana-claim"), tqt);
    if (tq.h.w.document.getElementById("torana-claim")) {
      H.click(tq.h.w, "#torana-claim");
      await H.until(() => tq.h.w.document.querySelector("#ov-confirm").classList.contains("show"), 15000, "the claim confirm").catch(() => {});
      H.click(tq.h.w, "#ov-confirm-go");
      await H.until(async () => (await c.nft.balanceOf(c.Q.address)) === 1n, 30000, "the self-claim").catch(() => {});
    }
    ok("P22 · the self-claim goes to the NEW claim: Q holds one Torana, minted by ToranaLockerClaim", (await c.nft.balanceOf(c.Q.address)) === 1n && (await c.claim.claimed(c.Q.address)) === true && (await c.oldClaim.claimed(c.Q.address)) === false);
    H.teardown(tq.h);
  }

  console.log("\n── P · both on: the report ──");
  {
    // a drop too, so "held in lockers" is drops + purchases
    await (await c.dyc.mint(c.addrs.owner, 1000n * DEC)).wait();
    await (await c.dyc.approve(c.fAddr, 1000n * DEC)).wait();
    await (await c.factory.drop(c.N.address, 1000n * DEC, ethers.encodeBytes32String("VD-20261201-01"))).wait();
    const on = await visitReport(c, { lockers: BOTH(c) }), p1 = await visitReport(c, { lockers: P1(c) });
    const fig = (h, label) => { const r = [...h.w.document.querySelectorAll(".rep-figrow")].find((e) => e.textContent.indexOf(label) === 0); return r ? r.querySelector("b").textContent : null; };
    // direct buyers: the chain's own player? (chainPresale funds c.player but it buys nothing here) Q, R direct; lockers: P, N, Q
    ok("P23 · buyers are PEOPLE: Q (direct AND locker) counts once — 4 people (P, Q, R, N) against phase 1's 5 addresses",
       fig(on.h, "Buyers") === "4" && fig(p1.h, "Buyers") === "5", fig(on.h, "Buyers") + " vs " + fig(p1.h, "Buyers"));
    const heldOn = fig(on.h, "Held in lockers"), heldP1 = fig(p1.h, "Held in lockers");
    const purchases = dycOut(100n * DEC6) * 3n + dycOut(150n * DEC6);   // P 100 · N 100 + 150 · Q 100
    ok("P24 · 'Held in lockers' now includes the locker purchases (" + ethers.formatUnits(purchases + 1000n * DEC, 18) + " DYC = 1,000 dropped + the purchases); phase 1 counts the drop alone",
       heldOn === Number(ethers.formatUnits(purchases + 1000n * DEC, 18)).toLocaleString(undefined, { maximumFractionDigits: 0 }) + " DYC" && heldP1 === "1,000 DYC", heldOn + " | " + heldP1);
    ok("P25 · the sale's own totals are untouched by the switch (DYC sold, raised)",
       T(on.h.w, ".rep-big") === T(p1.h.w, ".rep-big") && [...on.h.w.document.querySelectorAll(".rep-raised .rep-figrow")].map((e) => e.textContent).join() === [...p1.h.w.document.querySelectorAll(".rep-raised .rep-figrow")].map((e) => e.textContent).join());
    const vb = T(on.h.w, "#vault-body");
    ok("P26 · the vault's sentence is the ruled one with the go-live date; the 85%-of-every-purchase sentence is gone", vb.indexOf(VAULT_LINE) >= 0 && !/85% of every purchase vests/.test(vb), vb);
    ok("P27 · no sentence false for a new purchase on the report or in the buy panel (no '85% of every purchase', no 15/85 tiles or narration)",
       !/85% of every purchase|15% lands|85% into vesting/.test(T(on.h.w, "body")));
    H.teardown(on.h); H.teardown(p1.h);
  }

  // ═══ K · THE KEPT PASS (part 4, owner ruling 9) ═══
  console.log("\n── K · a kept pass the sale refuses ──");
  const freshBuyer = async (hex) => { const w = new ethers.Wallet("0x" + hex.repeat(64 / hex.length), c.provider); await (await c.owner.sendTransaction({ to: w.address, value: 10n ** 18n })).wait();
    await c.provider.send("anvil_impersonateAccount", [w.address]); await (await c.usdt.mint(w.address, 1000n * DEC6)).wait(); return w; };
  const staleSig = (a) => makeSigner("0x" + "8".repeat(64), c.chainId, c.addrs.sale).sign(a);   // the KEPT pass's key (≠ the door's stale key, so a second simulation really runs)
  const failText = (w) => w.document.getElementById("ov-fail").classList.contains("show") ? T(w, "#ov-fail-msg") : "";
  const settle = (w, ms) => H.until(() => !!w.document.getElementById("buy-done") || w.document.getElementById("ov-fail").classList.contains("show"), ms || 40000, "the buy settles");
  const PASS_REFUSED_P2 = "Your presale pass doesn't match your locker. Refresh the page to get a new pass, then try again.";
  const PASS_REFUSED_OLD = "This wallet can't buy in the presale. If you think this is a mistake, contact us.";
  const kRun = async (hex, opts) => {   // a buyer with a STALE kept pass (signed by a key the sale does not name), then Buy DYC USD 100
    const B = await freshBuyer(hex), L = ethers.getAddress(await c.factory.lockerOf(B.address));
    const ls = opts.old ? { ["dy::presaleVoucher:" + B.address.toLowerCase()]: JSON.stringify({ wallet: B.address, sig: await staleSig(B.address) }) }
      : { ["dymf::lockerPass::" + L.toLowerCase()]: JSON.stringify({ wallet: B.address, locker: L, sig: await staleSig(L) }) };
    const p = await buyPage(c, B, { mode: opts.mode, lockers: opts.old ? P1(c) : undefined, page: Object.assign({ ls: Object.assign({ "dymf::config": JSON.stringify({ deployBlock: 1 }) }, ls) }, opts.dashSrc ? { dashSrc: opts.dashSrc } : {}) });
    await calcReady(p.w);
    const before = p.seen.calls;
    typeAmt(p.w, "100"); H.click(p.w, "#buy-go");
    await settle(p.w).catch(() => {});
    if (!p.w.document.getElementById("buy-done")) await H.sleep(4000);   // the refusal path explains itself after a 2.5 s re-read
    const r = { B, L, p, asked: p.seen.calls - before, done: !!p.w.document.getElementById("buy-done"), fail: failText(p.w), sends: sends(p.eth),
      kept: p.w.localStorage.getItem(opts.old ? "dy::presaleVoucher:" + B.address.toLowerCase() : "dymf::lockerPass::" + L.toLowerCase()) };
    H.teardown(p.h);
    return r;
  };
  {
    const r = await kRun("e1", { mode: "ok" });
    const kept = JSON.parse(r.kept || "null"), st = await c.factory.statusOf(r.B.address);
    ok("K1 · the locker panel: a kept pass the sale refuses is dropped, the bot is asked ONCE, the fresh pass buys — 12,500 DYC into the locker, and the fresh pass is kept",
       r.done && r.asked === 1 && st[1] === dycOut(100n * DEC6) && kept && kept.sig !== (await staleSig(r.L)) && kept.locker === r.L, JSON.stringify({ done: r.done, asked: r.asked, fail: r.fail }));
  }
  {
    const r = await kRun("e2", { mode: "stale" });
    ok("K2 · the fresh pass refused too: the existing message, the bot asked exactly once (no loop), no buy sent, nothing in the locker",
       !r.done && r.fail === PASS_REFUSED_P2 && r.asked === 1 && (await c.factory.statusOf(r.B.address))[1] === 0n, JSON.stringify({ fail: r.fail, asked: r.asked, sends: r.sends }));
  }
  {
    const r = await kRun("e3", { mode: "wallet", old: true });
    ok("K3 · Rollback B's road — the OLD 15% panel (phase 2 off): a kept wallet pass the sale refuses is dropped, asked for once, and the fresh pass buys (15/85 to the wallet)",
       r.done && r.asked === 1 && (await c.vault.grantedTo(r.B.address)) > 0n && JSON.parse(r.kept || "{}").sig === (await c.signFor(r.B.address)), JSON.stringify({ done: r.done, asked: r.asked, fail: r.fail }));
  }
  {
    const r = await kRun("e4", { mode: "refuse", old: true });
    ok("K4 · the old panel, no fresh pass to be had (the bot refuses): the existing message, asked once, nothing bought",
       !r.done && r.fail === PASS_REFUSED_OLD && r.asked === 1 && (await c.vault.grantedTo(r.B.address)) === 0n, JSON.stringify({ fail: r.fail, asked: r.asked }));
  }
  {
    // a pass the sale ACCEPTS: nothing is asked again at the buy (the page behaves exactly as before)
    const B = await freshBuyer("e5");
    const p = await buyPage(c, B);
    await calcReady(p.w); const before = p.seen.calls; typeAmt(p.w, "100"); H.click(p.w, "#buy-go"); await settle(p.w);
    ok("K5 · a pass the sale accepts: the buy goes through and the bot is NOT asked again", !!p.w.document.getElementById("buy-done") && p.seen.calls === before, "asked " + (p.seen.calls - before));
    H.teardown(p.h);
  }
  const k6 = async (dashSrc) => {
    // a refusal for ANOTHER reason: the room is used up between the render and the buy (a direct buy lands meanwhile) — the
    // factory refuses AboveCombinedMax; the kept pass is fine and must not be dropped or asked for again
    const B = await freshBuyer(dashSrc ? "e7" : "e6");
    await (await c.usdt.mint(B.address, 25000n * DEC6)).wait();
    const p = await buyPage(c, B, dashSrc ? { page: { dashSrc } } : {});
    await calcReady(p.w); typeAmt(p.w, "100");
    const nm = new ethers.NonceManager(B);   // the direct buy that uses up the room, landing after the page was drawn
    await (await c.usdt.connect(nm).approve(c.addrs.sale, 24950n * DEC6)).wait();
    await (await c.sale.connect(nm).buyWithStable(c.addrs.usdt, 24950n * DEC6, await c.signFor(B.address), "")).wait();
    const before = p.seen.calls; H.click(p.w, "#buy-go"); await settle(p.w).catch(() => {}); await H.sleep(4000);
    const r = { asked: p.seen.calls - before, done: !!p.w.document.getElementById("buy-done"), fail: failText(p.w) };
    H.teardown(p.h); return r;
  };
  {
    const r = await k6();
    ok("K6 · a refusal for another reason (AboveCombinedMax): the kept pass is not dropped and the bot is NOT asked again; the factory's own words show", !r.done && r.asked === 0 && r.fail.length > 0, JSON.stringify(r));
  }

  // ═══ B · PLANTED BUGS ═══
  console.log("\n── B · planted bugs ──");
  const mutate = (from, to) => { if (NEW.indexOf(from) < 0) throw new Error("mutation anchor missing: " + from.slice(0, 70)); return NEW.replace(from, to); };
  {
    const r = await kRun("e8", { mode: "ok", dashSrc: mutate("        if (!ns || ns === sig) throw e;\n", "        if (true) throw e;\n") });
    ok("B5 · the kept pass never replaced (the fresh pass ignored): K1 turns red — no purchase", !r.done && (await c.factory.statusOf(r.B.address))[1] === 0n, JSON.stringify({ done: r.done, asked: r.asked }));
  }
  {
    const r = await k6(mutate("if (!isPresale || !passRefused(e)) throw e;", "if (!isPresale) throw e;"));
    ok("B6 · asked again on ANY refusal: K6 turns red — the bot is asked although the pass was fine", r.asked === 1, JSON.stringify(r));
  }
  {
    const src = mutate("if (!eqA(j.locker, locker)) return { state: \"mismatch\" };", "");
    const p = await buyPage(c, c.R, { mode: "wrongLocker", page: { dashSrc: src } });
    await calcReady(p.w);
    ok("B1 · the pass check removed: a pass for another locker is accepted (the Buy button appears) — P14 would be red", !!p.w.document.getElementById("buy-go"));
    H.teardown(p.h);
  }
  {
    const src = mutate("}).catch(function () { return { state: \"unavailable\" }; });   // no fallback on this road: nothing else is read",
      "}).catch(function () { return loadAllowlist().then(function () { var v = voucherFor(me); return v ? { state: \"ok\", v: { wallet: v.wallet, locker: locker, sig: v.sig } } : { state: \"unavailable\" }; }); });");
    const p = await buyPage(c, c.R, { mode: "down", allowlist: [{ wallet: c.R.address, sig: await c.signFor(c.R.address) }], page: { dashSrc: src } });
    await calcReady(p.w);
    ok("B2 · a fallback to the published list: the page offers a buy with the raw wallet's pass — P15 would be red", !!p.w.document.getElementById("buy-go") && p.w.__fetches.some((u) => /allowlist/.test(u)));
    H.teardown(p.h);
  }
  {
    const src = mutate("var over = phase2On() && buyState.lk && ok && usdt * 1000000000000n > buyState.lk.room;", "var over = false;");
    const p = await buyPage(c, c.R, { page: { dashSrc: src } });
    await calcReady(p.w); typeAmt(p.w, "200");
    ok("B3 · the combined limit removed: USD 200 over the room is allowed on the page — P11 would be red", !p.w.document.getElementById("buy-go").disabled);
    H.teardown(p.h);
  }
  {
    const src = mutate("return tok.approve.staticCall(F, amt).then(function () {   // the EXACT amount — never more\n                  return tok.approve(F, amt, gasOv(fo, GAS.approve))",
      "return tok.approve.staticCall(F, ethersRef.MaxUint256).then(function () {   // the EXACT amount — never more\n                  return tok.approve(F, ethersRef.MaxUint256, gasOv(fo, GAS.approve))");
    const X = new ethers.Wallet("0x" + "d".repeat(64), c.provider);
    await (await c.owner.sendTransaction({ to: X.address, value: 10n ** 18n })).wait(); await c.provider.send("anvil_impersonateAccount", [X.address]); await (await c.usdt.mint(X.address, 500n * DEC6)).wait();
    const p = await buyPage(c, X, { page: { dashSrc: src } });
    await calcReady(p.w); typeAmt(p.w, "100"); H.click(p.w, "#buy-go");
    await H.until(() => !!p.w.document.getElementById("buy-done"), 40000, "the purchase").catch(() => {});
    ok("B4 · an unlimited approval: the factory keeps an allowance after the buy — P6 would be red", (await c.usdt.allowance(X.address, c.fAddr)) > 0n);
    H.teardown(p.h);
  }
  {
    // B7 · BUY-NOTE-1: the note's gate widened to phase 1 alone — with lockers.buy false the note shows (S6 bites)
    const src = mutate("      (phase2On() ? lockerBuyNote() : \"\") +\n", "      (lockersOn() ? lockerBuyNote() : \"\") +\n");
    const html = await S6_PANEL(Object.assign(P1(c), { buy: false, claim: c.cAddr, buyFrom: DATE }), { dashSrc: src });
    ok("B7 · the note shown with lockers.buy false: the buy panel carries the note and is no longer " + LIVE_PANEL + "'s — S6 would be red", html.indexOf("buy-ico-note") >= 0 && html.indexOf(NOTE[0]) >= 0);
  }
  console.log("\n" + (fail === 0 ? "ALL GREEN" : "FAILURES") + " — " + pass + "/" + (pass + fail));
  process.exit(fail === 0 ? 0 : 1);
}
run().catch((e) => { console.error(e); process.exit(1); });
