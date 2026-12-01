"use strict";
// S-HALL-L3-FIX-1 — the L3 harness: anvil + the REAL match server in-process + the REAL mp/hall.js and
// mp/matchclient.js driven in jsdom behind an EIP-1193 shim backed by an anvil key. No repo file is modified.
const path = require("path"), fs = require("fs");
const { JSDOM } = require("jsdom");
const { ethers } = require("ethers");
const WS = require("ws");

// S-HALL-SUITE-1 (R3) — no absolute path is hardcoded anywhere. SITE is derived from this file's location; the
// match-server repo comes from DY_WEB3 and defaults to a sibling checkout; the chain comes from DY_RPC so the
// runner can hand every suite its OWN anvil (see run.js).
const SITE = path.resolve(__dirname, "..");
const W3 = process.env.DY_WEB3 || path.resolve(SITE, "..", "divya-yuddha-web3");
const MS = path.join(W3, "services/match-server");
const RPC = process.env.DY_RPC || "http://127.0.0.1:8545";
const OUT = path.join(W3, "contracts", "out");
const DEC = 1000000000000000000n, S10 = 10n * DEC;
const K = {
  owner: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  p1: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  treasury: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
};
function art(n) { const j = JSON.parse(fs.readFileSync(path.join(OUT, n + ".sol", n + ".json"), "utf8")); ART_NAME[j.bytecode.object] = n; return { abi: j.abi, bytecode: j.bytecode.object }; }

