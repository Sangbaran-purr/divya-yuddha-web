# LOBBY_DESIGN_v1 - The Hall (Staked DYC Boards, dressed lobby)
# Status: SEALED - owner "Ok" 2026-08-26. This is the build authority
# for the dressed-lobby task cluster L1-L4 (M-P7 era). Composition
# spec: no new visual language is invented - every element composes
# EXISTING site idioms (owner-ruled 2026-08-25: no mockup needed).
# Amendments dated, never silent. Authority above this doc:
# MULTIPLAYER_DESIGN.md v1.1 (the covenant rulings, A1-A8). Any
# conflict = that doc wins.
# Transcription record 2026-08-27 (in-repo copy, committed with
# S-HALL-L1): status stamped SEALED; the cross-reference in 2c
# corrected from "section 9" to "section 10" (where the sprite marks
# live); the arrows of the sealed source rendered as words for the
# heredoc law. Meaning unchanged; nothing else amended.

=====================================================
## 0. WHAT THIS ROOM IS
=====================================================
The Hall is the storefront of the money platform - the room where
a player decides to lock real DYC on their own skill. It must
read as the same temple as the treasury and the store (aged-gold
on near-black, hairline gold borders, Cinzel display / Spectral
body, the lotus watermark) but with the charge of stakes in the
air. Design intent in one line: a 10-DYC table should feel like
sitting down at a carved board in Kshetra, not clicking a button
on a dashboard.

Phone portrait is the PRIMARY canvas. Every screen below is
specified phone-first; the wide dress is the same composition
with room to breathe (grid columns where phone stacks).

House idioms this spec composes (the palette of parts):
- .state-line quiet text (treasury closing-line precedent)
- store listing cards (name / price / action - the plaque's
  ancestor)
