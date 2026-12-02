"use strict";
// WIN-SHOW-1 (owner rulings 2026-12-01, HALL-FIX-0 problem 3) — WHAT YOU HAVE WON, SHOWN BEFORE ANY SIGNING, proven on the REAL
// dashboard page (jsdom) against the REAL StakeEscrow (settled with a real referee signature), HolderStaking (a reward-coin
// stake) and WinningsDesk (a real withdrawal) on a throwaway anvil chain.
//
//   W1 · the figure: wins against liquid stakes only, the service's rule (stake − stake/10), minus what was withdrawn
//   W2 · not counted: a win against a non-liquid stake, a loss, a cancelled table, a draw
//   W3 · a wallet with no wins: the Withdraw card is HEAD's, word for word (only the button style differs, and that is CSS)
//   W4 · one more request per connected load: ONE eth_getLogs on the escrow, bounded (its start block → the read's block)
//   W5 · the read fails → the card as before (no figure) · W6 · before connect: no figure and no escrow read
//   W7 · after signing, the service's figures replace it · W8 · the button styles in each state
//   W9 · the REWARDS card's red line names its desk
//   B1–B3 · planted bugs: a non-liquid win counted · a figure on a failed read · "Request approval" dim while enabled
//   BUY-NOTE-1 part 2 (owner 2026-12-02): N1 all withdrawn → "You have withdrawn everything …" · W5 a failed read → "We can't read
//   your table winnings …" · W3/W1c never won / something left → no line · B8 the "everything withdrawn" line on a failed read
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const { ethers } = require("ethers");
const H = require("../lib");

const SITE = H.SITE, DEC = H.DEC, DEC6 = H.DEC6;
let pass = 0, fail = 0;
function ok(name, cond, detail) { if (cond) { pass++; console.log("  ✓ " + name); } else { fail++; console.log("  ✖ " + name + (detail ? "\n      " + detail : "")); } }
const T = (w, sel) => { const e = w.document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, " ").trim() : ""; };
function art(n) { const j = JSON.parse(fs.readFileSync(path.join(H.OUT, n + ".sol", n + ".json"), "utf8")); return { abi: j.abi, bytecode: j.bytecode.object }; }
const HEAD = (f) => execSync("git show HEAD:" + f, { cwd: SITE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const DASH = fs.readFileSync(path.join(SITE, "js/dashboard.js"), "utf8");
const CSS = fs.readFileSync(path.join(SITE, "css/dashboard.css"), "utf8");
const LIVE_SEL = "#winnings-body .win-steps .rite-btn:not([disabled])";
const { makeCouponSigner } = require(path.join(H.W3, "services", "approval-bot", "src", "winnings", "coupon.js"));

// ── the read road: every request the page sends to the shipped read host, recorded in order, answered by anvil;
//    the escrow's getLogs may be refused (W5) ──
const baseGetUrl = ethers.FetchRequest.createGetUrlFunc();
const REC = { items: [], http: 0, refuseLogsAt: null };
ethers.FetchRequest.registerGetUrl(async (req, signal) => {
  const u = new URL(req.url);
  if (u.hostname === "rpc.divyayuddha.games") {
    let j = null; try { j = JSON.parse(Buffer.from(req.body).toString("utf8")); } catch (e) {}
    REC.http++;
    const arr = Array.isArray(j) ? j : [j];
    for (const it of arr) if (it) REC.items.push(JSON.stringify({ m: it.method, p: it.params }));
    if (REC.refuseLogsAt && !Array.isArray(j) && j && j.method === "eth_getLogs" && String(((j.params || [])[0] || {}).address || "").toLowerCase() === REC.refuseLogsAt.toLowerCase()) {
      const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: j.id, error: { code: -32602, message: "refused by the test" } }));
      return { statusCode: 200, statusMessage: "OK", headers: { "content-type": "application/json" }, body: new Uint8Array(body) };
    }
    const r2 = new ethers.FetchRequest(H.RPC); r2.method = req.method; r2.body = req.body; for (const [k, v] of req) r2.setHeader(k, v);
    return baseGetUrl(r2, signal);
  }
  if (u.hostname === "127.0.0.1" || u.hostname === "localhost") return baseGetUrl(req, signal);
  throw new Error("refused by the suite: " + u.host);
});