// ── DASH-READS-1 follow-up — THE TEST-CHAIN WATCHDOG. A test-chain call that never answers (anvil wedged) or a deploy that
//    is never mined used to hang until the RUNNER's suite cap (minutes), with the last check line as the only clue. Now:
//    · step(label, p, ms)  — a step that does not settle in ms (default 60 s, DY_STEP_MS) REJECTS with a plain message
//      naming it: "TEST-CHAIN STALL — no answer in 60 s at: <label>". It also becomes the CURRENT step, named below.
//    · every request a test chain's provider sends (chainProvider(): every builder here, and any suite that asks for one)
//      has its own watchdog, naming the JSON-RPC method and the current step
//    · every contract deploy (ethers.ContractFactory#deploy, patched once here, tests only) has its own watchdog until it is
//      MINED, naming the contract (when built by art()) and the current step
//    The losing promise is left behind; the step's rejection fails the suite at once (it never waits for the cap).
const STEP_MS = Number(process.env.DY_STEP_MS) || 60000;
const ART_NAME = {};
const STEP = { now: "setup" };
function step(label, p, ms) {
  const prev = STEP.now; STEP.now = label;
  const lim = ms || STEP_MS;
  let t = null;
  const timer = new Promise((_, rej) => { t = setTimeout(() => rej(new Error("TEST-CHAIN STALL — no answer in " + +(lim / 1000).toFixed(lim < 10000 ? 1 : 0) + " s at: " + label)), lim); });
  return Promise.race([Promise.resolve().then(() => (typeof p === "function" ? p() : p)), timer]).finally(() => { clearTimeout(t); if (STEP.now === label) STEP.now = prev; });
}
class ChainProvider extends ethers.JsonRpcProvider {
  constructor(url, ms) { super(url); this.__ms = ms || STEP_MS; }
  _send(payload) {
    const methods = (Array.isArray(payload) ? payload : [payload]).map((x) => x.method).join("+");
    const lim = this.__ms, at = STEP.now;
    let t = null;
    const timer = new Promise((_, rej) => { t = setTimeout(() => rej(new Error("TEST-CHAIN STALL — the chain did not answer " + methods + " in " + +(lim / 1000).toFixed(lim < 10000 ? 1 : 0) + " s (step: " + at + ")")), lim); });
    return Promise.race([super._send(payload), timer]).finally(() => clearTimeout(t));
  }
}
function chainProvider(url, ms) { return new ChainProvider(url || RPC, ms); }
if (!ethers.ContractFactory.prototype.__watched) {
  const realDeploy = ethers.ContractFactory.prototype.deploy;
  ethers.ContractFactory.prototype.deploy = function () {
    const name = ART_NAME[this.bytecode] || "a contract", label = "deploy " + name + " (step: " + STEP.now + ")";
    const self = this, args = arguments;
    return step(label, () => realDeploy.apply(self, args).then((c) => c.waitForDeployment().then(() => c)), this.__ms);
  };
  ethers.ContractFactory.prototype.__watched = true;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// S-HALL-SUITE-1 (R3) — THE PREFLIGHT. The suite boots the REAL match server, whose source, its own node_modules,
// and the forge build artifacts all live in the OTHER repo. A guard that passes emptily when they are missing is
// worse than no guard, so every dependency is named and the default is a non-zero exit. `--allow-skip` (or
// DY_ALLOW_SKIP=1) downgrades to a loud skip; it is never the default.
function preflight() {
  const miss = [];
  const need = [
    [W3, "the web3 checkout (set DY_WEB3, or clone it beside this repo as ../divya-yuddha-web3)"],
    [path.join(MS, "src", "wshub.js"), "the match-server source"],
    [path.join(MS, "node_modules", "ws"), "the match-server's own node_modules (run `npm install` in services/match-server)"],
    [path.join(OUT, "StakeEscrow.sol", "StakeEscrow.json"), "the forge build artifacts (run `forge build` in contracts/)"],
    [path.join(OUT, "MockDYC.sol", "MockDYC.json"), "the MockDYC artifact (same `forge build`)"],
    // S-BUNDLE-1 — the bundle suite deploys the REAL PlayStore behind a REAL ERC1967Proxy, against a REAL AccessNFT
    // and two MockStables. Each artifact is named: a guard that passes emptily is worse than no guard.
    [path.join(OUT, "PlayStore.sol", "PlayStore.json"), "the PlayStore artifact (same `forge build`)"],
    [path.join(OUT, "ERC1967Proxy.sol", "ERC1967Proxy.json"), "the ERC1967Proxy artifact (same `forge build`)"],
    [path.join(OUT, "AccessNFT.sol", "AccessNFT.json"), "the AccessNFT artifact (same `forge build`)"],
    [path.join(OUT, "MockStable.sol", "MockStable.json"), "the MockStable artifact (same `forge build`)"],
    // ICO-SIMPLE-1 — the buy-panel suite deploys the REAL DYCoinSale + VestingVault (the presale stack)
    [path.join(OUT, "DYCoinSale.sol", "DYCoinSale.json"), "the DYCoinSale artifact (same `forge build`)"],
    [path.join(OUT, "VestingVault.sol", "VestingVault.json"), "the VestingVault artifact (same `forge build`)"],
  ];
  need.forEach(function (n) { if (!fs.existsSync(n[0])) miss.push("  MISSING: " + n[1] + "\n           expected at " + n[0]); });
  let anvil = false;
  try { require("child_process").execSync("command -v anvil", { stdio: "ignore" }); anvil = true; } catch (e) {}
  if (!anvil) miss.push("  MISSING: anvil on PATH (install foundry: https://getfoundry.sh)");
  return miss;
}

// STORE-READS-1 — the canonical Multicall3 (0xcA11…CA11) is on Polygon mainnet; a bare anvil chain has none. Every chain
// builder places its REAL runtime bytecode (tests/fixtures/multicall3.runtime.hex, read from mainnet and cross-checked
// against a second endpoint) at the canonical address, so the store's one-call catalog read runs against the real code.
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const MULTICALL3_CODE = fs.readFileSync(path.join(__dirname, "fixtures", "multicall3.runtime.hex"), "utf8").trim();
async function ensureMulticall3(provider) {
  if ((await provider.getCode(MULTICALL3)).length > 2) return;
  await provider.send("anvil_setCode", [MULTICALL3, MULTICALL3_CODE]);
}
async function chain() {
  const provider = chainProvider();   // DASH-READS-1 follow-up: every request watched
  await ensureMulticall3(provider);
  const owner = new ethers.NonceManager(new ethers.Wallet(K.owner, provider));
  const player = new ethers.Wallet(K.p1, provider);
  const treasuryAddr = new ethers.Wallet(K.treasury).address;
  const referee = ethers.Wallet.createRandom();
  const dycArt = art("MockDYC"), escArt = art("StakeEscrow");
  const dyc = await (new ethers.ContractFactory(dycArt.abi, dycArt.bytecode, owner)).deploy(); await dyc.waitForDeployment();
  const esc = await (new ethers.ContractFactory(escArt.abi, escArt.bytecode, owner)).deploy(
    await dyc.getAddress(), treasuryAddr, referee.address, 10n * DEC, 10000n * DEC, 24n * 3600n, await owner.getAddress());
  await esc.waitForDeployment();
  const escAddr = await esc.getAddress(), dycAddr = await dyc.getAddress();
  await (await dyc.mint(player.address, 1000n * DEC)).wait();
  return { provider, player, escAddr, dycAddr, esc, dyc, referee, owner };   // SITE-AUDIT-1 batch 2: the referee signs results in the refund proofs
}

async function server(escAddr, dycAddr) {
  const { makeServer } = require(path.join(MS, "src/server"));
  const { makeHub } = require(path.join(MS, "src/wshub"));
  const { makeLobby } = require(path.join(MS, "src/lobby"));
  const { loadGuardedEngine } = require(path.join(MS, "src/engineguard"));
  const { createRoom } = require(path.join(MS, "src/match"));
  const { makeMatchStore } = require(path.join(MS, "src/matchstore"));
  const { makeEscrowReader } = require(path.join(MS, "src/escrow"));
  const rng = require(path.join(MS, "src/rng"));
  const cfg = { PORT: 0, ALLOW_ORIGIN: "*", DEV_ADDRESS_MODE: false, NONCE_TTL_MS: 300000,
    TIERS: [10, 50, 200, 1000], TIER_STAKES: { 10: S10, 50: 50n * DEC, 200: 200n * DEC, 1000: 1000n * DEC },
    STAKE_MIN: 10n * DEC, STAKE_MAX: 10000n * DEC, MATCH_RPC_URL: RPC,
    STAKE_ESCROW_ADDRESS: escAddr, DYC_ADDRESS: dycAddr, STAKING_ENABLED: true };
  const logLines = [];
  const srv = makeServer(cfg);
  makeHub(srv, cfg, makeLobby(cfg.TIERS), function (m) { logLines.push(String(m)); },
    { E: loadGuardedEngine().engine, rng, createRoom, store: makeMatchStore({ file: "/tmp/l3fix_store.jsonl" }), escrow: makeEscrowReader({ rpcUrl: RPC, escrowAddress: escAddr }),
      // FREE-PLAY-1 — since web3 FP1 the hub fails CLOSED without a Torana gate (no gate = nobody signs in). These
      // suites test the Hall, not the gate, so they ride the match server's OWN holder stub (every address holds a
      // Torana) — the same one its rehearsals use. The gate itself is proven in the web3 repo (test/accessgate.js).
      access: require(path.join(MS, "test/accessstub")).HOLDER_STUB });
  await new Promise((r) => srv.listen(0, r));
  return { srv, url: "ws://127.0.0.1:" + srv.address().port, logLines };
}

// ── S-BUNDLE-1 — THE STORE'S CHAIN. The REAL PlayStore (impl + ERC1967Proxy, its real initializer), the REAL
//    AccessNFT, two MockStables at 6 decimals, MockDYC as the inventory. The fork rehearsal's own sequence, on anvil:
//    deploy -> grant the minter -> fund -> (already open, since the harness has no 48h to wait out).
const DEC6 = 1000000n;
async function chainStore(opts) {
  opts = opts || {};
  const provider = chainProvider();   // DASH-READS-1 follow-up: every request watched
  await ensureMulticall3(provider);
  const owner = new ethers.NonceManager(new ethers.Wallet(K.owner, provider));
  const player = new ethers.Wallet(K.p1, provider);
  const ownerAddr = await owner.getAddress();
  const F = (n) => { const a = art(n); return new ethers.ContractFactory(a.abi, a.bytecode, owner); };

  const dyc = await (F("MockDYC")).deploy(); await dyc.waitForDeployment();
  const usdc = await (F("MockStable")).deploy("USD Coin", "USDC", 6); await usdc.waitForDeployment();
  const usdt = await (F("MockStable")).deploy("Tether USD", "USDT", 6); await usdt.waitForDeployment();
  const nft = await (F("AccessNFT")).deploy(ownerAddr, "ipfs://torana/"); await nft.waitForDeployment();

  const impl = await (F("PlayStore")).deploy(); await impl.waitForDeployment();
  const psArt = art("PlayStore");
  const init = new ethers.Interface(psArt.abi).encodeFunctionData("initialize", [
    [ownerAddr, await dyc.getAddress(), await nft.getAddress(), ownerAddr,
     500n * DEC, 500n * DEC, 2000n * DEC, 604800n],
    [await usdc.getAddress(), await usdt.getAddress()],
    [20n * DEC6, 20n * DEC6],
    [5n * DEC6, 5n * DEC6],
  ]);
  const pxArt = art("ERC1967Proxy");
  const proxy = await (new ethers.ContractFactory(pxArt.abi, pxArt.bytecode, owner)).deploy(await impl.getAddress(), init);
  await proxy.waitForDeployment();
  const psAddr = await proxy.getAddress();
  const ps = new ethers.Contract(psAddr, psArt.abi, owner);

  await (await nft.setMinter(psAddr, true)).wait();                                  // the pre-open act
  await (await dyc.mint(psAddr, (opts.inventory != null ? opts.inventory : 5000n * DEC))).wait();  // the tranche
  if (opts.open !== false) await (await ps.setSaleOpen(true)).wait();

  return {
    provider, owner, player, ps, dyc, nft, usdc, usdt, impl,
    addrs: { ps: psAddr, dyc: await dyc.getAddress(), nft: await nft.getAddress(),
             usdc: await usdc.getAddress(), usdt: await usdt.getAddress(), owner: ownerAddr },
  };
}

// ── ICO-SIMPLE-1 — THE PRESALE'S CHAIN. The REAL DYCoinSale + VestingVault (the mainnet stack's own contracts) against
//    MockDYC and two 6-dec MockStables, configured as on mainnet ($0.008 presale, $0.010 public, $1 min / $25k max per
//    wallet), wired (vault.setSale), funded, and opened to the PRESALE round by its round controller. `signer` is the
//    voucher key the sale trusts — the test signs instant vouchers with it exactly as the approval bot would.
async function chainPresale() {
  const provider = chainProvider();   // DASH-READS-1 follow-up: every request watched
  await ensureMulticall3(provider);
  const owner = new ethers.NonceManager(new ethers.Wallet(K.owner, provider));
  const player = new ethers.Wallet(K.p1, provider);
  const ownerAddr = await owner.getAddress();
  const signer = ethers.Wallet.createRandom();
  const F = (n) => { const a = art(n); return new ethers.ContractFactory(a.abi, a.bytecode, owner); };
  const dyc = await (F("MockDYC")).deploy(); await dyc.waitForDeployment();
  const usdt = await (F("MockStable")).deploy("Tether USD", "USDT", 6); await usdt.waitForDeployment();
  const usdc = await (F("MockStable")).deploy("USD Coin", "USDC", 6); await usdc.waitForDeployment();
  const vault = await (F("VestingVault")).deploy(await dyc.getAddress(), ownerAddr); await vault.waitForDeployment();
  const E18 = DEC;
  const sale = await (F("DYCoinSale")).deploy({
    dyc: await dyc.getAddress(), vault: await vault.getAddress(), treasury: ownerAddr, usdt: await usdt.getAddress(), usdc: await usdc.getAddress(),
    oracle: ethers.ZeroAddress, minPolUsdE18: 0n, maxPolUsdE18: 0n, allowlistSigner: signer.address,
    presalePriceE18: 8n * 10n ** 15n, publicPriceE18: 10n ** 16n, presaleCap: 120000000n * E18, publicCap: 180000000n * E18,
    presaleMinUsdE18: E18, presaleMaxUsdE18: 25000n * E18, publicMinUsdE18: E18, publicMaxUsdE18: 25000n * E18,
    roundController: ownerAddr, owner: ownerAddr });
  await sale.waitForDeployment();
  const saleAddr = await sale.getAddress();
  await (await vault.setSale(saleAddr)).wait();
  await (await dyc.mint(saleAddr, 300000000n * E18)).wait();
  await (await sale.advanceRound()).wait();                       // NOT_STARTED -> PRESALE
  await (await usdt.mint(player.address, 1000n * DEC6)).wait();
  await (await usdc.mint(player.address, 1000n * DEC6)).wait();
  return { provider, owner, player, signer, sale, vault, dyc, usdt, usdc,
           addrs: { sale: saleAddr, vault: await vault.getAddress(), dyc: await dyc.getAddress(), usdt: await usdt.getAddress(), usdc: await usdc.getAddress(), owner: ownerAddr } };
}

// ── WINNINGS-4 — THE DASHBOARD'S CHAIN. The REAL WinningsDesk (web3 2b1f106) against MockDYC + a 6-dec MockStable
//    standing in for USDT, funded and unpaused so the ceremony has somewhere real to land. Nothing is mocked that
//    a wallet would actually touch: the desk under test is the deployed bytecode, not a stub of it.
async function chainWinnings(opts) {
  opts = opts || {};
  const provider = chainProvider();   // DASH-READS-1 follow-up: every request watched
  await ensureMulticall3(provider);
  const owner = new ethers.NonceManager(new ethers.Wallet(K.owner, provider));
  const player = new ethers.Wallet(K.p1, provider);
  const ownerAddr = await owner.getAddress();
  const signer = ethers.Wallet.createRandom();           // the winnings coupon key (ephemeral, test-only)
  const treasury = ethers.Wallet.createRandom().address;
  const F = (n) => { const a = art(n); return new ethers.ContractFactory(a.abi, a.bytecode, owner); };

  const dyc = await (F("MockDYC")).deploy(); await dyc.waitForDeployment();
  const usdt = await (F("MockStable")).deploy("Tether USD", "USDT", 6); await usdt.waitForDeployment();
  const desk = await (F("WinningsDesk")).deploy(await dyc.getAddress(), await usdt.getAddress(), treasury, signer.address, ownerAddr);
  await desk.waitForDeployment();
  const deskAddr = await desk.getAddress();

  await (await dyc.mint(player.address, 100000n * DEC)).wait();
  await (await usdt.mint(ownerAddr, 1000n * DEC6)).wait();
  await (await usdt.approve(deskAddr, ethers.MaxUint256)).wait();
  if (opts.reserve !== 0n) await (await desk.fundDesk(opts.reserve == null ? 500n * DEC6 : opts.reserve)).wait();
  if (opts.paused) await (await desk.pause()).wait();
  // AFFILIATE-1 rung 3 — the Torana gate of the invites card reads the REAL AccessNFT (owner is a minter)
  const nft = await (F("AccessNFT")).deploy(ownerAddr, "ipfs://torana/"); await nft.waitForDeployment();
  if (opts.torana) await (await nft.mint(player.address)).wait();

  return { provider, owner, player, desk, dyc, usdt, signer, treasury, nft,
           addrs: { desk: deskAddr, dyc: await dyc.getAddress(), usdt: await usdt.getAddress(), treasury, owner: ownerAddr, nft: await nft.getAddress() } };
}

// ── WINNINGS-4 — THE DASHBOARD'S PAGE, in jsdom: dashboard.html's REAL markup and the REAL scripts in page order.
//    `opts.winnings` supplies the two switches; leaving them out is the DORMANT state the site actually ships.
//    `opts.svc` installs a fetch stub standing in for the approval-bot's /winnings/* routes.
async function dashboardPage(c, player, opts) {
  opts = opts || {};
  // VEST-100-1 — `opts.htmlSrc` / `opts.mfSrc` stand in for dashboard.html / mf-config.js (the off-path check runs the
  // COMMITTED files beside the new ones); `opts.lockers` sets the locker switch. All three absent → exactly as before.
  const html = opts.htmlSrc != null ? opts.htmlSrc : fs.readFileSync(path.join(SITE, "dashboard.html"), "utf8");
  const body = (html.split(/<body[^>]*>/)[1] || "").split("</body>")[0];
  const dom = new JSDOM(`<!doctype html><body class="mf">${body}</body>`,
    { url: "https://divyayuddha.games/dashboard.html", pretendToBeVisual: true, runScripts: "outside-only" });
  const w = dom.window;
  w.ethers = ethers;
  const eth = makeEthereum(player, c.provider);
  if (opts.notConnected) eth.__wallet = null;            // DASH-READS-1: a wallet that has not connected yet (eth_accounts [])
  if (!opts.noEthereum) w.ethereum = eth;                // DASH-READS-1: a browser with no wallet at all
  w.TextEncoder = TextEncoder;
  w.__fetches = [];
  w.fetch = function (u, init) {
    w.__fetches.push(String(u));
    const svc = opts.svc || {};
    for (const key of Object.keys(svc)) {
      if (String(u).indexOf(key) >= 0) {
        // ICO-SIMPLE-1: a handler may answer { __status, body } (a refusal) or { __throw: true } (the service unreachable)
        return Promise.resolve(svc[key](init)).then((r) => {
          if (r && r.__throw) throw new TypeError("Failed to fetch");
          if (r && r.__status) return { ok: r.__status < 400, status: r.__status, json: () => Promise.resolve(r.body || null) };
          return { ok: true, status: 200, json: () => Promise.resolve(r) };
        });
      }
    }
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null), text: () => Promise.resolve("") });
  };
  const chainId = Number((await c.provider.getNetwork()).chainId);
  // RPC-CLEANUP-1 — `opts.shippedRoads`: leave the SHIPPED read endpoints alone (rpc.divyayuddha.games); the suite routes
  // that host to a local dy-rpc at the transport (ethers' FetchRequest.registerGetUrl). Otherwise every read is pointed
  // at anvil directly, as before.
  if (!opts.shippedRoads) w.localStorage.setItem("dy::readRpcUrl", RPC);
  for (const [k, v] of Object.entries(opts.ls || {})) w.localStorage.setItem(k, v);
  const run = (p) => w.eval(fs.readFileSync(p, "utf8"));
  run(path.join(SITE, "config.js"));
  if (opts.mfSrc != null) w.eval(opts.mfSrc); else run(path.join(SITE, "mf-config.js"));
  // PHASE 1 SITE STAGE 2 (2026-12-01): the SHIPPED mf-config.js switches the lockers on with the MAINNET factory, which does not
  // exist on this test chain. Like every other mainnet address in the shipped config, it is a fixture this harness replaces:
  // a page built here gets the lockers switched OFF unless the test names its own (opts.lockers).
  w.DY_MF_CONFIG.lockers = opts.lockers || { on: false, factory: null, deployBlock: null, buy: false, claim: null, buyFrom: null };
  w.DY_CONFIG.chain.id = chainId;
  w.DY_CONFIG.chain.idHex = "0x" + chainId.toString(16);
  if (!opts.shippedRoads) { w.DY_MF_CONFIG.readRpcUrl = RPC; w.DY_MF_CONFIG.readRpcUrlFallbacks = []; }
  w.DY_MF_CONFIG.contracts.dycoin = c.addrs.dyc;
  for (const k of ["vestingVault", "holderStaking", "roiRedemption", "dycoinSale", "dropDesk", "toranaClaim"]) w.DY_MF_CONFIG.contracts[k] = null;   // TORANA-AUTO-1: hermetic unless a test names it
  // the two switches, set EXPLICITLY (the shipped config is live since WINNINGS-5). Absent => the dormant face.
  w.DY_MF_CONFIG.contracts.winningsDesk = (opts.winnings && opts.winnings.desk) || null;
  w.DY_MF_CONFIG.winningsServiceUrl = (opts.winnings && opts.winnings.service) || null;
  w.DY_MF_CONFIG.inviteServiceUrl = opts.invite || null;            // set EXPLICITLY: the shipped config is live (WINNINGS-5); absent => the dormant face, and no test ever reaches the real bot
  if (c.addrs && c.addrs.nft) w.DY_CONFIG.contracts.accessNFT = c.addrs.nft;
  w.DY_CONFIG.contracts.toranaClaim = null;   // DASH-READS-1: hermetic — the config.js fallback is the MAINNET claim; a test names its own (opts.contracts)
  w.DY_CONFIG.contracts.cardUsdStore = opts.cardUsdStore || null;   // hermetic: never the mainnet card store unless a test asks
  w.DY_CONFIG.stakeEscrow = opts.stakeEscrow || { address: null };   // WIN-SHOW-1 — hermetic: never the mainnet escrow unless a test names one ({address, deployBlock})
  // ICO-SIMPLE-1 — hermetic presale road: the voucher door is OFF unless a test points it somewhere (never the real bot),
  // and a test may name its own sale/coins (opts.contracts) and swap in a mutated dashboard.js (opts.dashSrc)
  w.DY_MF_CONFIG.presaleVoucherUrl = opts.presaleVoucherUrl || null;
  w.DY_MF_CONFIG.gasTopUpUrl = opts.gasTopUpUrl || null;            // GAS-HELP-1 R3: hermetic — never the real bot unless a test points it
  Object.assign(w.DY_MF_CONFIG.contracts, opts.contracts || {});
  if (opts.walletSrc) w.eval(opts.walletSrc); else run(path.join(SITE, "js/wallet.js"));   // GAS-HELP-1 R3: a breakage may swap it
  run(path.join(SITE, "js/invite.js"));
  if (opts.dashSrc) w.eval(opts.dashSrc); else run(path.join(SITE, "js/dashboard.js"));
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  w.DYDash.mount();            // dashboard.html's inline boot, which jsdom (runScripts: outside-only) will not run
  return { dom, w, eth };
}