- store faction chips (the filter row - the tier rail's ancestor)
- admin review-then-confirm pattern (every money act)
- P2P send panel (validate, then confirm, then act; reveal-state
  form)
- ornament.js sprite symbols (social-glyph road - new medallions
  ride the same sprite)
- dashboard card panels (balance strips, banners)
- the house nav + chip (the Hall joins the nav like the dashboard
  did)
- persistPending / resumePendingTx wallet road (store buy
  precedent - every cast in the Hall uses it)

=====================================================
## 1. THE DOOR AND THE GATE
=====================================================
- Entry: the Hall is a gated-game-side room. Reached from inside
  the game area (the gated copy's chrome) and joins the house
  nav. Never linked in the public footer.
- The Access gate: no TORANA, no Hall. The gate screen reuses the
  rite's existing language ("the door is free; what lies beyond
  is earned") with a door to the claim rite.
  [the "door is free" language is retired by S-GATE-1; the ruled line lives in docs/RULINGS_2026-08-27.md rule 3]
- Wallet: the Hall inherits the site's patient provider detection
  (3s, EIP-6963) and the connected-wallet identity. No wallet =
  a quiet connect card, same idiom as treasury/store.

=====================================================
## 2. SCREEN 1 - THE HALL (main view)
=====================================================
Answers three questions in one glance: what tables exist, where
do I belong, what does it cost.

LAYOUT (phone, top to bottom):
a. HEADER STRIP (dashboard card idiom): Liquid balance (what you
   can actually stake) + the loss-limit presence - if set:
   "today: X of Y DYC remaining"; if unset: a quiet one-line
   invitation ("set a daily limit") opening Screen 8. This strip
   is a whitepaper promise made visible; it lives in the room,
   never buried in settings.
b. THE COVENANT LINE (.state-line idiom, centered, small caps):
   "EVERY SEAT HERE IS HUMAN." The room states the promise the
   whitepaper makes. One line, always present.
c. THE SIX-DOOR TIER RAIL (faction-chip idiom, horizontally
   scrollable on phone): FREE - BRONZE 10 - SILVER 50 - GOLD 200
   - DIAMOND 1000 - FRIEND. Each chip: the tier medallion (new
   ornament-sprite symbols, see section 10), the DYC stake, the
   approx dollar (whitepaper pairing: 10 = $0.10 ... 1000 = $10;
   FREE shows "no stake"), and a live count of open seats in that
   tier. Selected chip filters the floor below (ALL default).
   FREE is a first-class door, not an afterthought (A7: Table 0
   opens with the hall; it retires later on the owner word - the
   rail is built so removing a door is a config change, not a
   redesign).
d. THE FLOOR: the open tables of the selected tier(s), as plaques
   (Screen 2), newest last, YOUR table (if any) pinned first. A
   tier with no open seats shows its quiet empty state ("no open
   seats at this tier - open one") - never a blank.
e. TWO STANDING DOORS (always visible, regardless of how full):
   OPEN A TABLE (primary act, gold-filled button idiom) and
   FRIEND CHALLENGE (secondary, outline idiom). These are
   fixtures of the hall, not fallbacks.

WIDE: header + covenant full-width; the rail becomes a fixed row;
the floor becomes a 2-3 column plaque grid; the standing doors
right-align in the header region.

=====================================================
## 3. SCREEN 2 - THE PLAQUE (one open table)
=====================================================
The repeated unit; the store listing card is the ancestor.
- Tier medallion + stake ("50 DYC - ~$0.50"; FREE: "Free table").
- The opener: shortened address (0xE43A...DEab) + their chosen
  faction sigil (the four faction marks already exist in the
  house art; the sigil gives the plaque life with no profile
  system).
- Patience line: "open 4 min" (honesty reads as life).
- Action: TAKE THIS SEAT (leads to Screen 5).
- YOUR-TABLE VARIANT (pinned first, gold-edged like the store's
  "(you)" convention): "your stake is locked in escrow - waiting
  for an opponent" + two actions: CANCEL TABLE (full refund road
  - cancelMatch, review-confirm) and SHARE AS CODE (surfaces the
  table id as a friend-code chip, copy-chip idiom).
- Staked plaques carry the escrow mark (a small lock glyph) -
  the visible difference between a promise and locked money.

=====================================================
## 4. SCREEN 3 - THE EMPTY ROOM (covenant state)
=====================================================
Zero open tables anywhere. Designed as a promise kept, not a
failure.
- Centerpiece: the Kshetra board at rest with a lit lamp (an
  existing board/story render crop - no new art).
- The truth line (.state-line): "No warrior is seated - yet. Open
  the first table, or summon someone you already trust."
  [amended 2026-09-09b; the former line is recorded in that amendment]
- Three generous doors, ruled order: CHALLENGE A FRIEND (Screen
  6) - PRACTICE FREE VS AI (opens the normal AI game; the label
  says plainly "practice - no stakes, AI opponent") - OPEN A
  TABLE AND WAIT (opens Screen 4; the plaque then pins with its
  waiting state). Notify-on-sit is NOT in v1 (no push
  infrastructure; revisit as polish).

=====================================================
## 5. SCREEN 4 - OPEN A TABLE (the flow)
=====================================================
P2P-send-panel idiom: reveal-form, then validate, then confirm,
then act.
- Tier picker: the six doors as rows; each row stake + approx $ +
  the player's balance judged against it (unaffordable tiers
  visible but dimmed with "insufficient liquid DYC" - never
  hidden). FREE row shows "no stake - human opponent".
- Faction picker: the four sigils (store chip idiom).
- THE COMMITMENT TEXT (plain-language block, .state-line body -
  verbatim copy ruled here):
  "Your [50] DYC locks in escrow now. It returns in full if you
  cancel before anyone sits, or on a draw. The winner takes the
  pot minus the 5% platform fee. If a finished match is somehow
  never settled, the chain refunds both players automatically
  after 24 hours - locked stakes can never be stranded."
- Loss-limit gate: if this stake would cross remaining headroom,
  the kind block (Screen 8 wording), firm and unshaming.
- The act: staked tables run the two-step wallet ceremony
  surfaced honestly as two steps ("1. approve DYC - 2. lock
  stake"), persistPending at each hash, resume on refresh (store
  buy precedent). FREE is one tap, table opens.
- After: return to the Hall with your plaque pinned, waiting.

=====================================================
## 6. SCREEN 5 - TAKE A SEAT (accepting)
=====================================================
Review-confirm idiom (admin precedent):
- The sheet: opponent (address + faction sigil), tier, stake,
  YOUR faction picker, the same commitment text, and the one
  fact that matters, bold in the house voice: "Once both stakes
  lock, the match begins."
- Same loss-limit gate as Screen 4.
- The act: approve + join (two-step ceremony as above; FREE =
  one tap). On lock, the bridge moment (Screen 7a).

=====================================================
## 7. SCREEN 6 - FRIEND CHALLENGE (the private road)
=====================================================
- CREATE: negotiated stake, free input 10-10,000 DYC (validated
  to the contract bounds), expected-opponent address field
  (paste; the lock means ONLY they can sit), faction picker, the
  commitment text, the act. Produces the TABLE CODE presented as
  a sealed-scroll chip (copy-chip idiom + the house ornament) -
  "private table - visible only by this code, and only
  [0xFRIEND...] can take the seat."
- JOIN: enter a code; the sheet shows the friend's terms (their
  address, sigil, the negotiated stake); "you sign your half
  of the pot"; approve + join.
- Friend tables never appear on the floor; the create screen
  says so.