// ── the chain ──
async function winChain() {
  const c = await H.chainWinnings();
  const F = (n) => { const a = art(n); return new ethers.ContractFactory(a.abi, a.bytecode, c.owner); };
  const owner = c.addrs.owner, chainId = Number((await c.provider.getNetwork()).chainId);
  const referee = ethers.Wallet.createRandom();
  const esc = await F("StakeEscrow").deploy(c.addrs.dyc, ethers.Wallet.createRandom().address, referee.address, 10n * DEC, 10000n * DEC, 86400n, owner);
  await esc.waitForDeployment();
  const escA = await esc.getAddress();
  // a reward-coin column, so a stake can come from ROI (HolderStaking as the escrow's column ledger)
  const vault = await F("VestingVault").deploy(c.addrs.dyc, owner); await vault.waitForDeployment();
  const hs = await F("HolderStaking").deploy(c.addrs.dyc, await vault.getAddress(), owner, owner); await hs.waitForDeployment();
  const hsA = await hs.getAddress();
  await (await esc.setColumnLedger(hsA)).wait();
  await (await hs.setDebitor(escA, true)).wait();
  await (await hs.setDebitor(owner, true)).wait();
  const wal = (k) => new ethers.Wallet("0x" + k.repeat(64), c.provider);
  const P = { W: c.player, O1: wal("b"), O2: wal("c"), N: wal("d") };
  const NM = {}; for (const k of Object.keys(P)) NM[k] = new ethers.NonceManager(P[k]);
  for (const k of ["O1", "O2", "N"]) { await (await c.owner.sendTransaction({ to: P[k].address, value: 10n ** 18n })).wait(); await (await c.dyc.mint(P[k].address, 5000n * DEC)).wait(); }
  for (const k of ["W", "O1"]) await (await c.dyc.connect(NM[k]).approve(escA, ethers.MaxUint256)).wait();
  // O2 stakes from its reward column: 10 DYC credited to it first
  await (await c.dyc.mint(owner, 10n * DEC)).wait(); await (await c.dyc.approve(hsA, 10n * DEC)).wait(); await (await hs.creditRoi(P.O2.address, 10n * DEC)).wait();
  const domain = { name: "StakeEscrow", version: "1", chainId, verifyingContract: escA };
  const types = { Result: [{ name: "matchId", type: "uint256" }, { name: "playerA", type: "address" }, { name: "playerB", type: "address" }, { name: "stake", type: "uint256" }, { name: "result", type: "uint8" }] };
  const settleAs = async (id, result) => {
    const m = await esc.matches(id);
    const sig = await referee.signTypedData(domain, types, { matchId: id, playerA: m.playerA, playerB: m.playerB, stake: m.stake, result });
    await (await esc.settle(id, result, sig)).wait();
  };
  const play = async (a, b, stake, srcB, result) => {
    const id = await esc.nextMatchId();
    await (await esc.connect(NM[a]).openMatch(stake, ethers.ZeroAddress, 0)).wait();
    if (b) { await (await esc.connect(NM[b]).joinMatch(id, srcB)).wait(); if (result != null) await settleAs(id, result); }
    return id;
  };
  // WIN_A 0 · WIN_B 1 · DRAW 2 · FORFEIT_A 3 · FORFEIT_B 4
  await play("W", "O1", 10n * DEC, 0, 0);                 // W wins vs a liquid stake            → +9
  await play("O1", "W", 200n * DEC, 0, 3);                // O1 forfeits (B = W wins), liquid      → +180
  await play("W", "O2", 10n * DEC, 1, 0);                 // W wins vs a REWARD-COIN stake        → 0
  await play("W", "O1", 10n * DEC, 0, 1);                 // W loses                               → 0
  const cid = await play("W", null, 10n * DEC);            // a table nobody joined, cancelled      → 0
  await (await esc.connect(NM.W).cancelMatch(cid)).wait();
  await play("W", "O1", 10n * DEC, 0, 2);                 // a draw                                → 0
  Object.assign(c, { esc, hs, NM, P, chainId });
  Object.assign(c.addrs, { esc: escA });
  return c;
}
async function couponFor(c, wallet, cumulative, shiftMs) {
  const signer = makeCouponSigner({ privateKey: c.signer.privateKey, chainId: c.chainId, deskAddress: c.addrs.desk, clock: { now: () => Date.now() + (shiftMs || 0) } });
  const s = await signer.sign(wallet, cumulative, 0n);
  return { coupon: s.coupon, signature: s.signature, cumulativeWinningsWei: s.coupon.cumulativeWinningsWei, cumulativeInviteWei: s.coupon.cumulativeInviteWei, deadline: s.coupon.deadline };
}
function svc(c, wallet, cumulative, o) {
  o = o || {};
  return {
    "/winnings/challenge": () => o.unreachable ? { __throw: true } : ({ nonce: "n-1", message: "Divya Yuddha — winnings withdrawal\nnonce: n-1" }),
    "/winnings/coupon": () => o.refuse ? { refused: o.refuse, sentence: o.sentence } : couponFor(c, wallet, cumulative, o.shiftMs),
    "/winnings/policy": () => ({ capUsd: 100 }),
  };
}
function page(c, wallet, opts) {
  opts = opts || {};
  return H.dashboardPage(c, wallet, Object.assign({
    shippedRoads: true,
    winnings: { desk: c.addrs.desk, service: "https://bot.test" },
    svc: svc(c, wallet.address, opts.cumulative == null ? 0n : opts.cumulative, opts.svcOpts),
    stakeEscrow: { address: c.addrs.esc, deployBlock: 1 },
    ls: { "dymf::config": JSON.stringify(Object.assign({ deployBlock: 1 }, opts.ov || {})) },   // ov: the page's own test overrides (winHoldMs, winWaitMs)
  }, opts));
}
const settled = async (w, connected) => {
  if (connected === false) { await H.until(() => /Connect your wallet/.test(T(w, "#winnings-body")), 20000, "the page before connect"); await H.sleep(1500); return; }
  await H.until(() => /\d/.test(T(w, "#liq-amt")) && /Withdraw as USDT/.test(T(w, "#winnings-body")), 25000, "the dashboard to settle");
  await H.sleep(2500);
};
async function visit(c, wallet, opts) {
  REC.items = []; REC.http = 0;
  const h = await page(c, wallet, opts);
  await settled(h.w, !(opts && opts.notConnected));
  return h;
}
const escrowReads = (esc) => REC.items.map((s) => JSON.parse(s)).filter((o) => o.m === "eth_getLogs" && String(((o.p || [])[0] || {}).address || "").toLowerCase() === esc.toLowerCase());
const fig = (w) => { const e = w.document.getElementById("win-won"); return e ? T(w, "#win-won .win-amt") : null; };
const ALL_OUT = "You have withdrawn everything you have won at the tables so far.";
const UNREAD = "We can't read your table winnings right now. Nothing is lost.";
const noneLine = (w) => { const e = w.document.getElementById("win-none"); return e ? T(w, "#win-none") : null; };
// the live-button rule: present in the CSS given, and matching exactly the enabled button
function liveRule(css) { return css.indexOf(LIVE_SEL + "{") >= 0 && /#winnings-body \.win-steps \.rite-btn:not\(\[disabled\]\)\{color:var\(--gold-burnished\);border-color:var\(--gold-burnished\)/.test(css); }
const btn = (w) => w.document.getElementById("win-redeem");
const confirmOpen = (w) => w.document.getElementById("ov-confirm").classList.contains("show");
const failMsg = (w) => w.document.getElementById("ov-fail").classList.contains("show") ? T(w, "#ov-fail-msg") : "";
const failTitle = (w) => T(w, "#ov-fail h3");
const NOTHING = "Nothing was sent";   // the result box's title on this card when nothing reached the chain (wording round 2026-12-02)
const resting = (w) => !confirmOpen(w) && !!btn(w) && !btn(w).disabled && btn(w).matches(LIVE_SEL);
const prompts = (h) => h.eth.__calls.filter((m) => m === "personal_sign" || m === "eth_sendTransaction");
// the wallet declines the NEXT request of this kind (code 4001, as MetaMask does)
function declineNext(h, method) {
  const real = h.eth.request.bind(h.eth); let armed = true;
  h.eth.request = (a) => { if (armed && a.method === method) { armed = false; h.eth.__calls.push(a.method); const e = new Error("User rejected the request."); e.code = 4001; return Promise.reject(e); } return real(a); };
}
async function press(h) { btn(h.w).click(); await H.until(() => confirmOpen(h.w) || failMsg(h.w).length > 0, 20000, "the press to show its confirm or its line").catch(() => {}); await H.sleep(400); }
function closeFail(w) { const b = w.document.getElementById("ov-fail-close"); if (b) b.click(); }
const asked = (h) => h.w.__fetches.filter((u) => /\/winnings\/coupon/.test(u)).length;        // approval requests to the service
const signs = (h) => prompts(h).filter((m) => m === "personal_sign").length;
async function cancelConfirm(h) { const x = h.w.document.getElementById("ov-confirm-cancel"); if (x) x.click(); await H.sleep(500); }
async function liveAgain(h, ms) { await H.until(() => resting(h.w), ms || 20000, "the button live again").catch(() => {}); }

async function run() {
  console.log("\n── WIN-SHOW-1 · what you have won, shown before any signing — and ONE button ──");
  await H.preflight();
  const c = await winChain(), P = c.P;
  const OLD = { htmlSrc: HEAD("dashboard.html"), mfSrc: HEAD("mf-config.js"), dashSrc: HEAD("js/dashboard.js") };

  // W1/W2 · the figure: 9 + 180 = 189 DYC (the reward-coin win, the loss, the cancel and the draw count nothing)
  {
    const h = await visit(c, P.W);
    ok("W1 · the figure: wins against liquid stakes only — 9 + 180 = 189.00 DYC (the service's rule, stake − stake/10)",
       fig(h.w) === "189.00DYC", fig(h.w));
    ok("W1b · the ruled words: \"Won at the tables, not yet withdrawn\" over the figure, then \"Press Withdraw as USDT to see exactly what you can withdraw today. Nothing moves until you confirm.\"",
       T(h.w, "#win-won .win-won-k") === "Won at the tables, not yet withdrawn" && T(h.w, "#win-won .win-won-note") === "Press Withdraw as USDT to see exactly what you can withdraw today. Nothing moves until you confirm.");
    ok("W2 · not counted: the win against a reward-coin stake (+9), the loss, the cancelled table, the draw — the figure would read 198 with the first",
       fig(h.w) !== "198.00DYC");
    ok("W2b · the parts stay the service's: Winnings and Invite rewards still \"—\" before signing", T(h.w, "#win-part-w") === "—" && T(h.w, "#win-part-i") === "—");
    ok("W8 · ONE button: \"Withdraw as USDT\", enabled and drawn live; no \"Request approval\" anywhere on the card",
       !h.w.document.getElementById("win-coupon") && !/Request approval/.test(T(h.w, "#winnings-body")) && T(h.w, "#win-redeem") === "Withdraw as USDT" && resting(h.w) && liveRule(CSS));
    H.teardown(h);
  }
  // W7 + O1 · the whole press: the signature, the service's amounts on the card, ONE confirm, then allowance + withdrawal
  {
    const h = await visit(c, P.W, { cumulative: 150n * DEC });
    const usdt0 = await c.usdt.balanceOf(P.W.address);
    await press(h);
    ok("W7 · after the signature, the service's figures replace the chain figure: no \"Won at the tables\", the amount and Winnings are the service's 150.00, the USDT 1.200000",
       fig(h.w) === null && /150\.00/.test(T(h.w, ".win-amt")) && /150\.00 DYC/.test(T(h.w, "#win-part-w")) && /1\.200000/.test(T(h.w, ".win-usdt")), T(h.w, "#winnings-body").slice(0, 200));
    ok("W7b · ONE clear confirm states what goes out and what comes in: 150.00 DYC, 1.200000 USDT — and carries no raw wei line",
       confirmOpen(h.w) && /150\.00/.test(T(h.w, "#ov-confirm-body")) && /1\.200000/.test(T(h.w, "#ov-confirm-body")) && T(h.w, "#ov-confirm-raw") === "" && !/wei/.test(T(h.w, "#ov-confirm")),
       T(h.w, "#ov-confirm-body") + " :: raw=" + T(h.w, "#ov-confirm-raw"));
    ok("W8b · while the press runs (the confirm open) the button is shut and keeps the dim face", btn(h.w).disabled && !btn(h.w).matches(LIVE_SEL));
    h.w.document.getElementById("ov-confirm-go").click();
    await H.until(async () => (await c.desk.redeemed(P.W.address)) > 0n, 30000, "the withdrawal to land");
    await H.sleep(1500);
    const pr = prompts(h);
    ok("O1 · WALLET PROMPTS, press to USDT, with no DYC allowance yet: 3 — the signature, the DYC allowance, the withdrawal (" + pr.join(", ") + ")",
       pr.length === 3 && pr[0] === "personal_sign" && pr[1] === "eth_sendTransaction" && pr[2] === "eth_sendTransaction"
       && (await c.desk.redeemed(P.W.address)) === 150n * DEC && (await c.usdt.balanceOf(P.W.address)) - usdt0 === 1200000n);
    H.teardown(h);
  }
  // W1c · after the withdrawal of 150 DYC the figure is what is left: 189 − 150 = 39; and the 24-hour wait shuts the button
  {
    const h = await visit(c, P.W);
    ok("W1c · after the withdrawal of 150 DYC the figure is what is left: 39.00 DYC (redeemed " + ethers.formatUnits(await c.desk.redeemed(P.W.address), 18) + ")",
       fig(h.w) === "39.00DYC" && noneLine(h.w) === null, fig(h.w) + " · line " + noneLine(h.w));
    ok("W1d · one withdrawal per 24 hours: the button is shut and dim, and the card says when it reopens", btn(h.w).disabled && !btn(h.w).matches(LIVE_SEL) && /^Your next withdrawal opens at /.test(T(h.w, ".win-wait")), T(h.w, ".win-wait"));
    H.teardown(h);
  }
  // O2 · with the DYC allowance already in place: 2 prompts
  {
    await (await c.dyc.connect(c.NM.O1).approve(c.addrs.desk, ethers.MaxUint256)).wait();
    await c.provider.send("anvil_impersonateAccount", [P.O1.address]);   // the page's wallet sends unsigned txs: anvil must hold this account
    const h = await visit(c, P.O1, { cumulative: 200n * DEC });
    await press(h);
    h.w.document.getElementById("ov-confirm-go").click();
    await H.until(async () => (await c.desk.redeemed(P.O1.address)) > 0n, 30000, "the second wallet's withdrawal").catch(() => {});
    await H.sleep(1500);
    const pr = prompts(h);
    ok("O2 · WALLET PROMPTS with the allowance already in place: 2 — the signature and the withdrawal (" + pr.join(", ") + ")",
       pr.length === 2 && pr[0] === "personal_sign" && pr[1] === "eth_sendTransaction" && (await c.desk.redeemed(P.O1.address)) === 200n * DEC,
       "redeemed " + (await c.desk.redeemed(P.O1.address)) + " · line: " + failMsg(h.w) + " · card: " + T(h.w, "#winnings-body").slice(0, 160));
    // H4 · a withdrawal was SENT with the kept approval → never reused: past the 24 hours the next press asks afresh
    const snap = await c.provider.send("evm_snapshot", []);
    await c.provider.send("evm_increaseTime", [86401]); await c.provider.send("evm_mine", []);
    h.w.DYDash._refresh(); await liveAgain(h);
    await press(h);
    ok("H4 · after a withdrawal was sent with it, the kept approval is never reused: the next press asks for a new signature (" + signs(h) + " in all) and the service again (" + asked(h) + ")",
       signs(h) === 2 && asked(h) === 2);
    H.teardown(h);
    await c.provider.send("evm_revert", [snap]);
  }
  // R1 · the service approves nothing → its plain line, no confirm, no transaction, the card rests
  {
    const h = await visit(c, P.N, { svcOpts: { refuse: "NOTHING_TO_WITHDRAW" } });
    await press(h);
    ok("R1 · approved nothing: \"Nothing was sent\" / \"You have nothing to withdraw yet.\" — no confirm, no transaction, the card rests (button live)",
       failTitle(h.w) === NOTHING && failMsg(h.w) === "You have nothing to withdraw yet." && !confirmOpen(h.w) && prompts(h).filter((m) => m === "eth_sendTransaction").length === 0 && resting(h.w), failMsg(h.w));
    H.teardown(h);
  }
  // R2 · approved less than the minimum → the minimum line, no confirm, no transaction
  {
    const h = await visit(c, P.N, { cumulative: 100n * DEC });
    await press(h);
    ok("R2 · approved 100 DYC, under the 125 minimum: \"Nothing was sent\" / \"The minimum withdrawal is 125 DYC (USD 1).\" — no confirm, no transaction, the card rests",
       failTitle(h.w) === NOTHING && failMsg(h.w) === "The minimum withdrawal is 125 DYC (USD 1)." && !confirmOpen(h.w) && prompts(h).filter((m) => m === "eth_sendTransaction").length === 0 && resting(h.w), failMsg(h.w));
    H.teardown(h);
  }
  // R3 · the signature declined → its line, rest; the next press starts cleanly (a new signature, then the confirm)
  {
    const h = await visit(c, P.O2, { cumulative: 300n * DEC });
    declineNext(h, "personal_sign");
    await press(h);
    const line = failMsg(h.w), title = failTitle(h.w), restedAfter = resting(h.w);
    closeFail(h.w);
    await press(h);
    ok("R3 · signature declined: \"Nothing was sent\" / \"You declined the signature in your wallet. Nothing was sent.\", the card rests — and pressing again asks a NEW signature and reaches the confirm",
       title === NOTHING && line === "You declined the signature in your wallet. Nothing was sent." && restedAfter && prompts(h).filter((m) => m === "personal_sign").length === 2 && confirmOpen(h.w), line);
    h.w.document.getElementById("ov-confirm-cancel").click(); await H.sleep(500);
    ok("R3b · Cancel at the confirm: nothing is asked of the wallet, the card rests and holds no approval (the figure, not the service's numbers)",
       resting(h.w) && prompts(h).filter((m) => m === "eth_sendTransaction").length === 0 && T(h.w, "#win-part-w") === "—");
    H.teardown(h);
  }
  // R4 · the transaction declined → its line, rest, the approval dropped (the next press signs afresh)
  {
    const h = await visit(c, P.O2, { cumulative: 300n * DEC });
    declineNext(h, "eth_sendTransaction");
    await press(h);
    h.w.document.getElementById("ov-confirm-go").click();
    await H.until(() => failMsg(h.w).length > 0, 20000, "the declined transaction's line").catch(() => {});
    const line = failMsg(h.w), title = failTitle(h.w), restedAfter = resting(h.w);
    closeFail(h.w);
    await press(h);
    ok("R4 · allowance declined: \"Nothing was sent\" / \"You declined the transaction in your wallet. Nothing was sent.\", the card rests — and pressing again REUSES the approval: the same confirm (300.00), no new signature, no request to the service",
       title === NOTHING && line === "You declined the transaction in your wallet. Nothing was sent." && restedAfter && confirmOpen(h.w) && /300\.00/.test(T(h.w, "#ov-confirm-body"))
       && signs(h) === 1 && asked(h) === 1 && (await c.desk.redeemed(P.O2.address)) === 0n, "signs " + signs(h) + " asked " + asked(h));
    H.teardown(h);
  }
  // R5 · the service unreachable → its line, rest
  {
    const h = await visit(c, P.N, { svcOpts: { unreachable: true } });
    await press(h);
    ok("R5 · the service unreachable: \"Nothing was sent\" / \"We can't confirm your winnings right now - nothing is lost. Try again shortly.\" — no transaction, the card rests",
       failTitle(h.w) === NOTHING && failMsg(h.w) === "We can't confirm your winnings right now - nothing is lost. Try again shortly." && prompts(h).length === 0 && resting(h.w), failMsg(h.w));
    H.teardown(h);
  }

  // ═══ H · ONE APPROVAL KEPT (WIN-SHOW-1b) ═══
  // H1 · press, sign, cancel, press again within a minute → the same confirm, no signature, no request to the service
  {
    const h = await visit(c, P.O2, { cumulative: 300n * DEC });
    await press(h); const first = T(h.w, "#ov-confirm-body");
    await cancelConfirm(h);
    await press(h);
    ok("H1 · cancel at the confirm, press again within a minute: the SAME confirm (" + T(h.w, "#ov-confirm-body").slice(0, 60) + "…) — 1 signature, 1 request to the service in all",
       confirmOpen(h.w) && T(h.w, "#ov-confirm-body") === first && signs(h) === 1 && asked(h) === 1, "signs " + signs(h) + " asked " + asked(h));
    H.teardown(h);
  }
  // H2 · the allowance already in place, the WITHDRAWAL itself declined, press again → the same
  {
    await (await c.dyc.connect(c.NM.O2).approve(c.addrs.desk, ethers.MaxUint256)).wait();
    await c.provider.send("anvil_impersonateAccount", [P.O2.address]);
    const h = await visit(c, P.O2, { cumulative: 300n * DEC });
    declineNext(h, "eth_sendTransaction");
    await press(h); h.w.document.getElementById("ov-confirm-go").click();
    await H.until(() => failMsg(h.w).length > 0, 20000, "the declined withdrawal's line").catch(() => {});
    const line = failMsg(h.w); closeFail(h.w);
    await press(h);
    ok("H2 · the withdrawal declined (\"" + line + "\"), press again: the same confirm, no new signature, no request to the service",
       line === "You declined the transaction in your wallet. Nothing was sent." && confirmOpen(h.w) && /300\.00/.test(T(h.w, "#ov-confirm-body")) && signs(h) === 1 && asked(h) === 1);
    H.teardown(h);
  }
  // H3 · a kept approval past its age → a fresh one (the 10 minutes shortened through the page's override)
  {
    const h = await visit(c, P.O2, { cumulative: 300n * DEC, ov: { winHoldMs: 1500 } });
    await press(h); await cancelConfirm(h);
    await H.sleep(2000);
    await press(h);
    ok("H3 · the kept approval older than its limit: the next press asks afresh (" + signs(h) + " signatures, " + asked(h) + " requests)", confirmOpen(h.w) && signs(h) === 2 && asked(h) === 2);
    H.teardown(h);
  }
  // H5 · another wallet → a fresh one (an approval is never carried across wallets)
  {
    const h = await visit(c, P.O2, { cumulative: 300n * DEC });
    await press(h); await cancelConfirm(h);
    h.eth.__switchTo(P.N);
    await H.until(() => /^—\s*DYC/.test(T(h.w, ".win-amt")) && resting(h.w), 20000, "the other wallet's card").catch(() => {});
    await press(h);
    ok("H5 · the wallet changed: the next press asks the NEW wallet for a signature and the service again (" + signs(h) + ", " + asked(h) + ")", signs(h) === 2 && asked(h) === 2);
    H.teardown(h);
  }
  // H6 · the service answers RATE_LIMITED all the same (e.g. after a reload): the countdown, and live again at zero
  {
    const h = await visit(c, P.N, { svcOpts: { refuse: "RATE_LIMITED", sentence: "You've just asked for one — give it a minute and try again." } });
    await press(h);
    ok("H6 · too soon: \"Nothing was sent\" / \"One moment. You can try again in 0:59.\"; the button is shut and counts down (\"" + T(h.w, "#win-redeem") + "\")",
       failTitle(h.w) === NOTHING && failMsg(h.w) === "One moment. You can try again in 0:59." && btn(h.w).disabled && /^Try again in 0:5\d$/.test(T(h.w, "#win-redeem")), failMsg(h.w));
    H.teardown(h);
    const g = await visit(c, P.N, { svcOpts: { refuse: "RATE_LIMITED" }, ov: { winWaitMs: 2500 } });
    await press(g);
    const during = btn(g.w).disabled; closeFail(g.w);
    await H.sleep(3200);
    ok("H6b · no dead end: at zero the button is live again by itself, reading \"Withdraw as USDT\"", during && resting(g.w) && T(g.w, "#win-redeem") === "Withdraw as USDT", T(g.w, "#win-redeem"));
    H.teardown(g);
  }

  // W3/W4 · a wallet with no wins: the card is HEAD's apart from the ONE button; one more request, the escrow's bounded getLogs
  {
    // the base is the page BEFORE WIN-SHOW-1 (c91359c), named — not HEAD, which carries this work once it is committed
    const PRE = (f) => execSync("git show c91359c:" + f, { cwd: SITE, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const base = await visit(c, P.N, { htmlSrc: PRE("dashboard.html"), mfSrc: PRE("mf-config.js"), dashSrc: PRE("js/dashboard.js") }); const baseItems = REC.items.slice(), baseHttp = REC.http; H.teardown(base);
    const h = await visit(c, P.N);
    const extra = REC.items.length - baseItems.length, extraHttp = REC.http - baseHttp;
    const er = escrowReads(c.addrs.esc), p0 = er[0] && er[0].p[0];
    ok("W3 · a wallet with no wins: no figure; above the button the card is HEAD's (the lead, the dashes, the parts)",
       fig(h.w) === null && /^—\s*DYC/.test(T(h.w, ".win-amt")) && T(h.w, "#win-part-w") === "—" && T(h.w, "#win-part-i") === "—" && noneLine(h.w) === null, "line " + noneLine(h.w));
    ok("W4 · one more request per connected load than before WIN-SHOW-1 (c91359c): " + extraHttp + " HTTP / " + extra + " call — ONE eth_getLogs on the escrow, from its start block to the read's block (numbers, never \"latest\")",
       extraHttp === 1 && extra === 1 && er.length === 1 && p0.fromBlock === "0x1" && /^0x[0-9a-f]+$/.test(p0.toBlock) && p0.toBlock !== "latest", JSON.stringify(p0));
    H.teardown(h);
  }
  // W5 · the escrow read fails → the card as before
  {
    REC.refuseLogsAt = c.addrs.esc;
    const h = await visit(c, P.W);
    REC.refuseLogsAt = null;
    ok("W5 · the escrow read refused: no figure, the dashes (\"—\"), and ONE line — \"" + UNREAD + "\" (never the \"everything withdrawn\" line)",
       fig(h.w) === null && /^—\s*DYC/.test(T(h.w, ".win-amt")) && noneLine(h.w) === UNREAD && T(h.w, "#winnings-body").indexOf(ALL_OUT) < 0, "line " + noneLine(h.w));
    H.teardown(h);
  }
  // N1 · BUY-NOTE-1 part 2: everything won has been withdrawn (O1: 9 won at the tables, 200 withdrawn) → the one line, nothing else changes
  {
    const h = await visit(c, P.O1);
    const red = await c.desk.redeemed(P.O1.address);
    ok("N1 · all withdrawn (O1: the tables figure read, " + ethers.formatUnits(red, 18) + " DYC withdrawn, nothing left): no figure, the dashes, and ONE line — \"" + ALL_OUT + "\"; the 24-hour line stays",
       red > 0n && fig(h.w) === null && /^—\s*DYC/.test(T(h.w, ".win-amt")) && T(h.w, "#win-part-w") === "—" && noneLine(h.w) === ALL_OUT
       && h.w.document.querySelectorAll("#win-none").length === 1 && /^Your next withdrawal opens at /.test(T(h.w, ".win-wait")), "line " + noneLine(h.w) + " · wait " + T(h.w, ".win-wait"));
    H.teardown(h);
  }
  // W6 · before connect
  {
    const h = await visit(c, P.W, { notConnected: true });
    ok("W6 · before connect: no figure and no escrow read", fig(h.w) === null && escrowReads(c.addrs.esc).length === 0);
    H.teardown(h);
  }
  // W9 · the REWARDS card's red line names its desk
  ok("W9 · the REWARDS card's red line names its desk (\"Staking-rewards cash-out is closed for now — …\") and the old line is gone",
     DASH.indexOf('"Staking-rewards cash-out is closed for now — the USDT reserve is empty. Your collected rewards stay safe and playable."') >= 0 && DASH.indexOf('"Cash-out is closed for now') < 0);

  // ═══ B · planted bugs ═══
  console.log("\n── B · each rule put back wrong turns its check red ──");
  const mut = (a, b) => { if (DASH.indexOf(a) < 0) throw new Error("the planted bug's anchor is gone: " + a); return DASH.replace(a, b); };
  const mut2 = (src, a, b) => { if (src.indexOf(a) < 0) throw new Error("the planted bug's anchor is gone: " + a); return src.replace(a, b); };
  {
    const h = await visit(c, P.W, { dashSrc: mut("if ((aWins ? j.src : o.src) !== 0) continue;", "") });
    ok("B1 · a non-liquid win counted: the figure reads 39 + 9 = 48 (W1/W2 bite)", fig(h.w) === "48.00DYC", fig(h.w)); H.teardown(h);
  }
  {
    REC.refuseLogsAt = c.addrs.esc;
    const h = await visit(c, P.W, { dashSrc: mut("function () { winTables = { addr: me, wei: null }; }", "function () { winTables = { addr: me, wei: 1000n * 10n ** 18n }; }") });
    REC.refuseLogsAt = null;
    ok("B2 · a figure shown on a failed read (W5 bites)", fig(h.w) !== null, fig(h.w)); H.teardown(h);
  }
  {
    // B8 · BUY-NOTE-1 part 2: a failed tables read taken as 0 — the "everything withdrawn" line shows on a failed read (W5 bites)
    REC.refuseLogsAt = c.addrs.esc;
    const h = await visit(c, P.W, { dashSrc: mut("    if (winTables.wei == null) return W_TABLES_UNREAD;\n    var red = BigInt(data.win.redeemed || 0);\n    return red > 0n && winTables.wei <= red ? W_ALL_OUT : null;",
                                                 "    var red = BigInt(data.win.redeemed || 0);\n    return red > 0n && (winTables.wei || 0n) <= red ? W_ALL_OUT : null;") });
    REC.refuseLogsAt = null;
    ok("B8 · a failed read taken as \"nothing left\": the card says \"" + ALL_OUT + "\" on a failed read (W5 bites)", noneLine(h.w) === ALL_OUT, "line " + noneLine(h.w)); H.teardown(h);
  }
  ok("B3 · the button drawn dim while enabled — the CSS without the live rule fails the W8 check",
     liveRule(CSS) && !liveRule(CSS.replace(LIVE_SEL + "{", "#winnings-body .win-steps .rite-btn.never{")));
  {
    // B4a · reuse after a withdrawal was sent: the approval kept after its withdrawal went out
    const src = mut("                    winHeld = null;                       // WIN-SHOW-1b: a withdrawal went out with this approval — never reused\n", "");
    const snap = await c.provider.send("evm_snapshot", []);
    await c.provider.send("evm_increaseTime", [86401]); await c.provider.send("evm_mine", []);   // O1 past its 24 hours
    const shift = 86401 * 1000;
    const h = await visit(c, P.O1, { cumulative: 400n * DEC, dashSrc: src, svcOpts: { shiftMs: shift } });
    await press(h); h.w.document.getElementById("ov-confirm-go").click();
    await H.until(async () => (await c.desk.redeemed(P.O1.address)) === 400n * DEC, 30000, "the second withdrawal").catch(() => {});
    await c.provider.send("evm_increaseTime", [86401]); await c.provider.send("evm_mine", []);
    h.w.DYDash._refresh(); await liveAgain(h);
    await press(h);
    ok("B4a · reuse after a withdrawal was sent: the next press reuses the spent approval with no new signature (H4 bites)", signs(h) === 1 && asked(h) === 1, "signs " + signs(h) + " asked " + asked(h));
    H.teardown(h);
    await c.provider.send("evm_revert", [snap]);
  }
  {
    // B4b · reuse across two wallets: the wallet/network key ignored
    const h = await visit(c, P.O2, { cumulative: 300n * DEC, dashSrc: mut("if (winHeld && (winHeld.key !== walletKey() || Date.now()", "if (winHeld && (Date.now()") });
    await press(h); await cancelConfirm(h);
    h.eth.__switchTo(P.N);
    await H.until(() => /^—\s*DYC/.test(T(h.w, ".win-amt")) && resting(h.w), 20000, "the other wallet's card").catch(() => {});
    await press(h);
    ok("B4b · reuse across two wallets: the other wallet gets the first wallet's approval with no signature of its own (H5 bites)", signs(h) === 1 && asked(h) === 1);
    H.teardown(h);
  }
  {
    // B4c · the service asked twice within a minute after a cancel: nothing kept
    const h = await visit(c, P.O2, { cumulative: 300n * DEC, dashSrc: mut("    if (held) { winCoupon = held.coupon; winView = held.view; winBusy = true; renderWinnings(); actWinningsRedeem(); return; }\n", "") });
    await press(h); await cancelConfirm(h);
    await press(h);
    ok("B4c · nothing kept: after a cancel the service is asked again within the minute (" + asked(h) + " requests) (H1 bites)", asked(h) === 2);
    H.teardown(h);
  }
  {
    // B5 · a withdrawal offered below the minimum
    const h = await visit(c, P.N, { cumulative: 100n * DEC, dashSrc: mut("    if (data.win && parts.total < BigInt(data.win.min)) { winFail(ERR_WINNINGS.BelowMinimum); winRest(); return; }\n", "") });
    await press(h);
    ok("B5 · the minimum check removed: a 100 DYC withdrawal is offered at the confirm (R2 bites)", confirmOpen(h.w) && /100\.00/.test(T(h.w, "#ov-confirm-body")));
    H.teardown(h);
  }
  {
    // B6 · the button left dead after a rejection
    const h = await visit(c, P.O2, { cumulative: 300n * DEC, dashSrc: mut("function winRest() { winCoupon = null; winBusy = false; renderWinnings(); }", "function winRest() { winCoupon = null; renderWinnings(); }") });
    declineNext(h, "personal_sign");
    await press(h);
    ok("B6 · the rest state not restored: after a declined signature the button stays shut (R3 bites)", btn(h.w).disabled === true);
    H.teardown(h);
  }

  {
    // B7 · "Transaction failed" shown when nothing was sent: the Withdraw card's refusals put back on the shared default title
    const h = await visit(c, P.N, { svcOpts: { refuse: "NOTHING_TO_WITHDRAW" }, dashSrc: mut("function winFail(msg) { failBox(msg, W_NOTHING_SENT); }", "function winFail(msg) { failBox(msg); }") });
    await press(h);
    ok("B7 · \"Transaction failed\" shown when nothing was sent (R1–R5 bite): the box reads \"" + failTitle(h.w) + "\"", failTitle(h.w) === "⚠ Transaction failed" && failTitle(h.w) !== NOTHING);
    H.teardown(h);
  }

  console.log("\n" + (fail === 0 ? "ALL GREEN" : "FAILURES") + " — " + pass + "/" + (pass + fail));
  process.exit(fail === 0 ? 0 : 1);
}
run().catch((e) => { console.error("✖ winshow crashed:", e && e.stack || e); process.exit(1); });