// ── S-BUNDLE-1 — THE STORE'S PAGE, in jsdom: store.html's REAL markup plus the REAL scripts in page order, then the
//    two mounts its inline script makes. The chain is anvil; the harness declares anvil's own chain id in the config
//    it hands the page (it does not lie about eth_chainId), and points every read at anvil through dy::readRpcUrl.
async function storePage(c, player, opts) {
  opts = opts || {};
  const html = fs.readFileSync(path.join(SITE, "store.html"), "utf8");
  const body = (html.split(/<body[^>]*>/)[1] || "").split("</body>")[0];
  const dom = new JSDOM(`<!doctype html><body class="treasury">${body}</body>`,
    { url: opts.url || "https://divyayuddha.games/store.html", pretendToBeVisual: true, runScripts: "outside-only" });   // STORE-TRACK-1: a tagged link is a URL with a query
  const w = dom.window;
  w.ethers = ethers;
  const eth = makeEthereum(player, c.provider);
  if (opts.notConnected) eth.__wallet = null;            // STORE-READS-1: a wallet that has not connected yet (eth_accounts [])
  if (!opts.noEthereum) w.ethereum = eth;                // STORE-READS-1: a browser with no wallet at all
  w.TextEncoder = TextEncoder;
  // AFFILIATE-1 rung 3 — every fetch is RECORDED (a dormant face must make none to the invite service); `opts.svc`
  // stands in for the bot's routes, and `opts.svcDown` makes every call to it fail as a dead host does.
  w.__fetches = []; w.__fetchBodies = [];
  w.fetch = function (u, init) {
    w.__fetches.push(String(u));
    if (init && init.body) w.__fetchBodies.push({ url: String(u), body: JSON.parse(init.body) });
    if (opts.svcDown && /bot\.test/.test(String(u))) return Promise.reject(new TypeError("Failed to fetch"));
    const svc = opts.svc || {};
    for (const key of Object.keys(svc)) {
      // GAS-HELP-1 R3: as on the dashboard, a handler may answer { __status, body } (a refusal) or { __throw: true } (unreachable)
      if (String(u).indexOf(key) >= 0) return Promise.resolve(svc[key](init)).then((b) => {
        if (b && b.__throw) throw new TypeError("Failed to fetch");
        if (b && b.__status) return { ok: b.__status < 400, status: b.__status, json: () => Promise.resolve(b.body || null) };
        return { ok: true, status: 200, json: () => Promise.resolve(b) };
      });
    }
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null), text: () => Promise.resolve("") });
  };
  const chainId = Number((await c.provider.getNetwork()).chainId);
  // STORE-READ-1: `opts.readUrls` drives the FAILOVER LIST instead of the single-endpoint override. The override
  // collapses the road to one endpoint by design, so a failover test must clear it and set the list itself.
  if (!opts.readUrls && !opts.shippedRoads) w.localStorage.setItem("dy::readRpcUrl", RPC);   // RPC-CLEANUP-1: see dashboardPage
  w.localStorage.setItem("dystore::playStoreAddress", c.addrs.ps);
  w.localStorage.setItem("dystore::usdcAddress", c.addrs.usdc);
  w.localStorage.setItem("dystore::usdtAddress", c.addrs.usdt);
  w.localStorage.setItem("dystore::accessAddress", c.addrs.nft);
  w.localStorage.setItem("dystore::waitMs", String(opts.waitMs || 20000));
  for (const [k, v] of Object.entries(opts.ls || {})) w.localStorage.setItem(k, v);
  // AFFILIATE-1 — storage REFUSED for the keys a page is about to add (a quota-full or locked-down store throws on
  // exactly the new write). The page's own guards must absorb it; the harness's own keys above are already in.
  // (patched on Storage.PROTOTYPE: assigning st.getItem would only store an ITEM named "getItem" — Storage's named
  //  properties — and nothing would ever throw. Found that way.)
  if (opts.lsThrowFor) {
    const P = w.Storage.prototype, gi = P.getItem, si = P.setItem, re = opts.lsThrowFor;
    P.getItem = function (k) { if (re.test(k)) throw new Error("SecurityError: storage refused"); return gi.call(this, k); };
    P.setItem = function (k, v) { if (re.test(k)) throw new Error("QuotaExceededError"); return si.call(this, k, v); };
    w.__lsThrowArmed = true;
  }
  const run = (p) => w.eval(fs.readFileSync(p, "utf8"));
  run(path.join(SITE, "config.js"));
  run(path.join(SITE, "mf-config.js"));                // store.html's order: config, mf-config (AFFILIATE-1)
  w.DY_MF_CONFIG.inviteServiceUrl = opts.invite || null; // set EXPLICITLY: the shipped config is live (WINNINGS-5); absent => the dormant store face
  w.DY_MF_CONFIG.gasTopUpUrl = opts.gasTopUpUrl || null; // GAS-HELP-1 R3: hermetic — never the real bot unless a test points it
  w.DY_CONFIG.chain.id = chainId;                       // the harness's chain, declared not faked
  w.DY_CONFIG.chain.idHex = "0x" + chainId.toString(16);
  w.DY_CONFIG.contracts.dycoin = c.addrs.dyc;           // the inventory coin under test
  if (opts.readUrls) w.DY_CONFIG.chain.readRpcUrls = opts.readUrls.slice();
  if (opts.scanUrls) w.DY_CONFIG.chain.scanRpcUrls = opts.scanUrls.slice();      // READ-PROXY-2: the keyless scan list
  if (opts.captureConsole) {                                                      // READ-PROXY-2: what the page tells its console
    w.__console = [];
    const keep = w.console.info ? w.console.info.bind(w.console) : null;
    w.console.info = function () { w.__console.push(Array.prototype.join.call(arguments, " ")); if (keep && opts.echoConsole) keep.apply(null, arguments); };
  }
  w.DY_CONFIG.contracts.waveCardSale = opts.waveCardSale || null;   // the wave-card tabs are OUT of scope unless a suite brings its own sale
  w.DY_CONFIG.contracts.waveCardMarket = opts.waveCardMarket || null;   // RPC-CLEANUP-1: a suite may bring its own market
  if (opts.waveCardNFT) w.DY_CONFIG.contracts.waveCardNFT = opts.waveCardNFT;
  w.DY_CONFIG.contracts.cardUsdStore = opts.cardUsdStore || null;   // CARD-STORE-1 C3: hermetic — never the mainnet store on a local chain
  run(path.join(SITE, "js/wallet.js"));
  run(path.join(SITE, "js/cards.js"));
  run(path.join(SITE, "js/wave-registry.js"));
  run(path.join(SITE, "js/invite.js"));
  run(opts.storeSrc || path.join(SITE, "js/store.js"));   // storeSrc: a suite's MUTANT copy (the mutant runner only)
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  w.DYStore.mountInvite();     // store.html's order: the strip comes first (a no-op without ?invite=)
  if (opts.tracking) w.DYStore.mountTracking();
  w.DYStore.mountStore();
  w.DYStore.mountBundle();
  w.DYWallet.init();
  return { dom, w, eth };
}

