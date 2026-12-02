/* ============================================================================
   DYDash — the M-F1 wallet dashboard. Reads DYC balances / vesting / staking /
   rewards live from the fresh contracts (addresses from DY_MF_CONFIG, S9 file+
   override pattern; LIQUID falls back to the frozen config.js dycoin). Every
   write action follows the S5a discipline: pre-check → staticCall pre-sim →
   confirm (human units + raw wei) → send with explicit gas → bounded wait →
   plain-words status. Network fees are POL, always.
   ========================================================================= */
window.DYDash = (function () {
  var PLAYER = window.DY_CONFIG;
  var FILE = window.DY_MF_CONFIG || { contracts: {} };
  var W = window.DYWallet;
  var LS_KEY = "dymf::config";

  // ---- ABIs (from the landed contract source) ----
  var DYCOIN_ABI = [
    "function balanceOf(address) view returns (uint256)",
    "function decimals() view returns (uint8)",
    "function symbol() view returns (string)",
    "function allowance(address,address) view returns (uint256)",
    "function approve(address,uint256) returns (bool)",
    "function transfer(address,uint256) returns (bool)",
  ];
  var VEST_ABI = [
    "function grantedTo(address) view returns (uint256)",
    "function released(address) view returns (uint256)",
    "function vestedSoFar(address) view returns (uint256)",
    "function releasable(address) view returns (uint256)",
    "function dexDay() view returns (uint256)",
    "function VEST_DURATION() view returns (uint256)",
    "function claim()",
    "event Claimed(address indexed buyer, uint256 amount)",
  ];
  var STAKE_ABI = [
    "function positionCount(address) view returns (uint256)",
    "function getPosition(address,uint256) view returns (tuple(uint256 principal,uint256 startTime,uint256 rewardClaimed,bool staked,bool principalReleased))",
    "function pendingRoi(address) view returns (uint256)",
    "function roi(address) view returns (uint256)",
    "function vestedRegistered(address) view returns (bool)",
    "function CAP_MULTIPLE() view returns (uint256)",
    "function poolRemaining() view returns (uint256)",
    "function totalStakedPrincipal() view returns (uint256)",
    "function claim() returns (uint256)",
    "function stake(uint256) returns (uint256)",
    "function registerVested() returns (uint256)",
    "function syncVested() returns (uint256)",
    "event Staked(address indexed staker, uint256 amount, uint256 positionId)",
    "event VestedRegistered(address indexed holder, uint256 principal, uint256 positionId)",
    "event RoiAccrued(address indexed staker, uint256 amount)",
  ];
  // WINNINGS-4 — the WinningsDesk surface the card reads and the ceremony sends.
  var WIN_ABI = [
    // AFFILIATE-1 rung 3 — the desk of web3 fc5d117: ONE DeskCoupon carries two lifetime ceilings (winnings, invite
    // rewards); one redeem draws from either or both. Only the winnings part pulls DYC (to the treasury); the invite
    // part moves no DYC at all, so an invite-only withdrawal never asks for an approval.
    "function redeem(uint256 winningsAmount, uint256 inviteAmount, uint256 cumulativeWinningsWei, uint256 cumulativeInviteWei, uint256 deadline, bytes sig) returns (uint256 usdtOut)",
    "function redeemed(address) view returns (uint256)",
    "function invitePaid(address) view returns (uint256)",
    "function lastRedeem(address) view returns (uint256)",
    "function reserve() view returns (uint256)",
    "function paused() view returns (bool)",
    "function quote(uint256) view returns (uint256 usdtOut, uint256 dycUsed)",
    "function MIN_REDEEM() view returns (uint256)",
    "function COOLDOWN() view returns (uint256)",
    "event Redeemed(address indexed wallet, uint256 winningsDycUsed, uint256 inviteDycPaid, uint256 usdtOut, uint256 newRedeemed, uint256 newInvitePaid)",
  ];
  var DESK_ABI = [
    "function quote(uint256) view returns (uint256 usdtOut, uint256 dycUsed)",
    "function redeem(uint256) returns (uint256)",
    "function reserve() view returns (uint256)",
    "event Redeemed(address indexed user, uint256 dycAmount, uint256 usdtOut)",
  ];
  // M-F2 — DYCoinSale (buy). Round enum: 0 NONE, 1 PRESALE, 2 PUBLIC. USDT is 6-dec (usdE18 = amount * 1e12).
  var SALE_ABI = [
    "function currentRound() view returns (uint8)",
    "function presalePriceE18() view returns (uint256)",
    "function publicPriceE18() view returns (uint256)",
    "function quoteDyc(uint256) view returns (uint256)",
    "function presaleSold() view returns (uint256)",   // STORE-LOAD-1: the after-failure re-read (sold out?)
    "function presaleCap() view returns (uint256)",
    "function presaleMinUsdE18() view returns (uint256)",
    "function publicMinUsdE18() view returns (uint256)",
    "function allowlistSigner() view returns (address)",
    "function attributionLocked(address) view returns (bool)",
    "function buyWithStable(address,uint256,bytes,string)",
    // S-FEED-2: the purchase event (verified DYCoinSale.sol) so the feed can scan buys. buyer indexed; dycOut = DYC received.
    "event Purchased(address indexed buyer, uint8 round, address asset, uint256 paid, uint256 usdE18, uint256 dycOut, uint256 liquid)",
  ];
  var ERC20_ABI = ["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)"];
  // VEST-100-1 — the LockerFactory (web3 c28cf16c) and its Locker's Released event. Read and called ONLY while lockersOn().
  var LOCKER_ABI = [
    "function statusOf(address buyer) view returns (address locker, uint256 total, uint256 released, uint256 collectable, uint256 nextStepAt)",
    "function release(address buyer) returns (uint256)",
    "event Dropped(address indexed person, address indexed locker, uint256 amount, bytes32 ref)",
    "event Released(address indexed buyer, uint256 amount, uint256 step)",   // emitted by the Locker itself
    // VEST-100-1 PHASE 2 — the portal purchase into the buyer's own Locker (read and called ONLY while phase2On())
    "function lockerOf(address buyer) view returns (address)",
    "function buyWithStable(address asset, uint256 amount, bytes pass) returns (uint256)",
    "error AboveCombinedMax(uint256 combinedUsdE18, uint256 maxUsdE18)", "error IsLocker(address person)", "error NoLocker(address buyer)",
  ];
  // VEST-100-1 PHASE 2 — ToranaLockerClaim (wallet + Locker spend). No status(): the page reads what the contract checks.
  var TORANA2_ABI = ["function spentUsdE18(address) view returns (uint256)", "function claimed(address) view returns (bool)", "function claimFor(address) returns (uint256)",
    "error NotEligible(address buyer, uint256 spentUsdE18)", "error AlreadyClaimed(address buyer)", "error HoldsTorana(address buyer)", "error ClaimedFromOldClaim(address buyer)",
    "error NotAuthorizedMinter(address caller)", "error AlreadyHolds(address holder)", "error ERC721InvalidReceiver(address receiver)"];
  // the sale's per-round spend and maximum: the combined USD 25,000 limit across a wallet and its Locker (ruling 8)
  var SALE_LIMIT_ABI = ["function presaleSpentUsdE18(address) view returns (uint256)", "function publicSpentUsdE18(address) view returns (uint256)",
    "function presaleMaxUsdE18() view returns (uint256)", "function publicMaxUsdE18() view returns (uint256)"];
  var LOCKER_STEP = 2628000, LOCKER_STEPS = 24;   // Locker.sol STEP / STEPS (public constants; pinned by tests/suites/lockers.js)
  // VEST-100-1 — THE LOCKER WORDS (owner-approved 2026-11-27; docs/DASHBOARD_DESIGN_v1.md §16, pinned by mp/copyproof.js).
  // Schedule only: no locker line speaks of rewards, and the dashboard never offers Activate for locker coins (ruling 7).
  var LOCKER_COPY = {
    locked: "Locked. Released in 24 months from exchange listing.",
    subEarlier: "Earlier purchase",
    subLocker: "Locker",
    label: "Locked Amount",
    ready: "Ready to release: {amount} DYC",
    firstRelease: "The first release is on {date}.",
    step: "Step {k} of 24. {released} of {total} DYC released. Next release: {date}.",
    button: "Release",
    released: "Released {amount} DYC to your wallet.",
    nothingDue: "Nothing to release yet. Next release: {date}.",
    feedIn: "Received {amount} DYC into your locker",
    feedOut: "Released {amount} DYC from your locker",
    subtitle: "Locked coin",
  };
  // VEST-100-1 PHASE 2 — THE BUY PANEL'S WORDS with both switches on (owner-approved 2026-11-30; DASHBOARD_DESIGN_v1 §16,
  // pinned by mp/copyproof.js). They replace the 15% / 85% tiles and narration.
  var LOCKER_BUY_COPY = {
    headline: "100% locked. Released in 24 months from exchange listing.",
    detail: "Everything you buy is held for you in your own locker. Nothing arrives liquid. After DYC lists on an exchange, one twenty-fourth becomes collectable each month for 24 months.",
  };
  // BUY-NOTE-1 (owner, 2026-12-02; DASHBOARD_DESIGN_v1 §16, pinned by mp/copyproof.js) — with both switches on, at the top of
  // the buy panel, above the headline: this is the coin sale and everything bought here is locked; a player who wants DYC for
  // the tables is sent to the Store (the Torana bundle or a Top Up — DYC that arrives liquid). It replaces the panel's detail
  // line (LOCKER_BUY_COPY.detail still speaks in the pending box during a buy). With phase 2 off the panel is as it was.
  var LOCKER_BUY_NOTE = {
    title: "This is the DYC coin sale (ICO).",
    body: "Coins bought here are locked in your own locker. Nothing is released until DYC lists on an exchange. After that, one twenty-fourth is released each month for 24 months.",
    ask: "Buying DYC to play?",
    askRest: "Use the Store instead. The Torana bundle or a Top Up gives you DYC you can use at the tables straight away.",
    link: "Go to the Store",
    href: "store.html#bundle",   // the Store's bundle section: the bundle for a wallet without a Torana, the Top Up for a holder
  };
  // RULED (owner, 2026-11-30 — approved as drafted; DASHBOARD_DESIGN_v1 §16, pinned by mp/copyproof.js). Both switches on only.
  var LOCKER_BUY_MORE = {
    roomLeft: "Your wallet and your locker together can buy up to USD 25,000 in this round. You can buy up to USD {left} more.",
    roomNone: "Your wallet and your locker together have reached this round's USD 25,000 limit.",
    passMismatch: "We couldn't prepare your presale pass — please try again in a moment.",
  };
  var LOCKER_ERR_PLAIN = {
    AboveCombinedMax: "This purchase would take your wallet and your locker together over this round's USD 25,000 limit. Try a smaller amount.",
    IsLocker: "This address is a locker, not a wallet. Connect your own wallet to buy.",
    NoLocker: "This wallet has no locker yet.",
    NotAllowlisted: "Your presale pass doesn't match your locker. Refresh the page to get a new pass, then try again.",
    UnknownAsset: "This coin can't be used here. Pay with USDT or USDC.",
  };
  function lcopy(t, o) { return t.replace(/\{(\w+)\}/g, function (m, k) { return o[k] != null ? String(o[k]) : m; }); }

  // ── ERROR DECODER (M-F4 defect 2) — every custom error the five user-facing contracts can throw,
  //    plus the shared OpenZeppelin base errors, gets a plain-words translation. "Unknown custom
  //    error" must never reach a customer. Keyed by error NAME (parsed by selector via ethers).
  var ERR_ABI = [
    // DYCoinSale
    "error ZeroAddress()", "error BadWindows()", "error PublicCheaperThanPresale()", "error SaleNotStarted()",
    "error InGap()", "error SaleEnded()", "error PresaleSoldOut()", "error PublicSoldOut()", "error RoundCapExceeded()",
    "error UnknownAsset()", "error ZeroPayment()", "error BelowMin()", "error AboveMax()", "error NotAllowlisted()",
    "error PolDisabled()", "error StaleOracle()", "error OraclePriceOutOfBounds()", "error AffiliateNotActive()",
    "error NotRegistrationEligible()", "error BadCodeLength()", "error CodeTaken()", "error WalletHasCode()",
    "error SelfReferral()", "error NothingToSweep()",
    // HolderStaking
    "error ZeroAmount()", "error PoolNotInitialized()", "error PoolAlreadyInitialized()", "error NotTreasury()",
    "error Barred()", "error StakingClosed()", "error TooManyPositions()", "error AlreadyRegistered()",
    "error NotRegistered()", "error NoVestedBalance()", "error NothingToSync()", "error NotDexDayYet()",
    "error ReleaseTooEarly()", "error NotDebitor()", "error NotAuthorizedPoolCredit()", "error InsufficientRoi()",
    // VestingVault
    "error SaleAlreadySet()", "error NotSale()", "error DexDayAlreadyDeclared()", "error NothingToClaim()",
    // RoiRedemption
    "error BadDecimals()", "error DustAmount()", "error ReserveInsufficient()",
    // DropDesk (M-F6)
    "error ExpiredCoupon(uint256 deadline)", "error CancelledCoupon(uint256 nonce)",
    "error AlreadyRedeemed(uint256 nonce)", "error DeskNeedsRefill(uint256 amount, uint256 balance)",
    "error BadSignature(address recovered)", "error ZeroSigner()", "error InsufficientBalance(uint256 amount, uint256 balance)",
    // WinningsDesk (WINNINGS-4). ⚠ ExpiredCoupon(uint256) and BadSignature(address) are the SAME SELECTORS the
    // DropDesk uses, so a name-keyed sentence would hand a winnings failure the DropDesk's 90-day wording. That is
    // why decodeErr takes a CONTEXT and consults ERR_WINNINGS first. ReserveInsufficient(uint256,uint256) is a
    // DIFFERENT selector from RoiRedemption's no-arg one — both are listed, and ethers resolves the overload.
    "error BelowMinimum(uint256 dycUsed, uint256 minimum)",
    "error EntitlementExhausted(uint256 requested, uint256 remaining)",
    "error InviteEntitlementExhausted(uint256 requested, uint256 remaining)",
    "error CooldownActive(uint256 readyAt)",
    "error ReserveInsufficient(uint256 need, uint256 have)",
    "error BadRateIdentity()",
    "error EnforcedPause()", "error ExpectedPause()",
    // DYCoin + OpenZeppelin base
    "error ERC20ExceededCap(uint256 increasedSupply, uint256 cap)",
    "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
    "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
    "error ERC20InvalidReceiver(address receiver)", "error ERC20InvalidSender(address sender)",
    "error ERC20InvalidApprover(address approver)", "error ERC20InvalidSpender(address spender)",
    "error OwnableUnauthorizedAccount(address account)", "error OwnableInvalidOwner(address owner)",
    // VEST-100-1 — LockerFactory / Locker (the Release road). Only a locker call can raise these.
    "error NotStarted()", "error NothingDue()", "error NoLocker(address buyer)",
  ];
  var ERR_PLAIN = {
    // VEST-100-1 — the locker errors, owner-approved 2026-11-27 (DASHBOARD_DESIGN_v1 §16, pinned by mp/copyproof.js).
    // Schedule only. Reached only on the locker road, which is dark until the ceremony.
    NotStarted: "Nothing to release yet. The first release is one month after exchange listing.",
    NothingDue: "Nothing to release yet. Releases come in 24 monthly steps from exchange listing.",
    NoLocker: "This wallet has no locker, so there is nothing to release.",
    // token / allowance (the M-F4 defect-2 root cause: an un-approved stake)
    ERC20InsufficientAllowance: "This needs your approval first. Approve the token for this contract, then try again.",
    ERC20InsufficientBalance: "You don't have enough of that token in your wallet for this.",
    ERC20ExceededCap: "This would exceed the token's fixed supply cap.",
    ERC20InvalidReceiver: "That recipient address can't receive the token.",
    ERC20InvalidSender: "That sender address is invalid.",
    OwnableUnauthorizedAccount: "Only the contract owner can do that — this isn't something a holder can call.",
    // sale
    SaleNotStarted: "The sale hasn't opened yet. Check back when the presale window starts.",
    InGap: "The sale is paused between rounds right now. It reopens for the public round.",
    SaleEnded: "The sale has ended.",
    PresaleSoldOut: "The presale is sold out.", PublicSoldOut: "The public sale is sold out.",
    RoundCapExceeded: "This purchase would exceed the amount left in this round. Try a smaller amount.",
    UnknownAsset: "That payment token isn't accepted — use USDT or USDC.",
    ZeroPayment: "Enter a purchase amount above zero.",
    BelowMin: "That's below the minimum purchase.",
    AboveMax: "That's above the per-wallet maximum for this round.",
    NotAllowlisted: "This wallet can't buy in the presale. If you think this is a mistake, contact us.",
    PolDisabled: "Paying with POL isn't enabled — use USDT or USDC.",
    NotRegistrationEligible: "This wallet can't register a referral code.",
    CodeTaken: "That referral code is already taken.", WalletHasCode: "This wallet already has a referral code.",
    SelfReferral: "You can't refer yourself.", BadCodeLength: "That referral code is the wrong length.",
    // staking
    ZeroAmount: "Enter an amount above zero.",
    PoolNotInitialized: "Staking isn't open yet — the reward pool hasn't been funded.",
    Barred: "This wallet isn't allowed to stake.",
    StakingClosed: "Staking has closed for this phase (the exchange listing has been declared).",
    TooManyPositions: "You've reached the maximum number of separate stakes for one wallet.",
    AlreadyRegistered: "Your vested DYC is already activated — use Top Up to add more.",
    NotRegistered: "Activate your vested DYC first before syncing.",
    NoVestedBalance: "You have no vested DYC to activate yet.",
    NothingToSync: "There's no new vested DYC to sync right now.",
    NotDexDayYet: "This unlocks after the exchange listing.", ReleaseTooEarly: "This unlocks after the listing + vesting period.",
    InsufficientRoi: "You don't have that much earned ROI to draw on.",
    // vesting
    NothingToClaim: "There's nothing to claim yet — vesting releases gradually after listing.",
    // desk
    ReserveInsufficient: "The cash-out desk's reserve can't cover this right now. Try a smaller amount or check back later.",
    DustAmount: "That amount is too small to cash out.",
    // drop desk (M-F6)
    ExpiredCoupon: "This drop coupon has expired. Coupons are valid for 90 days from when they're issued.",
    CancelledCoupon: "This drop coupon was cancelled and can no longer be redeemed.",
    AlreadyRedeemed: "This drop coupon has already been redeemed.",
    DeskNeedsRefill: "Desk refilling — your coupon is safe. The drop desk is topping up; try again shortly.",
    BadSignature: "This drop coupon couldn't be verified. It may be from an old signing key — ask for a fresh coupon.",
    InsufficientBalance: "The desk doesn't hold enough for this right now.",
    ZeroSigner: "The drop desk isn't configured with a signer yet.",
    // shared
    ZeroAddress: "An address in this request is invalid.",
  };

  // ── WINNINGS-4 · THE RULED COPY (DASHBOARD_DESIGN.md §11). Every string below is pinned by mp/copyproof.js,
  //    doc → code, exactly as the Hall's §11 and the Store's §11 are. Change one here without changing the doc and
  //    the suite turns red. ──
  var W_LEAD = "Winnings are a tag on the DYC you already hold - not a separate balance. Only DYC won from a match where your opponent staked liquid DYC can be withdrawn.";
  var W_RATE = "0.008 USDT per DYC - fixed until DYC lists on an exchange.";
  var W_FLOOR = "Minimum withdrawal 125 DYC (USD 1).";
  var W_CADENCE = "One withdrawal per wallet every 24 hours.";
  var W_TREASURY = "The DYC you withdraw returns to the treasury.";
  var W_FACILITY = "Withdrawals are available while the desk's USDT reserve lasts. This is a facility, not an entitlement.";
  var W_DORMANT = "Withdrawals are not yet open. The desk opens when the reserve is funded.";
  var W_FRESH = "A win needs a few minutes on chain before it can be withdrawn.";
  // WIN-SHOW-1 (owner rulings 2026-12-01, docs/DASHBOARD_DESIGN_v1.md §18) — the figure shown BEFORE any signing
  var W_WON = "Won at the tables, not yet withdrawn";
  // BUY-NOTE-1 part 2 (owner, 2026-12-02; §18) — where no figure is shown, before signing: the tables figure known, an earlier
  // withdrawal on the desk and nothing left → W_ALL_OUT; the tables figure unreadable → W_TABLES_UNREAD. A wallet that has never
  // won and never withdrawn sees neither (the card as before).
  var W_ALL_OUT = "You have withdrawn everything you have won at the tables so far.";
  var W_TABLES_UNREAD = "We can't read your table winnings right now. Nothing is lost.";
  var W_NOTHING_SENT = "Nothing was sent";                                                        // the result box's title when nothing went to the chain
  var W_DECLINED_SIG = "You declined the signature in your wallet. Nothing was sent.";
  var W_DECLINED_TX = "You declined the transaction in your wallet. Nothing was sent.";
  function winFail(msg) { failBox(msg, W_NOTHING_SENT); }                                         // the Withdraw card, nothing sent
  // WIN-SHOW-1b (owner, 2026-12-02) — the service allows one approval per wallet per minute (RATE_LIMITED). The card keeps
  // the last approval it was given (this page visit only) and reuses it; if refused as too soon anyway, it counts down.
  function W_WAIT(t) { return "One moment. You can try again in " + t + "."; }
  function W_WAIT_BTN(t) { return "Try again in " + t; }
  function winHoldMs() { var t = Number(ov().winHoldMs); return t > 0 ? t : 10 * 60 * 1000; }   // reuse an approval up to 10 min
  function winWaitMs() { var t = Number(ov().winWaitMs); return t > 0 ? t : 60 * 1000; }        // the service's one-per-minute
  var W_WON_NOTE = "Press Withdraw as USDT to see exactly what you can withdraw today. Nothing moves until you confirm.";
  // WINNINGS-INSTANT-1 (owner rulings 2026-10-30, D8 — approved word for word; pinned by mp/copyproof.js). The cap is the
  // bot's setting (WINNINGS_DAILY_CAP_USD), read from /winnings/policy — never a number written into this page.
  var W_CAP = function (cap) { return "Up to USD " + cap + " of winnings per withdrawal."; };
  var W_OVER = function (total, cap) { return "You've won " + total + " DYC. You can withdraw up to USD " + cap + " now; the rest becomes available with your next withdrawal, 24 hours after this one."; };
  var W_HELD = function (held) { return held + " DYC of your winnings is under a routine check before it can be withdrawn. Nothing is lost: it stays yours and is released after the check."; };
  function W_CONFIRM(dyc, usdt) { return "Withdraw " + dyc + " DYC and receive " + usdt + " USDT. The DYC returns to the treasury."; }
  function W_REOPENS(when) { return "Your next withdrawal opens at " + when + "."; }

  // ── AFFILIATE-1 rung 3 · THE WITHDRAW CARD'S NEW LINES (DASHBOARD_DESIGN_v1 §11, pinned by mp/copyproof.js) ──
  var V_LEAD = "Withdraw your winnings and your Torana Invites rewards here, as USDT.";
  var V_INVITE_NOTE = "Invite rewards are paid in USDT - no DYC leaves your wallet for them.";
  function V_CONFIRM_BOTH(w, i, usdt) { return "Withdraw " + w + " DYC of winnings and " + i + " DYC of invite rewards, and receive " + usdt + " USDT. The winnings DYC returns to the treasury."; }
  function V_CONFIRM_INVITE(i, usdt) { return "Withdraw " + i + " DYC of invite rewards and receive " + usdt + " USDT. No DYC leaves your wallet."; }

  // ── AFFILIATE-1 rung 3 · THE TORANA INVITES CARD (DASHBOARD_DESIGN_v1 §11). The scheme's copy never borrows the
  //    words of the older Referrals link (a different thing, left exactly as it was) — copyproof AF1-AF3 hold it. ──
  var I_LEAD = "Share your invite link. When a friend buys their first bundle through it, you earn 10% of what they paid.";
  var I_PAID_AS = "Rewards are counted in DYC at 0.008 and paid as USDT from the Withdraw card.";
  var I_UNLOCK = "A reward unlocks 7 days after your friend's purchase.";
  var I_FIRST = "Only a friend's first bundle counts, and only if they have never held a Torana.";
  var I_FREE = "Your friend signs a free invite before they buy - it costs them nothing.";
  var I_REVIEW = "More than 25 rewards in one month are checked by hand before they unlock.";
  var I_NONE = "No invited purchases yet.";
  var I_UNSHOWN = "Your invited purchases can't be shown right now.";
  // BOT-COLDSCAN-1 (ruled 2026-10-29, pinned by mp/copyproof.js) — the bot has just restarted and is still counting
  var I_WARMING = "Your code is ready. Who used it is still being counted - check again in a minute.";
  var I_COPIED = "Link copied.";
  function I_UNLOCKS_ON(date) { return "Unlocks on " + date; }
  var I_MINE = "See my invites →";                                            // MY-INVITES-1 (DASHBOARD_DESIGN_v1 §12)
  // ── TORANA-AUTO-1 · THE AUTOMATIC TORANA (owner rulings 2026-10-29, DASHBOARD_DESIGN_v1 §14, pinned by mp/copyproof.js) ──
  //    ToranaIcoClaim mints one Torana to any wallet whose ICO spend (presale + public sale) is USD 100 or more. The bot
  //    sends the claim within minutes; the buyer can also claim it here, paying only the network fee. ──
  var T_ON_WAY = "Your Torana is on its way - it arrives in your wallet within a few minutes.";          // S1
  function T_MORE(usd) { return "Buy USD " + usd + " more in the sale and a Torana comes with it."; }    // S2
  var T_NOT_YET = "Your Torana hasn't arrived yet. You can claim it yourself - it's free; you pay only the network fee.";   // S3
  var T_CLAIM = "Claim my Torana";                                                                       // S4
  var T_CANT = "Your wallet can't receive the Torana right now. Nothing is lost - it stays yours to claim.";              // S5
  var T_ARRIVED = "Your Torana has arrived.";                                                            // S6
  var TORANA_ABI = ["function status(address) view returns (uint8, uint256, uint256)", "function claimFor(address) returns (uint256)",
    "error NotEligible(address buyer, uint256 spentUsdE18)", "error AlreadyClaimed(address buyer)", "error HoldsTorana(address buyer)",
    "error NotAuthorizedMinter(address caller)", "error AlreadyHolds(address holder)", "error ERC721InvalidReceiver(address receiver)"];
  var TORANA_RECENT_MS = 10 * 60 * 1000;   // within this long after a buy here, "on its way" (S1); after it, the self-claim (S3/S4)
  var I_READY = "Ready to withdraw";
  var I_PAID = "Paid";
  var I_HELD = "Held for review";
  var I_WAITING_DESK = "Unlocked - withdrawals open when the desk does.";
  // ── INVITES-2 · THE v2 LINES (DASHBOARD_DESIGN_v1 §11). Shown ONLY while the bot's daily digest says the active scheme
  //    is v2 (the owner flips it after counsel confirms); until then — and whenever the digest can't be read — the card is
  //    exactly the v1 card above. Same law: never the words of the older Referrals link (AF1-AF3). ──
  var J_LEAD = "Share your invite link. When a friend buys their first bundle through it, you earn 5% of what they paid.";
  var J_STEPS = "When the friends they invite buy their first bundle, you earn 1% more - and so on, up to five steps beyond your own friends.";
  var J_BONUS = "Weekly bonus: when 20 of your own friends buy their first bundle in one week (Monday to Monday, UTC), you earn $40 more. 50 earns $100, 100 earns $200 and 200 earns $400 - only the highest step counts.";
  var J_BONUS_UNLOCK = "A weekly bonus unlocks 7 days after its week ends.";
  function J_WEEK(n, target, usd) { return "This week: " + n + " of " + target + " - reach " + target + " for a $" + usd + " bonus."; }
  function J_WEEK_TOP(n) { return "This week: " + n + " - the top bonus of $400 is reached."; }
  var J_STEP_1 = "Your friends";
  function J_STEP_N(k) { return "Step " + k; }
  var J_STEP_NOTE = "Step 2 is the friends your friends invite, and so on up to step 6.";
  function J_BONUS_ROW(date) { return "Weekly bonus - week of " + date; }
  // the card-store lines: written now, shown only once the card store is configured (CARD-STORE-1)
  var J_CARDS = "When they buy a card in the store with USDT or USDC, you earn the same shares of its price.";
  var J_CARDS_DYC = "Cards bought with DYC earn nothing.";
  // INVITES-2 AMENDMENT (A2/A8): rewards ACCRUE for every wallet and are RELEASED once it owns a Torana (its own bundle,
  // or a presale Torana). A wallet that has earned but not yet qualified is told so, in the owner's words.
  function J_ACCRUED(usdt) { return "You have earned " + usdt + " USDT in invite rewards. They unlock when you own a Torana — buy the bundle to release them."; }
  var J_WAITING = "Unlocks when you own a Torana";
  // the weekly steps, highest first — the bot's own table (approval-bot src/winnings/invites.js BONUS_TIERS)
  var J_TIERS = [{ n: 20, usd: 40 }, { n: 50, usd: 100 }, { n: 100, usd: 200 }, { n: 200, usd: 400 }];   // owner ruling 2026-10-14 (was 20/50)
  // the invite service's own refusals (approval-bot src/invites/service.js), in the site's words
  var INV_SVC = {
    RECORD_UNAVAILABLE: "Invites are unavailable for a moment. Try again shortly.",
    STALE_SIGNATURE: "That signature has expired. Sign again.",
    BAD_SIGNATURE: "That signature couldn't be verified. Sign again.",
    NO_TORANA: "Invite codes are for Torana holders.",
    CODE_COLLISION: "Please sign once more to create your code.",
    TRY_AGAIN: "We can't check that right now - nothing is lost. Try again shortly.",
    NOT_CONFIGURED: "Invites are not open yet.",
    // BOT-COLDSCAN-1 (ruled 2026-10-29, pinned by mp/copyproof.js) — the code request took longer than the time limit (the bot is waking up)
    WARMING: "Your invite code is still being prepared - try again in a minute. Nothing is lost.",
  };
  var INV_FALLBACK = "Invites are unavailable right now.";

  // The winnings desk's OWN sentences. Consulted BEFORE ERR_PLAIN whenever the failing road was a winnings one —
  // without this, ExpiredCoupon and BadSignature would answer in the DropDesk's words, because they are the same
  // selectors. A withdrawal approval lives 4 HOURS; a drop coupon lives 90 DAYS. Saying the wrong one is a lie.
  var ERR_WINNINGS = {
    CooldownActive: "You have already withdrawn today. Only one withdrawal per wallet every 24 hours.",
    BelowMinimum: "The minimum withdrawal is 125 DYC (USD 1).",
    EntitlementExhausted: "You have withdrawn all of your winnings so far.",
    InviteEntitlementExhausted: "You have withdrawn all of your invite rewards so far.",
    ExpiredCoupon: "This withdrawal approval has expired. Approvals last 4 hours - ask for a fresh one.",
    EnforcedPause: "Withdrawals are paused for a moment.",
    ReserveInsufficient: "The cash-out desk's reserve can't cover this right now. Your winnings are safe; check back later.",   // D8 (2026-10-30)
    BadSignature: "This withdrawal approval couldn't be verified. It may be from an old signing key - ask for a fresh one.",
    ZeroAmount: "Enter an amount to withdraw.",
  };
  // The service's own refusals (WINNINGS_SERVICE_v1.md §6). The service sends its own sentence; these are the
  // fallbacks for the named reasons, so a refusal is never rendered as a bare code.
  var SVC_PLAIN = {
    DERIVER_SHORT_READ: "We can't confirm your winnings right now - nothing is lost. Try again shortly.",
    RECONCILE_MISMATCH: "We can't confirm your winnings right now - nothing is lost. Try again shortly.",
    RPC_ERROR: "We can't confirm your winnings right now - nothing is lost. Try again shortly.",
    ISSUANCE_PAUSED: "Withdrawals are paused for a moment.",
    SCREENING_STALE: "Withdrawals are paused for a moment.",
    RATE_LIMITED: "You've just asked for one - give it a minute and try again.",
    NOTHING_TO_WITHDRAW: "You have nothing to withdraw yet.",   // S3, amended at AFFILIATE-1 rung 3 (two parts now)
    BAD_CHALLENGE: "That sign-in couldn't be verified. Start again.",
    GEO_DENIED: "Withdrawals aren't available from your location.",
    KYC_REQUIRED: "Withdrawals need identity verification first.",
    OFAC_MATCH: "This wallet can't be served.",
    DENY_LIST: "This wallet can't be served.",
    // BOT-COLDSCAN-1 (ruled 2026-10-29, pinned by mp/copyproof.js) — the bot has just restarted: its first count is still running
    WARMING: "Withdrawals are waking up - try again in a minute. Nothing is lost.",
    // WINNINGS-INSTANT-1 (D7, D8 — ruled 2026-10-30): the desk can't cover this withdrawal (refused, never part-paid);
    // the desk or the holds couldn't be read (refused, never signed past — D10)
    DESK_LOW: "The cash-out desk is being refilled. Your winnings are safe; try again later.",
    DESK_UNREADABLE: "We can't confirm your winnings right now - nothing is lost. Try again shortly.",
    HOLDS_UNREADABLE: "We can't confirm your winnings right now - nothing is lost. Try again shortly.",
  };
  // BOT-COLDSCAN-1 — the withdraw and invite-code calls get a TIME LIMIT (they had none: after a bot restart they could
  // spin for ten minutes). The bot itself answers within 20 s while it warms up; 30 s leaves room for the network. Past
  // it, the warming sentence. (A test may shorten it through the page's own override, "svcTimeoutMs".)
  function svcTimeoutMs() { var t = Number(ov().svcTimeoutMs); return t > 0 ? t : 30000; }
  function withinLimit(p) {
    return Promise.race([p, new Promise(function (res) { setTimeout(function () { res({ __timeout: true }); }, svcTimeoutMs()); })]);
  }
  var _errIface = null;
  function errIface() { if (!_errIface && ethersRef) _errIface = new ethersRef.Interface(ERR_ABI); return _errIface; }
  // dig the revert bytes out of ethers' nested error shapes
  function revertData(e) {
    if (!e) return null;
    if (typeof e.data === "string" && e.data.startsWith("0x")) return e.data;
    var cands = [e.info && e.info.error && e.info.error.data, e.error && e.error.data, e.revert && e.revert.data,
      e.data && e.data.data, e.cause && revertData(e.cause)];
    for (var i = 0; i < cands.length; i++) { var d = cands[i]; if (typeof d === "string" && d.startsWith("0x")) return d; }
    return null;
  }

  // ── S-CLAIM-2B (owner ruling 2026-08-07): self-claim UI was OFF; rewards were admin-granted on request.
  //    S-COLLECT-RENAME (owner ruling 2026-08-21): self-COLLECT is back ON. The button moves rewards from the growing
  //    (pendingRoi) column to the collected (roi / cash-out) column ON-CHAIN. It pays NO cash — cash payouts run through
  //    the external affiliate platform — so the button reads "Collect Rewards", never "Claim" (no cash expectation).
  //    The rewards FIGURE + history keep rendering regardless. Support contact is the live email; the community/social
  //    contact is DEFERRED until an invite exists (S-CONTACTS-1, owner-ruled) — no public page points at it until then.
  var CLAIM_UI_ON = true;
  var CLAIM_CONTACTS = { email: "divyayuddha@gmail.com" };
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  var DAY = 4n; var DAY_DEN = 1000n; // 0.4%/day (RATE is an internal constant; UI-stated per ratified flag)
  var POL_MIN = 20000000000000000n; // 0.02 POL — below this, show the fee banner
  // GAS-HELP-1 R0 (owner rulings 2026-10-25) — the one POL line on every dashboard action: what is missing, then where it
  // comes from (the bridges that can add POL on arrival, verified from their own docs; or the exchange's Polygon network)
  var POL_HELP = "You need a small amount of POL for network fees. Bridging to Polygon? Polygon Portal, Jumper and Relay can add a little POL to your bridge — look for the gas or Refuel option. Withdrawing from an exchange? Add a little POL on the Polygon network.";
  var MIN_BUY_USDT = 100000000n; // M-F4 defect 1: page-side minimum purchase = 100 USDT (6-dec). Ruled 2026-08-06.
  // GAS floors (house law: explicit gas limit for every state-touching call). redeem cold-state floor: measured max
  // 140,296 (cold nonce SSTORE + cold recipient + funding reconcile) → 160,000 with margin.
  var GAS = { claimVest: 160000, activate: 320000, stake: 320000, claimRoi: 300000, cashout: 260000, winRedeem: 260000, approve: 90000, buy: 380000, redeem: 160000, send: 90000,
    toranaClaim: 250000,   // TORANA-AUTO-1: measured 141,353–145,788 on a fork; room for a smart-account receiver
    lockerRelease: 290000 };   // VEST-100-1: release floor 142,299 on a mainnet fork (step 1, the dearest step) × 2
  // S-STAKE-GATE-1 (owner ruling 2026-08-22): staking LIQUID DYC from the dashboard requires a 10,000 DYC floor
  // (the $100 line at 100 DYC/USD). Pure balanceOf threshold — SOURCE-BLIND (ICO liquid and P2P-received liquid
  // qualify equally). wei-DYC bigint, compared against the raw balanceOf — never a float on a formatted string. The
  // contract stays open-access (immutable); this is the dashboard's law, not the chain's. Vested activation is NOT gated.
  var STAKE_FLOOR = 10000n * (10n ** 18n);
  // DropDesk read/write ABI (M-F6)
  var DROP_ABI = [
    "function redeem(address wallet, uint256 amount, uint256 deadline, uint256 nonce, bytes sig)",
    "function nonceRedeemed(uint256) view returns (bool)",
    "function nonceCancelled(uint256) view returns (bool)",
    "function dropSigner() view returns (address)",
  ];
  var buyState = {}; // { round, price, voucher, coin, amt } — coin and amt are the buyer's own choices: every re-draw keeps them (GAS-HELP-1 R0)
  var allowlist = null; // cached [{wallet, sig}]
  // S-ALLOWLIST-LIVE: the robot's no-store live mirror (approval surfaces within one poll). CROSS-ORIGIN on Render
  // (owner-confirmed 2026-08-19 — no /approval proxy exists); the robot answers with Access-Control-Allow-Origin:
  // https://divyayuddha.games. A down/misconfigured endpoint simply fails the fetch and falls back to the published
  // Pages file (today's behavior) — never a regression.
  var ALLOWLIST_LIVE_URL = "https://approval-bot-cxa2.onrender.com/allowlist";
  // ICO-SIMPLE-1 (owner rulings 2026-10-25): the presale needs no form. When a wallet connects in the presale round the
  // panel asks the approval bot for an INSTANT voucher (POST /presale/voucher — OFAC-screened, the same voucher the form
  // pipeline signed), falling back to the published allowlist for wallets that already hold one. A voucher is permanent
  // for its wallet, so it is kept per wallet in this browser and a later visit makes no call.
  var V_LS = "dy::presaleVoucher:";
  var BUY_COPY = {
    preparing: "Preparing your presale pass…",
    unreachable: "We couldn't reach the presale service — please try again in a moment.",
    refused: "This wallet can't buy in the presale. If you think this is a mistake, contact us.",
    // STORE-LOAD-1 — after a failed buy, what the chain says happened (never a raw library text)
    justBought: "A purchase from this wallet has just gone through — check your balances above before buying again.",
    notTaken: "Your purchase didn't go through, and nothing was taken from your wallet. Please try again.",
    checkFirst: "Your purchase didn't go through. Refresh this page and check your balances before trying again.",
  };
  var BUY_COINS = [{ key: "usdt", label: "USDT" }, { key: "usdc", label: "USDC" }];   // the store's order: USDT first
  // S-COLLECT-NOTICE: the published awaiting-collection list (Bucket 2 of the debit runbook) — wallets already paid out
  // through the affiliate program whose on-chain roi column is still empty (never collected). NOTICE ONLY: it renders a
  // banner telling the user to tap Collect Rewards; it NEVER substitutes or adjusts a reward figure (those stay pure
  // chain reads). Same-repo Pages file, same cache-busting road as the allowlist. Empty [] is the normal state.
  var awaitingList = []; // cached [{ wallet, dyc }] — dyc is a whole-DYC string
  var sendRevealed = false; // S-P2P-1b: Send-panel reveal state — collapsed toggle vs revealed form are mutually exclusive
  var WAIT_CONFIRMS = 1, WAIT_TIMEOUT_MS = 75000;

  var ethersRef = null;
  var disconnected = false; // local "forget wallet" (EIP-1193 has no disconnect)
  var data = {}; // last-read chain data

  function $(id) { return document.getElementById(id); }
  function el(t, c, h) { var e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; }
  function shortAddr(a) { return W.shortAddr(a); }
  function txUrl(h) { return PLAYER.chain.blockExplorerUrls[0] + "/tx/" + h; }

  // ---- config resolution: override > file; dycoin falls back to config.js frozen ----
  function ov() { try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch (e) { return {}; } }
  function cfg() {
    var o = ov(), fc = FILE.contracts || {}, pc = PLAYER.contracts || {};
    var oc = o.contracts || {};
    return {
      dycoin: oc.dycoin || fc.dycoin || pc.dycoin || null,
      vestingVault: oc.vestingVault || fc.vestingVault || null,
      holderStaking: oc.holderStaking || fc.holderStaking || null,
      roiRedemption: oc.roiRedemption || fc.roiRedemption || null,
      dycoinSale: oc.dycoinSale || fc.dycoinSale || null,
      dropDesk: oc.dropDesk || fc.dropDesk || null, // M-F6 — the Drop Desk (coupon redemption)
      // WINNINGS-4 — both NULL today. Either one missing keeps the Winnings card dormant, so a half-configured
      // deploy can never produce a card that asks a wallet to sign against a desk that isn't there.
      winningsDesk: oc.winningsDesk || fc.winningsDesk || null,
      winningsServiceUrl: o.winningsServiceUrl || FILE.winningsServiceUrl || null,
      // AFFILIATE-1 rung 3 — NULL today: the Torana Invites card stays invisible and no call is made. The Torana read
      // that gates the card runs only when this is set.
      inviteServiceUrl: o.inviteServiceUrl || FILE.inviteServiceUrl || null,
      // INVITES-2 — the USDT/USDC card store (CARD-STORE-1). Its one home is config.js `cardUsdStore` (the store page reads
      // it there); the mf-config `cardStore` key never existed in the shipped config, so reading only that kept the v2
      // "cards earn the same shares" line hidden on mainnet (found at the v2 go-live check, 2026-10-14). Unset: hidden.
      cardStore: oc.cardStore || fc.cardStore || pc.cardUsdStore || null,
      accessNFT: oc.accessNFT || fc.accessNFT || (PLAYER && PLAYER.contracts && PLAYER.contracts.accessNFT) || null,
      // TORANA-AUTO-1 — ToranaIcoClaim. Unset: the Torana panel stays hidden and nothing is read for it.
      toranaClaim: oc.toranaClaim || fc.toranaClaim || (PLAYER && PLAYER.contracts && PLAYER.contracts.toranaClaim) || null,
      usdt: oc.usdt || fc.usdt || null,
      usdc: oc.usdc || fc.usdc || null,                  // ICO-SIMPLE-1: the Sale takes USDC as well as USDT
      // ICO-SIMPLE-1 — the approval bot's instant voucher door. NULL => only the published allowlist is read.
      presaleVoucherUrl: ("presaleVoucherUrl" in o) ? o.presaleVoucherUrl : (FILE.presaleVoucherUrl || null),
      readRpcUrl: o.readRpcUrl || FILE.readRpcUrl || null,
      readRpcUrlFallbacks: (o.readRpcUrlFallbacks || FILE.readRpcUrlFallbacks || []),
      logChunk: o.logChunk || FILE.logChunk || 3000,
      // S-LEDGER-FIX-4: a stored 0 / "" / null / undefined / non-numeric deployBlock counts as UNSET → file default rules; only a genuine positive integer wins (a stored 0 used to win and force a genesis full-chain scan).
      deployBlock: (function (v) { v = Number(v); return (Number.isFinite(v) && v > 0) ? v : (FILE.deployBlock || 0); })(o.deployBlock),
    };
  }
  // VEST-100-1 — THE SWITCH. The file only (mf-config.js `lockers`), never a localStorage override. ON needs `on === true`
  // AND a factory address; anything less keeps every locker road dark and the page exactly as it was.
  function lockersOn() { var L = FILE.lockers; return !!(L && L.on === true && L.factory); }
  function lockerFactory() { return lockersOn() ? FILE.lockers.factory : null; }
  // VEST-100-1 PHASE 2 — ITS OWN SWITCH, inside the lockers block: phase 1 on AND `buy` true AND the new Torana claim AND the
  // go-live date set. Anything less: the buy panel, the Torana line, the feed and the card exactly as before (15/85).
  function phase2On() { var L = FILE.lockers; return lockersOn() && L.buy === true && !!L.claim && typeof L.buyFrom === "string" && L.buyFrom.trim() !== ""; }
  var GAS_LOCKER_BUY = 530000;   // the approval bot's Locker-buy budget (services/approval-bot/src/gas.js LOCKER_BUY_GAS) — one number
  function lockerPassKey(locker) { return "dymf::lockerPass::" + String(locker).toLowerCase(); }

  function withEthers() { return W.loadEthers().then(function (e) { ethersRef = e; return e; }); }
  // Reads (M-F4/b/c). Two chains from ONE builder. batchMaxCount:1 (M-F4b).
  //   • readProvider() — eth_call (the card reads): our own read proxy (mf-config readRpcUrl).
  //   • logProvider()  — eth_getLogs (the feed): the owner's archive Read RPC override if this browser has one (S-FEED-3,
  //     the key-safety cross-reader), else the SAME proxy.
  // RPC-CLEANUP-1 (owner rulings 2026-10-30): no free public RPC on either chain, and NO last-resort read through the
  // connected wallet (ruling D — a stale wallet RPC has given wrong readings before). If the proxy is down, the cards
  // show their plain "couldn't load — try again" state.
  var PROXY_URL = "https://rpc.divyayuddha.games";
  var _provCache = {};
  function buildProvider(tag, urls) {
    var net = { chainId: PLAYER.chain.id, name: "amoy" };
    urls = (urls || []).filter(Boolean);
    if (!urls.length) urls = [PROXY_URL];   // RPC-CLEANUP-1: never MetaMask's suggested RPC (rpcUrls) as a read
    var key = urls.join(",");
    if (_provCache[tag] && _provCache[tag].key === key) return _provCache[tag].prov;
    var configs = urls.map(function (u, i) {
      return { provider: new ethersRef.JsonRpcProvider(u, net, { staticNetwork: true, batchMaxCount: 1 }), priority: i + 1, stallTimeout: 2500, weight: 1 };
    });
    var prov;
    try { prov = configs.length > 1 ? new ethersRef.FallbackProvider(configs, net, { quorum: 1 }) : configs[0].provider; }
    catch (e) { prov = configs[0].provider; }
    _provCache[tag] = { key: key, prov: prov };
    return prov;
  }
  function readProvider() { var c = cfg(); return buildProvider("read", [c.readRpcUrl].concat(c.readRpcUrlFallbacks || [])); }
  // S-FEED-3: the owner sets an archive-capable Read RPC in the ADMIN Configuration panel — but that panel writes to a
  // DISTINCT localStorage namespace ("dyadmin::config") from this dashboard's ("dymf::config"), same origin. That mismatch
  // is why the archive key never unstuck the feed. So the feed reads the admin key DIRECTLY — the owner's one paste extends
  // deep-history reach here too, with NO RPC field shown on the buyer dashboard (buyers don't see plumbing). READ-ONLY: this
  // URL only serves getLogs; it never signs. Absent → the read proxy (RPC-CLEANUP-1).
  function archiveReadRpc() {
    var keys = ["dyadmin::config", LS_KEY]; // admin panel first, then this dashboard's own override
    for (var i = 0; i < keys.length; i++) {
      try { var o = JSON.parse(localStorage.getItem(keys[i])) || {}; var u = o.readRpcUrl && String(o.readRpcUrl).trim(); if (u) return u; } catch (e) {}
    }
    return null;
  }
  function logProvider() {
    var urls = [], arch = archiveReadRpc();
    if (arch) urls.push(arch);                 // the owner's own keyed archive URL (his browser only) first
    var proxy = cfg().readRpcUrl || PROXY_URL; // RPC-CLEANUP-1: then our proxy — the free scan list (drpc/publicnode) is gone
    if (urls.indexOf(proxy) < 0) urls.push(proxy);
    return buildProvider("log", urls);
  }
  function resetReadProvider() { _provCache = {}; }

  // M-F4b DIAGNOSTIC HONESTY: on a read failure the addresses are correct — the network line is moody. Say so,
  // auto-retry (rotating the provider), and offer a manual retry once exhausted. Never say "check the address."
  var readTrouble = false, readRetry = 0, readRetryTimer = null;
  var MAX_READ_RETRY = 5;
  // RPC-CLEANUP-1 (owner ruling 2026-10-30, docs/READ_ROAD_v1.md §2) — the ruled failure line, with its Try again button
  // (wired by wireReadRetry; the background auto-retries still run behind it).
  var RR_DASH = "We couldn't load this right now — try again.";
  var TRY_AGAIN = "Try again";
  function netMsg() {
    return RR_DASH + " <button type='button' class='read-retry try-again' style='background:none;border:1px solid currentColor;color:var(--gold-burnished, #d9a84e);border-radius:6px;padding:2px 10px;margin-left:6px;font:inherit;font-size:.9em;cursor:pointer'>" + TRY_AGAIN + "</button>";
  }
  function scheduleReadRetry() {
    readTrouble = true;
    if (readRetryTimer || readRetry >= MAX_READ_RETRY) return;
    readRetry++;
    readRetryTimer = setTimeout(function () { readRetryTimer = null; resetReadProvider(); refresh(); }, Math.min(1200 * readRetry, 5000));
  }
  function readSucceeded() { readTrouble = false; readRetry = 0; if (readRetryTimer) { clearTimeout(readRetryTimer); readRetryTimer = null; } }
  function wireReadRetry() {
    document.querySelectorAll(".read-retry").forEach(function (a) {
      a.onclick = function (e) { e.preventDefault(); readRetry = 0; readTrouble = false; resetReadProvider(); refresh(); };
    });
  }

  // ---- number helpers ----
  function fmt(wei, dec, places) {
    try {
      var s = ethersRef.formatUnits(wei, dec == null ? 18 : dec);
      var n = Number(s);
      return n.toLocaleString("en-US", { minimumFractionDigits: places == null ? 2 : places, maximumFractionDigits: places == null ? 2 : places });
    } catch (e) { return "—"; }
  }
  function dateFmt(ts) {
    if (!ts) return "—";
    var d = new Date(ts * 1000);
    return d.toLocaleDateString("en-US", { day: "2-digit", month: "short", year: "numeric" });
  }

  // ---- connected? ----
  function isConnected() { return W.state.connected && !disconnected; }

  // =========================================================================
  //  RENDER
  // =========================================================================
  function renderWalletBar() {
    var s = W.state, st = $("wb-state"), net = $("wb-net"), act = $("wb-action");
    st.innerHTML = ""; net.innerHTML = "";
    if (!isConnected()) {
      act.textContent = "Connect Wallet";
      act.className = "btn-g btn-p";
      act.onclick = doConnect;
      return;
    }
    var chip = el("span", "addr-chip");
    chip.innerHTML = "<span>💠</span><span>" + shortAddr(s.address) + "</span>";
    var copy = el("button", "copy", "⧉");
    copy.title = "Copy address";
    copy.onclick = function () { try { navigator.clipboard.writeText(s.address); copy.textContent = "✓"; setTimeout(function () { copy.textContent = "⧉"; }, 1200); } catch (e) {} };
    chip.appendChild(copy);
    st.appendChild(chip);
    if (!s.chainOk) {
      var w = el("span", "net-warn");
      w.innerHTML = "<b>⚠ Wrong Network</b><button class='switch'>Switch to " + PLAYER.chain.name.replace(" Testnet", "") + "</button>";
      w.querySelector(".switch").onclick = function () { W.ensureChain().then(refresh).catch(function () {}); };
      st.appendChild(w);
    } else {
      net.innerHTML = "<span class='net-chip ok'>◈ " + PLAYER.chain.name.replace(" Testnet", "") + " ✓</span>";
    }
    act.textContent = "Disconnect";
    act.className = "btn-g";
    act.onclick = function () { disconnected = true; refresh(); };
  }

  function dimCards(on) {
    ["card-liquid", "card-vesting", "card-staked", "card-rewards"].forEach(function (id) {
      $(id).classList.toggle("dim", on);
    });
  }

  // REWARDS-UI-1 (owner rulings 2026-12-01) — ONE GATE for the staking and rewards parts: the STAKED card, the REWARDS card,
  // the Reward Pool Runway panel and the sidebar's Stake and Rewards links. They show, exactly as today, for a connected
  // wallet that (a) has a staking position, credited rewards or pending rewards, (b) has a vested grant from an earlier
  // purchase not yet activated, or (c) holds at least the Top Up floor (STAKE_FLOOR) in liquid DYC — or when a read those
  // tests need failed (a part a holder may own is never hidden on a failed read). Otherwise — a connected wallet with none
  // of the three, and the page before any wallet connects — they are absent and the page closes up: the balance cards
  // fill their row ("YOUR BALANCES"), Buy DYC fills the runway's place, and the section numbers run without a gap.
  // Staking not configured: the page as before (the gate does nothing). The page is touched ONLY when the decision changes,
  // and showing restores the original markup exactly (no class or style attribute left behind).
  var stakeGateShown = true;   // the markup as shipped
  var STAKE_GATE_NUMS = [["buy-panel", "4", "3"], ["feed", "5", "4"]];
  function stakeGateEls() {
    var links = Array.prototype.filter.call(document.querySelectorAll(".side-nav a"), function (a) { return /^(Stake|Rewards)$/.test(a.textContent.trim()); });
    var rw = $("runway-days");
    return { hide: [$("card-staked"), $("card-rewards"), rw && rw.closest(".panel-box")].concat(links).filter(Boolean),
             cards: document.querySelector("section.cards"), mid: document.querySelector(".mid-row"), head: $("cards") };
  }
  function setClass(e, cls, on) {
    if (on) { e.classList.add(cls); return; }
    e.classList.remove(cls);
    if (e.getAttribute("class") === "") e.removeAttribute("class");
  }
  function applyStakeGate(show) {
    if (!cfg().holderStaking) show = true;
    if (show === stakeGateShown) return;
    stakeGateShown = show;
    var g = stakeGateEls();
    g.hide.forEach(function (e) { setClass(e, "hidden", !show); });
    if (g.cards) setClass(g.cards, "two", !show);
    if (g.mid) setClass(g.mid, "no-runway", !show);
    if (g.head && g.head.lastChild && g.head.lastChild.nodeType === 3) g.head.lastChild.nodeValue = show ? " FOUR BALANCES" : " YOUR BALANCES";
    STAKE_GATE_NUMS.forEach(function (n) { var h = $(n[0]), num = h && h.querySelector(".sec-num"); if (num) num.textContent = show ? n[1] : n[2]; });
  }

  function preConnectCards() {
    var em = $("empty-mint"); if (em) em.classList.add("hidden"); // S-PROFILE-1 — never the empty line pre-connect
    $("liq-amt").textContent = "—";
    $("liq-note").textContent = "";
    var pc = "<div class='notlive'>Connect your wallet to view this balance.</div>";
    $("vest-body").innerHTML = pc;
    $("stake-body").innerHTML = pc;
    $("reward-body").innerHTML = pc;
    $("runway-days").textContent = "—";
    $("tx-body").innerHTML = "<tr><td colspan='6' style='text-align:center;color:var(--gold-aged);padding:22px'>Connect your wallet to see your activity.</td></tr>";
    $("tx-status").textContent = "";
    if ($("buy-body")) { $("buy-body").innerHTML = "<div class='notlive'>Connect your wallet to buy DYC.</div>"; $("buy-round-chip").innerHTML = ""; }
  }

  function notLive(label) {
    return "<div class='notlive'><b>Not yet live</b>" + label +
      " lights up here the moment the contract goes live. Nothing is wrong — it simply isn't deployed yet.</div>";
  }

  function renderLiquid() {
    if (data.liqErr) { $("liq-amt").textContent = "—"; $("liq-note").innerHTML = "<span>" + netMsg() + "</span>"; return; }
    $("liq-amt").textContent = fmt(data.liquid, data.dycDec);
    // S-P2P-1: the Liquid card is the home surface for peer-to-peer DYC sends. Button reveals a compact form; the
    // send rides the proven runAction road (staticCall sim → transfer → persist-before-wait). Received DYC needs no
    // build — Liquid is a pure balanceOf read, so P2P-in and admin drops already surface here.
    var canSend = !!cfg().dycoin && data.liquid != null && data.liquid > 0n;
    // S-P2P-1b: collapsed and revealed are MUTUALLY EXCLUSIVE. Collapsed = the "Send DYC" toggle alone. Revealed = the
    // form (recipient, amount+MAX) with ONE action row beneath: Send (primary) + Cancel (quiet — collapses + clears via
    // the fresh re-render). The reveal state (sendRevealed) persists across re-renders so the toggle truly disappears.
    if (!canSend) { sendRevealed = false; }
    $("liq-note").innerHTML = !canSend
      ? ""
      : (!sendRevealed
          ? "<div class='card-actions'><button class='btn-g btn-block' id='act-send'>Send DYC</button></div>"
          : "<div id='send-form'>" +
              "<input class='txt' id='send-to' placeholder='Recipient address (0x…)' autocomplete='off' autocapitalize='off' spellcheck='false' style='width:100%;margin-bottom:8px' />" +
              "<div style='display:flex;gap:8px;align-items:center'>" +
                "<input class='txt' id='send-amt' inputmode='decimal' placeholder='Amount (DYC)' style='flex:1' />" +
                "<button class='btn-g' id='send-max' type='button' style='padding:8px 14px;white-space:nowrap'>MAX</button>" +
              "</div>" +
              "<div id='send-err' style='font-size:.84rem;line-height:1.4;margin-top:6px;min-height:1.1em'></div>" +
              "<div style='display:flex;gap:8px;align-items:center;margin-top:8px'>" +
                "<button class='btn-g btn-p' id='send-go' style='flex:1;white-space:nowrap'>Send</button>" +
                "<button class='btn-g' id='send-cancel' type='button' style='flex:0 0 auto;white-space:nowrap'>Cancel</button>" +
              "</div>" +
            "</div>");
    if ($("act-send")) $("act-send").onclick = function () { sendRevealed = true; renderLiquid(); if ($("send-to")) $("send-to").focus(); };
    if ($("send-cancel")) $("send-cancel").onclick = function () { sendRevealed = false; renderLiquid(); }; // collapse + clear (fresh re-render rebuilds empty fields)
    if ($("send-max")) $("send-max").onclick = function () { if ($("send-amt")) $("send-amt").value = ethersRef.formatUnits(data.liquid, data.dycDec); }; // exact full balance (round-trips via parseUnits)
    if ($("send-go")) $("send-go").onclick = freshThen(actSendDyc);
  }

  // S-P2P-1: validate then send liquid DYC peer-to-peer. Address checksum-normalized via getAddress; amount parsed to
  // wei and bounded by the LIVE balanceOf; self-send warned (allowed, pointless). Then the house runAction road.
  function actSendDyc() {
    var err = $("send-err");
    function fail(msg) { err.style.color = "#c0563a"; err.textContent = msg; }
    err.textContent = "";
    var toRaw = ($("send-to").value || "").trim();
    var amtRaw = ($("send-amt").value || "").trim();
    var to;
    try { to = ethersRef.getAddress(toRaw); } catch (e) { return fail("That doesn't look like a valid wallet address."); }
    var amtWei;
    try { amtWei = ethersRef.parseUnits(amtRaw, data.dycDec == null ? 18 : data.dycDec); } catch (e) { return fail("Enter a valid DYC amount."); }
    if (amtWei <= 0n) { return fail("Amount must be greater than 0."); }
    if (data.liquid == null || amtWei > data.liquid) { return fail("You only have " + fmt(data.liquid, data.dycDec) + " DYC to send."); }
    var isSelf = to.toLowerCase() === (W.state.address || "").toLowerCase();
    if (isSelf) { err.style.color = "var(--gold-aged,#9a8a5a)"; err.textContent = "Heads up: that's your own address — the send is allowed but pointless."; }
    else { err.textContent = ""; }
    var c = cfg();
    runAction({
      contractAddr: c.dycoin, abi: DYCOIN_ABI, gas: GAS.send,
      simFn: function (dy) { return dy.transfer.staticCall(to, amtWei); },
      sendFn: function (dy, o) { return dy.transfer(to, amtWei, o); },
      title: "Send DYC",
      body: "Send <b>" + fmt(amtWei, data.dycDec) + " DYC</b> to <b>" + to + "</b>? This transfers real tokens on Polygon and cannot be undone.",
      raw: "raw: transfer(" + to + ", " + amtWei.toString() + ")",
      successMsg: "DYC sent.",
      pendingType: "Sent", // persist BEFORE .wait — a mid-send page death still reconciles on reload
    });
  }

  function renderVesting() {
    var b = $("vest-body");
    if (!cfg().vestingVault) { b.innerHTML = notLive(" Your locked DYC and its release schedule"); return; }
    if (data.vestErr) { b.innerHTML = "<div class='notlive'>" + netMsg() + "</div>"; return; }
    var granted = data.vest.granted, vested = data.vest.vested, releasable = data.vest.releasable;
    var locked = granted > vested ? granted - vested : 0n;
    var pct = granted > 0n ? Number((vested * 10000n) / granted) / 100 : 0;
    var pre = data.vest.dexDay === 0n;
    var untilTs = pre ? 0 : Number(data.vest.dexDay + data.vest.dur);
    // VEST-100-1 — a wallet with a locker sees two parts; every other wallet (and the switch off) sees the card as it was
    if (data.lockErr) { lockerSubtitle(false); b.innerHTML = "<div class='notlive'>" + netMsg() + "</div>"; return; }
    var hasLock = !!(data.lock && data.lock.total > 0n);
    lockerSubtitle(hasLock);
    var earlier =
      "<div class='stat-label'>Locked Amount</div>" +
      "<div class='stat-line'><span class='v'>" + fmt(locked) + "</span><span class='u'>DYC</span></div>" +
      "<div class='bar'><i style='width:" + pct.toFixed(0) + "%'></i></div>" +
      "<div class='bar-row'><span style='opacity:.7'>" + (pre ? "not started" : "Releasing until " + dateFmt(untilTs)) + "</span><span>" + pct.toFixed(0) + "%</span></div>" +
      "<div class='hair'></div>" +
      "<div class='stat-label'>Released but unclaimed</div>" +
      "<div class='stat-line'><span class='v' style='color:var(--gold-burnished)'>" + fmt(releasable) + "</span><span class='u'>DYC</span></div>" +
      "<div class='card-actions'><button class='btn-g btn-p' id='act-vclaim'" + (releasable > 0n ? "" : " disabled") + ">Claim</button></div>" +
      (pre ? "<div class='note pre'>⧗ Release begins at exchange listing</div>" : "");
    b.innerHTML = hasLock ? (granted > 0n ? lockerSub(LOCKER_COPY.subEarlier) + earlier + "<div class='hair'></div>" : "") + lockerSub(LOCKER_COPY.subLocker) + lockerHtml(data.lock) : earlier;
    if ($("act-vclaim")) $("act-vclaim").onclick = freshThen(actClaimVesting);
    if ($("act-lrelease")) $("act-lrelease").onclick = freshThen(actRelease);
  }
  // VEST-100-1 — the locker's part of the Vested card (schedule only: no reward, no Activate — ruling 7)
  function lockerSub(t) { return "<div class='stat-label lock-sub' style='color:var(--gold-burnished);letter-spacing:.06em;margin-bottom:6px'>" + t + "</div>"; }
  function lockerStep(lk) { return lk.dexDay === 0n ? 0 : (lk.next === 0 ? LOCKER_STEPS : Math.round((lk.next - Number(lk.dexDay)) / LOCKER_STEP) - 1); }
  // the card's subtitle: "Locked coin" for a wallet with a locker; every other wallet keeps the page's own words.
  // Touched only while the switch is on (off: the DOM is never written).
  var lockerSubOrig = null;
  function lockerSubtitle(hasLock) {
    if (!lockersOn()) return;
    var el = document.querySelector("#card-vesting .bcard-sub"); if (!el) return;
    if (lockerSubOrig === null) lockerSubOrig = el.textContent;
    var want = (hasLock || phase2On()) ? LOCKER_COPY.subtitle : lockerSubOrig;   // PHASE 2: every new purchase is locked in full
    if (el.textContent !== want) el.textContent = want;
  }
  // the locker's lines use the card's body-text colour and weight (the "Released but unclaimed" label's), not the dim note gold
  var LK_TXT = "color:var(--parchment);opacity:.72;font-size:.82rem";
  function lockerHtml(lk) {
    var pre = lk.dexDay === 0n, k = lockerStep(lk), left = lk.total > lk.released ? lk.total - lk.released : 0n;
    var pct = lk.total > 0n ? Number((lk.released * 10000n) / lk.total) / 100 : 0;
    var line = "";
    if (!pre && k === 0) line = lcopy(LOCKER_COPY.firstRelease, { date: lk.next ? dateFmt(lk.next) : "" });   // listed, step 1 not yet reached
    else if (!pre) {
      line = lcopy(LOCKER_COPY.step, { k: k, released: fmt(lk.released), total: fmt(lk.total), date: lk.next ? dateFmt(lk.next) : "" });
      if (!lk.next) line = line.split(" Next release:")[0];   // after step 24 there is no next release
    }
    // part 3: after listing with nothing collectable the button shows its disabled look and the ruled nothing-due line
    // stands beneath it, unpressed; with something collectable it is the live button it always was
    var can = !pre && lk.collectable > 0n;
    var wait = (!pre && lk.collectable === 0n && lk.next) ? "<div class='lock-wait' style='margin-top:8px;" + LK_TXT + "'>" + lcopy(LOCKER_COPY.nothingDue, { date: dateFmt(lk.next) }) + "</div>" : "";
    var ready = "";
    if (lk.collectable > 0n) {   // what pressing Release pays — the same weight as "Released but unclaimed"
      var rp = LOCKER_COPY.ready.split("{amount}");
      ready = "<div class='hair'></div><div class='stat-label lock-ready'>" + rp[0].replace(/\s+$/, "") + "</div>" +
        "<div class='stat-line'><span class='v' style='color:var(--gold-burnished)'>" + fmt(lk.collectable) + "</span><span class='u'>" + rp[1].replace(/^\s+/, "") + "</span></div>";
    }
    return "<div class='stat-label'>" + LOCKER_COPY.label + "</div>" +
      "<div class='stat-line'><span class='v'>" + fmt(left) + "</span><span class='u'>DYC</span></div>" +
      "<div class='bar'><i style='width:" + pct.toFixed(0) + "%'></i></div>" +
      "<div class='lock-note' style='margin-top:8px;" + LK_TXT + "'>" + LOCKER_COPY.locked + "</div>" +
      (line ? "<div class='lock-step' style='margin-top:6px;" + LK_TXT + "'>" + line + "</div>" : "") +
      ready +
      "<div class='card-actions'><button class='btn-g btn-p' id='act-lrelease'" + (can ? "" : " disabled") + ">" + LOCKER_COPY.button + "</button></div>" +
      wait;
  }
  function actRelease() {
    var lk = data.lock, me = W.state.address;
    if (!lk) { failBox(RR_DASH); return; }
    if (lk.collectable === 0n) { toast(lcopy(LOCKER_COPY.nothingDue, { date: lk.next ? dateFmt(lk.next) : "" })); return; }
    var paidOf = function (rc) {   // the amount the Locker actually paid (its Released event), else what was due at the fresh read
      try { var i = new ethersRef.Interface(LOCKER_ABI); for (var n = 0; n < rc.logs.length; n++) { var p = null; try { p = i.parseLog(rc.logs[n]); } catch (_) {} if (p && p.name === "Released") return p.args.amount; } } catch (e) {}
      return lk.collectable;
    };
    return runAction({
      contractAddr: lockerFactory(), abi: LOCKER_ABI, gas: GAS.lockerRelease,
      simFn: function (k) { return k.release.staticCall(me); },
      sendFn: function (k, o) { return k.release(me, o); },
      title: LOCKER_COPY.button,
      body: "<b>" + fmt(lk.collectable) + " DYC</b>",
      successMsg: function (rc) { return lcopy(LOCKER_COPY.released, { amount: fmt(paidOf(rc)) }); },
      feedRow: function (rc) { var a = paidOf(rc); return { type: LOCKER_COPY.subLocker, ic: "vesting", details: lcopy(LOCKER_COPY.feedOut, { amount: fmt(a) }), amt: fmt(a) + " DYC" }; },
    });
  }

  function renderStaked() {
    var b = $("stake-body");
    if (!cfg().holderStaking) { b.innerHTML = notLive(" Your staked DYC, daily earnings and progress to 2X"); return; }
    if (data.stakeErr) { b.innerHTML = "<div class='notlive'>" + netMsg() + "</div>"; return; }
    var st = data.stake;
    var meetsStakeFloor = data.liquid != null && data.liquid >= STAKE_FLOOR; // S-STAKE-GATE-1: source-blind balanceOf floor
    // S-STAKE-GATE-2: an ICO buyer stakes his liquid at ANY amount (his right to restake his slice); a P2P-only wallet
    // must hold the floor. isIcoBuyer is TRUE only on a confirmed purchase read — a null (read failed) is NOT a buyer,
    // so the gate falls back to the floor rule alone (busy-sentinel: never a silent grant; a below-floor buyer self-heals
    // next refresh once the read lands).
    var stakeGateOpen = (data.isIcoBuyer === true) || meetsStakeFloor;
    var mult = st.principal > 0n ? Number(((st.rewardTotal) * 10000n) / st.principal) / 10000 : 0;
    var cap = Number(st.cap);
    var pct = cap > 0 ? Math.min(100, (mult / cap) * 100) : 0;
    var daysEl = st.earliest ? Math.floor((data.now - st.earliest) / 86400) : 0;
    var daysCap = Math.round(cap / (Number(DAY) / Number(DAY_DEN))); // 2 / 0.004 = 500
    b.innerHTML =
      "<div class='stat-label'>Staked Amount</div>" +
      "<div class='stat-line'><span class='v'>" + fmt(st.principal) + "</span><span class='u'>DYC</span></div>" +
      "<div class='bar-row' style='margin:8px 0'><span class='addr-chip' style='padding:5px 10px'>0.40% / day</span><span style='opacity:.7;font-size:.78rem'>Daily Rate</span></div>" +
      "<div class='bar'><i style='width:" + pct.toFixed(0) + "%'></i></div>" +
      "<div class='bar-row'><span style='opacity:.7'>Days " + daysEl + " / " + daysCap + "</span><span>" + mult.toFixed(2) + "X / " + cap + "X</span></div>" +
      // S-STAKE-GATE-1: the Top Up door (staking LIQUID DYC) is offered ONLY at/above the 10,000 DYC floor. Below it,
      // a quiet line states the floor + the live balance in its place. Activate (vested-activation) is NOT gated.
      "<div class='card-actions'>" +
      "<button class='btn-g btn-green' id='act-activate'" + (st.canActivate && data.vest && data.vest.granted > 0n ? "" : " disabled") + ">Activate</button>" +   // REWARDS-UI-1: only with a vested grant to activate
      (stakeGateOpen ? "<button class='btn-g' id='act-topup'>Top Up</button>" : "") +
      "</div>" +
      (stakeGateOpen ? "" : "<div class='note' style='margin-top:8px;line-height:1.5'>Staking opens at 10,000 DYC (about $100) for DYC acquired by transfer. ICO purchases stake at any amount. Your balance: " + fmt(data.liquid, data.dycDec) + " DYC.</div>") +
      "<div class='note'>ⓘ You've earned " + mult.toFixed(2) + "X of the " + cap + "X lifetime cap</div>";
    if ($("act-activate")) $("act-activate").onclick = freshThen(actActivate);
    if ($("act-topup")) $("act-topup").onclick = freshThen(actTopUp);
  }

  function renderRewards() {
    var b = $("reward-body");
    if (!cfg().holderStaking) { b.innerHTML = notLive(" Your claimable rewards and USDT cash-out"); return; }
    if (data.rewardErr) { b.innerHTML = "<div class='notlive'>" + netMsg() + "</div>"; return; }
    var claimable = data.stake.pending, roiCol = data.stake.roi;
    var hasDesk = !!cfg().roiRedemption;
    var deskFunded = data.deskReserve != null && data.deskReserve > 0n;
    // S-COLLECT-NOTICE: guidance banner (Bucket 2) above the Collectable Rewards stat — shown ONLY when the connected
    // wallet is on the published awaiting-collection list. NOTICE ONLY: it adjusts no figure; the reads below stay pure.
    var awaiting = awaitingFor(W.state.address);
    var awaitingBanner = awaiting
      ? "<div class='note' style='margin:0 0 12px;padding:10px 12px;border-left:3px solid rgba(232,200,116,.4);background:rgba(232,200,116,.06);line-height:1.55'>" +
        fmtWholeDyc(awaiting.dyc) + " DYC of your rewards has already been paid out through the affiliate program. Tap Collect Rewards below to sync your ledger." +
        "</div>"
      : "";
    b.innerHTML =
      awaitingBanner +
      "<div class='stat-label'>Collectable Rewards</div>" +
      "<div class='big-num' style='font-size:1.9rem'>" + fmt(claimable) + "<span class='u'>DYC</span></div>" +
      // S-CLAIM-2B: self-claim button only when CLAIM_UI_ON; otherwise the two ruled policy lines in its place.
      (CLAIM_UI_ON
        ? "<div class='card-actions'><button class='btn-g btn-purple btn-block' id='act-rclaim'" + (claimable > 0n ? "" : " disabled") + ">Collect Rewards</button></div>" +
          // S-COLLECT-RENAME: kill the cash expectation at the source — collecting is an on-chain column move, not a payout.
          "<div class='note' style='margin-top:10px;line-height:1.5'>Collecting moves your rewards into your collected balance. Collected rewards can be played at the tables or cashed out as USDT when the desk is funded.</div>"
        : "<div class='note' style='margin-top:10px;line-height:1.5'>Rewards are credited by DY Animation on request — reach us by email at <a href='mailto:" + CLAIM_CONTACTS.email + "'>" + esc(CLAIM_CONTACTS.email) + "</a>.<br>Collections are processed in multiples of 1,000 DYC.</div>") +
      (hasDesk
        ? "<button class='btn-g btn-block' id='act-cashout' style='margin-top:10px'" + (roiCol > 0n && deskFunded ? "" : " disabled") + ">Cash Out (USDT)<br><span style='font-size:.8rem;opacity:.85'>" +
          fmt(roiCol) + " DYC → " + (data.cashoutUsdt != null ? fmt(data.cashoutUsdt, 6) : "—") + " USDT</span></button>" +
          "<div class='desk-status " + (deskFunded ? "funded" : "empty") + "'><span class='dot'></span>" +
          (deskFunded ? "Desk Funded <span style='opacity:.7'>(sufficient USDT reserve)</span>" : "Staking-rewards cash-out is closed for now — the USDT reserve is empty. Your collected rewards stay safe and playable.") + "</div>"
        : "<div class='note'>Cash-out desk not yet live.</div>");
    if ($("act-rclaim")) $("act-rclaim").onclick = freshThen(actClaimRewards);
    if ($("act-cashout")) $("act-cashout").onclick = freshThen(actCashOut);
  }

  // S-PROFILE-1 — the honest all-zero empty state. Shown ONLY when every holdings read SUCCEEDED and liquid,
  // vesting-granted and staked-principal are all 0. Busy-sentinel law is ABSOLUTE: any failed read (*Err) keeps
  // it hidden — the busy voice owns the cards, never the guiding line.
  function renderEmptyMint() {
    var el = $("empty-mint");
    if (!el) return;
    var busy = data.liqErr || data.vestErr || data.stakeErr || data.lockErr;
    var liquidZero = data.liquid === 0n;
    var vestZero = !!data.vest && data.vest.granted === 0n && !(data.lock && data.lock.total > 0n);   // VEST-100-1: a locker is a holding
    var stakeZero = !!data.stake && data.stake.principal === 0n;
    el.classList.toggle("hidden", !(!busy && liquidZero && vestZero && stakeZero));
  }

  function renderRunway() {
    if (!cfg().holderStaking || data.runwayDays == null) { $("runway-days").textContent = "—"; return; }
    // S-LIVE-FIX-1 (D1): cap the DISPLAY at 720+ (computation untouched). A huge early-stage runway (little staked yet)
    // otherwise reads as an implausible number; below 720 the real figure stands.
    $("runway-days").textContent = data.runwayDays > 720 ? "720+ Days" : data.runwayDays + " Days";
  }

  // =========================================================================
  //  READ — DASH-READS-1 (owner rulings, carried over from STORE-READS-1 2026-10-30)
  // =========================================================================
  // A connected visit used to send ~32 single calls, one HTTP request each, and the whole set again on every wallet
  // event (a reconnect read it all twice). Now:
  //   · every eth_call the cards need is ONE Multicall3.aggregate3 (DYWallet.multicall, our allow-listed contracts
  //     only), sent in ONE HTTP batch with the block (its timestamp) and the POL balance. Reads that depend on an
  //     answer (the staking positions, the cash-out quote, a coupon's nonces) are a second aggregate3, made only when
  //     there is something to read. The Torana self-claim simulation stays a single call: it must run FROM the
  //     wallet, and inside aggregate3 the caller would be Multicall3.
  //   · the wallet-independent figures (decimals, the desks' reserves and limits, the pool, the sale's round and
  //     prices) are read with the first connected read and after a transaction — a wallet change reads only that
  //     wallet's own figures, and a wallet event that changes nothing reads nothing.
  //   · every purchase / stake / claim / withdrawal reads fresh (freshThen) before the wallet opens.
  //   · if the one combined read fails, the cards show the ruled sentence with Try again — never single calls.
  // The history feed (loadFeed: one combined eth_getLogs, RPC-CLEANUP-1) is not an eth_call and is untouched.
  var globals = null;      // wallet-independent figures: { dycDec, vest:{dexDay,dur}, win:{…}, stake:{cap,remaining,staked}, deskReserve, sale:{round,pre,pub} }
  var lastWalletKey = null;
  var readDown = false;    // the last combined read failed: the buy panel shows the ruled sentence too, not a calculator from older figures
  function walletKey() { return isConnected() ? String(W.state.address || "").toLowerCase() + "|" + (W.state.chainOk ? 1 : 0) : "none"; }

  function readCore(withGlobals) {
    var c = cfg(), addr = W.state.address, rp = W.readProvider(), I = function (abi) { return new ethersRef.Interface(abi); };
    var iDy = I(DYCOIN_ABI), iVv = I(VEST_ABI), iWd = I(WIN_ABI), iHs = I(STAKE_ABI), iSale = I(SALE_ABI), iRd = I(DESK_ABI), iTk = I(TORANA_ABI),
        iDd = I(DROP_ABI), iNft = I(["function balanceOf(address) view returns (uint256)"]);
    var calls = [], at = {};
    function q(key, target, iface, fn, args) { if (!target) return; at[key] = calls.length; calls.push({ target: target, iface: iface, fn: fn, args: args || [] }); }
    // this wallet's own figures
    q("liq", c.dycoin, iDy, "balanceOf", [addr]);
    if (c.vestingVault) { q("vGranted", c.vestingVault, iVv, "grantedTo", [addr]); q("vVested", c.vestingVault, iVv, "vestedSoFar", [addr]); q("vRel", c.vestingVault, iVv, "releasable", [addr]); }
    if (c.winningsDesk) { q("wRed", c.winningsDesk, iWd, "redeemed", [addr]); q("wLast", c.winningsDesk, iWd, "lastRedeem", [addr]); q("wInv", c.winningsDesk, iWd, "invitePaid", [addr]); }
    if (c.inviteServiceUrl && c.accessNFT) q("torana", c.accessNFT, iNft, "balanceOf", [addr]);
    if (phase2On()) {   // VEST-100-1 PHASE 2: the Torana through the new claim — what it checks, read here
      var iT2 = I(TORANA2_ABI);
      q("t2Spent", FILE.lockers.claim, iT2, "spentUsdE18", [addr]); q("t2Claimed", FILE.lockers.claim, iT2, "claimed", [addr]);
      if (c.toranaClaim) q("t2Old", c.toranaClaim, I(["function claimed(address) view returns (bool)"]), "claimed", [addr]);
      if (c.accessNFT) q("t2Bal", c.accessNFT, iNft, "balanceOf", [addr]);
    } else if (c.toranaClaim) q("tSt", c.toranaClaim, iTk, "status", [addr]);
    if (c.holderStaking) { q("hsN", c.holderStaking, iHs, "positionCount", [addr]); q("hsPend", c.holderStaking, iHs, "pendingRoi", [addr]); q("hsRoi", c.holderStaking, iHs, "roi", [addr]); q("hsReg", c.holderStaking, iHs, "vestedRegistered", [addr]); }
    if (c.dycoinSale) q("ico", c.dycoinSale, iSale, "attributionLocked", [addr]);
    if (lockersOn()) q("lk", lockerFactory(), I(LOCKER_ABI), "statusOf", [addr]);   // VEST-100-1: the locker, in the same one read
    // the wallet-independent figures — only on a full read
    if (withGlobals) {
      q("gDec", c.dycoin, iDy, "decimals");
      if (c.vestingVault) { q("gDex", c.vestingVault, iVv, "dexDay"); q("gDur", c.vestingVault, iVv, "VEST_DURATION"); }
      if (c.winningsDesk) { q("gWRes", c.winningsDesk, iWd, "reserve"); q("gWPau", c.winningsDesk, iWd, "paused"); q("gWMin", c.winningsDesk, iWd, "MIN_REDEEM"); q("gWCool", c.winningsDesk, iWd, "COOLDOWN"); }
      if (c.holderStaking) { q("gCap", c.holderStaking, iHs, "CAP_MULTIPLE"); q("gPool", c.holderStaking, iHs, "poolRemaining"); q("gStaked", c.holderStaking, iHs, "totalStakedPrincipal"); }
      if (c.roiRedemption) q("gDesk", c.roiRedemption, iRd, "reserve");
      if (c.dycoinSale) { q("gRound", c.dycoinSale, iSale, "currentRound"); q("gPre", c.dycoinSale, iSale, "presalePriceE18"); q("gPub", c.dycoinSale, iSale, "publicPriceE18"); }
    }
    var couponsP = c.dropDesk ? loadCoupons() : Promise.resolve([]);   // the coupon file, alongside (a site file, not the chain)
    // ONE HTTP batch: the block, the POL balance and the one aggregate3
    return Promise.all([rp.getBlock("latest"), rp.getBalance(addr).catch(function () { return null; }), W.multicall(calls), loadAwaiting(), couponsP]).then(function (got) {
      var blk = got[0], r = got[2], coupons = got[4];
      var ok = function (k) { return at[k] != null && r[at[k]].ok; }, v = function (k) { return ok(k) ? r[at[k]].v : null; };
      var g = withGlobals ? {
        dycDec: ok("gDec") ? Number(v("gDec")) : 18,
        vest: ok("gDex") && ok("gDur") ? { dexDay: v("gDex"), dur: v("gDur") } : null,
        win: ok("gWRes") && ok("gWPau") && ok("gWMin") && ok("gWCool") ? { reserve: v("gWRes"), paused: v("gWPau"), min: v("gWMin"), cooldown: v("gWCool") } : null,
        stake: ok("gCap") && ok("gPool") && ok("gStaked") ? { cap: v("gCap"), remaining: v("gPool"), staked: v("gStaked") } : null,
        deskReserve: v("gDesk"),
        sale: ok("gRound") ? { round: Number(v("gRound")), pre: ok("gPre") ? v("gPre") : 0n, pub: ok("gPub") ? v("gPub") : 0n } : null,
      } : globals;
      var d = {};
      d.now = blk ? Number(blk.timestamp) : Math.floor(Date.now() / 1000);
      if (got[1] != null) d.pol = got[1];
      d.blockNum = blk ? Number(blk.number) : null;   // WIN-SHOW-1: bounds the escrow read below
      // LIQUID
      if (!c.dycoin || !ok("liq")) d.liqErr = true; else { d.liquid = v("liq"); d.dycDec = g ? g.dycDec : 18; }
      // VESTING — every figure, or the busy face
      if (c.vestingVault) {
        if (ok("vGranted") && ok("vVested") && ok("vRel") && g && g.vest) d.vest = { granted: v("vGranted"), vested: v("vVested"), releasable: v("vRel"), dexDay: g.vest.dexDay, dur: g.vest.dur };
        else d.vestErr = true;
      }
      // WINNINGS (WINNINGS-4) — every figure, or "—" (the busy-sentinel law)
      if (c.winningsDesk) {
        if (ok("wRed") && ok("wLast") && ok("wInv") && g && g.win) d.win = { redeemed: v("wRed"), lastRedeem: v("wLast"), reserve: g.win.reserve, paused: g.win.paused, min: g.win.min, cooldown: g.win.cooldown, invitePaid: v("wInv") };
        else d.winErr = true;
      }
      if (at.torana != null) { if (ok("torana")) d.torana = v("torana"); else d.toranaErr = true; }
      if (phase2On()) {
        // the ToranaIcoClaim status codes, from the new claim's checks: 0 eligible · 1 below USD 100 · 2 claimed · 3 holds one
        var T100 = 100n * 10n ** 18n;
        if (ok("t2Spent") && ok("t2Claimed") && (!c.toranaClaim || ok("t2Old")) && (!c.accessNFT || ok("t2Bal"))) {
          var sp = v("t2Spent"), cl = v("t2Claimed") || (c.toranaClaim ? v("t2Old") : false), bal = c.accessNFT ? v("t2Bal") : 0n;
          d.toranaSt = cl ? { s: 2, spent: sp, short: 0n } : bal > 0n ? { s: 3, spent: sp, short: 0n } : sp < T100 ? { s: 1, spent: sp, short: T100 - sp } : { s: 0, spent: sp, short: 0n };
        } else d.toranaSt = null;
      } else if (c.toranaClaim) { var st = v("tSt"); d.toranaSt = st ? { s: Number(st[0]), spent: st[1], short: st[2] } : null; }
      if (c.dycoinSale) { if (ok("ico")) d.isIcoBuyer = !!v("ico"); else { d.isIcoBuyer = null; console.warn("ICO-buyer provenance read failed — staking gate follows the 10,000 DYC floor rule this cycle"); } }
      if (g && g.deskReserve != null) d.deskReserve = g.deskReserve;
      // REWARDS-UI-1 — the staking gate, from the figures this same read already carries (no new request)
      if (c.holderStaking) {
        var gA = (ok("hsN") && v("hsN") > 0n) || (ok("hsRoi") && v("hsRoi") > 0n) || (ok("hsPend") && v("hsPend") > 0n);
        var gB = !!c.vestingVault && ok("vGranted") && v("vGranted") > 0n && ok("hsReg") && !v("hsReg");
        var gC = !!c.dycoin && ok("liq") && v("liq") >= STAKE_FLOOR;
        var gKnown = ok("hsN") && ok("hsRoi") && ok("hsPend") && !!c.dycoin && ok("liq") && (!c.vestingVault || (ok("vGranted") && ok("hsReg")));
        d.stakeShow = gA || gB || gC || !gKnown;   // a failed read never hides a part
      }
      // VEST-100-1 — THE LOCKER: every figure (and the vault's DEX Day, which places the steps), or the busy face — never a 0
      if (lockersOn()) {
        if (ok("lk") && g && g.vest) { var lk = v("lk"); d.lock = { addr: lk[0], total: lk[1], released: lk[2], collectable: lk[3], next: Number(lk[4]), dexDay: g.vest.dexDay }; }
        else d.lockErr = true;
      }
      // the second aggregate3 — only what depends on an answer above
      var calls2 = [], at2 = {};
      function q2(key, target, iface, fn, args) { at2[key] = calls2.length; calls2.push({ target: target, iface: iface, fn: fn, args: args || [] }); }
      var nPos = ok("hsN") ? Number(v("hsN")) : 0;
      for (var i = 0; i < nPos; i++) q2("pos" + i, c.holderStaking, iHs, "getPosition", [addr, i]);
      if (c.roiRedemption && ok("hsRoi") && v("hsRoi") > 0n) q2("quote", c.roiRedemption, iRd, "quote", [v("hsRoi")]);
      // VEST-100-1 PHASE 2: a purchase made by this wallet's Locker counts for the staking-floor bypass
      if (phase2On() && d.lock && c.dycoinSale) q2("icoL", c.dycoinSale, iSale, "attributionLocked", [d.lock.addr]);
      var mine = (coupons || []).filter(function (x) { return (x.wallet || "").toLowerCase() === String(addr).toLowerCase() && Number(x.deadline) >= d.now; });
      mine.forEach(function (cp, j) { q2("cR" + j, c.dropDesk, iDd, "nonceRedeemed", [cp.nonce]); q2("cC" + j, c.dropDesk, iDd, "nonceCancelled", [cp.nonce]); });
      var stage2 = calls2.length ? W.multicall(calls2) : Promise.resolve([]);
      var tClaim = phase2On() ? FILE.lockers.claim : c.toranaClaim, tAbi = phase2On() ? TORANA2_ABI : TORANA_ABI, iTc = phase2On() ? I(TORANA2_ABI) : iTk;
      var sim = (d.toranaSt && d.toranaSt.s === 0) ? new ethersRef.Contract(tClaim, tAbi, rp).claimFor.staticCall(addr, { from: addr }).then(function () { d.toranaCant = false; }, function (e) {
        var name = null;
        try { name = iTc.parseError(e && (e.data || (e.info && e.info.error && e.info.error.data))).name; } catch (_) {}
        d.toranaCant = name === "ERC721InvalidReceiver" || (name === null && !!(e && e.code === "CALL_EXCEPTION"));
        if (name === "NotAuthorizedMinter") d.toranaOff = true;   // the master's off switch: offer no button
      }) : Promise.resolve();
      return Promise.all([stage2, sim]).then(function (got2) {
        var r2 = got2[0], ok2 = function (k) { return at2[k] != null && r2[at2[k]].ok; }, v2 = function (k) { return ok2(k) ? r2[at2[k]].v : null; };
        // STAKING + REWARDS — every figure, or the busy face for both cards
        if (c.holderStaking) {
          var posOk = true; for (var i2 = 0; i2 < nPos; i2++) if (!ok2("pos" + i2)) posOk = false;
          if (ok("hsN") && posOk && ok("hsPend") && ok("hsRoi") && ok("hsReg") && g && g.stake) {
            var principal = 0n, rewardClaimed = 0n, earliest = 0;
            for (var i3 = 0; i3 < nPos; i3++) {
              var p = v2("pos" + i3);
              if (!p.principalReleased) principal += p.principal;
              rewardClaimed += p.rewardClaimed;
              var s = Number(p.startTime);
              if (s && (!earliest || s < earliest)) earliest = s;
            }
            d.stake = { principal: principal, rewardClaimed: rewardClaimed, earliest: earliest, pending: v("hsPend"), roi: v("hsRoi"), cap: g.stake.cap, canActivate: !v("hsReg"), rewardTotal: rewardClaimed + v("hsPend") };
            d.pool = { remaining: g.stake.remaining, staked: g.stake.staked };
            // runway estimate: poolRemaining / (totalStakedPrincipal * 0.4%/day)  (disclosed)
            var daily = (g.stake.staked * DAY) / DAY_DEN;
            d.runwayDays = daily > 0n ? Number(g.stake.remaining / daily) : null;
          } else { d.stakeErr = true; d.rewardErr = true; }
        }
        if (ok2("quote")) d.cashoutUsdt = v2("quote")[0];
        if (at2.icoL != null && d.isIcoBuyer !== true) d.isIcoBuyer = ok2("icoL") ? (v2("icoL") ? true : d.isIcoBuyer) : null;   // a failed read is never a grant
        // DROP DESK coupon (M-F6): the FIRST live coupon this wallet holds (unredeemed, uncancelled, unexpired)
        d.coupon = null;
        for (var j2 = 0; j2 < mine.length; j2++) if (ok2("cR" + j2) && ok2("cC" + j2) && !v2("cR" + j2) && !v2("cC" + j2)) { d.coupon = mine[j2]; break; }
        if (withGlobals) globals = g;
        if (g && g.sale) { buyState.round = g.sale.round; buyState.price = g.sale.round === 1 ? g.sale.pre : g.sale.pub; }
        data = d; readDown = false;
      });
    });
  }
  function paintCards() {
    // M-F4b: a configured read that threw is a NETWORK failure (not a bad address) → retry + honest message
    var failed = !!(data.liqErr || data.vestErr || data.stakeErr || data.rewardErr || data.lockErr);
    if (failed) scheduleReadRetry(); else readSucceeded();
    renderLiquid(); renderVesting(); renderStaked(); renderRewards(); renderRunway(); renderWinnings();
    renderEmptyMint();
    renderPolBanner();
    applyStakeGate(data.stakeShow !== false);   // REWARDS-UI-1
  }
  function readFailed() {
    // the one combined read failed → the whole line is down: retry + the ruled sentence (never single calls)
    dimCards(false);
    scheduleReadRetry();
    readDown = true;
    data = { liqErr: true, vestErr: true, stakeErr: true, rewardErr: true };
    renderLiquid(); renderVesting(); renderStaked(); renderRewards(); renderWinnings();
    renderEmptyMint();
    renderBuy();
    wireReadRetry();
    applyStakeGate(true);   // REWARDS-UI-1: the read failed — a part a holder may own is never hidden
  }
  // full: also the wallet-independent figures (first connected read, after a transaction, Try again)
  function refresh(full) {
    renderWalletBar();
    // WINNINGS-4: paint the winnings card BEFORE the disconnected early-return. Its dormant face is static copy —
    // the rate, the floor, the cadence and "not yet open" — and a visitor with no wallet must still see it. Without
    // this the card renders an empty box to everyone who has not connected, which is what a browser run found.
    renderWinnings();
    lastWalletKey = walletKey();
    if (!isConnected()) { dimCards(true); preConnectCards(); applyStakeGate(false); return; }   // REWARDS-UI-1: absent before a wallet connects
    dimCards(false);
    resumePendingTx(); // S-BUY-RESUME: on every connected load/cycle, reconcile any tx persisted before a drop/refresh
    withEthers().then(function () {
      return readCore(full !== false || !globals);
    }).then(function () {
      paintCards();
      loadFeed();
      renderBuy();
      renderRedeem();
      wireReadRetry();
      loadWinTables().then(renderWinnings);   // WIN-SHOW-1: one bounded escrow read, then the Withdraw card's figure
    }, readFailed);
  }
  // a wallet event: re-read only when the wallet itself changed (connect, switch, network) — and then only its own figures
  function onWalletEvent() {
    if (walletKey() === lastWalletKey) { renderWalletBar(); return; }
    refresh(false);
  }
  // DASH-READS-1 — every purchase / stake / claim / withdrawal reads FRESH before the wallet opens: the same one
  // combined read (wallet + wallet-independent figures), the cards repainted from it, then the action — which takes its
  // amounts from what was just read. If the read fails: the ruled sentence with Try again (which runs the read and
  // the action again), and nothing opens.
  function freshThen(fn) {
    return function () {
      var self = this, args = arguments;
      if (!isConnected()) return fn.apply(self, args);
      return withEthers().then(function () { return readCore(true); }).then(function () {
        paintCards(); renderRedeem(); wireReadRetry();
        return fn.apply(self, args);
      }, function () {
        failBox(RR_DASH);
        var m = $("ov-fail-msg"), b = document.createElement("button");
        b.type = "button"; b.className = "read-retry try-again"; b.textContent = TRY_AGAIN;
        b.style.cssText = "background:none;border:1px solid currentColor;color:var(--gold-burnished, #d9a84e);border-radius:6px;padding:2px 10px;margin-left:6px;font:inherit;font-size:.9em;cursor:pointer";
        b.onclick = function (e) { e.preventDefault(); $("ov-fail").classList.remove("show"); freshThen(fn).apply(self, args); };
        m.appendChild(document.createTextNode(" ")); m.appendChild(b);
      });
    };
  }

  function renderPolBanner() {
    var show = isConnected() && W.state.chainOk && data.pol != null && data.pol < POL_MIN;
    $("pol-banner").classList.toggle("show", show);
  }

  // =========================================================================
  //  ACTIONS (pre-check → staticCall pre-sim → confirm → send → wait)
  // =========================================================================
  // FEE-1 — the dashboard's own copy is gone: it calls the ONE site rule (js/wallet.js). The `provider` argument is kept
  // so every call site stays byte-identical; the fee fields come from the read road, the fixed gas limits stay here.
  function feeOverrides(provider) { return W.feeOverrides(); }
  function polGuard() {
    // repeat the fee guidance in plain words when POL is low
    if (data.pol != null && data.pol < POL_MIN) {
      return POL_HELP;
    }
    return null;
  }
  function decodeErr(e, ctx) {
    // ctx === "winnings" consults the desk's own sentences first (see ERR_WINNINGS: shared selectors, different meanings)
    var PLAIN = (ctx === "winnings") ? Object.assign({}, ERR_PLAIN, ERR_WINNINGS) : ERR_PLAIN;
    if (e && e.code === "ACTION_REJECTED") return "You declined the signature in your wallet.";
    // 1) decode a custom error by its on-chain selector → plain words (never surface "unknown custom error")
    try {
      var data = revertData(e), ifc = errIface();
      if (data && ifc) {
        var parsed = ifc.parseError(data);
        if (parsed && parsed.name) {
          if (PLAIN[parsed.name]) return PLAIN[parsed.name];
          return "The contract stopped this (" + parsed.name + "). Please double-check the amount, or contact support.";
        }
      }
    } catch (_) {}
    // 2) ethers already named it (ABI-known errors)
    if (e && e.revert && e.revert.name && PLAIN[e.revert.name]) return PLAIN[e.revert.name];
    // 3) gas / funds
    var s = (e && (e.shortMessage || e.reason || e.message)) || "";
    if (/insufficient funds|gas required|out of gas/i.test(s)) return POL_HELP;
    // 4) a raw selector we couldn't map — still name it, never say "unknown"
    var d2 = revertData(e);
    if (d2 && d2.length >= 10) return "The contract rejected this transaction (code " + d2.slice(0, 10) + "). Please check the amount or contact support.";
    if (ctx === "buy") return null;   // STORE-LOAD-1: the buy road never shows a raw library text — buyFailed() asks the chain instead
    return s ? String(s).slice(0, 140) : "The transaction could not be completed. Please try again.";
  }

  function confirmStep(title, bodyHtml, rawText) {
    return new Promise(function (resolve) {
      $("ov-confirm-title").textContent = title;
      $("ov-confirm-body").innerHTML = bodyHtml;
      $("ov-confirm-raw").textContent = rawText || "";
      $("ov-confirm").classList.add("show");
      $("ov-confirm-cancel").onclick = function () { $("ov-confirm").classList.remove("show"); resolve(false); };
      $("ov-confirm-go").onclick = function () { $("ov-confirm").classList.remove("show"); resolve(true); };
    });
  }
  function pending(on, title) {
    $("ov-pending").classList.toggle("show", on);
    if (title) $("ov-pending-title").textContent = title;
  }
  // WIN-SHOW-1 wording round (owner, 2026-12-02): the box's title may be given. Without one it is today's title, for
  // every flow but the Withdraw card's (which says "Nothing was sent" whenever nothing went to the chain).
  var FAIL_TITLE = "⚠ Transaction failed";
  function failBox(msg, title) {
    var ft = document.querySelector("#ov-fail h3"); if (ft) ft.textContent = title || FAIL_TITLE;
    $("ov-fail-msg").textContent = msg;
    $("ov-fail").classList.add("show");
    $("ov-fail-close").onclick = function () { $("ov-fail").classList.remove("show"); };
  }

  // generic: pre-sim a write, confirm, send, wait
  function runAction(opts) {
    // opts: { contractAddr, abi, simFn(contract), sendFn(contract, ov), gas, title, body, raw, guardMsg }
    if (opts.guardMsg) { failBox(opts.guardMsg); return Promise.resolve(); }
    var pg = polGuard();
    if (pg) { failBox(pg); return Promise.resolve(); }
    return withEthers().then(function () {
      var provider = new ethersRef.BrowserProvider(window.ethereum);
      return provider.getSigner().then(function (signer) {
        var c = new ethersRef.Contract(opts.contractAddr, opts.abi, signer);
        // PRE-SIM (never send without it)
        return opts.simFn(c).then(function () {
          return confirmStep(opts.title, opts.body, opts.raw).then(function (go) {
            if (!go) return;
            pending(true, "Confirming…");
            return feeOverrides(provider).then(function (fo) {
              var ovr = { gasLimit: opts.gas };
              if (fo.maxFeePerGas != null) { ovr.maxFeePerGas = fo.maxFeePerGas; ovr.maxPriorityFeePerGas = fo.maxPriorityFeePerGas; }
              return opts.sendFn(c, ovr).then(function (tx) {
                if (opts.pendingType) persistPending(tx.hash, opts.pendingType, W.state.address); // S-BUY-RESUME: durable BEFORE .wait()
                return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS).then(function (rc) {
                  pending(false);
                  if (rc && rc.status === 1) {
                    clearPending(tx.hash); // S-BUY-RESUME: resolved in-session — no resume needed
                    // S-LIVE-FIX-1: A2 optimistic feed row + A1 linked success toast (polygonscan tx link).
                    if (opts.feedRow) { var row = opts.feedRow(rc); if (row) { row.hash = tx.hash; if (!row.block) row.block = rc ? Number(rc.blockNumber) : 0; pushOptimistic(row); } }
                    toast((typeof opts.successMsg === "function" ? opts.successMsg(rc) : opts.successMsg) || "Transaction confirmed.", tx.hash);
                    refresh();
                  }
                  else { clearPending(tx.hash); failBox("The transaction reverted on-chain. Nothing was changed."); } // S-BUY-RESUME: confirmed revert → drop
                }).catch(function () {
                  pending(false);
                  // S-BUY-RESUME: a TIMEOUT is NOT cleared — the tx may still confirm; the persisted entry lets resume finish it on the next load.
                  failBox("Your transaction was submitted but not confirmed in time. Check your wallet — it may still complete.");
                });
              });
            });
          });
        }).catch(function (e) {
          pending(false);
          failBox(decodeErr(e));
        });
      });
    });
  }

  function actClaimVesting() {
    var c = cfg(), amt = data.vest ? data.vest.releasable : 0n;
    runAction({
      contractAddr: c.vestingVault, abi: VEST_ABI, gas: GAS.claimVest,
      simFn: function (k) { return k.claim.staticCall(); },
      sendFn: function (k, o) { return k.claim(o); },
      title: "Claim vested DYC",
      body: "Claim <b>" + fmt(amt) + " DYC</b> of released vesting to your wallet.",
      raw: "raw: " + amt.toString() + " wei",
    });
  }
  function actActivate() {
    var c = cfg();
    runAction({
      contractAddr: c.holderStaking, abi: STAKE_ABI, gas: GAS.activate,
      simFn: function (k) { return k.registerVested.staticCall(); },
      sendFn: function (k, o) { return k.registerVested(o); },
      title: "Activate vested earning",
      body: "Activate your vested DYC so it earns 0.40%/day toward the 2X cap.",
      successMsg: "Vesting activated — now earning 0.40%/day.",
      feedRow: function () { return { type: "Activated", ic: "staked", details: "Vesting activated to staked", amt: "—" }; },
      pendingType: "Activated", // S-BUY-RESUME: persist the standalone activate for resume
    });
  }
  // M-F4 defect 2: Top Up is now the SAME narrated multi-step flow as Buy — approve DYC (only if
  // needed) → stake — each step pre-simulated, plain-words prompts, POL-fee + custom-error decoding.
  function actTopUp() {
    var c = cfg();
    if (!c.holderStaking || !c.dycoin) { failBox("Staking isn't available yet."); return; }
    var raw = window.prompt("Top up staking — amount of DYC to stake:", data.liquid != null ? fmt(data.liquid) : "");
    if (raw == null) return;
    var amtWei;
    try { amtWei = ethersRef.parseUnits(String(raw).trim().replace(/,/g, ""), 18); if (amtWei <= 0n) throw 0; }
    catch (e) { failBox("Enter a positive DYC amount."); return; }
    var pg = polGuard(); if (pg) { failBox(pg); return; }
    confirmStep("Top up staking",
      "Stake <b>" + fmt(amtWei) + " DYC</b> — one-way, earns 0.40%/day toward the 2X cap. One tap runs approve (only if needed) then stake, with clear wallet prompts.",
      "raw: " + amtWei.toString() + " wei"
    ).then(function (go) {
      if (!go) return;
      var topUpTx = null; // S-LIVE-FIX-1 (A1): the stake tx hash for the success toast + optimistic feed row
      withEthers().then(function () {
        var provider = new ethersRef.BrowserProvider(window.ethereum);
        return provider.getSigner().then(function (signer) {
          var dyc = new ethersRef.Contract(c.dycoin, DYCOIN_ABI, signer);
          var hs = new ethersRef.Contract(c.holderStaking, STAKE_ABI, signer);
          var me = W.state.address;
          return dyc.balanceOf(me).then(function (bal) {
            if (bal < amtWei) { failBox("You need " + fmt(amtWei) + " DYC but have " + fmt(bal) + " liquid. Lower the amount and try again."); throw "stop"; }
            return dyc.allowance(me, c.holderStaking);
          }).then(function (allow) {
            var needApprove = allow < amtWei;
            var nSteps = (needApprove ? 1 : 0) + 1, step = 0;
            return feeOverrides(provider).then(function (fo) {
              var chain = Promise.resolve();
              if (needApprove) {
                chain = chain.then(function () {
                  step++; pending(true, "Step " + step + " of " + nSteps + " — Approve DYC");
                  $("ov-pending-msg").textContent = "Your wallet will ask to approve " + fmt(amtWei) + " DYC so the staking contract can take it. Nothing stakes yet.";
                  return dyc.approve.staticCall(c.holderStaking, amtWei).then(function () {
                    return dyc.approve(c.holderStaking, amtWei, gasOv(fo, GAS.approve)).then(function (tx) { return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS); });
                  });
                });
              }
              chain = chain.then(function () {
                step++; pending(true, "Step " + step + " of " + nSteps + " — Stake DYC");
                $("ov-pending-msg").textContent = "Your wallet will ask to stake " + fmt(amtWei) + " DYC. It starts earning 0.40%/day right away.";
                return hs.stake.staticCall(amtWei).then(function () {
                  return hs.stake(amtWei, gasOv(fo, GAS.stake)).then(function (tx) {
                    persistPending(tx.hash, "Staked", W.state.address); // S-BUY-RESUME: durable BEFORE .wait()
                    return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS).then(function (rc) {
                      topUpTx = tx.hash;
                      pushOptimistic({ block: rc ? Number(rc.blockNumber) : 0, type: "Staked", ic: "staked", details: "Staked to earn", amt: fmt(amtWei) + " DYC", hash: tx.hash });
                      clearPending(tx.hash); // S-BUY-RESUME: resolved in-session
                      return rc;
                    });
                  });
                });
              });
              return chain.then(function () { pending(false); refresh(); toast("Top up complete — " + fmt(amtWei) + " DYC now earning.", topUpTx); });
            });
          });
        });
      }).catch(function (e) { if (e === "stop") return; pending(false); failBox(decodeErr(e)); });
    });
  }
  function actClaimRewards() {
    var c = cfg(), amt = data.stake ? data.stake.pending : 0n;
    runAction({
      contractAddr: c.holderStaking, abi: STAKE_ABI, gas: GAS.claimRoi,
      simFn: function (k) { return k.claim.staticCall(); },
      sendFn: function (k, o) { return k.claim(o); },
      title: "Collect rewards",
      body: "Move <b>" + fmt(amt) + " DYC</b> of earned rewards into your cash-out balance.",
      successMsg: "Rewards collected. They now show in your cash-out balance.",
      raw: "raw: " + amt.toString() + " wei",
    });
  }
  function actCashOut() {
    var c = cfg(), amt = data.stake ? data.stake.roi : 0n, usdt = data.cashoutUsdt;
    runAction({
      contractAddr: c.roiRedemption, abi: DESK_ABI, gas: GAS.cashout,
      simFn: function (k) { return k.redeem.staticCall(amt); },
      sendFn: function (k, o) { return k.redeem(amt, o); },
      title: "Cash out to USDT",
      body: "Cash out <b>" + fmt(amt) + " DYC</b> for <b>" + (usdt != null ? fmt(usdt, 6) : "—") + " USDT</b> at 0.010 USDT per DYC — the fixed rate for staking rewards. (Game winnings and invite rewards withdraw at 0.008 on the Withdraw card.)",
      raw: "raw in: " + amt.toString() + " wei",
    });
  }

  // =========================================================================
  //  TRANSACTION FEED (chunked getLogs, S5a pattern)
  // =========================================================================
  function LOG_CHUNK_() { return cfg().logChunk || 3000; } // M-F4 defect 3 — sized to the public RPC's getLogs limit
  // S-FEED-5: on-chain event logs are append-only & immutable — a scan returning FEWER rows is ALWAYS a provider gap
  // (cap/throttle/partial/deadline), never a real removal. So we ACCUMULATE scanned rows by hash across the whole
  // session (union, newest write wins) instead of REPLACING each scan, and keep optimistic (just-done) rows in their
  // own durable store. Both are the permanent on-screen record — never dropped because a scan returned less. They
  // reset ONLY when the wallet address changes (rows are per-wallet; guards the multi-wallet funnel walk).
  var feedSeen = {}, optimisticFeed = [], feedAddr = null;
  // S-DASH-FEED-1: the PERMANENT grow-only ledger. feedSeen (the S-FEED-5 union) is now PERSISTED per-wallet, so a page
  //   close never loses it. Watermarks: feedHi = highest block scanned; feedLo = lowest block backfilled. Everything in
  //   [feedLo, feedHi] is scanned + cached, so a return visit only forward-scans (feedHi→latest) and continues the
  //   backfill (deployBlock→feedLo), never a full rescan (R1/R2). Key: dymf::feed::<lowercased addr> (own namespace).
  var feedHi = 0, feedLo = 0;
  function feedCacheKey(addr) { return "dymf::feed::" + (addr || "").toLowerCase(); }
  function readFeedCache(addr) {
    try { var o = JSON.parse(localStorage.getItem(feedCacheKey(addr)) || "null"); if (o && o.rows && typeof o.rows === "object") return { rows: o.rows, hi: Number(o.hi) || 0, lo: Number(o.lo) || 0 }; } catch (e) {}
    return { rows: {}, hi: 0, lo: 0 };
  }
  // atomic write (single setItem; a partial state is never observed). Only ever GROWS the row set.
  function persistFeed() {
    if (!feedAddr) return;
    try { localStorage.setItem(feedCacheKey(feedAddr), JSON.stringify({ rows: feedSeen, hi: feedHi, lo: feedLo })); } catch (e) {}
  }
  function feedResetIfAddr(addr) {
    var a = (addr || "").toLowerCase();
    if (feedAddr !== a) {
      // S-DASH-FEED-1: LOAD this wallet's cached ledger (do not clear to {}). optimisticFeed is per-session (rebuilt from receipts).
      var cache = readFeedCache(a);
      feedSeen = cache.rows; feedHi = cache.hi; feedLo = cache.lo; optimisticFeed = []; feedAddr = a;
    }
  }
  var feedScanSettled = false; // S-FEED-2: true once the scan resolves — gates "No activity yet" vs "…loading"
  var GBN_TIMEOUT_MS = 12000;  // S-DASH-FEED-1 (R3): bound getBlockNumber so a hung RPC falls to the busy+retry face, never forever-loading
  function withTimeout(p, ms) { return new Promise(function (res, rej) { var t = setTimeout(function () { rej(new Error("timeout")); }, ms); p.then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); }); }); }
  // Run the 6 per-wallet event filters over [from, to] (newest-first), pushing rows into `evs`. Resolves to the
  //   low-watermark reached (== from on a complete scan).
  // RPC-CLEANUP-1 (owner rulings 2026-10-30): the six filters are ONE eth_getLogs — every one of these events carries the
  //   wallet as its FIRST indexed field, so a single filter (the four contracts' addresses, topic0 ∈ the six events,
  //   topic1 = the wallet) returns exactly the union the six filters returned. On our proxy (10,000,000-block span) the
  //   whole history is ONE call; the session-shared halving in scan() stays as the safety net.
  function feedFilterParts(c) {
    var parts = [];   // { address, iface, events: [{ name, row(e) }] }
    if (c.vestingVault) parts.push({ address: c.vestingVault, abi: VEST_ABI, events: [
      { name: "Claimed", row: function (e) { return { type: "Claimed", ic: "vesting", details: "Vesting claimed", amt: fmt(e.args.amount) + " DYC" }; } }] });
    if (c.holderStaking) parts.push({ address: c.holderStaking, abi: STAKE_ABI, events: [
      { name: "Staked", row: function (e) { return { type: "Staked", ic: "staked", details: "Staked to earn", amt: fmt(e.args.amount) + " DYC" }; } },
      { name: "VestedRegistered", row: function (e) { return { type: "Activated", ic: "staked", details: "Vesting activated to staked", amt: fmt(e.args.principal) + " DYC" }; } },
      { name: "RoiAccrued", row: function (e) { return { type: "Claimed", ic: "rewards", details: "Reward claimed", amt: fmt(e.args.amount) + " DYC" }; } }] });
    if (c.roiRedemption) parts.push({ address: c.roiRedemption, abi: DESK_ABI, events: [
      { name: "Redeemed", row: function (e) { return { type: "Cashed Out", ic: "rewards", details: "Cash out to USDT", amt: fmt(e.args.dycAmount) + " DYC → " + fmt(e.args.usdtOut, 6) + " USDT" }; } }] });
    // S-FEED-2: DYCoinSale purchases — the buy that lands DYC (85% into vesting, 15% liquid). dycOut = total DYC received.
    if (c.dycoinSale) parts.push({ address: c.dycoinSale, abi: SALE_ABI, events: [
      { name: "Purchased", row: function (e) { return { type: "Purchase", ic: "liquid", details: "Bought DYC", amt: fmt(e.args.dycOut) + " DYC" }; } }] });
    // VEST-100-1: DYC delivered into this wallet's locker (the factory's Dropped — the person is its first indexed field)
    if (lockersOn()) parts.push({ address: lockerFactory(), abi: LOCKER_ABI, events: [
      { name: "Dropped", row: function (e) { return { type: LOCKER_COPY.subLocker, ic: "vesting", details: lcopy(LOCKER_COPY.feedIn, { amount: fmt(e.args.amount) }), amt: fmt(e.args.amount) + " DYC" }; } }] });
    return parts;
  }
  // VEST-100-1: a release, seen as the DYC moving from this wallet's locker to it. The Locker's own Released event is not
  // read: the read proxy serves only listed contracts and every locker is a new address, while DYC is listed — and a
  // locker sends DYC only when it releases, so these transfers are exactly the releases.
  var TRANSFER_IFACE = null;
  function lockerReleaseLogs(provider, c, addr, start, end) {
    if (!lockersOn() || !c.dycoin || !data.lock || !(data.lock.total > 0n) || String(W.state.address || "").toLowerCase() !== String(addr).toLowerCase()) return Promise.resolve([]);
    TRANSFER_IFACE = TRANSFER_IFACE || new ethersRef.Interface(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
    var topics = [TRANSFER_IFACE.getEvent("Transfer").topicHash, ethersRef.zeroPadValue(data.lock.addr, 32), ethersRef.zeroPadValue(addr, 32)];
    var raw = typeof provider.send === "function";
    var ask = raw ? provider.send("eth_getLogs", [{ address: c.dycoin, topics: topics, fromBlock: ethersRef.toQuantity(start), toBlock: ethersRef.toQuantity(end) }])
                  : provider.getLogs({ address: c.dycoin, topics: topics, fromBlock: start, toBlock: end });
    return ask.then(function (logs) {
      return (logs || []).map(function (lg) {
        var v = TRANSFER_IFACE.parseLog({ topics: lg.topics, data: lg.data }).args.value;
        var ts = null; try { if (lg.blockTimestamp != null) ts = Number(BigInt(lg.blockTimestamp)); } catch (x) { ts = null; }
        return { blockNumber: Number(lg.blockNumber), transactionHash: lg.transactionHash, args: { amount: v }, blockTimestamp: ts,
          __row: function () { return { type: LOCKER_COPY.subLocker, ic: "vesting", details: lcopy(LOCKER_COPY.feedOut, { amount: fmt(v) }), amt: fmt(v) + " DYC" }; } };
      });
    });
  }
  // VEST-100-1 PHASE 2: a purchase into this wallet's locker is the sale's Purchased with the LOCKER as its buyer
  function lockerPurchaseLogs(provider, c, addr, start, end) {
    if (!phase2On() || !c.dycoinSale || !data.lock || !data.lock.addr || String(W.state.address || "").toLowerCase() !== String(addr).toLowerCase()) return Promise.resolve([]);
    var iface = new ethersRef.Interface(SALE_ABI), frag = iface.getEvent("Purchased");
    var topics = [frag.topicHash, ethersRef.zeroPadValue(data.lock.addr, 32)];
    var raw = typeof provider.send === "function";
    var ask = raw ? provider.send("eth_getLogs", [{ address: c.dycoinSale, topics: topics, fromBlock: ethersRef.toQuantity(start), toBlock: ethersRef.toQuantity(end) }])
                  : provider.getLogs({ address: c.dycoinSale, topics: topics, fromBlock: start, toBlock: end });
    return ask.then(function (logs) {
      return (logs || []).map(function (lg) {
        var v = iface.parseLog({ topics: lg.topics, data: lg.data }).args.dycOut;
        var ts = null; try { if (lg.blockTimestamp != null) ts = Number(BigInt(lg.blockTimestamp)); } catch (x) { ts = null; }
        return { blockNumber: Number(lg.blockNumber), transactionHash: lg.transactionHash, args: { amount: v }, blockTimestamp: ts,
          __row: function () { return { type: LOCKER_COPY.subLocker, ic: "vesting", details: lcopy(LOCKER_COPY.feedIn, { amount: fmt(v) }), amt: fmt(v) + " DYC" }; } };
      });
    });
  }
  function scanRange(provider, c, addr, from, to, evs) {
    var parts = feedFilterParts(c);
    if (!parts.length) return Promise.resolve(from);
    var byKey = {}, addresses = [], topic0 = [];
    parts.forEach(function (p) {
      var iface = new ethersRef.Interface(p.abi);
      addresses.push(p.address);
      p.events.forEach(function (ev) {
        var frag = iface.getEvent(ev.name);
        byKey[p.address.toLowerCase() + ":" + frag.topicHash] = { iface: iface, frag: frag, row: ev.row };
        if (topic0.indexOf(frag.topicHash) < 0) topic0.push(frag.topicHash);
      });
    });
    var who = ethersRef.zeroPadValue(addr, 32);
    // the `scan()` contract-shaped seam: queryFilter(filter, start, end) → decoded events (one combined getLogs)
    var combined = {
      queryFilter: function (_f, start, end) {
        // DASH-READS-1 follow-up: the RAW eth_getLogs answer, where the road allows it — it carries each log's
        // blockTimestamp (our proxy's upstream sends it), which ethers' getLogs() drops; with it the feed needs no
        // per-row block lookup to date a row. A road with no raw send (the owner's archive key + the proxy, a
        // FallbackProvider) reads as before, and attachTimes looks the dates up.
        var flt = { address: addresses, topics: [topic0, who], fromBlock: start, toBlock: end };
        var raw = typeof provider.send === "function";
        var ask = raw ? provider.send("eth_getLogs", [{ address: addresses, topics: [topic0, who], fromBlock: ethersRef.toQuantity(start), toBlock: ethersRef.toQuantity(end) }]) : provider.getLogs(flt);
        return ask.then(function (logs) {
          var out = [];
          (logs || []).forEach(function (lg) {
            var k = byKey[String(lg.address).toLowerCase() + ":" + lg.topics[0]];
            if (!k) return;
            var parsed; try { parsed = k.iface.parseLog({ topics: lg.topics, data: lg.data }); } catch (x) { return; }
            if (!parsed) return;
            var ts = null; try { if (lg.blockTimestamp != null) ts = Number(BigInt(lg.blockTimestamp)); } catch (x) { ts = null; }
            out.push({ blockNumber: Number(lg.blockNumber), transactionHash: lg.transactionHash, args: parsed.args, __row: k.row, blockTimestamp: ts });
          });
          if (!lockersOn()) return out;
          return Promise.all([lockerReleaseLogs(provider, c, addr, start, end), lockerPurchaseLogs(provider, c, addr, start, end)])
            .then(function (rel) { return out.concat(rel[0], rel[1]); });   // VEST-100-1 (phase 2: the purchases into the locker)
        });
      },
    };
    return scan(combined, null, from, to, function (e) {
      var r = e.__row(e);
      evs.push({ block: e.blockNumber, type: r.type, ic: r.ic, details: r.details, amt: r.amt, hash: e.transactionHash, ts: e.blockTimestamp != null ? e.blockTimestamp : undefined });
    });
  }
  function feedStatus(status) {
    var merged = renderFeedMerged();
    status.textContent = merged.length
      ? (feedLo > (cfg().deployBlock || 0) && feedLo > 0 ? "Showing " + merged.length + " event(s) — older history still loading." : "Showing " + merged.length + " event(s).")
      : "";
    return merged;
  }
  // S-DASH-FEED-1: render the CACHED ledger first, then forward-scan (feedHi→latest) + backfill (deployBlock→feedLo),
  //   union-by-hash, persisting after each pass. The ledger is permanent; a scan can only GROW it, never blank it.
  function loadFeed() {
    var c = cfg(), addr = W.state.address, body = $("tx-body"), status = $("tx-status");
    feedResetIfAddr(addr); // loads this wallet's cached ledger into feedSeen + feedHi/feedLo
    feedIncomplete = false;
    feedScanSettled = false;
    feedSpan = 0; // S-FEED-4: re-converge the getLogs span per scan (provider may have changed)
    scanDeadline = Date.now() + FEED_DEADLINE_MS; // bound the scan; newest-first ensures recent lands before it hits
    if (!c.holderStaking && !c.vestingVault && !c.roiRedemption && !c.dycoinSale) {
      body.innerHTML = "<tr><td colspan='6' style='text-align:center;color:var(--gold-aged);padding:20px'>Your activity appears here once the platform contracts are live.</td></tr>";
      return;
    }
    // R1 — the cache renders INSTANTLY; a non-empty cache never shows a loading line.
    var hadCache = false; for (var k in feedSeen) { if (Object.prototype.hasOwnProperty.call(feedSeen, k)) { hadCache = true; break; } }
    if (hadCache) { renderFeedMerged(); status.textContent = ""; } else { status.textContent = "Scanning recent activity…"; }
    var provider = logProvider(); // M-F4c: getLogs uses the free endpoints (the site key caps ranges to 10 blocks)
    withTimeout(provider.getBlockNumber(), GBN_TIMEOUT_MS).then(function (latest) {
      var deploy = c.deployBlock || Math.max(0, latest - 45000);
      // FORWARD pass — new events above the cached hi (the full [deploy, latest] on a first run, when feedHi is 0/below deploy)
      var fwFrom = (feedHi > 0 && feedHi >= deploy) ? feedHi + 1 : deploy;
      var evs = [];
      var fwProm = (fwFrom <= latest) ? scanRange(provider, c, addr, fwFrom, latest, evs) : Promise.resolve(latest + 1);
      return fwProm.then(function (fwLow) {
        return attachTimes(provider, evs).then(function () {
          evs.forEach(function (e) { if (e.hash) feedSeen[e.hash] = e; }); // S-FEED-5: union, never replace
          feedHi = latest;
          if (fwFrom === deploy) feedLo = (feedLo === 0) ? fwLow : Math.min(feedLo, fwLow); // first run: this pass IS the backfill
          feedScanSettled = true;
          persistFeed();   // atomic — the forward pass is durable
          feedStatus(status);
          // BACKFILL pass — continue below feedLo down to the deploy block, while time remains (resumable across visits, R2)
          if (feedLo > deploy && (!scanDeadline || Date.now() < scanDeadline)) {
            var evs2 = [];
            return scanRange(provider, c, addr, deploy, feedLo - 1, evs2).then(function (bfLow) {
              return attachTimes(provider, evs2).then(function () {
                evs2.forEach(function (e) { if (e.hash) feedSeen[e.hash] = e; });
                feedLo = Math.min(feedLo, bfLow);
                persistFeed();   // atomic — backfill progress lands on every pass, so a mid-backfill exit resumes here
                feedStatus(status);
              });
            });
          }
        });
      });
    }).catch(function () {
      // getBlockNumber timed out/failed (R3): show the CACHE + the busy face + retry — NEVER a bare forever-loading.
      feedScanSettled = true;
      var merged = renderFeedMerged();
      if (!merged.length) { body.innerHTML = "<tr><td colspan='6' style='text-align:center;color:var(--gold-aged);padding:20px'>" + netMsg() + "</td></tr>"; wireReadRetry(); }
      else { status.textContent = ""; }
      scheduleReadRetry(); // keep trying to grow the ledger; recovers when the RPC returns
    });
  }
  // Merge the accumulated on-chain scan (feedSeen, union-by-hash across the session) with locally-known just-done txs
  // (optimisticFeed), dedup by tx hash (a scanned row supersedes its optimistic twin), newest first. Returns the merged
  // list it rendered. S-FEED-5: feedSeen is never trimmed by a thin re-scan, so the feed can only grow, never shrink.
  function renderFeedMerged() {
    var seen = {}, merged = [], scanned = [];
    for (var k in feedSeen) { if (Object.prototype.hasOwnProperty.call(feedSeen, k)) scanned.push(feedSeen[k]); }
    // S-BUY-RESUME: pendingTxRows are merged LAST so a confirmed (scanned/optimistic) row supersedes its Pending twin.
    scanned.concat(optimisticFeed).concat(pendingTxRows || []).forEach(function (e) {
      if (e.hash) { if (seen[e.hash]) return; seen[e.hash] = 1; }
      merged.push(e);
    });
    merged.sort(function (a, b) { return (b.block || 0) - (a.block || 0) || (b.ts || 0) - (a.ts || 0); });
    renderFeed(merged);
    return merged;
  }
  // S-LIVE-FIX-1 (A2): append a just-completed tx to the feed immediately from the receipt in hand — no rescan wait.
  function pushOptimistic(row) {
    if (!row || !row.hash) return;
    feedResetIfAddr(W.state.address); // S-FEED-5: bind this row to the current wallet's durable store
    row.ts = row.ts || Math.floor(Date.now() / 1000);
    optimisticFeed.unshift(row);
    if ($("tx-body")) renderFeedMerged();
  }

  // ═══ S-BUY-RESUME — durable pending-tx receipts survive disconnect / refresh / app-kill ══════════════════════════
  // The instant the wallet returns a tx (BEFORE .wait()), we persist {hash,type,wallet,ts}. A net drop or refresh
  // mid-confirmation used to lose the hash + toast + feed row forever, even though the tx already landed on-chain. On
  // every connected load we re-check each stored hash against the chain (ONE getTransactionReceipt — cheap, any free
  // RPC, no scan): success → grow-only feed row + a quiet one-time "went through" toast; on-chain revert → an honest
  // toast; still-pending → a Pending row rechecked next cycle; >24h with no receipt → dropped silently. The store holds
  // ONLY {hash,type,wallet,ts} — no amounts, no emails, nothing sensitive.
  var PENDING_TX_KEY = "dymf::pendingtx";
  var PENDING_TX_MAX_AGE = 24 * 3600 * 1000;
  var pendingTxRows = []; // transient Pending rows (rebuilt each resume cycle; NOT the durable optimistic store)
  var resumeInFlight = false, resumeTimer = null;
  var RESUME_META = {
    Purchase: { ic: "liquid", details: "Bought DYC" },
    Activated: { ic: "staked", details: "Vesting activated to staked" },
    Staked: { ic: "staked", details: "Staked to earn" },
    Claimed: { ic: "rewards", details: "Reward claimed" },
    Sent: { ic: "liquid", details: "Sent DYC" }, // S-P2P-1: a P2P send that survived a mid-wait drop resumes cleanly
  };
  function readPendingTx() { try { var v = JSON.parse(localStorage.getItem(PENDING_TX_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function writePendingTx(arr) { try { localStorage.setItem(PENDING_TX_KEY, JSON.stringify(arr || [])); } catch (e) {} }
  function sameWallet(a, b) { return String(a || "").toLowerCase() === String(b || "").toLowerCase(); }
  // persist the MOMENT the wallet returns a tx (before confirmation). {hash,type,wallet,ts} only.
  function persistPending(hash, type, addr) {
    if (!hash || !addr) return;
    var arr = readPendingTx();
    if (arr.some(function (e) { return e.hash === hash; })) return; // dedup
    arr.push({ hash: hash, type: type, wallet: String(addr).toLowerCase(), ts: Date.now() });
    writePendingTx(arr);
  }
  // clear a hash once it RESOLVES in-session (success OR on-chain revert) so resume never double-toasts the happy path.
  // A TIMEOUT/drop is NOT cleared — that is exactly what resume is for.
  function clearPending(hash) { if (!hash) return; writePendingTx(readPendingTx().filter(function (e) { return e.hash !== hash; })); }
  function resumeRow(e, rc) {
    var m = RESUME_META[e.type] || { ic: "liquid", details: e.type };
    return { block: rc ? Number(rc.blockNumber) : 0, type: e.type, ic: m.ic, details: m.details, amt: "—", hash: e.hash, ts: Math.floor((e.ts || Date.now()) / 1000) };
  }
  function pendingRow(e) {
    var m = RESUME_META[e.type] || { ic: "liquid", details: e.type };
    return { block: 9e15, type: e.type, ic: m.ic, details: m.details, amt: "—", status: "Pending", hash: e.hash, ts: Math.floor((e.ts || Date.now()) / 1000) };
  }
  function resumePendingTx() {
    if (resumeInFlight) return;
    var addr = W.state.address;
    if (!addr) return;
    var mine = readPendingTx().filter(function (e) { return sameWallet(e.wallet, addr); });
    if (!mine.length) { if (pendingTxRows.length) { pendingTxRows = []; if ($("tx-body")) renderFeedMerged(); } return; }
    resumeInFlight = true;
    withEthers().then(function () {
      var provider = readProvider(); // single getTransactionReceipt per hash — cheap, any free RPC, no scan
      var keep = readPendingTx().filter(function (e) { return !sameWallet(e.wallet, addr); }); // other wallets untouched
      var pendingNow = [];
      return Promise.all(mine.map(function (e) {
        return provider.getTransactionReceipt(e.hash).then(function (rc) {
          if (rc) {
            if (Number(rc.status) === 1) {
              pushOptimistic(resumeRow(e, rc)); // grow-only, deduped by hash; the next scan supersedes with the amount
              toast(e.type === "Purchase" ? "Your earlier purchase went through ✓" : "Your earlier transaction went through ✓", e.hash);
            } else {
              toast("That transaction didn't go through", e.hash);
            }
            // resolved either way → drop from the store (one-time: the entry is gone, so it never re-toasts)
          } else if (Date.now() - (e.ts || 0) > PENDING_TX_MAX_AGE) {
            // >24h, still no receipt → drop silently (never nag)
          } else {
            keep.push(e); pendingNow.push(pendingRow(e)); // still pending → keep + show a Pending row
          }
        }).catch(function () {
          // receipt read failed → treat as still pending within 24h (recheck next cycle), else let it age out
          if (Date.now() - (e.ts || 0) <= PENDING_TX_MAX_AGE) { keep.push(e); pendingNow.push(pendingRow(e)); }
        });
      })).then(function () {
        writePendingTx(keep);
        pendingTxRows = pendingNow;
        if ($("tx-body")) renderFeedMerged();
        if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = null; }
        if (pendingNow.length) resumeTimer = setTimeout(resumePendingTx, 15000); // recheck loop while any remain pending
      });
    }).catch(function () {}).then(function () { resumeInFlight = false; });
  }

  // S-LIVE-FIX-1 (A2): the ~66-chunk × 5-filter scan from deployBlock over a single free RPC gets throttled on-device;
  // one rejected getLogs used to collapse the whole feed into the network-trouble face. Two changes fix it:
  //   (1) scan NEWEST→oldest, so a mid-scan throttle keeps the most RECENT events (the user's just-done actions);
  //   (2) a failed/throttled chunk yields the partial result and flags feedIncomplete — it never rejects the batch.
  var feedIncomplete = false;
  // S-FEED-4: some archive providers cap eth_getLogs span (Alchemy FREE = 10 blocks on Polygon → every 3000-block chunk
  // 400s; others cap at 2k/10k). Adapt to ANY cap, keyed off the ERROR (never the provider name): on a range-too-wide
  // response, HALVE the working span and retry the SAME window, down to a floor. The span is remembered for the whole scan
  // SESSION (shared across all filters) so it converges ONCE, not per-chunk. A scan deadline + the newest-first order keep
  // the total bounded, so recent history always lands first even when a small span makes deep history slow.
  var feedSpan = 0, scanDeadline = 0;
  var FEED_SPAN_FLOOR = 500, FEED_DEADLINE_MS = 25000;
  function isRangeError(e) {
    var msg = (((e && e.error && e.error.message) || (e && e.shortMessage) || (e && e.message) || "") + "").toLowerCase();
    if (/pruned|not available on|state.{0,20}unavailable|missing trie/.test(msg)) return false; // pruning ≠ range — halving won't help
    if (msg.indexOf("address not served") >= 0) return false;  // RPC-CLEANUP-1: our proxy's -32602 for a stranger's address — not a width
    var info = e && e.info, rs = info && info.responseStatus;
    var status = (e && e.status) || (rs && parseInt(rs, 10)) || 0;
    var code = (e && e.code) || (e && e.error && e.error.code);
    if (status === 400 || status === 413) return true;           // a getLogs 400/413 is a range-too-wide rejection
    if (code === -32602) return true;                            // invalid params — commonly the range on capped providers
    return /block range|range is too|too many blocks|up to \d+ blocks?|logs are limited|log.{0,12}limit|exceed|10000 blocks?|response size|returned more than/.test(msg);
  }
  // Scans [from, latest] newest-first, pushing rows. Resolves to the LOW-WATERMARK it reached (== from on a complete
  //   scan; == the boundary block on a deadline/partial). S-DASH-FEED-1 uses that to persist backfill progress.
  function scan(contract, filter, from, latest, push) {
    var end = latest;
    if (!feedSpan) feedSpan = LOG_CHUNK_();
    function step() {
      if (end < from) return Promise.resolve(from);           // fully scanned down to `from`
      if (scanDeadline && Date.now() > scanDeadline) { feedIncomplete = true; return Promise.resolve(end + 1); } // stopped at end → low = end+1
      var start = Math.max(from, end - feedSpan + 1);
      return contract.queryFilter(filter, start, end).then(function (r) {
        r.forEach(push); end = start - 1; return step();
      }).catch(function (e) {
        if (isRangeError(e)) {
          var triedSpan = end - start + 1;                      // the span that just 400'd
          // Shrink the SESSION-shared span until a chunk STRICTLY SMALLER than the one that failed is
          // reachable (or the floor is hit). The loop (not a single halve) is what makes this robust to
          // CONCURRENT filters: they all 400 on their first chunk and share feedSpan, so by the time a
          // later filter's catch runs feedSpan may already sit at the floor — this filter must still retry
          // its own too-wide window at the smaller span instead of giving up (the S-FEED-4 concurrency bug).
          while (feedSpan > FEED_SPAN_FLOOR && Math.min(feedSpan, end - from + 1) >= triedSpan) {
            feedSpan = Math.max(FEED_SPAN_FLOOR, feedSpan >> 1);
          }
          if (Math.min(feedSpan, end - from + 1) < triedSpan) return step(); // a smaller retry is possible → take it
        }
        feedIncomplete = true; return end + 1;                  // provider caps below our floor, or a non-range failure → partial; low = end+1
      });
    }
    return step();
  }
  // DASH-READS-1 follow-up: a row whose log carried its blockTimestamp is already dated — only the others are looked up
  function attachTimes(provider, evs) {
    var blocks = {}; evs.forEach(function (e) { if (e.ts == null) blocks[e.block] = true; });
    return Promise.all(Object.keys(blocks).map(function (b) {
      return provider.getBlock(Number(b)).then(function (blk) { blocks[b] = blk ? Number(blk.timestamp) : null; }).catch(function () { blocks[b] = null; });
    })).then(function () { evs.forEach(function (e) { if (e.ts == null) e.ts = blocks[e.block]; }); return evs; });
  }
  function feedIcon(k) {
    var src = { vesting: "icon_vesting", staked: "icon_staked", rewards: "icon_rewards" }[k] || "icon_liquid";
    return "<img class='ic' src='assets/brand/mf/" + src + ".png?v=mf1c' alt=''>";
  }
  function renderFeed(evs) {
    var body = $("tx-body");
    if (!evs.length) {
      // S-DASH-FEED-1 (R3) — three HONEST empty states, never a bare forever "still loading":
      //   • a scan is genuinely running        → "Recent activity is still loading…"
      //   • settled but PARTIAL (deadline/RPC) → the busy face + a visible retry (never a forever-spinner)
      //   • settled AND complete               → "No activity yet."
      var msg, retry = false;
      if (!feedScanSettled) msg = "Recent activity is still loading…";
      else if (feedIncomplete) { msg = netMsg(); retry = true; }
      else msg = "No activity yet.";
      body.innerHTML = "<tr><td colspan='6' style='text-align:center;color:var(--gold-aged);padding:20px'>" + msg + "</td></tr>";
      if (retry) wireReadRetry();
      return;
    }
    body.innerHTML = "";
    evs.forEach(function (e) {
      var tr = el("tr");
      tr.innerHTML =
        "<td><div class='type'>" + feedIcon(e.ic) + e.type + "</div></td>" +
        "<td>" + e.details + "</td><td>" + e.amt + "</td>" +
        "<td class='tx-status'" + (e.status === "Pending" ? " style='color:var(--gold-aged)'" : "") + ">" + (e.status || "Success") + "</td>" +
        "<td style='white-space:nowrap'>" + (e.ts ? new Date(e.ts * 1000).toLocaleString("en-US", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—") + "</td>" +
        "<td><a class='txlink' target='_blank' rel='noopener' href='" + txUrl(e.hash) + "'>" + e.hash.slice(0, 8) + "…↗</a></td>";
      body.appendChild(tr);
    });
  }

  // =========================================================================
  //  BUY DYC (M-F2; ICO-SIMPLE-1) — round display, USDT/USDC→DYC calculator,
  //  15/85 split, and a plain "Buy DYC" button: approve (only if needed) →
  //  buy, each step pre-simulated (staticCall) before it is sent. Staking is
  //  offered AFTER the purchase as its own optional step (renderAfterBuy).
  // =========================================================================
  // ── DROP DESK (M-F6): the public coupon file (zero PII: [{wallet, amount, deadline, nonce, sig}]) ──
  function loadCoupons() {
    return fetch("coupons.json?nb=" + Date.now())
      .then(function (r) { return r.json(); })
      .then(function (a) { return Array.isArray(a) ? a : []; })
      .catch(function () { return []; });
  }
  // The Redeem card is visible ONLY when the connected wallet holds a live coupon (unredeemed, unexpired, uncancelled).
  // ═══════════════════════════════════════════════════════════════════════
  //  WINNINGS-4 — the fifth card, and its two-step ceremony
  //  THE ORDER IS THE SAFETY: a coupon is requested first, and `redeem` is only reachable from a coupon the
  //  service actually returned. There is no path that sends a transaction without one.
  // ═══════════════════════════════════════════════════════════════════════
  var winCoupon = null;   // { coupon:{wallet,cumulativeWinningsWei,cumulativeInviteWei,deadline}, signature, cumulativeWinningsWei, cumulativeInviteWei }
  // WINNINGS-INSTANT-1 — the bot's cap (public, /winnings/policy) and this wallet's own view from its last request:
  // { capUsd, unpaidWei, nowWei, aboveCapWei, heldWei, nextAllowanceAt } (strings of wei). Cleared with the wallet.
  var winPolicy = null, winPolicyAsked = false, winView = null;
  function capText(cap) { var n = Number(cap); return Number.isInteger(n) ? String(n) : n.toFixed(2); }
  function askWinPolicy() {
    var base = winSvcBase(); if (!base || winPolicyAsked) return;
    winPolicyAsked = true;
    fetch(base + "/winnings/policy").then(function (r) { return r.json(); })
      .then(function (j) { if (j && Number(j.capUsd) > 0) { winPolicy = { capUsd: Number(j.capUsd) }; renderWinnings(); } })
      .catch(function () { winPolicyAsked = false; });   // no cap line until it reads; asked again on the next paint
  }
  var winBusy = false;

  function winSvcBase() { var u = cfg().winningsServiceUrl; return u ? String(u).replace(/\/+$/, "") : null; }
  function winDormant() { return !cfg().winningsDesk || !winSvcBase(); }

  // AFFILIATE-1 rung 3 — what the wallet may still draw, PER PART: each signed cumulative minus the desk's own
  // monotone ledger for that part (redeemed / invitePaid). The two are never netted against each other.
  function winParts() {
    if (!winCoupon || !data.win) return null;
    var cw = BigInt(winCoupon.cumulativeWinningsWei || "0"), ci = BigInt(winCoupon.cumulativeInviteWei || "0");
    var dw = BigInt(data.win.redeemed), di = BigInt(data.win.invitePaid == null ? 0 : data.win.invitePaid);
    var w = cw > dw ? cw - dw : 0n, i = ci > di ? ci - di : 0n;
    return { w: w, i: i, total: w + i };
  }
  function winWithdrawable() { var p = winParts(); return p ? p.total : null; }
  function winReopensAt() {
    if (!data.win || !data.win.lastRedeem || BigInt(data.win.lastRedeem) === 0n) return 0;
    return Number(data.win.lastRedeem) + Number(data.win.cooldown);
  }
  function winInCooldown() { var at = winReopensAt(); return at > 0 && data.now != null && data.now < at; }
  function whenText(ts) { try { return new Date(ts * 1000).toLocaleString(); } catch (_) { return "—"; } }
  // 0.008 USDT per DYC: usdtOut = dycWei / 1.25e14, rendered at SIX places — fmt() defaults to two, which would
  // print a six-decimal token as "7.20" and quietly drop what the desk actually pays.
  function usdtFor(dycWei) { return fmt(BigInt(dycWei) / 125000000000000n, 6, 6); }  // the desk's own RATE_DIVISOR

  // WIN-SHOW-1 (owner rulings 2026-12-01) — WHAT THIS WALLET HAS WON AT STAKED TABLES, worked out from the chain, shown on
  // the Withdraw card BEFORE any signing. ONE eth_getLogs on the live StakeEscrow through the read proxy, bounded by its
  // start block and the block the combined read answered at; read only with a wallet connected and the card live. The
  // rule is the winnings service's own (approval-bot src/winnings/deriver.js THE CREDIT RULE): for each SETTLED match
  // this wallet won, credit stake − stake/10 when the LOSER's stake was liquid (aWins = WIN_A or FORFEIT_B; the loser's
  // source = aWins ? the joiner's : the opener's); draws, cancels, aborts and wins against a non-liquid stake credit
  // nothing; a rake that is not stake/10 (0 on a draw) refuses the figure, as the service refuses. Then the winnings
  // already withdrawn (WinningsDesk.redeemed, from the combined read) are subtracted, floored at 0. The retired escrow is
  // not read (the proxy does not serve it — accepted). Any failure → no figure (the card as before); a figure is never
  // guessed. After the wallet signs, the service's own figures replace it and rule.
  var WIN_ESCROW_FROM = 93667455;   // the live StakeEscrow's deploy block (config.js stakeEscrow; W3-RAKE-1)
  var ESCROW_EVENTS = ["event MatchOpened(uint256 indexed id, address indexed opener, uint256 stake, address expectedOpponent, uint8 source)",
    "event MatchJoined(uint256 indexed id, address indexed joiner, uint8 source)", "event MatchSettled(uint256 indexed id, uint8 result, address winner, uint256 rake)"];
  var winTables = null;   // { addr, wei } — wei null = the read failed or refused
  function escrowCfg() {
    var e = (window.DY_CONFIG && window.DY_CONFIG.stakeEscrow) || {};
    var o = null; try { o = window.localStorage.getItem("dyhall::stakeEscrowAddress"); } catch (x) {}
    return { address: o || e.address || null, from: e.deployBlock || WIN_ESCROW_FROM };
  }
  function winTablesWei(logs, me) {
    var iface = new ethersRef.Interface(ESCROW_EVENTS), ZERO = "0x0000000000000000000000000000000000000000";
    var op = {}, jn = {}, st = {};
    for (var k = 0; k < logs.length; k++) {
      var ev = null; try { ev = iface.parseLog(logs[k]); } catch (x) {}
      if (!ev) continue;
      var id = ev.args.id.toString();
      if (ev.name === "MatchOpened") op[id] = { who: String(ev.args.opener).toLowerCase(), stake: ev.args.stake, src: Number(ev.args.source) };
      else if (ev.name === "MatchJoined") jn[id] = { who: String(ev.args.joiner).toLowerCase(), src: Number(ev.args.source) };
      else st[id] = { result: Number(ev.args.result), winner: String(ev.args.winner).toLowerCase(), rake: ev.args.rake };
    }
    var won = 0n;
    for (var sid in st) {
      if (!Object.prototype.hasOwnProperty.call(st, sid)) continue;
      var s = st[sid], o = op[sid], j = jn[sid];
      if (!o || !j) return null;                                   // a settled match without its open or join: refuse
      var isDraw = s.winner === ZERO.toLowerCase();
      if (s.rake !== (isDraw ? 0n : o.stake / 10n)) return null;   // the service's rake check: refuse, never guess
      if (isDraw || s.winner !== me) continue;
      var aWins = s.result === 0 || s.result === 4;
      if ((aWins ? j.src : o.src) !== 0) continue;                 // won against a non-liquid stake: not counted
      won += o.stake - o.stake / 10n;
    }
    return won;
  }
  function loadWinTables() {
    var addr = W.state.address, me = String(addr || "").toLowerCase(), e = escrowCfg();
    winTables = null;
    if (!isConnected() || winDormant() || !e.address || !data || data.blockNum == null) return Promise.resolve();
    return W.readProvider().getLogs({ address: e.address, fromBlock: e.from, toBlock: data.blockNum,
        topics: [["MatchOpened", "MatchJoined", "MatchSettled"].map(function (n) { return new ethersRef.Interface(ESCROW_EVENTS).getEvent(n).topicHash; })] })
      .then(function (logs) { winTables = { addr: me, wei: winTablesWei(logs, me) }; },
            function () { winTables = { addr: me, wei: null }; });
  }
  // the figure for the card: won − already withdrawn, or null (nothing to show)
  function winTablesFigure() {
    var me = String(W.state.address || "").toLowerCase();
    if (!winTables || winTables.addr !== me || winTables.wei == null || !data.win || data.winErr) return null;
    var red = BigInt(data.win.redeemed || 0), v = winTables.wei > red ? winTables.wei - red : 0n;
    return v > 0n ? v : null;
  }
  // BUY-NOTE-1 part 2 — the one line in place of a figure: "unread" when the tables read failed or was refused (never a guess
  // that all was withdrawn); "all out" only when the figure WAS read, the desk shows an earlier withdrawal, and nothing is left.
  // Anything else (still reading, never won and never withdrawn, the desk unread): no line.
  function winNoneLine() {
    var me = String(W.state.address || "").toLowerCase();
    if (!winTables || winTables.addr !== me || !data.win || data.winErr) return null;
    if (winTables.wei == null) return W_TABLES_UNREAD;
    var red = BigInt(data.win.redeemed || 0);
    return red > 0n && winTables.wei <= red ? W_ALL_OUT : null;
  }

  function renderWinnings() {
    renderInvites();                              // the invites card rides every repaint of its sibling
    renderTorana();                               // TORANA-AUTO-1: and so does the Torana panel
    var host = $("winnings-body"); if (!host) return;
    var c = cfg();

    // DORMANT — the shipped state. No contract is read, no coupon asked for, nothing signed.
    if (winDormant()) {
      host.innerHTML = "<p class='win-lead'>" + esc(V_LEAD) + "</p>"
        + "<p class='win-dormant'>" + esc(W_DORMANT) + "</p>"
        + "<p class='win-note'>" + esc(W_LEAD) + "</p>"
        + "<div class='win-facts'><span class='win-fact'>" + esc(W_RATE) + "</span>"
        + "<span class='win-fact'>" + esc(W_FLOOR) + "</span>"
        + "<span class='win-fact'>" + esc(W_CADENCE) + "</span></div>"
        + "<p class='win-note'>" + esc(W_FACILITY) + "</p>";
      return;
    }
    askWinPolicy();
    if (!isConnected()) {
      host.innerHTML = "<p class='win-lead'>" + esc(V_LEAD) + "</p><div class='notlive'>Connect your wallet to see what you can withdraw.</div>";
      return;
    }

    // EVERY NUMBER SHOWN WAS READ. A failed read renders "—" (the busy-sentinel law), never a zero that looks real.
    var unknown = !!data.winErr || !data.win;
    var parts = unknown ? null : winParts();
    var dec = data.dycDec || 18;
    var amtTxt = parts ? fmt(parts.total, dec) : "—";
    var usdTxt = parts ? usdtFor(parts.total) : "—";
    var wTxt = parts ? fmt(parts.w, dec) + " DYC" : "—";
    var iTxt = parts ? fmt(parts.i, dec) + " DYC" : "—";

    var won = (!parts && !unknown) ? winTablesFigure() : null;   // WIN-SHOW-1: before signing only; the service's figures rule after
    var noneLine = (!parts && !unknown && won == null) ? winNoneLine() : null;   // BUY-NOTE-1 part 2
    var h = "<p class='win-lead'>" + esc(V_LEAD) + "</p>"
      + (won != null
        ? "<div class='win-won' id='win-won'><div class='win-won-k'>" + esc(W_WON) + "</div>"
          + "<div class='win-amt'>" + fmt(won, dec) + "<span class='u'>DYC</span></div>"
          + "<p class='win-note win-won-note'>" + esc(W_WON_NOTE) + "</p></div>"
        : "<div class='win-amt'>" + amtTxt + "<span class='u'>DYC</span></div>"
          + "<div class='win-usdt'>" + (usdTxt === "—" ? "—" : "&#8776; " + usdTxt + " USDT") + "</div>"
          + (noneLine ? "<p class='win-note' id='win-none'>" + esc(noneLine) + "</p>" : ""))
      + "<div class='win-parts'>"
      + "<div class='win-part'><span class='win-part-k'>Winnings</span><span class='win-part-v' id='win-part-w'>" + wTxt + "</span></div>"
      + "<div class='win-part'><span class='win-part-k'>Invite rewards</span><span class='win-part-v' id='win-part-i'>" + iTxt + "</span></div>"
      + "</div>"
      + "<div class='win-facts'>"
      + "<span class='win-fact'>" + esc(W_RATE) + "</span>"
      + "<span class='win-fact'>" + esc(W_FLOOR) + "</span>"
      + "<span class='win-fact'>" + esc(W_CADENCE) + "</span>"
      + (winPolicy ? "<span class='win-fact' id='win-cap'>" + esc(W_CAP(capText(winPolicy.capUsd))) + "</span>" : "")
      + "</div>";
    // WINNINGS-INSTANT-1 — over the cap (the rest carries to the next withdrawal) and held for review, from the bot's answer
    if (winView) {
      var vcap = capText(winView.capUsd != null ? winView.capUsd : (winPolicy && winPolicy.capUsd));
      if (BigInt(winView.aboveCapWei || "0") > 0n) h += "<p class='win-note' id='win-over'>" + esc(W_OVER(fmt(BigInt(winView.unpaidWei), dec), vcap)) + "</p>";
      if (BigInt(winView.heldWei || "0") > 0n) h += "<p class='win-note' id='win-held'>" + esc(W_HELD(fmt(BigInt(winView.heldWei), dec))) + "</p>";
    }

    if (unknown) {
      h += "<p class='win-note'>The desk is busy or unreachable — your winnings are safe. Try again in a moment.</p>";
    } else if (data.win.paused) {
      h += "<p class='win-note'>" + esc(SVC_PLAIN.ISSUANCE_PAUSED) + "</p>";
    } else if (winInCooldown()) {
      h += "<p class='win-note win-wait'>" + esc(W_REOPENS(whenText(winReopensAt()))) + "</p>";
    }

    // WIN-SHOW-1 (owner ruling 2026-12-01 22:38) — ONE button. Pressing it asks the wallet for the free signature (a FRESH
    // approval from the service — or reuses the one this visit holds, WIN-SHOW-1b), shows what the service approved, asks
    // for ONE confirm, then sends the withdrawal. Shut while a press runs, the too-soon countdown runs, the desk is paused,
    // or the 24-hour wait is on.
    h += "<div class='win-steps'>"
      + "<button class='rite-btn' id='win-redeem'" + (winBusy || winWaiting() || (data.win && data.win.paused) || winInCooldown() ? " disabled" : "") + ">"
      + (winWaiting() ? esc(W_WAIT_BTN(winWaitLeft())) : "Withdraw as USDT") + "</button>"
      + "</div>"
      + "<p class='win-note'>" + esc(W_LEAD) + " " + esc(W_TREASURY) + "</p>"
      + "<p class='win-note'>" + esc(V_INVITE_NOTE) + "</p>"
      + "<p class='win-note'>" + esc(W_FACILITY) + " " + esc(W_FRESH) + "</p>";

    host.innerHTML = h;
    // THE ONE BUTTON: every press starts clean — it reuses the approval this visit holds (WIN-SHOW-1b: same wallet and network,
    // under 10 minutes, no withdrawal sent with it) or asks for a fresh one — before any transaction can be asked for.
    if ($("win-redeem")) $("win-redeem").onclick = freshThen(actWithdraw);
  }

  // STEP 1 — prove the wallet, then ask the service for a signed cumulative. Nothing but the signed challenge
  // leaves the page; the service decides the address by RECOVERING it, so nothing this page claims is trusted.
  // WIN-SHOW-1 — THE ONE BUTTON'S PRESS. The checks that need no wallet come first (paused, the 24-hour wait, POL for the
  // fee); then the approval — the one this visit holds (WIN-SHOW-1b: same wallet and network, under 10 minutes, no
  // withdrawal sent with it), else the free signature for a fresh one; then the service's signed amounts on the card and
  // ONE confirm; then the withdrawal. Whatever stops it — a refusal, nothing or too little approved, a declined signature
  // or transaction, an unreachable service, Cancel — the card returns to its resting state (the button live).
  function winRest() { winCoupon = null; winBusy = false; renderWinnings(); }   // the service's held/cap view (a refusal carries it) stays on the card; a new press clears it
  var winHeld = null;                 // { key, coupon, view, at } — the last approval the service gave, this page visit only
  var winWaitUntil = 0, winWaitTimer = null;
  function winHeldValid() {
    if (winHeld && (winHeld.key !== walletKey() || Date.now() - winHeld.at >= winHoldMs())) winHeld = null;   // another wallet or network, or too old
    return winHeld;
  }
  function winWaiting() { return winWaitUntil > Date.now(); }
  function winWaitLeft() { var s = Math.max(0, Math.ceil((winWaitUntil - Date.now()) / 1000) - 1); return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60); }
  function winWaitTick() {
    var b = $("win-redeem"), m = $("ov-fail-msg");
    if (!winWaiting()) { clearInterval(winWaitTimer); winWaitTimer = null; winWaitUntil = 0; renderWinnings(); return; }   // live again by itself
    if (b) b.textContent = W_WAIT_BTN(winWaitLeft());
    if (m && $("ov-fail").classList.contains("show") && m.textContent.indexOf("One moment.") === 0) m.textContent = W_WAIT(winWaitLeft());
  }
  function winStartWait() {
    winWaitUntil = Date.now() + winWaitMs();
    if (winWaitTimer) clearInterval(winWaitTimer);
    winWaitTimer = setInterval(winWaitTick, 250);
  }
  function actWithdraw() {
    if (winBusy || !winSvcBase() || winWaiting()) return;
    if (data.win && data.win.paused) { winFail(SVC_PLAIN.ISSUANCE_PAUSED); return; }
    if (winInCooldown()) { winFail(W_REOPENS(whenText(winReopensAt()))); return; }
    var pg = polGuard(); if (pg) { winFail(pg); return; }   // the withdrawal will need POL for its fee: say so before signing
    // WIN-SHOW-1b: reuse the approval this visit already holds (same wallet and network, under 10 minutes, no withdrawal
    // sent with it) — no signature, no request to the service, straight to the same confirm. Otherwise ask afresh.
    var held = winHeldValid();
    if (held) { winCoupon = held.coupon; winView = held.view; winBusy = true; renderWinnings(); actWinningsRedeem(); return; }
    winCoupon = null; winView = null;
    actWinningsCoupon().then(function (got) { if (got) actWinningsRedeem(); });
  }

  // the free signature → the service's approval. Resolves true with winCoupon set, or false having said why (and rested).
  function actWinningsCoupon() {
    var base = winSvcBase(); if (!base) return Promise.resolve(false);
    winBusy = true; renderWinnings();
    var gotIt = false;
    var done = function () { if (gotIt) renderWinnings(); else winRest(); return gotIt; };   // approved: the amounts show, the button stays shut until the press ends
    return fetch(base + "/winnings/challenge", { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (ch) {
        if (!ch || !ch.nonce || !ch.message) throw new Error("no challenge");
        // the Hall's idiom (mp/matchclient.js): sign as the CONNECTED wallet; the service RECOVERS the address,
        // so the identity is never one this page claims.
        return withEthers()
          .then(function () { return new ethersRef.BrowserProvider(window.ethereum).getSigner(); })
          .then(function (sg) { return sg.signMessage(ch.message); })
          .then(function (sig) {
          return withinLimit(fetch(base + "/winnings/coupon", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ nonce: ch.nonce, signature: sig }),   // NO wallet field: the service recovers it
          }).then(function (r) { return r.json(); }));
        });
      })
      .then(function (res) {
        if (res && res.__timeout) { winFail(SVC_PLAIN.WARMING); return done(); }   // BOT-COLDSCAN-1: past the limit
        winView = res && res.winnings ? res.winnings : null;   // WINNINGS-INSTANT-1: the cap/held view rides refusals too
        if (!res || res.refused) {
          // the SITE's ruled sentence wins for a known reason (rung 3 owns this copy); the service's own words
          // stand in only for a reason this page has never heard of
          if (res && res.refused === "RATE_LIMITED") { winStartWait(); winFail(W_WAIT(winWaitLeft())); return done(); }   // WIN-SHOW-1b
          winFail(SVC_PLAIN[res && res.refused] || (res && res.sentence) || "Withdrawals are unavailable right now.");
          return done();
        }
        winCoupon = { coupon: res.coupon, signature: res.signature,
                      cumulativeWinningsWei: res.cumulativeWinningsWei, cumulativeInviteWei: res.cumulativeInviteWei || "0" };
        gotIt = true;
        winHeld = { key: walletKey(), coupon: winCoupon, view: winView, at: Date.now() };   // WIN-SHOW-1b: kept for the next press
        return done();
      })
      .catch(function (e) {
        if (e && (e.code === 4001 || e.code === "ACTION_REJECTED")) winFail(W_DECLINED_SIG);
        else winFail(SVC_PLAIN.DERIVER_SHORT_READ);
        return done();
      });
  }

  // STEP 2 — approve the DYC (only if needed, and ONLY for the winnings part), then redeem both parts in one call.
  // The dashboard's OWN multi-step ceremony (actTopUp's shape): pre-simulate every leg, narrate each wallet prompt in
  // plain words, decode failures in the WINNINGS context so the desk answers in its own words. Never reached without
  // a coupon the service actually returned.
  function actWinningsRedeem() {
    if (!winCoupon) return;                       // only ever reached with this press's approval: fetched now, or the held one reused (WIN-SHOW-1b)
    var c = cfg(), parts = winParts();
    if (!parts || parts.total === 0n) { winFail(SVC_PLAIN.NOTHING_TO_WITHDRAW); winRest(); return; }
    if (data.win && parts.total < BigInt(data.win.min)) { winFail(ERR_WINNINGS.BelowMinimum); winRest(); return; }
    if (winInCooldown()) { winFail(W_REOPENS(whenText(winReopensAt()))); winRest(); return; }
    var pg = polGuard(); if (pg) { winFail(pg); winRest(); return; }   // MP-FIX-3A: a gas-short wallet hears about POL, not DYC

    var dec = data.dycDec || 18;
    var wTxt = fmt(parts.w, dec), iTxt = fmt(parts.i, dec), dycTxt = fmt(parts.total, dec), usdTxt = usdtFor(parts.total);
    var sentence = parts.i === 0n ? W_CONFIRM("<b>" + wTxt + "</b>", "<b>" + usdTxt + "</b>")
      : parts.w === 0n ? V_CONFIRM_INVITE("<b>" + iTxt + "</b>", "<b>" + usdTxt + "</b>")
      : V_CONFIRM_BOTH("<b>" + wTxt + "</b>", "<b>" + iTxt + "</b>", "<b>" + usdTxt + "</b>");
    confirmStep("Withdraw", sentence, "").then(function (go) {   // WIN-SHOW-1 wording round: no raw line on this confirm
      if (!go) { winRest(); return; }             // Cancel: nothing was asked of the wallet; the card rests
      var redeemTx = null, sentAny = false;       // did any transaction of this press reach the chain?
      withEthers().then(function () {
        var provider = new ethersRef.BrowserProvider(window.ethereum);
        return provider.getSigner().then(function (signer) {
          var dyc = new ethersRef.Contract(c.dycoin, DYCOIN_ABI, signer);
          var wd = new ethersRef.Contract(c.winningsDesk, WIN_ABI, signer);
          var me = W.state.address;
          // THE INVITE PART MOVES NO DYC: with no winnings part there is nothing to approve, so the allowance is not
          // even read and no approval prompt can appear.
          var allowP = parts.w > 0n ? dyc.allowance(me, c.winningsDesk) : Promise.resolve(null);
          return allowP.then(function (allow) {
            var needApprove = parts.w > 0n && allow < parts.w, nSteps = (needApprove ? 1 : 0) + 1, step = 0;
            return feeOverrides(provider).then(function (fo) {
              var chain = Promise.resolve();
              if (needApprove) {
                chain = chain.then(function () {
                  step++; pending(true, "Step " + step + " of " + nSteps + " — Approve DYC");
                  $("ov-pending-msg").textContent = "Your wallet will ask to approve " + wTxt + " DYC so the desk can take it. Nothing is withdrawn yet.";
                  return dyc.approve.staticCall(c.winningsDesk, parts.w).then(function () {
                    return dyc.approve(c.winningsDesk, parts.w, gasOv(fo, GAS.approve)).then(function (tx) { sentAny = true; return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS); });
                  });
                });
              }
              chain = chain.then(function () {
                step++; pending(true, "Step " + step + " of " + nSteps + " — Withdraw");
                $("ov-pending-msg").textContent = "Your wallet will ask to withdraw " + dycTxt + " DYC for " + usdTxt + " USDT.";
                var args = [parts.w, parts.i, winCoupon.coupon.cumulativeWinningsWei, winCoupon.coupon.cumulativeInviteWei,
                            winCoupon.coupon.deadline, winCoupon.signature];
                return wd.redeem.staticCall.apply(wd.redeem, args).then(function () {
                  return wd.redeem.apply(wd, args.concat([gasOv(fo, GAS.winRedeem)])).then(function (tx) {
                    sentAny = true;
                    winHeld = null;                       // WIN-SHOW-1b: a withdrawal went out with this approval — never reused
                    persistPending(tx.hash, "Cashed Out", W.state.address);
                    return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS).then(function (rc) {
                      redeemTx = tx.hash;
                      pushOptimistic({ block: rc ? Number(rc.blockNumber) : 0, type: "Cashed Out", ic: "rewards",
                        details: "Withdrawn as USDT", amt: dycTxt + " DYC → " + usdTxt + " USDT", hash: tx.hash });
                      clearPending(tx.hash);
                      return rc;
                    });
                  });
                });
              });
              return chain.then(function () {
                pending(false);
                winCoupon = null;                 // the approval is spent; the next press asks for a fresh one
                winView = null;                   // WINNINGS-INSTANT-1: its cap/held view is spent with it
                winBusy = false;                  // WIN-SHOW-1: the press is over
                refresh();
                toast("Withdrawn — " + usdTxt + " USDT is in your wallet.", redeemTx);
              });
            });
          });
        });
      }).catch(function (e) {
        pending(false);
        winRest();                                // the card rests; the held approval stays for the next press unless a withdrawal went out with it (WIN-SHOW-1b)
        if (e === "stop") return;
        var declined = e && (e.code === 4001 || e.code === "ACTION_REJECTED");
        // "Nothing was sent" only when no transaction of this press reached the chain; a sent one keeps today's title
        if (!sentAny) winFail(declined ? W_DECLINED_TX : decodeErr(e, "winnings"));
        else failBox(decodeErr(e, "winnings"));   // the desk's own sentences, never the DropDesk's
      });
    });
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  AFFILIATE-1 rung 3 — THE TORANA INVITES CARD
  //  Holders only, and only when the invite service is configured: otherwise the panel stays hidden and nothing is
  //  read or asked. "Get my invite code" signs an InviteCodeRequest (js/invite.js — the bot's own struct) and posts it;
  //  the bot recovers the wallet and answers with the code (one per wallet, permanent). The list of invited purchases
  //  is whatever the service returns beside the code; buyers arrive and are shown SHORTENED, never in full.
  // ═══════════════════════════════════════════════════════════════════════
  var invCode = null;      // the code, once the service answered
  var invWarming = false;  // BOT-COLDSCAN-1: the bot sent the code but is still counting who used it
  var invItems = null;     // [{ buyer, ts, unlockAt, status: pending|unlocked|held, rewardWei }] or null = not provided
  var invBusy = false;
  // INVITES-2 — which copy the card speaks: the ACTIVE scheme from the bot's daily digest (the latest entry), read once,
  // only when the card is shown. Anything but an exact "v2" — unreadable, missing, malformed — is v1.
  var invScheme = "v1", invSchemeAsked = false, invWeek = null, invLevels = null, invRelease = null;
  function invLoadScheme() {
    if (invSchemeAsked) return;
    invSchemeAsked = true;
    try {
      fetch("invites-digest.json", { cache: "no-store" }).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (arr) {
        var last = Array.isArray(arr) && arr.length ? arr[arr.length - 1] : null;
        var next = last && last.scheme === "v2" ? "v2" : "v1";
        if (next !== invScheme) { invScheme = next; renderInvites(); }
      }).catch(function () {});
    } catch (e) {}
  }
  function invV2() { return invScheme === "v2"; }

  function invSvcBase() { var u = cfg().inviteServiceUrl; return u ? String(u).replace(/\/+$/, "") : null; }
  function invVisible() {
    if (!(invSvcBase() && window.DYInvite && isConnected() && data)) return false;
    if (invV2()) return true;                     // INVITES-2 A1 — open codes: under v2 any connected wallet gets a code
    return data.torana != null && BigInt(data.torana) > 0n;
  }
  // an item's state, in plain words — THE BOT'S STATUS, AS-IS (rung 3b). The bot lays the desk's own invitePaid over
  // the unlocked rewards oldest first and says "paid" per reward; this page used to redo that split itself and, given
  // the bot's list, put "Paid" on the wrong purchase. One source now: the bot. A partly paid reward is "unlocked".
  function invStatus(x) {
    if (x.status === "paid") return I_PAID;
    if (x.status === "held") return I_HELD;
    if (x.status === "pending") return I_UNLOCKS_ON(dateFmt(Number(x.unlockAt)));
    if (x.status === "accrued") return J_WAITING;   // INVITES-2 A2 — earned, waiting for the wallet's own Torana
    return (!winDormant() && !!data.win) ? I_READY : I_WAITING_DESK;
  }
  function invShort(a) { var s = String(a || ""); return /^0x[0-9a-fA-F]{40}$/.test(s) ? shortAddr(s) : s; }

  // ── TORANA-AUTO-1 · the Torana panel ────────────────────────────────────────────────────────────────────────────
  // Shown only when it has something to say: eligible (S1 "on its way" right after a buy here, else S3 + the S4 self-claim,
  // or S5 when the wallet would refuse the NFT), claimed through the ICO claim (S6), or an ICO buyer still under USD 100
  // (S2). A wallet that already holds a Torana another way, has bought nothing, or whose read failed sees no panel.
  function toranaBoughtKey(me) { return "dyt::boughtAt::" + String(me || "").toLowerCase(); }
  function toranaRecent(me) {
    try { var t = Number(localStorage.getItem(toranaBoughtKey(me))); return t > 0 && Date.now() - t < TORANA_RECENT_MS; } catch (_) { return false; }
  }
  function usdCeil2(e18) { var cents = (BigInt(e18) + 9999999999999999n) / 10000000000000000n; return (Number(cents) / 100).toFixed(2); }
  function renderTorana() {
    var panel = $("torana-panel"), host = $("torana-body");
    if (!panel || !host) return;
    var c = cfg(), st = data && data.toranaSt, me = W.state && W.state.address;
    var h = "";
    if ((c.toranaClaim || phase2On()) && isConnected() && st) {
      if (st.s === 0 && !data.toranaOff) {
        if (data.toranaCant) h = "<p class='win-note' id='torana-cant'>" + esc(T_CANT) + "</p>";
        else if (toranaRecent(me)) h = "<p class='win-note' id='torana-onway'>" + esc(T_ON_WAY) + "</p>";
        else h = "<p class='win-note' id='torana-notyet'>" + esc(T_NOT_YET) + "</p>"
          + "<div class='win-steps'><button class='rite-btn' id='torana-claim'>" + esc(T_CLAIM) + "</button></div>";
      } else if (st.s === 2) h = "<p class='win-note' id='torana-arrived'>" + esc(T_ARRIVED) + "</p>";
      else if (st.s === 1 && st.spent > 0n) h = "<p class='win-note' id='torana-more'>" + esc(T_MORE(usdCeil2(st.short))) + "</p>";
    }
    if (!h) { panel.style.display = "none"; host.innerHTML = ""; return; }
    panel.style.display = "";
    host.innerHTML = h;
    if ($("torana-claim")) $("torana-claim").onclick = freshThen(actClaimTorana);
  }
  function actClaimTorana() {
    var c = cfg(), me = W.state.address;
    runAction({
      contractAddr: phase2On() ? FILE.lockers.claim : c.toranaClaim, abi: phase2On() ? TORANA2_ABI : TORANA_ABI, gas: GAS.toranaClaim,
      simFn: function (k) { return k.claimFor.staticCall(me); },
      sendFn: function (k, o) { return k.claimFor(me, o); },
      title: T_CLAIM,
      body: "Claim the Torana your ICO purchase earned. It is free - you pay only the network fee.",
      successMsg: T_ARRIVED,
    });
  }

  function renderInvites() {
    var panel = $("invites-panel"), host = $("invites-body");
    if (!panel || !host) return;
    // the scheme decides who sees the card (v2: open codes), so it is asked first — only with the service configured
    // and a wallet connected (a dormant page asks nothing)
    if (invSvcBase() && isConnected()) invLoadScheme();
    if (!invVisible()) { panel.style.display = "none"; host.innerHTML = ""; return; }
    panel.style.display = "";
    var h = invV2()
      ? "<p class='win-lead'>" + esc(J_LEAD) + "</p>"
        + "<p class='win-note' id='inv-steps'>" + esc(J_STEPS) + "</p>"
        + "<div class='win-facts'><span class='win-fact'>" + esc(I_PAID_AS) + "</span>"
        + "<span class='win-fact'>" + esc(I_UNLOCK) + "</span></div>"
        + "<p class='win-note'>" + esc(I_FIRST) + " " + esc(I_FREE) + "</p>"
        + "<p class='win-note' id='inv-bonus'>" + esc(J_BONUS) + " " + esc(J_BONUS_UNLOCK) + "</p>"
        + (cfg().cardStore ? "<p class='win-note' id='inv-cards'>" + esc(J_CARDS) + " " + esc(J_CARDS_DYC) + "</p>" : "")
      : "<p class='win-lead'>" + esc(I_LEAD) + "</p>"
      + "<div class='win-facts'><span class='win-fact'>" + esc(I_PAID_AS) + "</span>"
      + "<span class='win-fact'>" + esc(I_UNLOCK) + "</span></div>"
      + "<p class='win-note'>" + esc(I_FIRST) + " " + esc(I_FREE) + "</p>";
    if (!invCode) {
      h += "<div class='win-steps'><button class='rite-btn' id='inv-get'" + (invBusy ? " disabled" : "") + ">Get my invite code</button></div>";
    } else {
      var link = window.DYInvite.inviteLink(invCode);
      h += "<div class='inv-code'><span class='inv-code-k'>Your invite code</span><span class='inv-code-v' id='inv-code'>" + esc(invCode) + "</span></div>"
        + "<div class='inv-link'><input class='inv-link-in' id='inv-link' readonly value='" + esc(link) + "' />"
        + "<button class='rite-btn' id='inv-copy'>Copy link</button></div>";
      if (invV2()) h += invAccruedHtml() + invWeekHtml();
      h += invListHtml();
      if (!invV2()) h += "<p class='win-note'>" + esc(I_REVIEW) + "</p>";   // v2 has no review brake
    }
    // MY-INVITES-1 — the affiliate's own page: levels, money, invitees and history (a separate page, not in the nav)
    h += "<p class='win-note inv-mine'><a id='inv-mine' href='my-invites.html'>" + esc(I_MINE) + "</a></p>";
    host.innerHTML = h;
    if ($("inv-get")) $("inv-get").onclick = actInviteCode;
    if ($("inv-copy")) $("inv-copy").onclick = function () {
      var v = $("inv-link").value;
      var ok = function () { toast(I_COPIED); };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(ok, function () { $("inv-link").select(); });
        else { $("inv-link").select(); document.execCommand && document.execCommand("copy"); ok(); }
      } catch (e) { $("inv-link").select(); }
    };
  }

  // INVITES-2 — this week's progress toward the weekly bonus (the bot's count of your own friends' first bundles)
  function invWeekHtml() {
    if (!invWeek || !(Number(invWeek.count) >= 0)) return "";
    var n = Number(invWeek.count), next = null;
    for (var i = 0; i < J_TIERS.length; i++) { if (n < J_TIERS[i].n) { next = J_TIERS[i]; break; } }
    return "<p class='win-note inv-week' id='inv-week'>" + esc(next ? J_WEEK(n, next.n, next.usd) : J_WEEK_TOP(n)) + "</p>";
  }
  // INVITES-2 A8 — earned but not yet released: the owner's sentence, with the accrued amount in USDT
  function invAccruedHtml() {
    if (!invRelease || invRelease.released) return "";
    var w = 0n; try { w = BigInt(invRelease.accruedWei || "0"); } catch (e) { w = 0n; }
    if (w <= 0n) return "";
    return "<p class='win-note inv-accrued' id='inv-accrued'>" + esc(J_ACCRUED(fmt(w / 125000000000000n, 6, 2))) + "</p>";
  }
  // INVITES-2 — a row's first cell: your own friend (shortened), a deeper step (never a buyer), or a weekly bonus
  function invWho(x) {
    if (x.kind === "bonus") return J_BONUS_ROW(dateFmt(Number(x.week)));
    if (x.level != null && Number(x.level) > 1) return J_STEP_N(Number(x.level));
    return invShort(x.buyer);
  }
  // INVITES-2 — earnings per step: all six levels (A8: the count at each, from the bot), and the weekly bonuses
  function invLevelsHtml(dec) {
    var by = {}, n = {}, order = invLevels ? ["1", "2", "3", "4", "5", "6"] : [];
    order.forEach(function (k) { by[k] = 0n; n[k] = Number(invLevels[k] || 0); });
    invItems.forEach(function (x) {
      var k = x.kind === "bonus" ? "bonus" : String(x.level || 1);
      if (by[k] == null) { by[k] = 0n; order.push(k); }
      by[k] += BigInt(x.rewardWei);
      if (!invLevels && k !== "bonus") n[k] = (n[k] || 0) + 1;
    });
    order.sort(function (a, b) { return (a === "bonus" ? 99 : Number(a)) - (b === "bonus" ? 99 : Number(b)); });
    return "<div class='inv-levels' id='inv-levels'>" + order.map(function (k) {
      var label = k === "bonus" ? "Weekly bonus" : k === "1" ? J_STEP_1 : J_STEP_N(Number(k));
      var count = k === "bonus" ? "" : "<span class='inv-level-n'>" + (n[k] || 0) + "</span> ";
      return "<div class='win-part' data-level='" + esc(k) + "'><span class='win-part-k'>" + esc(label) + "</span><span class='win-part-v'>" + count + fmt(by[k], dec) + " DYC</span></div>";
    }).join("") + "</div>"
      + (order.some(function (k) { return k !== "1" && k !== "bonus"; }) ? "<p class='win-note'>" + esc(J_STEP_NOTE) + "</p>" : "");
  }

  function invListHtml() {
    if (invItems == null) return "<p class='win-note' id='inv-list-note'>" + esc(invWarming ? I_WARMING : I_UNSHOWN) + "</p>";
    if (!invItems.length) return "<p class='win-note' id='inv-list-note'>" + esc(I_NONE) + "</p>";
    var dec = data.dycDec || 18;
    var tot = { all: 0n, ready: 0n, pending: 0n, held: 0n, paid: 0n };
    var rows = invItems.slice().sort(function (a, b) { return Number(b.ts) - Number(a.ts); }).map(function (x) {
      var st = invStatus(x), r = BigInt(x.rewardWei), pw = BigInt(x.paidWei || "0");
      if (pw > r) pw = r;
      tot.all += r;
      // the totals follow the desk's own figure (paidWei): a partly paid reward splits between Paid and Ready
      if (x.status === "held") tot.held += r;
      else if (x.status === "pending") tot.pending += r;
      else { tot.paid += pw; tot.ready += r - pw; }
      return "<tr class='inv-row'><td class='inv-buyer'>" + esc(invV2() ? invWho(x) : invShort(x.buyer)) + "</td>"
        + "<td class='inv-date'>" + esc(dateFmt(Number(x.ts))) + "</td>"
        + "<td class='inv-amt'>" + fmt(r, dec) + " DYC</td>"
        + "<td class='inv-status'>" + esc(st) + "</td></tr>";
    });
    var usd = function (w) { return "&#8776; USD " + fmt(w / 125000000000000n, 6, 2); };
    return (invV2() ? invLevelsHtml(dec) : "") + "<table class='inv-table'><tbody>" + rows.join("") + "</tbody></table>"
      + "<div class='inv-totals' id='inv-totals'>"
      + "<div class='win-part'><span class='win-part-k'>Earned</span><span class='win-part-v'>" + fmt(tot.all, dec) + " DYC " + usd(tot.all) + "</span></div>"
      + "<div class='win-part'><span class='win-part-k'>Ready</span><span class='win-part-v'>" + fmt(tot.ready, dec) + " DYC " + usd(tot.ready) + "</span></div>"
      + "<div class='win-part'><span class='win-part-k'>Unlocking</span><span class='win-part-v'>" + fmt(tot.pending, dec) + " DYC " + usd(tot.pending) + "</span></div>"
      + "<div class='win-part'><span class='win-part-k'>Held</span><span class='win-part-v'>" + fmt(tot.held, dec) + " DYC " + usd(tot.held) + "</span></div>"
      + "<div class='win-part'><span class='win-part-k'>Paid</span><span class='win-part-v'>" + fmt(tot.paid, dec) + " DYC " + usd(tot.paid) + "</span></div>"
      + "</div>";
  }

  // GET MY INVITE CODE — sign the bot's InviteCodeRequest as the CONNECTED wallet, post it, show what comes back.
  // The wallet field is part of the SIGNED message; the bot recovers the signer and refuses any mismatch.
  function actInviteCode() {
    var base = invSvcBase(); if (!base || invBusy) return;
    invBusy = true; renderInvites();
    var done = function () { invBusy = false; renderInvites(); };
    var issuedAt = window.DYInvite.nowS();
    withEthers()
      .then(function () { return new ethersRef.BrowserProvider(window.ethereum).getSigner(); })
      .then(function (sg) {
        return sg.getAddress().then(function (me) {
          var td = window.DYInvite.codeRequestTypedData(PLAYER.chain.id, me, issuedAt, ethersRef);
          return sg.signTypedData(td.domain, td.types, td.message).then(function (sig) {
            return withinLimit(fetch(base + "/invites/code", {
              method: "POST", headers: { "content-type": "application/json" },
              body: JSON.stringify({ wallet: td.message.wallet, issuedAt: issuedAt, signature: sig }),
            }).then(function (r) { return r.json(); }));
          });
        });
      })
      .then(function (res) {
        if (res && res.__timeout) { failBox(INV_SVC.WARMING); return done(); }   // BOT-COLDSCAN-1: past the limit
        if (!res || res.refused || !res.code) {
          failBox(INV_SVC[res && res.refused] || INV_FALLBACK);
          return done();
        }
        invWarming = res.warming === true;                                       // BOT-COLDSCAN-1: the list is still being counted
        invCode = window.DYInvite.normCode(res.code);
        invItems = Array.isArray(res.invites) ? res.invites.map(function (x, k) {
          return { key: k, buyer: x.buyer, ts: x.ts, unlockAt: x.unlockAt, status: x.status,
                   rewardWei: String(x.rewardWei || "0"), paidWei: String(x.paidWei || "0"),
                   kind: x.kind, level: x.level, week: x.week, count: x.count };   // INVITES-2 (absent under v1)
        }) : null;
        invWeek = res.week && typeof res.week === "object" ? { start: Number(res.week.start), count: Number(res.week.count) } : null;
        invLevels = res.levels && typeof res.levels === "object" ? res.levels : null;            // INVITES-2 A8
        invRelease = res.release && typeof res.release === "object" ? res.release : null;       // INVITES-2 A2/A8
        done();
      })
      .catch(function (e) {
        if (e && (e.code === 4001 || e.code === "ACTION_REJECTED")) failBox("You declined the signature in your wallet.");
        else failBox(INV_SVC.TRY_AGAIN);
        done();
      });
  }

  function renderRedeem() {
    var host = $("redeem-panel"); if (!host) return;
    var c = cfg();
    if (!c.dropDesk || !data || !data.coupon) { host.style.display = "none"; return; } // hidden unless a live coupon exists
    host.style.display = "";
    var cp = data.coupon;
    var amt = fmt(BigInt(cp.amount));
    var daysLeft = Math.max(0, Math.ceil((Number(cp.deadline) - data.now) / 86400));
    $("redeem-body").innerHTML =
      "<div class='redeem-amt'>" + amt + " <span class='redeem-unit'>DYC</span></div>"
      + "<div class='redeem-sub'>A drop is waiting for your wallet — <b>" + daysLeft + " day" + (daysLeft === 1 ? "" : "s") + "</b> left to claim.</div>"
      + "<button class='rite-btn' id='redeem-btn'>Redeem my drop</button>"
      + "<div class='redeem-note'>One tap sends it straight to your wallet — no approval needed, just a little POL for the network fee.</div>";
    $("redeem-btn").onclick = freshThen(function () { if (data.coupon && String(data.coupon.nonce) === String(cp.nonce)) actRedeem(data.coupon); else renderRedeem(); });   // DASH-READS-1: redeemed or cancelled meanwhile → the card goes
  }
  function actRedeem(cp) {
    var c = cfg();
    runAction({
      contractAddr: c.dropDesk, abi: DROP_ABI, gas: GAS.redeem,
      simFn: function (k) { return k.redeem.staticCall(cp.wallet, cp.amount, cp.deadline, cp.nonce, cp.sig); },
      sendFn: function (k, o) { return k.redeem(cp.wallet, cp.amount, cp.deadline, cp.nonce, cp.sig, o); },
      title: "Redeem your drop",
      body: "Redeem <b>" + fmt(BigInt(cp.amount)) + " DYC</b> to your wallet. One tap — the coupon proves it's yours; no approval needed.",
      raw: "raw: " + String(cp.amount) + " wei · nonce " + String(cp.nonce),
    });
  }

  function loadAllowlist() {
    // S-LIVE-FIX-1 (C1): a per-fetch unique buster + no-store defeats the BROWSER cache (the ?nb session-counter
    // repeated across loads and served a stale []). The Fastly edge still caps freshness at its ~10-min TTL (query
    // ignored there), which the C2 auto-poll rides out.
    // S-ALLOWLIST-LIVE: try the robot's live, no-store endpoint FIRST (approval surfaces within one poll); on ANY
    // failure fall back to the published Pages file EXACTLY as before. Two doors, one truth — the Pages file remains
    // the permanent record + safety net, so a down/misconfigured endpoint is a silent no-op, never a regression.
    return fetch(ALLOWLIST_LIVE_URL, { cache: "no-store", mode: "cors" })
      .then(function (r) { if (!r.ok) throw new Error("live " + r.status); return r.json(); })
      .then(function (a) { if (!Array.isArray(a)) throw new Error("live shape"); allowlist = a; return allowlist; })
      .catch(function () {
        return fetch("allowlist.json?cb=" + Date.now(), { cache: "no-store" })
          .then(function (r) { return r.json(); })
          .then(function (a) { allowlist = Array.isArray(a) ? a : []; return allowlist; })
          .catch(function () { allowlist = []; return allowlist; });
      });
  }
  function voucherFor(addr) {
    if (!allowlist || !addr) return null;
    var a = addr.toLowerCase();
    for (var i = 0; i < allowlist.length; i++) {
      if ((allowlist[i].wallet || "").toLowerCase() === a) return allowlist[i];
    }
    return null;
  }

  // S-COLLECT-NOTICE: fetch the awaiting-collection list — same cache-busting road as the Pages allowlist (unique
  // ?cb= buster + no-store). A fetch failure or non-array is treated as [] SILENTLY (console.warn only) — the banner
  // is an enhancement, never a blocker.
  function loadAwaiting() {
    return fetch("data/awaiting-collection.json?cb=" + Date.now(), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("awaiting " + r.status); return r.json(); })
      .then(function (a) { awaitingList = Array.isArray(a) ? a : []; return awaitingList; })
      .catch(function (e) { console.warn("awaiting-collection list unavailable — banner suppressed:", e && e.message ? e.message : e); awaitingList = []; return awaitingList; });
  }
  // case-insensitive lookup, matching the allowlist convention (voucherFor): the file's checksummed wallet vs the
  // connected address, both lowercased.
  function awaitingFor(addr) {
    if (!awaitingList || !addr) return null;
    var a = addr.toLowerCase();
    for (var i = 0; i < awaitingList.length; i++) {
      if ((awaitingList[i].wallet || "").toLowerCase() === a) return awaitingList[i];
    }
    return null;
  }
  // format a WHOLE-DYC string ("12345") like the card's other DYC figures (fmt over wei); malformed → raw string.
  function fmtWholeDyc(s) {
    try { return fmt(BigInt(String(s).trim()) * (10n ** 18n)); } catch (e) { return String(s); }
  }

  // ICO-SIMPLE-1 — the voucher for a wallet: { state: "ok", v } | { state: "refused" } (an OFAC match: no fallback) |
  // { state: "unavailable" } (the door is unreachable AND the published allowlist has no voucher for this wallet)
  function cachedVoucher(addr) {
    try { var v = JSON.parse(localStorage.getItem(V_LS + addr.toLowerCase()) || "null");
      return v && v.wallet && v.sig && String(v.wallet).toLowerCase() === addr.toLowerCase() ? v : null; } catch (e) { return null; }
  }
  var vInflight = {};   // single-flight per wallet: the page renders the panel more than once on connect — one ask serves all
  function loadVoucher(addr) {
    var hit = cachedVoucher(addr);
    if (hit) return Promise.resolve({ state: "ok", v: hit });
    var key = addr.toLowerCase();
    if (vInflight[key]) return vInflight[key];
    vInflight[key] = askVoucher(addr).then(function (r) { delete vInflight[key]; return r; }, function (e) { delete vInflight[key]; throw e; });
    return vInflight[key];
  }
  function askVoucher(addr) {
    var url = cfg().presaleVoucherUrl;
    var ask = !url ? Promise.reject(new Error("no voucher door")) :
      fetch(url, { method: "POST", mode: "cors", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: addr }) })
        .then(function (r) {
          if (r.status === 403) return { state: "refused" };
          if (!r.ok) throw new Error("voucher " + r.status);
          return r.json().then(function (j) {
            if (!j || !j.sig || String(j.wallet || "").toLowerCase() !== addr.toLowerCase()) throw new Error("voucher shape");
            return { state: "ok", v: { wallet: j.wallet, sig: j.sig } };
          });
        });
    return ask.catch(function () {
      // the door is down or switched off: a wallet that already holds a published voucher still buys
      return loadAllowlist().then(function () { var v = voucherFor(addr); return v ? { state: "ok", v: v } : { state: "unavailable" }; });
    }).then(function (r) {
      if (r.state === "ok") { try { localStorage.setItem(V_LS + addr.toLowerCase(), JSON.stringify(r.v)); } catch (e) {} }
      return r;
    });
  }
  // VEST-100-1 PHASE 2 PART 4 (owner ruling 9, 1 Dec 2026) — A REFUSED PASS IS DROPPED AND ASKED FOR AGAIN, ONCE.
  // Both buy panels keep a pass in this browser. After the sale's pass signer changes, a kept pass is one the sale refuses
  // for ever, and "refresh the page" would only find it again. So: when the presale buy's SIMULATION is refused with the
  // sale's NotAllowlisted, the kept pass is dropped, the approval bot is asked for a fresh one (once), and the simulation
  // runs once more with it. A second refusal, no fresh pass, or the same pass again → the original refusal goes on to the
  // existing message. No loop. Nothing else changes: this runs ONLY on that refusal, and adds no read. (A pass made under a
  // signer the sale no longer names is always refused by that same simulation — that refusal IS the signer check.)
  function passRefused(e) {
    var d = e && (e.data || (e.info && e.info.error && e.info.error.data) || (e.error && e.error.data));
    return typeof d === "string" && d.slice(0, 10).toLowerCase() === ethersRef.id("NotAllowlisted()").slice(0, 10);
  }
  function simWithFreshPass(isPresale, sig, sim, fresh) {
    return sim(sig).then(function () { return sig; }, function (e) {
      if (!isPresale || !passRefused(e)) throw e;
      return fresh().then(function (ns) {
        if (!ns || ns === sig) throw e;
        return sim(ns).then(function () { return ns; });
      }, function () { throw e; });
    });
  }
  function freshWalletPass(me) {   // the 15% panel's pass (and Rollback B's road)
    try { localStorage.removeItem(V_LS + me.toLowerCase()); } catch (e) {}
    buyState.voucher = null;
    return askVoucher(me).then(function (r) { if (r.state !== "ok") return null; buyState.voucher = r.v; return r.v.sig; });
  }
  function freshLockerPass(me, locker) {   // the locker panel's pass
    try { localStorage.removeItem(lockerPassKey(locker)); } catch (e) {}
    return loadLockerPass(me, locker).then(function (r) { if (r.state !== "ok") return null; buyState.voucher = r.v; return r.v.sig; });
  }
  function buyCoin() {
    var c = cfg(), k = buyState.coin || "usdt";
    var coin = BUY_COINS.filter(function (x) { return x.key === k && c[x.key]; })[0] || BUY_COINS.filter(function (x) { return c[x.key]; })[0];
    return coin ? { key: coin.key, label: coin.label, addr: c[coin.key] } : null;
  }

  function renderBuy() {
    var b = $("buy-body"), chip = $("buy-round-chip");
    if (!b) return;
    // GAS-HELP-1 R0 — note a buyer mid-typing BEFORE anything below replaces the panel, so the calculator can hand the
    // focus and the caret back (the amount itself is already in buyState.amt)
    var old = $("buy-amt");
    if (old) buyState.focus = document.activeElement === old ? [old.selectionStart, old.selectionEnd] : null;
    chip.innerHTML = "";
    if (!isConnected()) { b.innerHTML = "<div class='notlive'>Connect your wallet to buy DYC.</div>"; return; }
    var c = cfg();
    if (!c.dycoinSale || !c.usdt) { b.innerHTML = notLive(" Buying DYC"); return; }
    var me = W.state.address;
    // just bought: the page's own refresh re-renders this panel — keep the after-purchase step until "Buy more"
    if (buyState.done && buyState.done === me) { renderAfterBuy(); return; }
    // DASH-READS-1: the round and both prices ride the dashboard's one combined read (globals.sale) — no reads here
    withEthers().then(function () {
      if (readDown || !globals || !globals.sale) throw new Error("sale unread");
      return Promise.resolve([globals.sale.round, globals.sale.pre, globals.sale.pub])
        .then(function (r) {
          var round = Number(r[0]);
          buyState.round = round;
          buyState.voucher = null;
          if (round === 0) {
            b.innerHTML = "<div class='notlive'><b>Sale not open</b>The sale is not open right now — it opens at the presale window and pauses between rounds.</div>";
            return;
          }
          var isPresale = round === 1;
          buyState.price = isPresale ? r[1] : r[2];
          chip.innerHTML = "<span class='buy-round " + (isPresale ? "presale" : "public") + "'>" + (isPresale ? "PRESALE @ $0.008" : "PUBLIC @ $0.010") + "</span>";
          if (phase2On()) return renderLockerBuy(b, isPresale, me);   // VEST-100-1 PHASE 2: the buy goes through the factory
          if (!isPresale) { renderCalculator(b, false); return; }   // the public round needs no voucher
          // a wallet whose pass is already held goes straight back to the calculator — no "Preparing" flash on a re-draw
          if (!cachedVoucher(me)) b.innerHTML = "<div class='notlive' id='buy-preparing'>" + BUY_COPY.preparing + "</div>";
          return loadVoucher(me).then(function (v) {
            if (!isConnected() || W.state.address !== me) return;   // the wallet changed meanwhile: its own render follows
            if (v.state === "ok") { buyState.voucher = v.v; renderCalculator(b, true); return; }
            if (v.state === "refused") { b.innerHTML = "<div class='notlive' id='buy-refused'>" + BUY_COPY.refused + "</div>"; return; }
            b.innerHTML = "<div class='notlive' id='buy-unreachable'>" + BUY_COPY.unreachable + "</div><button class='btn-g' id='buy-retry'>Try again</button>";
            $("buy-retry").onclick = function () { renderBuy(); };
          });
        });
    }).catch(function () { scheduleReadRetry(); b.innerHTML = "<div class='notlive'>" + netMsg() + "</div>"; wireReadRetry(); });
  }

  // ── VEST-100-1 PHASE 2 — THE BUY INTO THE BUYER'S OWN LOCKER (both switches on) ──
  // The pass comes from the approval bot for the WALLET and is signed for its Locker: the reply is {wallet, locker, sig}.
  // Before it is used, the Locker in the reply must equal the Locker the FACTORY reports for this wallet. It is kept under a
  // key that names that Locker; the old per-wallet pass, the published pass list and its mirror are never read on this road.
  function eqA(a, b) { return !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase(); }
  function cachedLockerPass(me, locker) {
    try { var v = JSON.parse(localStorage.getItem(lockerPassKey(locker)) || "null");
      return v && v.sig && eqA(v.wallet, me) && eqA(v.locker, locker) ? v : null; } catch (e) { return null; }
  }
  var lpInflight = {};
  function loadLockerPass(me, locker) {
    var hit = cachedLockerPass(me, locker);
    if (hit) return Promise.resolve({ state: "ok", v: hit });
    var key = String(locker).toLowerCase();
    if (lpInflight[key]) return lpInflight[key];
    var url = cfg().presaleVoucherUrl;
    var ask = !url ? Promise.resolve({ state: "unavailable" }) :
      fetch(url, { method: "POST", mode: "cors", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: me }) })
        .then(function (r) {
          if (r.status === 403) return { state: "refused" };
          if (!r.ok) throw new Error("pass " + r.status);
          return r.json().then(function (j) {
            if (!j || !j.sig || !eqA(j.wallet, me)) throw new Error("pass shape");
            if (!eqA(j.locker, locker)) return { state: "mismatch" };   // THE PASS CHECK: never a pass for another address
            var v = { wallet: j.wallet, locker: j.locker, sig: j.sig };
            try { localStorage.setItem(lockerPassKey(locker), JSON.stringify(v)); } catch (e) {}
            return { state: "ok", v: v };
          });
        }).catch(function () { return { state: "unavailable" }; });   // no fallback on this road: nothing else is read
    lpInflight[key] = ask.then(function (r) { delete lpInflight[key]; return r; });
    return lpInflight[key];
  }
  // the Locker the factory reports, and this round's room under the combined limit (the wallet's spend + its Locker's)
  function lockerBuyPrep(me) {
    var c = cfg(), rp = readProvider();
    var known = (data && data.lock && data.lock.addr && W.state.address === me) ? Promise.resolve(data.lock.addr)
      : new ethersRef.Contract(lockerFactory(), LOCKER_ABI, rp).lockerOf(me);
    return known.then(function (locker) {
      var sl = new ethersRef.Contract(c.dycoinSale, SALE_LIMIT_ABI, rp), pre = buyState.round === 1;
      return Promise.all([pre ? sl.presaleSpentUsdE18(me) : sl.publicSpentUsdE18(me), pre ? sl.presaleSpentUsdE18(locker) : sl.publicSpentUsdE18(locker),
        pre ? sl.presaleMaxUsdE18() : sl.publicMaxUsdE18()]).then(function (r) {
        var used = r[0] + r[1];
        return { me: me, locker: ethersRef.getAddress(locker), room: r[2] > used ? r[2] - used : 0n, max: r[2] };
      });
    });
  }
  function renderLockerBuy(b, isPresale, me) {
    var held = buyState.lk && buyState.lk.me === me && buyState.voucher && cachedLockerPass(me, buyState.lk.locker);
    if (isPresale && !held) b.innerHTML = "<div class='notlive' id='buy-preparing'>" + BUY_COPY.preparing + "</div>";
    return lockerBuyPrep(me).then(function (lk) {
      if (!isConnected() || W.state.address !== me) return;
      buyState.lk = lk;
      if (!isPresale) { buyState.voucher = { wallet: me, locker: lk.locker, sig: "0x" }; renderCalculator(b, false); return; }   // the public round needs no pass
      return loadLockerPass(me, lk.locker).then(function (v) {
        if (!isConnected() || W.state.address !== me) return;
        if (v.state === "ok") { buyState.voucher = v.v; renderCalculator(b, true); return; }
        if (v.state === "refused") { b.innerHTML = "<div class='notlive' id='buy-refused'>" + BUY_COPY.refused + "</div>"; return; }
        b.innerHTML = "<div class='notlive' id='buy-unreachable'>" + (v.state === "mismatch" ? LOCKER_BUY_MORE.passMismatch : BUY_COPY.unreachable) + "</div><button class='btn-g' id='buy-retry'>Try again</button>";
        $("buy-retry").onclick = function () { renderBuy(); };
      });
    });
  }
  function usdFloor2(e18) { var cents = BigInt(e18) / 10000000000000000n; return (Number(cents) / 100).toFixed(2); }
  function roomLine(room) { return room === 0n ? LOCKER_BUY_MORE.roomNone : lcopy(LOCKER_BUY_MORE.roomLeft, { left: usdFloor2(room) }); }
  function lockerErr(e) {
    if (!phase2On()) return null;
    var data_ = e && (e.data || (e.info && e.info.error && e.info.error.data) || (e.error && e.error.data));
    var name = null;
    try { name = new ethersRef.Interface(LOCKER_ABI.concat(["error NotAllowlisted()", "error UnknownAsset()"])).parseError(data_).name; } catch (x) { name = null; }
    return name && LOCKER_ERR_PLAIN[name] ? LOCKER_ERR_PLAIN[name] : null;
  }

  // the coin switch — the store's pattern: "Pay with" and one chip per coin; the chip pressed is the coin the tap charges
  function coinSwitch() {
    var c = cfg(), cur = buyCoin();
    var coins = BUY_COINS.filter(function (x) { return c[x.key]; });
    if (coins.length < 2) return "";
    return "<div class='buy-coin' style='display:flex;align-items:center;gap:8px;margin:2px 0 10px;font-size:.88rem'><span style='color:var(--gold-aged)'>Pay with</span>" +
      coins.map(function (x) {
        var on = cur && cur.key === x.key;
        return "<button type='button' class='buy-coin-chip" + (on ? " on" : "") + "' data-coin='" + x.key + "' aria-pressed='" + (on ? "true" : "false") + "' style='padding:4px 12px;border-radius:999px;cursor:pointer;" +
          "border:1px solid " + (on ? "var(--gold-burnished)" : "var(--gold-hairline)") + ";background:" + (on ? "rgba(232,200,116,.14)" : "transparent") + ";color:inherit'>" + x.label + "</button>";
      }).join("") + "</div>";
  }
  // BUY-NOTE-1 — the note at the top of the buy panel (both switches on only). House style: the panel's own title face for its
  // first line, the burnished gold for "Buying DYC to play?", the body text otherwise; the link is the page's own button.
  function lockerBuyNote() {
    var N = LOCKER_BUY_NOTE;
    return "<div class='buy-reg' id='buy-ico-note' style='margin-bottom:12px'>" +
      "<div class='buy-reg-title'>" + N.title + "</div>" +
      "<p style='opacity:1;color:var(--parchment);margin:0 0 8px'>" + N.body + "</p>" +
      "<p style='opacity:1;color:var(--parchment);margin:0 0 12px'><b style='color:var(--gold-burnished)'>" + N.ask + "</b> " + N.askRest + "</p>" +
      "<a class='btn-g' id='buy-ico-store' href='" + N.href + "' style='display:inline-block;text-decoration:none'>" + N.link + "</a>" +
      "</div>";
  }
  function renderCalculator(b, isPresale) {
    var coin = buyCoin();
    // GAS-HELP-1 R0 — the panel is re-drawn on connect, on a wallet change, after a transaction and on every failed-read
    // retry. The amount the buyer typed (and the coin, in buyState.coin) must survive every one of them: it lives in
    // buyState.amt, written on each keystroke, and is put back here; a buyer who was typing keeps the focus and the caret.
    var old = $("buy-amt"), caret = (old && document.activeElement === old) ? [old.selectionStart, old.selectionEnd] : (buyState.focus || null);
    var typing = !!caret;
    buyState.focus = null;
    b.innerHTML =
      (phase2On() ? lockerBuyNote() : "") +
      coinSwitch() +
      "<label class='fld'>Amount in (" + coin.label + ")</label>" +
      "<div class='buy-calc'><input class='txt' id='buy-amt' inputmode='decimal' placeholder='100' /><span class='buy-out'>You receive <b id='buy-dyc'>—</b> DYC</span></div>" +
      (phase2On()
        ? "<div class='split-preview'><div class='split ves lock-all' style='grid-column:1 / -1;flex:1'><div class='sl'>" + LOCKER_BUY_COPY.headline + "</div><div class='sv' id='split-lock'>—</div></div></div>"
        : "<div class='split-preview'>" +
          "<div class='split liq'><div class='sl'>15% Liquid</div><div class='sv' id='split-liq'>—</div><div class='su'>DYC to your wallet now</div></div>" +
          "<div class='split ves'><div class='sl'>85% Vesting</div><div class='sv' id='split-ves'>—</div><div class='su'>DYC into vesting</div></div>" +
          "</div>") +
      "<div class='buy-min' id='buy-min'></div>" +
      "<button class='btn-g btn-p btn-block' id='buy-go'>Buy DYC</button>" +
      // BUY-NOTE-1: with phase 2 on, the detail line is gone from here (the note above says it, once)
      (phase2On() ? "" : "<div class='buy-narrate'>" + "Your wallet will ask you to approve " + coin.label + " (only if needed), then to buy — 15% lands in your wallet, 85% into vesting." + "</div>");
    Array.prototype.forEach.call(b.querySelectorAll(".buy-coin-chip"), function (chipEl) {
      chipEl.onclick = function () { buyState.coin = chipEl.getAttribute("data-coin"); renderCalculator(b, isPresale); };
    });
    var inp = $("buy-amt");
    inp.oninput = function () { buyState.amt = inp.value; updateCalc(); };
    $("buy-go").onclick = freshThen(phase2On() ? lockerBuyFlow : buyFlow);
    if (buyState.amt) inp.value = buyState.amt;
    if (typing) { try { inp.focus(); if (caret[0] != null) inp.setSelectionRange(caret[0], caret[1]); } catch (e) {} }
    updateCalc();
  }
  function updateCalc() {
    var price = buyState.price || 0n, raw = $("buy-amt") ? $("buy-amt").value : "";
    var dyc = "—", liq = "—", ves = "—", usdt = 0n, ok = false;
    try {
      usdt = ethersRef.parseUnits((raw || "0").trim().replace(/,/g, ""), 6);
      var usdE18 = usdt * 1000000000000n;
      var d = price > 0n ? (usdE18 * 1000000000000000000n) / price : 0n;
      dyc = fmt(d); liq = fmt((d * 1500n) / 10000n); ves = fmt(d - (d * 1500n) / 10000n); ok = true;
    } catch (e) {}
    if ($("buy-dyc")) { $("buy-dyc").textContent = dyc; if ($("split-lock")) $("split-lock").textContent = dyc; else { $("split-liq").textContent = liq; $("split-ves").textContent = ves; } }
    // M-F4 defect 1: page-side minimum-purchase floor (100, in the coin chosen — both are 6-decimal dollars)
    var go = $("buy-go"), min = $("buy-min");
    if (go && min) {
      var below = !ok || usdt < MIN_BUY_USDT;
      var empty = !raw || !raw.trim();
      // VEST-100-1 PHASE 2 — the combined limit: this round's room for the wallet and its Locker together
      var over = phase2On() && buyState.lk && ok && usdt * 1000000000000n > buyState.lk.room;
      go.disabled = below || over;
      go.style.opacity = (below || over) ? "0.5" : "1";
      go.style.cursor = (below || over) ? "not-allowed" : "pointer";
      min.textContent = (below && !empty) ? "Minimum purchase is 100 " + buyCoin().label + "." : over ? roomLine(buyState.lk.room) : "";
    }
  }
  function gasOv(fo, gas) {
    var ov = { gasLimit: gas };
    if (fo && fo.maxFeePerGas != null) { ov.maxFeePerGas = fo.maxFeePerGas; ov.maxPriorityFeePerGas = fo.maxPriorityFeePerGas; }
    return ov;
  }

  // GAS-HELP-1 R3 (owner rulings 2026-10-25) — POL FOR THE NETWORK FEE, just before the approve. A buyer who holds the
  // coin (checked above) but whose POL cannot cover the sends' fee cap (MetaMask needs gasLimit × maxFee up front, by
  // FEE-1: the approve if needed + the buy, at this page's own gas limits) is topped up by the approval bot, and the
  // road waits for the POL to land. It NEVER hard-blocks: a refusal, an unreachable bot or POL that is slow to arrive
  // shows the fallback line and the wallet is asked anyway (MetaMask can pay the fee in the coin). A failed POL read
  // is not a refusal either: the road goes on exactly as before.
  function beforeApprove(ctx) {
    var need = (BigInt(ctx.needApprove ? GAS.approve : 0) + BigInt(ctx.buyGas || GAS.buy)) * BigInt((ctx.fo && ctx.fo.maxFeePerGas) || 0);
    return W.readProvider().getBalance(ctx.me).then(function (pol) {
      if (pol >= need) return;
      pending(true, "Network fee");
      $("ov-pending-msg").textContent = W.GAS_COPY.waiting;
      return W.gasTopUp({ wallet: ctx.me, product: "presale", coin: ctx.coin.key, amount: ctx.amt.toString() }).then(function (r) {
        if (r.state === "ok") toast(W.GAS_COPY.ok);
        else if (r.state === "fallback") toast(W.GAS_COPY.fallback);
      });
    }, function () { return null; });
  }

  // ICO-SIMPLE-1 — plain "Buy DYC": approve (only if needed) → buy. Staking is offered AFTER, as its own optional step.
  function buyFlow() {
    var c = cfg(), amt, coin = buyCoin();
    try { amt = ethersRef.parseUnits(($("buy-amt").value || "").trim().replace(/,/g, ""), 6); if (amt <= 0n) throw 0; }
    catch (e) { failBox("Enter a positive " + coin.label + " amount."); return; }
    if (amt < MIN_BUY_USDT) { failBox("Minimum purchase is 100 " + coin.label + "."); return; } // M-F4 defect 1 (defense-in-depth)
    // (GAS-HELP-1 R3: no POL refusal here any more — beforeApprove() tops a short wallet up, or lets the wallet try)
    var isPresale = buyState.round === 1;
    var sig = isPresale && buyState.voucher ? buyState.voucher.sig : "0x";
    var snap = null;
    withEthers().then(function () {
      var provider = new ethersRef.BrowserProvider(window.ethereum);
      return provider.getSigner().then(function (signer) {
        var tok = new ethersRef.Contract(coin.addr, ERC20_ABI, signer);
        var sale = new ethersRef.Contract(c.dycoinSale, SALE_ABI, signer);
        var me = W.state.address;
        return tok.balanceOf(me).then(function (bal) {
          if (bal < amt) { failBox("You need " + fmt(amt, 6) + " " + coin.label + " but have " + fmt(bal, 6) + ". Add " + coin.label + " and try again."); throw "stop"; }
          // STORE-LOAD-1 — the snapshot a failure is judged against: the coin held, and the vesting already granted
          snap = { me: me, coin: coin, bal: bal, granted: null };
          return (c.vestingVault ? new ethersRef.Contract(c.vestingVault, VEST_ABI, readProvider()).grantedTo(me).then(function (g) { snap.granted = g; }, function () {}) : Promise.resolve())
            .then(function () { return tok.allowance(me, c.dycoinSale); });
        }).then(function (allow) {
          var needApprove = allow < amt;
          return feeOverrides(provider).then(function (fo) {
            var nSteps = (needApprove ? 1 : 0) + 1;
            var step = 0;
            var chain = beforeApprove({ me: me, coin: coin, amt: amt, needApprove: needApprove, fo: fo });
            if (needApprove) {
              chain = chain.then(function () {
                step++; pending(true, "Step " + step + " of " + nSteps + " — Approve " + coin.label);
                $("ov-pending-msg").textContent = "Your wallet will ask to approve " + fmt(amt, 6) + " " + coin.label + " so the sale can take your payment. No DYC moves yet.";
                return tok.approve.staticCall(c.dycoinSale, amt).then(function () {
                  return tok.approve(c.dycoinSale, amt, gasOv(fo, GAS.approve)).then(function (tx) { return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS); });
                });
              });
            }
            chain = chain.then(function () {
              step++; pending(true, "Step " + step + " of " + nSteps + " — Buy DYC");
              $("ov-pending-msg").textContent = "Your wallet will ask to buy. You pay " + fmt(amt, 6) + " " + coin.label + " and receive DYC — 15% to your wallet now, 85% into vesting.";
              return simWithFreshPass(isPresale, sig, function (s) { return sale.buyWithStable.staticCall(coin.addr, amt, s, ""); }, function () { return freshWalletPass(me); }).then(function (okSig) {
                sig = okSig;
                return sale.buyWithStable(coin.addr, amt, sig, "", gasOv(fo, GAS.buy)).then(function (tx) {
                  persistPending(tx.hash, "Purchase", W.state.address); // S-BUY-RESUME: durable BEFORE .wait()
                  return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS).then(function (rc) {
                    buyState.lastTx = tx.hash; // A1: surfaced in the success toast
                    // A2: the buy is a DYCoinSale tx (never a feed-scanned event) — append it optimistically so it shows now.
                    // S-FEED-2: match the scanned Purchase row (type + DYC amount) so the optimistic twin dedups cleanly.
                    var dycOut = buyState.price > 0n ? (amt * 1000000000000n * 1000000000000000000n) / buyState.price : 0n;
                    pushOptimistic({ block: rc ? Number(rc.blockNumber) : 0, type: "Purchase", ic: "liquid", details: "Bought DYC", amt: fmt(dycOut) + " DYC", hash: tx.hash });
                    clearPending(tx.hash); // S-BUY-RESUME: resolved in-session
                    return rc;
                  });
                });
              });
            });
            return chain.then(function () { pending(false); buyState.done = me; renderAfterBuy(); refresh(); toast("Purchase complete — DYC bought.", buyState.lastTx); });
          });
        });
      });
    }).catch(function (e) { if (e === "stop") return; buyFailed(e, snap); });   // STORE-LOAD-1: the chain says why
  }

  // VEST-100-1 PHASE 2 — "Buy DYC" through the factory: approve the FACTORY for the exact amount (only if needed), simulate,
  // then LockerFactory.buyWithStable. 100% lands in the buyer's own Locker. No POL road.
  function lockerBuyFlow() {
    var c = cfg(), amt, coin = buyCoin(), F = lockerFactory(), lk = buyState.lk;
    try { amt = ethersRef.parseUnits(($("buy-amt").value || "").trim().replace(/,/g, ""), 6); if (amt <= 0n) throw 0; }
    catch (e) { failBox("Enter a positive " + coin.label + " amount."); return; }
    if (amt < MIN_BUY_USDT) { failBox("Minimum purchase is 100 " + coin.label + "."); return; }
    var me = W.state.address;
    // the pass check again, at the moment of the buy: the pass and the Locker are this wallet's, as the factory reports
    if (!lk || lk.me !== me || !buyState.voucher || !eqA(buyState.voucher.locker, lk.locker) || !eqA(buyState.voucher.wallet, me)) { failBox(LOCKER_BUY_MORE.passMismatch); return; }
    if (amt * 1000000000000n > lk.room) { failBox(roomLine(lk.room)); return; }
    var sig = buyState.round === 1 ? buyState.voucher.sig : "0x";
    var snap = null;
    withEthers().then(function () {
      var provider = new ethersRef.BrowserProvider(window.ethereum);
      return provider.getSigner().then(function (signer) {
        var tok = new ethersRef.Contract(coin.addr, ERC20_ABI, signer);
        var fac = new ethersRef.Contract(F, LOCKER_ABI, signer);
        return tok.balanceOf(me).then(function (bal) {
          if (bal < amt) { failBox("You need " + fmt(amt, 6) + " " + coin.label + " but have " + fmt(bal, 6) + ". Add " + coin.label + " and try again."); throw "stop"; }
          snap = { me: me, coin: coin, bal: bal, granted: null, target: lk.locker };
          return (c.vestingVault ? new ethersRef.Contract(c.vestingVault, VEST_ABI, readProvider()).grantedTo(lk.locker).then(function (g) { snap.granted = g; }, function () {}) : Promise.resolve())
            .then(function () { return tok.allowance(me, F); });
        }).then(function (allow) {
          var needApprove = allow < amt;
          return feeOverrides(provider).then(function (fo) {
            var nSteps = (needApprove ? 1 : 0) + 1, step = 0;
            var chain = beforeApprove({ me: me, coin: coin, amt: amt, needApprove: needApprove, fo: fo, buyGas: GAS_LOCKER_BUY });
            if (needApprove) {
              chain = chain.then(function () {
                step++; pending(true, "Step " + step + " of " + nSteps + " — Approve " + coin.label);
                $("ov-pending-msg").textContent = "Your wallet will ask to approve " + fmt(amt, 6) + " " + coin.label + " so the sale can take your payment. No DYC moves yet.";
                return tok.approve.staticCall(F, amt).then(function () {   // the EXACT amount — never more
                  return tok.approve(F, amt, gasOv(fo, GAS.approve)).then(function (tx) { return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS); });
                });
              });
            }
            chain = chain.then(function () {
              step++; pending(true, "Step " + step + " of " + nSteps + " — Buy DYC");
              $("ov-pending-msg").textContent = "Your wallet will ask to buy. You pay " + fmt(amt, 6) + " " + coin.label + ". " + LOCKER_BUY_COPY.detail;
              return simWithFreshPass(buyState.round === 1, sig, function (s) { return fac.buyWithStable.staticCall(coin.addr, amt, s); }, function () { return freshLockerPass(me, lk.locker); }).then(function (okSig) {
                sig = okSig;
                return fac.buyWithStable(coin.addr, amt, sig, gasOv(fo, GAS_LOCKER_BUY)).then(function (tx) {
                  persistPending(tx.hash, "Purchase", me);
                  return tx.wait(WAIT_CONFIRMS, WAIT_TIMEOUT_MS).then(function (rc) {
                    buyState.lastTx = tx.hash;
                    var dycOut = buyState.price > 0n ? (amt * 1000000000000n * 1000000000000000000n) / buyState.price : 0n;
                    pushOptimistic({ block: rc ? Number(rc.blockNumber) : 0, type: LOCKER_COPY.subLocker, ic: "vesting", details: lcopy(LOCKER_COPY.feedIn, { amount: fmt(dycOut) }), amt: fmt(dycOut) + " DYC", hash: tx.hash });
                    clearPending(tx.hash);
                    return rc;
                  });
                });
              });
            });
            return chain.then(function () { pending(false); buyState.done = me; renderAfterBuy(); refresh(); toast("Purchase complete — DYC bought.", buyState.lastTx); });
          });
        });
      });
    }).catch(function (e) { if (e === "stop") return; buyFailed(e, snap); });
  }

  // STORE-LOAD-1 — A FAILED BUY, EXPLAINED FROM THE CHAIN. Two tabs buying from one wallet at once, or a buy that lost a
  // race, fail with errors no page can parse ("could not coalesce error"). So: a declined signature says so; then the
  // chain is asked — did this wallet's vesting grow (a purchase from it just went through)? is the round sold out? — and
  // only then the decoder's plain words; if even that has nothing, a plain line (whether the coin was taken decides which).
  function buyFailed(e, snap, again) {
    pending(false);
    if (e && e.code === "ACTION_REJECTED") { failBox(decodeErr(e)); return; }
    // the wallet's own connection first (the view that just failed — the read road can trail by a few seconds), then
    // (the "again" pass, 2.5 s later) the read road
    var c = cfg(), p = (!again && window.ethereum) ? new ethersRef.BrowserProvider(window.ethereum) : readProvider();
    var reads = [
      snap && snap.granted != null && c.vestingVault ? new ethersRef.Contract(c.vestingVault, VEST_ABI, p).grantedTo(snap.target || snap.me).catch(function () { return null; }) : Promise.resolve(null),
      new ethersRef.Contract(c.dycoinSale, SALE_ABI, p).currentRound().catch(function () { return null; }),
      new ethersRef.Contract(c.dycoinSale, SALE_ABI, p).presaleSold().catch(function () { return null; }),
      new ethersRef.Contract(c.dycoinSale, SALE_ABI, p).presaleCap().catch(function () { return null; }),
      snap ? new ethersRef.Contract(snap.coin.addr, ERC20_ABI, p).balanceOf(snap.me).catch(function () { return null; }) : Promise.resolve(null),
    ];
    Promise.all(reads).then(function (r) {
      if (r[0] != null && r[0] > snap.granted) { failBox(BUY_COPY.justBought); return; }
      if (r[1] != null && Number(r[1]) === 1 && r[2] != null && r[3] != null && r[2] >= r[3]) { failBox(ERR_PLAIN.PresaleSoldOut); return; }
      if (!again) { setTimeout(function () { buyFailed(e, snap, true); }, 2500); return; }   // nothing yet: once more, later
      var d = lockerErr(e) || decodeErr(e, "buy");   // VEST-100-1 PHASE 2: the factory's refusals first (ruled words)
      if (d) { failBox(d); return; }
      failBox(r[4] != null && snap && r[4] === snap.bal ? BUY_COPY.notTaken : BUY_COPY.checkFirst);
    });
  }

  // after a purchase: staking is offered as its own, optional step (activate the first time, sync after that)
  function renderAfterBuy() {
    var b = $("buy-body"), c = cfg();
    if (!b) return;
    var p2 = phase2On();   // VEST-100-1 PHASE 2: no staking offer — a Locker's coins are schedule only (ruling 7)
    b.innerHTML = "<div class='buy-ok' id='buy-done'>Purchase complete — DYC bought.</div>" +
      (c.holderStaking && !p2
        ? "<div class='buy-narrate' style='margin-top:10px'>Optional: activate staking — your vesting DYC starts earning 0.40%/day.</div>" +
          "<button class='btn-g btn-p btn-block' id='buy-stake' style='margin-top:8px'>Activate staking</button>"
        : "") +
      "<button class='btn-g btn-block' id='buy-again' style='margin-top:8px'>Buy more</button>";
    $("buy-again").onclick = function () { buyState.done = null; renderBuy(); };
    if ($("buy-stake")) $("buy-stake").onclick = freshThen(actStakeAfterBuy);
    // TORANA-AUTO-1 — the Torana line under the purchase: S1 when this buy qualified, S2 with the amount still missing
    if ((c.toranaClaim || p2) && W.state && W.state.address) {
      var me = W.state.address;
      try { localStorage.setItem(toranaBoughtKey(me), String(Date.now())); } catch (_) {}
      withEthers().then(function () {
        if (!p2) return new ethersRef.Contract(c.toranaClaim, TORANA_ABI, readProvider()).status(me);
        // PHASE 2: the NEW claim's own checks — wallet + Locker spend, claimed here or from the old claim, a Torana held
        var rp = readProvider(), k = new ethersRef.Contract(FILE.lockers.claim, TORANA2_ABI, rp), T100 = 100n * 10n ** 18n;
        return Promise.all([k.spentUsdE18(me), k.claimed(me), c.toranaClaim ? new ethersRef.Contract(c.toranaClaim, ["function claimed(address) view returns (bool)"], rp).claimed(me) : false,
          c.accessNFT ? new ethersRef.Contract(c.accessNFT, ["function balanceOf(address) view returns (uint256)"], rp).balanceOf(me) : 0n]).then(function (q) {
          return q[1] || q[2] ? [2, q[0], 0n] : q[3] > 0n ? [3, q[0], 0n] : q[0] < T100 ? [1, q[0], T100 - q[0]] : [0, q[0], 0n];
        });
      }).then(function (r) {
        var s = Number(r[0]), line = s === 0 ? T_ON_WAY : (s === 1 && r[1] > 0n ? T_MORE(usdCeil2(r[2])) : null);
        var done = $("buy-done");
        if (line && done && !$("buy-torana")) {
          var p = document.createElement("div"); p.className = "buy-narrate"; p.id = "buy-torana"; p.style.marginTop = "8px"; p.textContent = line;
          done.parentNode.insertBefore(p, done.nextSibling);
        }
      }).catch(function () {});   // a failed read says nothing — never a guess
    }
  }
  function actStakeAfterBuy() {
    var c = cfg(), me = W.state.address;
    // DASH-READS-1: freshThen has just read vestedRegistered with everything else — no single call of its own
    if (!data.stake) { failBox(RR_DASH); return; }
    Promise.resolve(!data.stake.canActivate).then(function (registered) {
      if (!registered) return actActivate();
      return runAction({
        contractAddr: c.holderStaking, abi: STAKE_ABI, gas: GAS.activate,
        simFn: function (k) { return k.syncVested.staticCall(); },
        sendFn: function (k, o) { return k.syncVested(o); },
        title: "Sync new vesting into earning",
        body: "Add the DYC you just bought to your earning balance (0.40%/day).",
        successMsg: "Synced — your new vesting is earning.",
        feedRow: function () { return { type: "Activated", ic: "staked", details: "Vesting synced to staked", amt: "—" }; },
        pendingType: "Activated",
      });
    }).catch(function (e) { failBox(decodeErr(e)); });
  }

  // S-WALLET-DETECT: an honest no-wallet note (+ optional Retry) rendered into the wallet bar's state slot.
  function walletNote(html, showRetry) {
    var st = $("wb-state"); if (!st) return;
    st.innerHTML = "<span style='font-size:.9rem;color:var(--gold-aged)'>" + html + "</span>";
    if (showRetry) {
      var b = el("button", "btn-g", "Retry");
      b.style.cssText = "margin-left:10px;padding:4px 12px;font-size:.82rem";
      b.onclick = function () { walletNote("Looking for your wallet…", false); W.retry(); };
      st.appendChild(b);
    }
  }
  function doConnect() {
    disconnected = false;
    var s = W.state;
    if (s.hasProvider) {
      W.connect().then(function (st) { if (!st.chainOk) return W.ensureChain(); }).then(refresh).catch(function () {});
      return;
    }
    // S-WALLET-DETECT: patient + honest. A mobile in-app wallet injects window.ethereum a beat late — never a bare
    // "install" on the first instant. While detecting, re-run detection; act only on a CONCLUDED absence, per context.
    if (!s.absenceConcluded) { walletNote("Looking for your wallet…", false); W.retry(); return; }
    if (s.inApp) { walletNote("Wallet not responding — pull down to refresh this tab.", true); return; }
    if (s.isMobile) { walletNote('No wallet in this browser — <a href="' + W.mmDeepLink("dashboard.html") + '" style="color:var(--gold-burnished);text-decoration:underline">Open in MetaMask →</a>', true); return; }
    walletNote('No wallet found — <a href="https://metamask.io/download/" target="_blank" rel="noopener" style="color:var(--gold-burnished);text-decoration:underline">install a wallet</a>, then Retry.', true);
  }

  // S-LIVE-FIX-1 (A1): an optional tx hash appends a shortened link to polygonscan.com/tx/<hash> (verified sources),
  // and the toast lingers longer so the link is clickable. el() sets innerHTML, so the anchor renders.
  // S-FEED-5: hash toasts now linger 20s (was 9s — too short to read + click + copy the hash) and carry a dismiss ×.
  function toast(msg, txHash) {
    var html = msg;
    if (txHash) html += " <a href='" + txUrl(txHash) + "' target='_blank' rel='noopener' style='color:var(--gold-burnished);text-decoration:underline'>" + txHash.slice(0, 8) + "…↗</a>";
    var t = el("div", null, html);
    t.style.cssText = "position:fixed;left:50%;bottom:26px;transform:translateX(-50%);background:#171309;border:1px solid var(--gold-hairline);color:var(--parchment);padding:10px 16px;border-radius:10px;z-index:300;font-size:.9rem;max-width:92vw";
    if (txHash) {
      var x = el("span", null, "×");
      x.style.cssText = "margin-left:12px;cursor:pointer;color:var(--gold-aged);font-weight:700";
      x.setAttribute("aria-label", "Dismiss");
      x.onclick = function () { t.remove(); };
      t.appendChild(x);
    }
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, txHash ? 20000 : 2600);
  }

  // ═══════════════════════════════════════════════════════════════════════════════════════════════
  //  M-F4d DIAGNOSTIC PANEL — opens with ?diag=1. No console/terminal/DevTools: the owner opens one URL
  //  and screenshots one box; the root cause reads itself off the screen. Renders ONLY with ?diag=1;
  //  zero effect on live behaviour otherwise. Inline-styled (immune to a stale CSS cache).
  // ═══════════════════════════════════════════════════════════════════════════════════════════════
  var DIAG_BUILD = "mf51"; // the version this diagnostic ships in — compare against the LOADED stamp below
  function diagScriptVersion() {
    try {
      var s = [].slice.call(document.scripts).map(function (x) { return x.src || ""; }).filter(function (u) { return /js\/dashboard\.js/.test(u); })[0] || "";
      var m = s.match(/[?&]v=([^&]+)/);
      return m ? m[1] : "(no ?v= stamp)";
    } catch (e) { return "(unknown)"; }
  }
  function diagHost(u) { try { return String(u).replace(/^https?:\/\//, "").split("/")[0]; } catch (e) { return String(u); } }
  // one-shot live test of a single endpoint FROM THE PAGE CONTEXT: eth_chainId + one eth_call (currentRound),
  // as single (non-batched) requests. Verdict distinguishes OK / HTTP code / RPC-refusal / CORS block / timeout.
  function diagTest(url) {
    var c = cfg();
    var callData = c.dycoinSale ? { to: c.dycoinSale, data: "0x8a19c8bc" } // currentRound() — no args
      : (c.dycoin ? { to: c.dycoin, data: "0x70a08231" + "0".repeat(64) } : null); // balanceOf(0x0)
    var t0 = (window.performance && performance.now()) || Date.now();
    var ctrl = new AbortController();
    var killed = setTimeout(function () { ctrl.abort(); }, 8000);
    function ms() { return Math.round(((window.performance && performance.now()) || Date.now()) - t0); }
    function post(body) { return fetch(url, { method: "POST", headers: { "content-type": "application/json" }, signal: ctrl.signal, body: JSON.stringify(body) }); }
    return post({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }).then(function (res) {
      return res.text().then(function (txt) {
        var j = null; try { j = JSON.parse(txt); } catch (e) {}
        if (!res.ok) { clearTimeout(killed); return "HTTP " + res.status + (j && j.error ? " — " + j.error.message : " — " + txt.slice(0, 90)) + " · " + ms() + "ms"; }
        if (j && j.error) { clearTimeout(killed); return "REFUSED — " + j.error.message + " · " + ms() + "ms"; }
        var chainId = j && j.result ? parseInt(j.result, 16) : "?";
        if (!callData) { clearTimeout(killed); return "OK · chainId=" + chainId + " · " + ms() + "ms"; }
        return post({ jsonrpc: "2.0", id: 2, method: "eth_call", params: [callData, "latest"] }).then(function (r2) {
          return r2.text().then(function (t2) {
            clearTimeout(killed);
            var j2 = null; try { j2 = JSON.parse(t2); } catch (e) {}
            if (!r2.ok) return "chainId=" + chainId + " · eth_call HTTP " + r2.status + " · " + ms() + "ms";
            if (j2 && j2.error) return "chainId=" + chainId + " · eth_call REFUSED — " + j2.error.message + " · " + ms() + "ms";
            return "OK · chainId=" + chainId + " · eth_call OK · " + ms() + "ms";
          });
        });
      });
    }).catch(function (e) {
      clearTimeout(killed);
      if (e && e.name === "AbortError") return "TIMEOUT >8s (endpoint unreachable/slow)";
      return "CORS/NETWORK BLOCK — " + ((e && (e.message || e.name)) || "fetch failed") + " · " + ms() + "ms";
    });
  }
  function runDiag() {
    var c = cfg();
    var callUrls = [c.readRpcUrl].concat(c.readRpcUrlFallbacks || []).filter(Boolean);
    var logUrls = [archiveReadRpc(), c.readRpcUrl || PROXY_URL].filter(Boolean);   // RPC-CLEANUP-1: the owner's override (if set), then the proxy
    var uniq = []; callUrls.concat(logUrls).forEach(function (u) { if (uniq.indexOf(u) < 0) uniq.push(u); });

    var box = document.createElement("div");
    box.id = "diag-panel";
    box.setAttribute("style", "position:fixed;inset:0;z-index:99999;background:#0b0a08;color:#e8e2d2;overflow:auto;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;padding:16px");
    document.body.appendChild(box);

    var loaded = diagScriptVersion();
    var stale = loaded !== DIAG_BUILD;
    var head = "";
    head += "<div style='font:600 15px/1.4 system-ui;color:#d9a84e;margin-bottom:6px'>DIVYA YUDDHA — READ DIAGNOSTICS</div>";
    head += "<div style='margin-bottom:10px'><button id='diag-copy' style='background:#d9a84e;color:#0b0a08;border:0;border-radius:6px;padding:6px 12px;font:600 13px system-ui;cursor:pointer'>Copy all</button> <button id='diag-close' style='background:#2a2620;color:#e8e2d2;border:0;border-radius:6px;padding:6px 12px;font:13px system-ui;cursor:pointer'>Close</button> <span style='color:#8a7f66'>screenshot the box below</span></div>";
    var pre = document.createElement("pre");
    pre.id = "diag-pre";
    pre.setAttribute("style", "white-space:pre-wrap;word-break:break-word;margin:0;padding:12px;background:#141210;border:1px solid #2a2620;border-radius:8px");
    box.innerHTML = head;
    box.appendChild(pre);

    var lines = [];
    function paint() { pre.textContent = lines.join("\n"); }
    lines.push("time:            " + new Date().toISOString());
    lines.push("page URL:        " + location.href.replace(/\/v2\/[A-Za-z0-9_-]+/g, "/v2/***"));
    lines.push("dashboard.js:    v=" + loaded + (stale ? "   ⚠️ STALE — expected v=" + DIAG_BUILD + " (hard-refresh / cache is serving an OLD build)" : "   ✓ current (" + DIAG_BUILD + ")"));
    lines.push("");
    lines.push("READ CHAIN (eth_call — the cards) in priority order:");
    callUrls.forEach(function (u, i) { lines.push("  " + (i + 1) + ". " + diagHost(u)); });
    lines.push("LOG CHAIN (eth_getLogs — the feed):");
    logUrls.forEach(function (u, i) { lines.push("  " + (i + 1) + ". " + diagHost(u)); });
    lines.push("");
    lines.push("WALLET:          " + (window.ethereum ? "injected present" : "ABSENT") + " · connected=" + !!W.state.connected + " · state.chainId=" + (W.state.chainId || "?"));
    lines.push("");
    lines.push("PER-ENDPOINT LIVE TEST (from THIS browser + network):");
    uniq.forEach(function (u) { lines.push("  " + diagHost(u) + " …testing"); });
    lines.push("");
    lines.push("FIRST CARD READ (dycoin.balanceOf via the real read chain): …testing");
    paint();

    // wallet chainId (ask the wallet directly)
    if (window.ethereum) {
      try {
        window.ethereum.request({ method: "eth_chainId" }).then(function (id) {
          lines[lines.indexOf(lines.filter(function (l) { return l.indexOf("WALLET:") === 0; })[0])] =
            "WALLET:          injected present · connected=" + !!W.state.connected + " · wallet.chainId=" + parseInt(id, 16) + " (0x89=137 Polygon)";
          paint();
        }).catch(function () {});
      } catch (e) {}
    }

    // per-endpoint tests (parallel; each updates its own line)
    uniq.forEach(function (u) {
      var idx = lines.indexOf("  " + diagHost(u) + " …testing");
      diagTest(u).then(function (verdict) { if (idx >= 0) { lines[idx] = "  " + diagHost(u) + "  →  " + verdict; paint(); } });
    });

    // the ACTUAL first card read through the page's real read chain
    withEthers().then(function () {
      var addr = W.state.address || "0x0000000000000000000000000000000000000000";
      if (!c.dycoin) throw new Error("dycoin not configured");
      var dy = new ethersRef.Contract(c.dycoin, DYCOIN_ABI, readProvider());
      return dy.balanceOf(addr);
    }).then(function (bal) {
      var i = lines.length - 1; lines[i] = "FIRST CARD READ: OK — balanceOf returned " + bal.toString();
      paint();
    }).catch(function (e) {
      var i = lines.length - 1;
      var detail = ((e && (e.shortMessage || e.message)) || String(e)).replace(/\/v2\/[A-Za-z0-9_-]+/g, "/v2/***");
      lines[i] = "FIRST CARD READ: FAILED — " + detail.slice(0, 200);
      paint();
    });

    document.getElementById("diag-close").onclick = function () { box.remove(); };
    document.getElementById("diag-copy").onclick = function () {
      try { navigator.clipboard.writeText(pre.textContent); this.textContent = "Copied ✓"; } catch (e) { this.textContent = "select + copy manually"; }
    };
  }

  function mount() {
    if (/[?&]diag=1/.test(location.search)) { try { runDiag(); } catch (e) {} } // M-F4d — diagnostic overlay
    // sidebar soft links
    document.querySelectorAll("[data-soon]").forEach(function (a) { a.onclick = function (e) { e.preventDefault(); toast("Coming soon."); }; });
    document.querySelectorAll("[data-referrals]").forEach(function (a) { a.onclick = function (e) { e.preventDefault(); toast("Referrals live on the separate rewards platform."); }; });
    document.querySelectorAll("[data-help]").forEach(function (a) { a.onclick = function (e) { e.preventDefault(); toast("Support: email divyayuddha@gmail.com"); }; });
    W.onChange(function () { onWalletEvent(); });   // DASH-READS-1: a wallet event reads only when the wallet changed
    W.init();
    refresh();
  }

  return { mount: mount, _cfg: cfg, _refresh: refresh, _decodeErr: decodeErr, _isIcoBuyer: function () { return data ? data.isIcoBuyer : undefined; } };
})();