=====================================================
## 8. SCREEN 7 - THE BRIDGE MOMENTS
=====================================================
a. MATCHED: the instant both stakes lock / a free seat fills.
   One beat of ceremony: opponent revealed (address + sigil),
   "the stakes are locked - dealing..." then the battle screen.
   The handshake before the war; two seconds, not a cutscene.
b. IN-MATCH CHROME (the match runs in the existing battle
   dress; the Hall adds only a thin strip): the two clocks
   rendered from server deadlines - the thinking clock (visible
   countdown from 30s remaining; amber at the 90s warn) and, on
   an opponent vanish, "opponent reconnecting... 90s" with the
   countdown. Your own vanish shows the same to them; on your
   return, "resuming" while the mirror replays.
c. SETTLEMENT STRIP (match over; wire.html's strip, dressed):
   three variants in the house voice -
   WON: "You won. Collect [95] DYC - [5] to the treasury." with
   the CAST SETTLE act (winner casts from their own wallet, A5;
   persistPending; the strip resolves to "settled - [95] DYC in
   your wallet" on the terminal read).
   DRAW: "A draw - both stakes return in full." (either seat may
   cast; same act.)
   FORFEIT (survivor): "Your opponent left the table. The pot is
   yours - collect [95] DYC." (same act; the forfeit slip rides
   the same road.)
   Every variant carries the quiet abort line: "unclaimed pots
   refund both players automatically after 24 hours."
   FREE matches: the strip is just the result + "no stakes at
   this table" - one line.
d. THE UNOPENED TABLE (added by AMENDMENT 2026-09-08; see the
   amendment note at the foot of this file). The state where the
   stake is LOCKED on chain but the server was never told, so no
   table exists. The Hall must never leave this state silent or
   dressed as a pending wallet prompt. One line, verbatim copy
   ruled here (the bracket slot is filled from the pending
   record, as in Screen 4's commitment text):
   "Your [10] DYC is locked in escrow, but the table has not
   opened yet."
   Two acts, both always offered: FINISH OPENING (re-derive the
   escrow id from the lock receipt and redo the server handoff)
   and CANCEL AND REFUND (the cancelMatch road, full refund to
   source). The line stands in the Hall until one of the two
   completes - dismissing the sheet never hides a locked stake.

=====================================================
## 9. SCREEN 8 - SET YOUR LIMIT (loss-limit sheet)
=====================================================
P2P-send-panel form idiom, opened from the header strip.
- Set / change / remove a daily cap (DYC input).
- The plain text: "Once your net losses today reach this, the
  staked tables close for you until midnight UTC. Free tables
  and friend practice stay open. Only you can set or change
  this."
- The block state (when a stake would cross it), kind and firm:
  "Your daily limit is reached - the staked tables reopen at
  midnight UTC. Remaining headroom today: [X] DYC." Never
  shaming, never a workaround offer.

=====================================================
## 10. NEW SPRITE MARKS (the only new art, ornament.js road)
=====================================================
Six small single-color symbol elements as medallions, matching
the social-glyph weight: dy-tier-free (open lotus bud),
dy-tier-bronze / -silver / -gold / -diamond (the same laurel
medallion with I-IV notches; color carried by CSS tier classes,
never by the glyph), dy-lock-escrow (the small stake lock).
Faction sigils already exist. Rarity-ladder colors are the tier
color language (bronze/silver/gold/diamond map naturally).

=====================================================
## 11. HONESTY TEXT - THE RULED COPY BLOCK
=====================================================
All money-adjacent copy in the Hall comes from THIS spec (verbatim
copy-block law): the covenant line (2b), the commitment text (5),
the both-stakes line (6), the friend-lock line (7), the three
settlement variants + abort line (8c), the unopened-table line
(8d, amended 2026-09-08), the moved-on cancel line (amended
2026-09-08b), the friend-code reachability line (amended
2026-09-08c), the cross-account line (amended 2026-09-08d), the
seated-elsewhere line (amended 2026-09-10a), the unsettled-pots
header (amended 2026-09-10b), the
limit texts (9). CC never paraphrases money copy; changes are
ruled amendments here.

=====================================================
## 12. WHAT THE HALL NEVER SHOWS
=====================================================
No queue/matchmaking spinner (the lobby IS the matchmaking). No
AI presence inside the Hall (the practice door exits to the
labeled AI game). No chat. No leaderboards (season territory).
No order books/auctions. No opponent balance/history. No
notify-me push (v1). Nothing that implies the house plays.

=====================================================
## 13. BUILD SHAPE (the task cluster this spec governs)
=====================================================
L1 THE SHELL: hall page in the gated area behind the Access
   gate; header strip + covenant line + tier rail + floor +
   standing doors; sprite medallions; nav joined. Reads live
   tables from the match server (M-P1 protocol). Both widths.
L2 THE ACTS: open / take-a-seat / cancel flows wired to the
   M-P4/M-P5 client roads (approve+open, approve+join,
   cancelMatch, persistPending/resume); loss-limit sheet wired
   to the M-P6 ledger words; friend road.
L3 THE BRIDGES: matched moment, in-match clock strip, vanish/
   resume chrome, the dressed settlement strip on the real
   battle screen exit.
L4 THE WALK: owner two-phone ceremony through every door and
   every strip variant at phone width. Device verdict is the
   circulation gate.
Gates riding from MULTIPLAYER_DESIGN v1.1: the A3 redacted view
and the A8 always-on tier remain PRE-OPENING gates independent
of this spec; wire.html stays the dark rig and is never dressed.

=====================================================
## 14. OPEN INPUTS (rule during the pass)
=====================================================
L-N1 The tier rail on phone: horizontal chip scroll (proposed)
     vs a 2x3 door grid above the floor. Rule at L1 device walk.
L-N2 "Open N min" patience line: on (proposed) or off.
L-N3 The FREE door's dollar slot: "no stake" (proposed) vs
     showing "$0.00".
L-N4 Where the Hall's nav entry sits (game chrome + house nav
     chip proposed, mirroring the dashboard's road).

=====================================================
## AMENDMENT 2026-08-27 (v1.1) - THE HALL WEARS THE GAME'S DRESS
=====================================================
Owner-ruled 2026-08-27. Section 0's founding line is amended: the
Hall does NOT compose the website's treasury/store idioms. The Hall,
the lobby and the entire matchmaking flow are the main product; their
UI matches THE GAME, and the game's home and menu screens are the
Hall's ancestor. The bridges (screen 7) sit inside the battle dress
they interrupt. The UI/UX of this room is of extreme importance.
The 2026-08-25 "no mockup needed" ruling is reversed for this room: a
phone-first mockup pass on a design canvas precedes the dress and is
ruled by the owner on a device. Section 13's L1 splits into L1 THE
BONES (function: gate, feed, faces, config, glyphs, layout) and L1b
THE DRESS (the game's chrome on L1's DOM, reskin-in-place, after the
ruled mockups). The ruled copy of section 11 is unchanged. Sections
1-9 remain the FUNCTIONAL spec of every screen; their idiom
references ("store listing card", "faction-chip idiom", "dashboard
card idiom", "P2P-send-panel idiom") are read from v1.1 as the
SHAPE of the element (a repeated card, a filter row, a balance
strip, a reveal-validate-confirm form), not as a visual instruction.

=====================================================
## AMENDMENT 2026-09-08 (S-HALL-L3-FIX-1) - 8d, THE UNOPENED TABLE
=====================================================
RULED by the owner 2026-09-08, following the strand of the same
date: two Bronze locks confirmed on chain (10 DYC each) whose
server-open message was never delivered, leaving no table, no
plaque, and no way back through the UI.

Section 8 gains 8d above. Its one line is money-adjacent copy and
therefore falls under the section 11 copy-block law: verbatim,
never paraphrased, the bracket slot filled from the pending
record. Section 11's enumeration is extended to include it.

The engineering law that accompanies it (not copy, recorded here
so the copy is not read alone): a pending record is cleared ONLY
on the server's own acknowledgement - the {opened} ack, or our
escrowMatchId appearing in the server's {tables} broadcast. A
send that the socket did not carry, a server refusal, and an
unreadable chain all LEAVE the record standing.

=====================================================
## AMENDMENT 2026-09-08b (S-HALL-L3-FIX-2) - THE MOVED-ON CANCEL
=====================================================
RULED by the owner 2026-09-08, following the ghost table proven
in S-HALL-GHOST-TABLE-1: a plaque can outlive its escrow, and its
CANCEL act then promises a refund the chain will not give.

The cancel ceremony staticCalls before it casts, so the refusal
costs nothing - no signature, no gas. When that read-only call
reverts AND the chain confirms the escrow is no longer OPEN, the
error state carries this line, verbatim:

  "this table is no longer cancellable - the match has moved on"

It is shown ONLY on that confirmation. A revert for any other
reason keeps the generic message - the Hall never claims to know
why when it does not. Decoding the escrow's custom errors is a
separate polish item and is deliberately NOT done for this line.

=====================================================
## AMENDMENT 2026-09-08c (S-HALL-CODE-LOOKUP-1) - THE FRIEND CODE'S REACHABILITY LINE
=====================================================
RULED by the owner 2026-09-08. The friend code no longer reads the
broadcast list; it asks the server ({lookup} -> {lookup-result},
W3-LOBBY-DOORS-1). That introduces a third outcome the road never
had: the server may not answer at all.

The Hall must never report silence as "no such code" - that would
tell a player their code is wrong when it is fine. When the lookup
gets no answer (a dead socket, the ~5s bound, or a superseding
lookup), the sheet carries this line, verbatim:

  "could not reach the table server - your code is fine, try
  again in a moment"

It is a reassurance line on a money road, so it is enumerated in
section 11 and machine-proven like the rest. Shown ONLY on no
answer; a server that answers "no such code" keeps the existing
unruled line ("no table found for that code - ask your friend to
re-share it"), which is untouched by this amendment, as is "that
code is not a staked table". The code entry survives every
outcome so the player can retry without retyping.

=====================================================
## AMENDMENT 2026-09-08d (S-HALL-ACCOUNT-1) - THE CROSS-ACCOUNT LINE
=====================================================
RULED by the owner 2026-09-08. The Hall now follows the wallet: a
MetaMask account switch re-keys the Hall's identity to the new
account. Identity and the pen must never diverge on a money site.

One consequence needs ruled words. Anything prepared for account
A - an open ceremony, a join, a cancel, a settle slip bound to
A's seat - can no longer be signed once B holds the pen. The Hall
refuses to sign it, and the refusal must never read like a loss:
the stake is not gone, it is reachable from the other account.
Verbatim:

  "this was prepared for another account - switch back to
  [0xA...] to finish it"

The bracket slot is the address the work belongs to. Enumerated
in section 11: it stands between a player and locked money.

TWO COMPANION LINES, RULED HERE AS NOT SECTION 11:
- "account changed - the Hall is now following [0xB...]" is
  ORDINARY copy - operational, no money claim, the reconnect
  card's register.
- The disconnect-to-empty return has NO line at all. The connect
  card already says what a disconnected wallet means; a quiet
  return must stay quiet.

MID-BATTLE (ruled with its reason): the battle SURVIVES a switch
- the session is not torn down while a match is live, because a
wallet click must never cost a forfeit - but the settle cast is
refused with the line above. The reason is the asymmetry: an
unsettled slip is not time-critical (the chain refunds both seats
after 24 hours), while a forfeit is immediate and irreversible.
The re-key is DEFERRED, not waived: the moment the battle ends,
if the wallet no longer matches the session, the switch runs then.

=====================================================
## AMENDMENT 2026-09-09b - THE EMPTY ROOM'S TRUTH LINE
=====================================================
Owner-ruled 2026-09-09, in S-HALL-DRESS-3. Screen 3's truth line is
replaced. It is NOT promoted into section 11: section 11 stays defined
as the MONEY-ADJACENT ruled copy, and this line is a truth about who is
in the room, not about a stake. copyproof therefore does not grow an
entry and stays at its measured 46.

  OLD: "No one is seated right now - because every opponent here is a
        real person."
  NEW: "No warrior is seated - yet. Open the first table, or summon
        someone you already trust."

The old line stated a fact and stopped; the new one states the fact and
names the two ways out, which are the two doors the same screen already
carries (OPEN A TABLE AND WAIT, CHALLENGE A FRIEND). mp/hall.js carries
the new words byte-for-byte.

=====================================================
## AMENDMENT 2026-09-10a (S-HALL-ELSEWHERE-1) - THE SEATED-ELSEWHERE LINE
=====================================================
Owner-ruled 2026-09-10, on the evidence of S-HALL-TAKEOVER-1 (road 7/8,
check D2c): a second authed session of an address that holds a live seat
was shown the empty room and the words "No warrior is seated - yet." True
of the floor, false of the player, at the player's most anxious moment.

THE CRITERION THIS AMENDMENT RECORDS (a criterion, not an exception):
section 11 holds the lines that tell a player what to believe about a
stake they hold, whether or not the line names a number - money-adjacent
by consequence. The friend reachability line (2026-09-08c) is already
such a line. The empty-room line (2026-09-09b) stays outside: its reader
holds no live stake. This line's reader does - the stake is in a battle
they cannot see.

  "Your warrior is already seated - the battle is live in another window."

It renders ONLY on the server's word: the match server sends an additive
`seated: { matchId, seat }` on the {tables} frame that session already
receives, and only when the address holds a live seat AND this session is
not the one holding it (W3-ELSEWHERE-1). The Hall never infers it from a
table count or a local flag, and never remembers it: the room-end
broadcast drops the field and the line goes with it on that same frame.

It is a STANDING line beside the covenant, not a replacement for the
empty-room line alone - the empty room renders only when the floor is
empty, and a seated player deserves the truth on a busy floor too. While
it is up, the empty-room truth line is suppressed so the two never
coexist. No act rides on it in this rung; moving a live seat between tabs
is its own future scope.

=====================================================
## AMENDMENT 2026-09-10b (S-HALL-SLIP-LIST-1) - THE UNSETTLED-POTS HEADER
=====================================================
Owner-ruled 2026-09-10, on the evidence of S-HALL-SLIP-SCOPE-1 (check P3c):
the lobby home surfaced only the NEWEST unsettled slip, so an uncast WIN
could sit invisible behind a later uncast draw until that one settled. A
player could be owed a pot and not know it.

It joins section 11 by the 2026-09-10a criterion - a player owed a pot,
told where to collect it - money-adjacent by consequence and by mention
both.

  "You have [N] unsettled pots waiting - each one can be collected here."

[N] is the live count, rendered as a numeral. The header appears ONLY at
TWO OR MORE: at one slip the lone-slip markup stands exactly as it did
before this amendment, and no singular form is ever ruled or rendered.

The home shows every unsettled slip the player holds, NEWEST FIRST, each
with its own ruled settlement line and its own cast. A cast on one row
settles that row alone; the list re-renders one shorter and the header
disappears at exactly one. Inside a live match nothing changes: only a
slip whose matchId is THAT match renders there (S-HALL-SLIP-SCOPE-1).

=====================================================
## AMENDMENT 2026-10-11 (SITE-AUDIT-1 batch 2) - THE REFUND IS A BUTTON; PLAIN WORDS
=====================================================
Owner-ruled 2026-10-11 on the SITE-AUDIT-1 audit. Two facts drove it:
(1) StakeEscrow's abortMatch is a CALL someone makes - nothing refunds
"automatically"; anyone may make it once 24 hours have passed since the
JOIN (matchedAt), on a MATCHED match, refunding both stakes; (2) the
contract cannot tell a decided-but-uncollected match from an undecided
one, so after 24 hours a decided pot can be refunded instead of paid.
Every line below replaces the one quoted before it (section 11 above
stands as the record of what it said).

THE COMMITMENT (5) - opener sheets. Was: "Your [50] DYC locks in escrow
now. It returns in full if you cancel before anyone sits, or on a draw.
The winner takes the pot minus the 5% platform fee. If a finished match
is somehow never settled, the chain refunds both players automatically
after 24 hours - locked stakes can never be stranded." Now:

  "Your [50] DYC locks in escrow now. It returns in full if you cancel before anyone sits, or on a draw. The winner takes the pot minus the 5% platform fee. If a match is never settled, either player can refund both stakes here, 24 hours after it started - locked stakes can never be stranded."

THE COMMITMENT - joiner sheets (NEW: a joiner cannot cancel; their lock
starts the match):

  "Your [50] DYC locks in escrow and the match begins. A draw returns it in full. The winner takes the pot minus the 5% platform fee. If a match is never settled, either player can refund both stakes here, 24 hours after it started."

THE RESULT STRIP (8c). The draw line, was "A draw - both stakes return in
full.", now:

  "A draw - both stakes return in full once either player collects the refund."

The abort line, was "unclaimed pots refund both players automatically
after 24 hours.", is RETIRED and replaced per result:

  WIN:  "Collect within 24 hours of the match start - after that, either player can refund both stakes instead."
  DRAW: "Either player can collect the refund now."
  LOSS: no line, and NO refund is ever offered on a stored loss.
  ERROR (the result could not be signed): "The result could not be confirmed. 24 hours after the match started, either player can refund both stakes here."

THE ACT (8c, was "CAST SETTLE" / "casting..."): a win reads "COLLECT [95]
DYC", a draw "REFUND BOTH STAKES", and while the wallet is open "confirm
in your wallet...".

YOUR STAKES (NEW) - every escrow the player is in that is still OPEN or
MATCHED, read from the CHAIN (no server, no event logs, no local
storage), on the Hall home AND the non-holder gate screen. Its lines:

  "Your stakes"
  "Your [10] DYC table #[27] is waiting for an opponent."   [Cancel and refund] - the opener only
  "Your [10] DYC is locked in match #[31]. Refund opens in [3h 10m]."   [REFUND BOTH STAKES], disabled until 24h
  "Match #[31] was never settled - either player can refund both stakes now."   [REFUND BOTH STAKES]
  "You lost match #[31] - the winner collects the pot."   (no button)
  "Refund opens 24 hours after the match started - in [3h 10m]."   (a refund tried early, refused by the dry run)
  "Couldn't read your stakes from the chain"

A stored win or draw shows the result strip's own lines and act. Every
action is DRY-RUN first (a doomed call never reaches the wallet).

THE RESUMED JOIN (was "a seat you started is no longer joinable - your
stake is refundable on chain."), now split by what the escrow says:

  "a seat you started was taken or closed - nothing was locked, your DYC is still in your wallet."
  "that match has already finished - check your wallet."

THE DAILY LIMIT (9). The words now follow the server's ledger exactly
(the UTC day; NET - earlier wins offset losses; friend challenges
included; blocked when a stake would PASS the limit). The setting text,
was "Once your net losses today reach this, the staked tables close for
you until midnight UTC. Free tables and friend practice stay open. Only
you can set or change this.", now:

  "Staked tables (friend challenges included) close for you whenever a stake would take today's net losses past this limit. Wins earlier in the day count against losses. The day resets at midnight UTC. Free tables stay open. Only you can set or change this."

The block, was "Your daily limit is reached - the staked tables reopen at
midnight UTC. Remaining headroom today: [X] DYC.", now:

  "This stake would take you past your daily limit - you can still lose [X] DYC today. It resets at midnight UTC."

The room left (header + sheet): "[X] of [Y] DYC left before your limit".

PLAIN WORDS. Header "Liquid" -> "Your DYC" (the pre-flight "Your DYC:");
the tier note "insufficient liquid DYC" -> "not enough DYC"; "reading the
gate..." -> "Checking your Torana..."; "The gate is not answering right
now" -> "Couldn't check your Torana just now". The escrow's errors in
plain words: "this table is no longer open" (NotOpen), "you can't join
your own table" (SelfMatch), "this private table is for another wallet"
(NotExpectedOpponent), "that stake isn't allowed" (BadStake), "refund
opens 24 hours after the match started" (TimeoutNotReached), "this match
is already settled or refunded" (NotMatched), "only the player who opened
this table can cancel it" (NotOpener); anything else: "the wallet step
didn't go through - nothing moved; try again". The match server's own
words are translated in the Hall: a result it could not sign reads the
ERROR line above; "the referee cannot read the chain" reads "The table
server couldn't check the chain - try again in a moment."

THE GATE SCREEN gains the free road (FREE-PLAY-1's screen, amended):

  "Play solo (free) →"

On Polygon it carries the rite's own pass straight into the game; on any
other network it goes to the rite, which switches the network first. No
analytics on the Hall.

CONCEDE is REMOVED: the match server plays "concede" as a Pass (MULTI-
PLAYER_DESIGN A1), so the button only duplicated "Pass round" while its
name promised more.

## AMENDMENT 2026-12-02 (HALL-WALKOVER-1) - THE 2-MINUTE WALKOVER
=====================================================
Owner rulings R1-R9 (2 Dec 2026). WORDING APPROVED by the owner (2 Dec 2026,
HALL-WALKOVER-1b), with the two "paying" lines changed from "in about 2
minutes" to "in 2 to 3 minutes" (the keeper runs every 60 s and casts on the
first cycle at or after 2 minutes from signing); the 10-minute fallback button is
approved too. Pinned by mp/copyproof.js (doc -> mp/hall.js).
Every number on these screens is the MATCH SERVER's: the countdown is drawn
from the server's remaining time (display only), and every result comes from
the server. Phone portrait first; the lines sit in the battle's status strip
(above the board) and in the result strip, in the house style - no new colours.

THE PRESENT PLAYER, while the opponent is away (R1; m:ss counts down):
- Opponent disconnected. The win is yours in [1:58].

THE ABSENT PLAYER, back in time (R2), for a few seconds:
- You're back - the match goes on.
- Away [1] of [3] times - [0:42] of [3:00] used.

THE RESULT - walkover (R4/R8, staked and free):
- Your opponent did not come back in time - you win by walkover.
- You were away too long - your opponent wins by walkover.
- You left the match more than 3 times - your opponent wins by walkover.
- You were away for 3 minutes in total - your opponent wins by walkover.

THE RESULT - both away, or a server restart (R4/R7):
- Both players were away too long - the match is a draw.
- The match was cut short by a server restart - it is a draw.

WHILE THE KEEPER PAYS (R6/R7) - no button; the strip reads the escrow every
15 seconds and turns to "paid" when it is settled:
- The pot is yours - [95] DYC. Nothing to press: it reaches your wallet in 2 to 3 minutes.
- Both stakes come back in full, with no fee. Nothing to press: the refunds reach both wallets in 2 to 3 minutes.
- Paid - [95] DYC is in your wallet.
- Refunded - both stakes are back in full.
A loser of a staked walkover keeps today's line ("You lost this match - the
winner collects the pot."). If the keeper has not paid 10 minutes after the
slip arrived, today's COLLECT / REFUND BOTH STAKES button returns.

THE LOBBY (R9) - the seated line (amendment 2026-09-10a) gains its act, and
the doors shut while the player is seated:
- Return to your match
- Finish your match first - return to it above.
- Your match moved to your other window.
- You were away too long. The result will show here as soon as it is decided.


## AMENDMENT 2026-12-06 (HALL-CARDS-1) - A FORGE DECK AT A STAKED TABLE
=====================================================
Owner rulings Q1-Q11 (5 Dec 2026; Q11 = these words) and R1-R3 (6 Dec 2026);
WORDING and LOOKS APPROVED by the owner (6 Dec 2026), with two picture fixes of
6 Dec: the dropped-deck notice sits in the BOTTOM HALF of the match screen (below
the mulligan's cards, its KEEP DESTINY button and the line under it, on the solid
plate of the walkover line), and a Forge rule's reason shows with its first
letter capitalised. Pinned by mp/copyproof.js (doc -> mp/hall.js).
STAKED tables only (free tables are unchanged). A player with no sealed Forge
deck for the chosen faction runs today's road exactly. With one, the Hall asks
the match server to check the cards BEFORE any wallet call; the server answers
with codes only and the Hall shows these words, in the sheet's own act slot (no
new sheet, no new title). [Card] = the card's display name from the site
registry. Every refusal offers the launch deck and a way out that locks nothing.
Nothing about any deck is shown to the other player, and there is no "custom
deck" mark anywhere.

WHILE THE CARDS ARE CHECKED:
- Checking your cards…

A REFUSAL (each with the two buttons below):
- This wallet doesn't hold [Card]. Play with the launch deck, or change your deck in the Forge.
- [Card] can't go in a deck. Only wave cards bought from the Store or the card sale can be put in a deck. Cards earned in the game stay on hold.
- [Card] is already in another match. Play with the launch deck, or wait for that match to end.
- We couldn't check your cards just now. Play with the launch deck, or try again later.
A Forge rule (size, a card listed twice, the faction, the composition): the
Forge's own reason, its first letter capitalised, then:
- [A deck needs exactly 22 cards] - fix it in the Forge, or play with the launch deck.
The buttons:
- Play the launch deck
- Try again later
"Play the launch deck" continues the ceremony with no deck; "Try again later"
closes the sheet - nothing was asked of the wallet and nothing is locked.

THE OPENER, when its cards fail after its stake is locked (Q3) - the sheet keeps
the ruled 8d title, THE TABLE HAS NOT OPENED:
- Your stake is locked, but your cards couldn't be confirmed. Open the table with the launch deck, or cancel and get your stake back.
- Open the table with the launch deck
- Cancel and get your stake back
(the first re-opens the SAME escrow with no deck; the second is today's cancel road)

THE SEAT THAT DROPS AT JOIN (Q1/Q2) - its own one line, during the dealing beat
and the mulligan, in the bottom half of the screen; the other player is never told:
- A card in your deck couldn't be confirmed, so you play the launch deck this match. Nothing else changes.

## AMENDMENT 2026-12-07 (COMMUNITY-1) - THE LEADERBOARD
=====================================================
Owner rulings of 7 Dec 2026 (stage 1a: the counting, on the match server; stage 1b:
this page). WORDING and LOOKS APPROVED by the owner (7 Dec 2026, 21:12). Pinned by
mp/copyproof.js (doc -> mp/leaderboard.js; the title and tagline -> mp/leaderboard.html).
A new page, mp/leaderboard.html, reached from the Hall's nav ("Leaderboard"). It is
READ ONLY: its rows come from the match server's GET /board, your row from GET
/board/me; the connected wallet is only read (eth_accounts), never asked for
anything. Two boards (Free Hall, Staked Hall), the current IST week, an optional
faction filter. Each row: the rank (a plain number), the player's name and short
address, the faction's emblem (and its name on a wide screen), the wins; the top
three ranks in gold. Your row is pinned at the TOP and also shown in its place in
the list; "Find my rank" scrolls to it. Not shown: no Season label or switch, no
Quests or Giveaways tabs or side cards, no bottom tab bar, never a sample row.
The Hall sends the player's game name ({type:"name"}) to the server once per
session per address, after sign-in. "← The Game" stays the Hall's link
(../game/index.html, the game's main menu).

THE HERO:
- Leaderboard
- Four factions. One arena.

THE SWITCH, THE WEEK AND THE FILTER:
- Free Hall
- Staked Hall
- This week · [7–13 Dec]
- All
- Find my rank

YOUR ROW, WHEN IT CANNOT BE SHOWN:
- Connect your wallet in the Hall to see your rank.
- You have no counted match this week.
- You have no counted [Faction] match this week.
(the second with no faction filter; the third with one, naming it, e.g. "You have no
counted Devas match this week.")

THE BOARD:
- No matches yet this week.
- The leaderboard can't be reached just now.
(an empty week shows ONLY its one line - no line about your row; a board that
cannot be reached shows its one line and no rows)