// MY-INVITES-1 — my-invites.html in jsdom: the page's own markup and scripts, behind the same EIP-1193 shim. The bot is
// `opts.svc` (route substring -> handler(init) -> JSON), recorded in w.__fetches; `opts.svcDown` fails every bot call.
async function myInvitesPage(c, player, opts) {
  opts = opts || {};
  const html = fs.readFileSync(path.join(SITE, "my-invites.html"), "utf8");
  const body = (html.split(/<body[^>]*>/)[1] || "").split("</body>")[0].replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM(`<!doctype html><body class="dash">${body}</body>`, { url: "https://divyayuddha.games/my-invites.html", pretendToBeVisual: true, runScripts: "outside-only" });
  const w = dom.window;
  w.ethers = ethers;
  const eth = makeEthereum(player, c.provider);
  w.ethereum = eth;
  w.TextEncoder = TextEncoder;
  w.__fetches = []; w.__fetchBodies = [];
  w.fetch = function (u, init) {
    w.__fetches.push(String(u));
    if (init && init.body) w.__fetchBodies.push({ url: String(u), body: JSON.parse(init.body) });
    if (opts.svcDown && /bot\.test/.test(String(u))) return Promise.reject(new TypeError("Failed to fetch"));
    const svc = opts.svc || {};
    for (const key of Object.keys(svc)) {
      // GAS-HELP-1 R3: as on the dashboard, a handler may answer { __status, body } (a refusal) or { __throw: true } (unreachable)
      if (String(u).indexOf(key) >= 0) return Promise.resolve(svc[key](init)).then((b) => {
        if (b && b.__throw) throw new TypeError("Failed to fetch");
        if (b && b.__status) return { ok: b.__status < 400, status: b.__status, json: () => Promise.resolve(b.body || null) };
        return { ok: true, status: 200, json: () => Promise.resolve(b) };
      });
    }
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null), text: () => Promise.resolve("") });
  };
  const chainId = Number((await c.provider.getNetwork()).chainId);
  w.localStorage.setItem("dy::readRpcUrl", RPC);
  const run = (p) => w.eval(fs.readFileSync(p, "utf8"));
  run(path.join(SITE, "config.js"));
  run(path.join(SITE, "mf-config.js"));
  w.DY_MF_CONFIG.inviteServiceUrl = opts.invite === undefined ? "https://bot.test" : opts.invite;
  w.DY_CONFIG.chain.id = chainId;
  w.DY_CONFIG.chain.idHex = "0x" + chainId.toString(16);
  run(path.join(SITE, "js/wallet.js"));
  run(path.join(SITE, "js/cards.js"));                     // my-invites.html's order: the launch list, then the wave registry
  run(path.join(SITE, "js/wave-registry.js"));
  run(path.join(SITE, "js/invite.js"));
  run(opts.pageSrc || path.join(SITE, "js/myinvites.js"));   // pageSrc: a suite's MUTANT copy (the mutant runner only)
  w.DYMyInvites.mount();
  w.DYWallet.init();
  return { dom, w, eth };
}

// an EIP-1193 shim: reads/writes forwarded to anvil (the account is unlocked), personal_sign signed locally.
function makeEthereum(player, provider) {
  const listeners = {};
  const eth = {
    isMetaMask: true,
    selectedAddress: player.address.toLowerCase(),
    __wallet: player,                       // the CURRENT pen
    __calls: [],                            // every method the wallet was asked for (prompt auditing)
    __typed: [],                            // every EIP-712 payload the page asked the wallet to sign
    __declineTyped: false,                  // set true to make the wallet decline the next typed-data prompt
    // switch the wallet the way MetaMask does: the pen changes AND accountsChanged fires
    __switchTo(w) {
      eth.__wallet = w;
      eth.selectedAddress = w ? w.address.toLowerCase() : null;
      (listeners["accountsChanged"] || []).forEach((fn) => fn(w ? [w.address] : []));
    },
    async request({ method, params }) {
      eth.__calls.push(method);
      if (method === "eth_accounts" || method === "eth_requestAccounts") return eth.__wallet ? [eth.__wallet.address] : [];
      if (method === "personal_sign") return eth.__wallet.signMessage(ethers.getBytes(params[0]));
      // AFFILIATE-1 rung 3 — EIP-712, signed by the CURRENT pen exactly as MetaMask would: ethers' BrowserProvider
      // sends the full payload (types incl. EIP712Domain); the domain type is dropped before signing, as ethers does.
      if (method === "eth_signTypedData_v4") {
        const payload = typeof params[1] === "string" ? JSON.parse(params[1]) : params[1];
        const types = Object.assign({}, payload.types); delete types.EIP712Domain;
        eth.__typed.push(payload);
        if (eth.__declineTyped) { const e = new Error("User rejected the request."); e.code = 4001; throw e; }
        return eth.__wallet.signTypedData(payload.domain, types, payload.message);
      }
      if (method === "eth_sendTransaction" && params && params[0]) params[0].from = eth.__wallet.address;
      return provider.send(method, params || []);
    },
    on(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    removeListener(ev, fn) { listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn); },
  };
  return eth;
}

// jsdom window carrying the REAL site scripts, in hall.html's order.
async function hall(url, escAddr, dycAddr, player, provider, opts) {
  opts = opts || {};
  const dom = new JSDOM(`<!doctype html><body><div id="hall-root"></div></body>`, { url: "https://divyayuddha.games/mp/hall.html", pretendToBeVisual: true, runScripts: "outside-only" });
  const w = dom.window;
  w.ethers = ethers;
  const eth = makeEthereum(player, provider);
  if (!opts.noEthereum) w.ethereum = eth;          // FREE-PLAY-1 — opts.noEthereum: a browser with no wallet at all
  // the socket the Hall uses; wrapped so a proof can SEVER it mid-ceremony (the strand's closed socket).
  const sockets = []; let blocked = false;
  // "offline" = the connection FAILS ASYNCHRONOUSLY (an unreachable port), exactly as a browser socket does.
  // Throwing here would be unrealistic and would kill the Hall's own reconnect chain.
  const sent = [];   // every frame the Hall puts ON THE WIRE (so a proof can show the server was ASKED)
  w.WebSocket = function (u) {
    const s = new WS(blocked ? "ws://127.0.0.1:1" : u);
    const realSend = s.send.bind(s);
    s.send = function (d) { try { sent.push(JSON.parse(String(d))); } catch (e) {} return realSend(d); };
    sockets.push(s); return s;
  };
  w.WebSocket.prototype = WS.prototype;
  const net = {
    sever() { sockets.forEach((s) => { try { s.close(); } catch (e) {} }); },
    block() { blocked = true; }, allow() { blocked = false; },
    live() { return sockets.filter((s) => s.readyState === 1).length; },
    sent() { return sent; },
  };
  // S-HALL-FREE-1 — jsdom exposes no fetch, no crypto.subtle and no TextEncoder; every browser does. The harness
  //   supplies the REAL node implementations (not fakes) and stands in for the web server on same-origin relative
  //   URLs, exactly as it already stands in for the socket, the wallet and the chain. Bytes come off disk, from the
  //   site repo, so the Hall's pin check runs against the real file it names.
  w.TextEncoder = TextEncoder;
  w.crypto = w.crypto || {}; try { w.crypto.subtle = require("crypto").webcrypto.subtle; } catch (e) {}
  w.fetch = function (u) {
    const rel = String(u).split("?")[0];
    const file = rel.indexOf("/") === 0 ? path.join(SITE, rel) : path.resolve(SITE, "mp", rel);
    return new Promise((res) => {
      let body = null; try { body = fs.readFileSync(file, "utf8"); } catch (e) { body = null; }
      res({ ok: body != null, status: body == null ? 404 : 200, text: () => Promise.resolve(body == null ? "" : body) });
    });
  };
  for (const [k, v] of Object.entries(opts.ls || {})) w.localStorage.setItem(k, v);
  w.localStorage.setItem("dyhall::matchServerUrl", url);
  w.localStorage.setItem("dyhall::stakeEscrowAddress", escAddr);
  w.localStorage.setItem("dyhall::dycAddress", dycAddr);
  w.localStorage.setItem("dyhall::readRpcUrl", RPC);
  // HERMETIC: the SHARED read road (js/wallet.js — the fee floor, the Torana read) is pinned to the local chain too, as
  // every other page harness already does. Unpinned, a Hall test's fee read walked the REAL config list — and on
  // 2026-10-13 this machine's ISP resolver sinkholed publicnode, the walk hung, and ten Hall suites timed out.
  if (!opts.liveReadRoad) w.localStorage.setItem("dy::readRpcUrl", RPC);
  if (!opts.realGate) w.localStorage.setItem("dyhall::devAccess", "1");     // the documented proof-only gate bypass (FREE-PLAY-1: opts.realGate reads the Torana for real)
  const run = (p) => { const code = fs.readFileSync(p, "utf8"); w.eval(code); };
  // S-HALL-SLIP-SCOPE-1 — opts.srcDir points the two PRODUCT files at another checkout of them (a temp dir holding
  //   `git show HEAD:` bytes), so a suite can drive the pre-fix Hall beside the new one in the same flow. Default is
  //   the working tree, unchanged for every existing suite.
  const SRC = opts.srcDir || SITE;
  run(path.join(SITE, "config.js"));
  //  MP-FIX-3A — DECLARE THE HARNESS'S CHAIN, as storePage already does (lib.js:157, "the harness's chain, declared
  //  not faked"). The Hall page never did, so CFG.chain.id stayed at mainnet's 137 while the wallet shim forwarded
  //  eth_chainId to anvil's own id — a page that believed it was on Polygon while its wallet was demonstrably not.
  //  Nothing noticed until the Hall grew a chain guard; the guard is right, and this is the gap it found.
  w.DY_CONFIG.chain.id = await provider.getNetwork().then(function (n) { return Number(n.chainId); });
  w.DY_CONFIG.chain.idHex = "0x" + w.DY_CONFIG.chain.id.toString(16);
  if (opts.accessNFT) w.DY_CONFIG.contracts.accessNFT = opts.accessNFT;   // FREE-PLAY-1 — the harness's own Torana contract
  if (!opts.noWallet) run(path.join(SITE, "js/wallet.js"));   // control: boot with DYWallet absent (init cannot run)
  run(path.join(SRC, "mp/matchclient.js"));
  if (opts.hallSrc) w.eval(opts.hallSrc); else run(path.join(SRC, "mp/hall.js"));   // GUEST-PLAY-1: a breakage may swap it
  w.document.dispatchEvent(new w.Event("DOMContentLoaded"));
  w.__net = net;   // so a suite holding only `w` can still tear down safely (see teardown)
  return { dom, w, eth, sockets, net, sent };
}

// ── FREE-PLAY-1 — THE RITE'S PAGE, in jsdom: rite.html's REAL markup and its REAL scripts in page order (config,
//    wallet, solotrack, then the page's own inline scripts, which runScripts:"outside-only" would not run by itself).
//    opts: url (a tagged link), ls, noEthereum (no wallet at all), notConnected (a wallet that has not connected),
//    wrongChain (the page expects a chain the wallet is not on), allowlist (the robot's list), analytics (on/off).
async function ritePage(c, player, opts) {
  opts = opts || {};
  const html = fs.readFileSync(path.join(SITE, "rite.html"), "utf8");
  const body = (html.split(/<body[^>]*>/)[1] || "").split("</body>")[0];
  const inline = [...body.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  // jsdom cannot navigate: Enter's `location.href = "game/…"` is RECORDED (w.__nav) instead of printed as an error;
  // every other jsdom error still reaches the console.
  const vc = new (require("jsdom").VirtualConsole)();
  const navs = [];
  vc.on("jsdomError", (e) => { if (/Not implemented: navigation/.test(String(e && e.message))) navs.push(1); else console.error(e); });
  ["log", "warn", "error", "info"].forEach((k) => vc.on(k, (...a) => console[k](...a)));
  const dom = new JSDOM(`<!doctype html><body class="threshold">${body.replace(/<script[\s\S]*?<\/script>/g, "")}</body>`,
    { url: opts.url || "https://divyayuddha.games/rite.html", pretendToBeVisual: true, runScripts: "outside-only", virtualConsole: vc });
  const w = dom.window;
  w.ethers = ethers;
  const eth = makeEthereum(player, c.provider);
  if (opts.notConnected) eth.__wallet = null;            // eth_accounts answers [] until a connect
  if (!opts.noEthereum) w.ethereum = eth;
  w.TextEncoder = TextEncoder;
  w.__fetches = [];
  w.fetch = function (u) {
    w.__fetches.push(String(u));
    if (/allowlist/.test(String(u))) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(opts.allowlist || []) });
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null), text: () => Promise.resolve("") });
  };
  if (!opts.shippedRoads) w.localStorage.setItem("dy::readRpcUrl", RPC);   // RPC-CLEANUP-1: see dashboardPage
  w.localStorage.setItem("dy_site_entered", "1");       // skip the one-time threshold notice: Enter goes straight to the door
  for (const [k, v] of Object.entries(opts.ls || {})) w.localStorage.setItem(k, v);
  const run = (code) => w.eval(code);
  run(fs.readFileSync(path.join(SITE, "config.js"), "utf8"));
  const chainId = Number((await c.provider.getNetwork()).chainId);
  w.DY_CONFIG.chain.id = opts.wrongChain ? chainId + 1 : chainId;
  w.DY_CONFIG.chain.idHex = "0x" + w.DY_CONFIG.chain.id.toString(16);
  w.DY_CONFIG.contracts.accessNFT = c.addrs.nft;
  w.DY_CONFIG.contracts.dycoin = c.addrs.dyc;
  if (opts.analytics === false) w.DY_CONFIG.analytics = { enabled: false };
  if (opts.claimOpen) w.DY_CONFIG.claimOpen = true;      // FREE-PLAY-1 (ruling 2) — the free claim switched on
  w.__navs = navs;                                       // one entry per navigation Enter attempted (jsdom cannot navigate)
  // SITE-AUDIT-1 — the page's LIVE timers, observable: id -> delay (a cleared timer leaves the map)
  w.__timers = new Map();
  const si = w.setInterval.bind(w), ci = w.clearInterval.bind(w);
  w.setInterval = function (fn, ms) { const id = si(fn, ms); w.__timers.set(id, ms); return id; };
  w.clearInterval = function (id) { w.__timers.delete(id); return ci(id); };
  run(fs.readFileSync(path.join(SITE, "js/wallet.js"), "utf8"));
  run(fs.readFileSync(path.join(SITE, "js/solotrack.js"), "utf8"));
  for (const code of inline) run(code);
  return { dom, w, eth };
}

function click(w, sel) { const e = w.document.querySelector(sel); if (!e) throw new Error("no element " + sel); e.click(); return e; }
function text(w) { return (w.document.body.textContent || "").replace(/\s+/g, " ").trim(); }
async function until(fn, ms, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < (ms || 15000)) { let v; try { v = await fn(); } catch (e) { v = false; } if (v) return v; await sleep(120); }
  throw new Error("timed out waiting for " + (label || "condition"));
}
// S-HALL-SUITE-1 (R1) — SAFE TEARDOWN, the fix for the flake ACCOUNT-1 misattributed. Closing a jsdom window while
// its socket still has frames in flight kills the process: the next frame runs the Hall's onUpdate → render() →
// document.getElementById on a window whose `document` is gone. Sever FIRST so a late frame finds a dead client,
// then let the window be. (Windows die with the process; each suite is its own process.)
function teardown(h) {
  if (!h) return;
  var net = h.net || h.__net || (h.w && h.w.__net);   // accepts a hall object OR a bare window
  try { if (net) { net.block(); net.sever(); } } catch (e) {}
  // deliberately NOT window.close() — closing is the race itself. The window dies with the process.
}

// every chain builder is a named step (its deploys and requests name it when they stall)
const _builders = { chain, chainStore, chainPresale, chainWinnings };
const wrapB = (n) => function (o) { return step("H." + n + "()", () => _builders[n](o), STEP_MS * 5); };
module.exports = { step, chainProvider, STEP_MS, ensureMulticall3, MULTICALL3, chain: wrapB("chain"), chainStore: wrapB("chainStore"), chainWinnings: wrapB("chainWinnings"), chainPresale: wrapB("chainPresale"), server, hall, storePage, dashboardPage, myInvitesPage, makeEthereum, ritePage, click, text, until, sleep, teardown, preflight, DEC, DEC6, S10, RPC, SITE, W3, MS, OUT };
