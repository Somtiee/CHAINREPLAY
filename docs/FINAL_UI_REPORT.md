# Final Execution 02: UI, UX and responsiveness report

**Date:** 2026-12-20. **Scope:** product-experience redesign of `apps/web` only. The API, CLI engine, contracts, replay logic and network architecture are unchanged (`git diff` of `apps/api`, `packages/` and `contracts/` is empty). The only CLI change is user-visible help text ("Task 06 PROVEN" removed).

Every result below was produced by running the commands listed in §6 on this machine. Nothing is estimated.

## 1. What changed

| Area | Change |
|---|---|
| Design system | `apps/web/src/styles.css` rewritten: graphite dark theme (default) and off-white light theme, both from one token set. Indigo for interaction, teal for success, amber for warnings, red for failures. Mono for technical elements; one spacing, radius and border scale. Reduced-motion and print styles. No external fonts or assets |
| Components | `ui.tsx`: accessible `Tabs`/`TabPanel` (WAI-ARIA: arrows, Home/End, roving tabindex), focus-trapping `Dialog` (Escape, scroll lock, bottom sheet on phones), `ExplorerLink`, `Hash` with explorer links, `Pill`, `Metric`, `Bar`, BigInt-safe number formatting |
| Shell | Grouped sidebar (Debug / Evidence / Reference), mobile drawer with focus management and `inert` when closed, breadcrumbs, quick tx lookup, shared cached ME status probe |
| Landing | New page: hero ("Transactions fail. Know exactly why."), interactive product preview (4 recorded scenes, labelled "recorded demo", pauses on hover/focus, static under reduced motion), problem, workflow pipeline with evidence tiers, Inspect / Replay / ReplayCapsule / ReleaseGuard / ME sections, real screenshots of this console, CLI block, footer. No statistics, adoption numbers or fake activity |
| Console | Lookup with recorded examples, five-step flow, **On-chain evidence** card that re-reads both registry records live (`isAnchored` / `isAttested`) with explorer links, ME status, capsule and run tables |
| Inspect | Failure first: a banner with the decoded custom error, a plain-language explanation from the real contract source, "How to fix" and the exact revert line. Status, gas used/limit bar, value, nonce, block and time as metrics. Explorer links for tx, addresses and blocks |
| Replay Studio | Verdict banner (MATCH / DIVERGENT / NOT_COMPARABLE, "expected vs actual"), on-chain vs local comparison with gas delta, deduplicated reasons, original transaction, the environment actually applied (read-only, because the API takes only a hash; editable what-if inputs are not offered because they do not exist; what-if runs live in ReleaseGuard, tier D) |
| ReplayCapsules | Library first; detail with integrity checks (hash, signature, live anchor read); offline replay; download; import & verify with plain-language tamper/size/schema errors; secret-scan preview before create |
| ReleaseGuard | Baseline → candidate version cards with presets, verdict banner, per-check cards, per-scenario gas table with deltas, findings, ABI changes, signed report. Attestation status is read live from ReleaseAttestor for the run's own report hash; a new run is shown as "not attested" and is never shown as attested because an earlier report for the same build was |
| ME Network / CLI & API | Status grid, deployed contracts with explorer links, endpoint counters, known network behaviour; new CLI & API reference page with real commands (Windows cmd) and the real endpoint list |

## 2. Mandatory fixes

| Fix | Result |
|---|---|
| A. Console `.kv` collapse at 1024–1280 px | `.kv` uses `minmax(7.5rem, 34%) minmax(0, 1fr)`; cards are size containers and stack the key/value under 400 px card width; grids use `auto-fit` with `min()`. Verified at 1024 and 1200 px (and in `console-laptop-1024.png`, `console-laptop-1280.png`) |
| B. Replay Studio overflow at 320 px | Comparison collapses to stacked rows; form row stacks under 560 px. Live replay results at 320 px: `scrollWidth = 320` for MATCH and DIVERGENT |
| C. Decoded failure on the overview | `ZeroAmount()` shown in the failure banner with the explanation, the fix and `VaultV2Fixed.sol · if (amount == 0) revert ZeroAmount();`. Explanations exist only for the three errors the contract defines (`ZeroAmount`, `WithdrawalNotAllowed`, `TransferFailed`); no AI service |
| D. Internal phrases and test entries | "Task 06 spike" and similar removed from all user-visible text (web and CLI help). Local `data/` demo capsules and 16 test runs archived to `data/_archive-2026-12-20/` (gitignored, not deleted); the library now holds the real evidence capsule `sha256:a8ea…a46b` (verified VALID). Numbers use thousands separators; hashes are shortened with copy and explorer actions |
| E. ME explorer links | `https://www.explorer-testnet.me/{tx,address,block}/…`. Each shape returned HTTP 200 for the real records (curl). The in-app browser pane refused to open the explorer, so the pages' content was not inspected visually |
| F. CSP inline theme script | The inline script was moved to `apps/web/public/theme-init.js`, loaded with `<script src>`. Served CSP is unchanged (`script-src 'self'`, no `unsafe-inline`). Browser runs logged **0** CSP violations and **0** console errors |

## 3. Responsive and browser results

Tool: `scripts/ui-check.mjs`. No npm dependencies: it drives the installed Microsoft Edge (headless) through the Chrome DevTools Protocol, using Node's built-in WebSocket. Nothing is imported from another project.

- **Matrix:** 9 routes (landing, console, inspect revert, replay, capsules, ReleaseGuard, network, CLI & API, 404).
  - Dark theme at 320, 375, 390, 430, 768, 1024, 1200, 1440 and 1920 px.
  - Light theme at 320, 768, 1024 and 1440 px.
  - 117 checks in total.
- **Each check records:**
  - document overflow (`scrollWidth > innerWidth`);
  - any element extending past the viewport that is not inside a scroll container;
  - console errors, CSP violations and uncaught exceptions;
  - the applied theme;
  - interactive elements under 24 × 24 px below 768 px (WCAG 2.2 target size).
- **Interactions:**
  - arrow-key tab navigation on Inspect;
  - mobile drawer: opens, moves focus inside, closes on Escape;
  - no CSP violations during the interactions above;
  - 8 live states: Replay MATCH and DIVERGENT, ReleaseGuard FAIL and PASS, each at 1440 and 320 px.
- **ME RPC use:**
  - Live reads (network health, anchor/attestation state) run once per URL per run, and repeats are answered from an in-memory cache.
  - Fork replays and ReleaseGuard runs are cached per request body, so the 320 px states reuse the 1440 px results.
  - Recorded fixtures were used for Inspect.

**Final run:** see `artifacts/final-ui/ui-check-output.txt` and `ui-check-results.json`.

| Measure | Result |
|---|---|
| Route × width × theme checks | **117 / 117 pass** |
| Document horizontal overflow | **0** |
| Elements past the viewport | **0** |
| Console errors, CSP violations, uncaught exceptions | **0** |
| Tap targets under 24 px (phones) | **0** |
| Interaction checks (tabs, drawer, CSP, 8 live states) | **11 / 11 pass** |
| Live states | Replay `0x57a8…9b2f` **MATCH**, replay `0x6460…2f34` **DIVERGENT**, ReleaseGuard Broken **FAIL**, Fixed **PASS**; each at 1440 px and at 320 px with `scrollWidth` = viewport |
| Screenshots | 24 listed + `console-mobile-nav-open.png` |
| Browser | Microsoft Edge (Chromium), headless |
| Uncached requests to live endpoints | 14 (ME health and registry reads, the 2 fork replays, 2 local ReleaseGuard runs); 196 repeats served from the run cache |

Defects found by the tool or by looking at the screenshots, and fixed before the final run:

1. Inspect at 768/1024 px: 51 px of horizontal overflow. The failure banner's grid auto-placed its text into a zero-width third column. Text is now pinned to column 2.
2. Five-step flow wrapped 4 + 1 at 1024 px. It is now 5 columns from 700 px up and a stacked list below that.
3. Replay "Why" showed the Ethermint gas-accounting note twice (as a reason and as a known difference). Repeats are now dropped.
4. Tap targets under 24 px on phones (footer links, proof links, text links, checkboxes, the 404 link). Fixed: min-height 24 px; the 404 action is now a button.
5. Full-page captures showed the sticky sidebar ending at the first viewport. The shell now paints the sidebar column.
6. The landing page's screenshot cards were empty. Real crops of this console are now in `apps/web/public/shots/`.

## 4. Accessibility (WCAG 2.2 AA) measures

- **Landmarks:** banner, nav, main and footer, with one `h1` per page.
- **Labels:** labelled forms, with errors announced via `role="alert"`. Copy actions announce through `aria-live`.
- **Tabs:** keyboard tabs (WAI-ARIA pattern).
- **Dialog:** focus trap, Escape, focus return, and a bottom sheet on phones.
- **Mobile drawer:** `inert` when closed.
- **Focus:** visible `:focus-visible` ring in both themes.
- **Motion:** `prefers-reduced-motion` disables animation and the preview auto-cycle.
- **Colour:** status is never colour-only; each badge carries a text label.
- **Contrast:** colour tokens were chosen for AA text contrast on their surfaces. Contrast was **not** measured with an automated contrast checker in this run.

## 5. Screenshots (`artifacts/final-ui/`)

| File | What it shows |
|---|---|
| `landing-desktop.png`, `landing-desktop-light.png`, `landing-mobile.png` | Landing, 1440 dark/light, 390 |
| `console-desktop.png`, `console-desktop-light.png`, `console-laptop-1024.png`, `console-laptop-1280.png`, `console-mobile.png`, `console-mobile-nav-open.png` | Console at 1440, 1024, 1280, 375, and the open mobile drawer |
| `transaction-detail-revert.png`, `-light.png`, `-mobile.png` | Error/revert state: `withdraw(0)` → `ZeroAmount()` from recorded fixtures (labelled RECORDED) |
| `replay-studio-match.png`, `replay-studio-divergent.png` (+ `-320`) | Live fork replays: `0x57a8…9b2f` MATCH at 70,379 gas; `0x6460…2f34` DIVERGENT (gas 1,000,000 on-chain vs 21,455 local, Ethermint failed-tx gas accounting) |
| `capsules.png`, `capsules-mobile.png` | Library with the real evidence capsule |
| `releaseguard-fail.png`, `releaseguard-pass.png` (+ `-320`) | Real local runs: VaultV1 → VaultV2Broken FAIL, VaultV1 → VaultV2Fixed PASS; live attestation status of each new report |
| `network.png`, `developers.png`, `not-found.png` | Reference pages and the 404 state |

## 6. Commands (Windows Command Prompt)

```bat
pnpm build
pnpm typecheck
pnpm test
pnpm contracts:check
set API_PORT=8797 && pnpm start
:: second window
set CHAINREPLAY_WEB_URL=http://127.0.0.1:8797&& set UI_CHECK_LIVE=1&& node scripts\ui-check.mjs
```

Gate results on the final code: `pnpm build` exit 0; `pnpm typecheck` exit 0; `pnpm test` **245 passed, 8 skipped** (253; same as before the redesign); `pnpm contracts:check` all passed (no PUSH0, decoder self-test 7/7).

## 7. Not done or not verified

- **Wallet signing:** not exercised in a browser wallet in this pass. The anchor and attest dialogs were restyled; their logic is unchanged.
- **Contrast:** not measured with a tool.
- **Screen readers:** no NVDA or Narrator pass.
- **ME explorer pages:** links return HTTP 200, but the page content was not viewed (the in-app browser refused the site).
- **Browsers:** only Microsoft Edge (Chromium) was tested. Firefox and Safari were not tested.
- **GitHub links:** hidden because no repository URL is configured (`REPO_URL = null` in `apps/web/src/facts.ts`). Set it once the repository is public.

## 8. Fit and alignment pass (follow-up, 2026-12-20)

The owner reported that some elements still did not align or fit their containers. Every page was re-captured in viewport-height slices at 1440, 1024, 768 and 390 px and reviewed by eye. Review mode: `set UI_CHECK_AUDIT_DIR=<folder>` with `node scripts\ui-check.mjs`. The automated matrix also gained a "spill" check: content wider than its own bordered or filled box.

Fixed:

| Page | Defect | Fix |
|---|---|---|
| All | Hashes rendered as "0×30fe…" (the system Inter font turns `x` between digits into a multiplication sign) | Contextual ligatures disabled |
| Landing | Product preview had a fixed 460 px body, leaving a blank band under shorter scenes | Scenes share one grid cell; the window is as tall as the tallest scene |
| Landing | ME grid: 6 cells in 4 columns left a large empty block | 3 × 2 (2 columns on tablets, 1 on phones) |
| Landing | Footer grid wider than the page container | Footer uses the same container padding |
| Landing | Terminal block clipped long commands | Commands reflowed with `^` continuations and wrapped (option-first `inspect` form verified with the CLI) |
| Landing | Mono side paragraphs; a heading leaving a single word on the last line | Body font; balanced heading wrap |
| Landing | ReleaseGuard mock: third column headed "Gas Δ" but showing status changes, and cut off on phones | Header renamed "Change"; cells wrap |
| Landing (phone) | Preview tab strip cut off; nav button reduced to an icon; pipeline tier badges stretched full width | Short tab labels; "Console" label; badges keep natural width |
| Landing | Nav item "Docs" and button "Read the docs" opened the CLI & API page | Renamed "CLI & API" and "CLI & API reference" |
| Console | Inspect button arrow greyed out by the search-icon style | Style limited to the search icon |
| Console, Replay, Capsules, CLI & API | Side-by-side cards ended at different heights; card heads with and without a badge misaligned | Cards stretch to equal height; card heads have a common minimum height |
| Console (phone) | Example hashes doubly truncated ("……"); status badges stretched across table cells | Text wraps; values keep natural width |
| Inspect | "1,000,000 / 2,00…" cut off in the gas metric; detail labels sat above their values | Metric values wrap; labels vertically centred |
| Inspect, Replay, Capsules | Collapsible sections had no open/close marker | Chevron added |
| Capsules | Unstyled system "Choose File" button | Themed file button |
| ME Network | 6 status cells in 5 columns left an orphan | 3 × 2 (2 columns on phones); raw TraceTx probe text labelled "Probe response" in muted text |
| CLI & API | Tier badges squeezed to "Tier"; fifth command card alone beside an empty cell | Fixed badge column; a lone last card spans the row |
| Screenshots | Landing screenshot cards captured blank (lazy images never scrolled into view) | The check script loads images before capturing |

The results in §3 were re-run after this pass and after the wallet button: 117/117 layout checks, 13/13 interaction checks, 0 console or CSP errors (see `artifacts/final-ui/ui-check-output.txt`).

### Wallet

The console works without a wallet: inspect, replay, capsules, verification and ReleaseGuard are read-only or local. A browser wallet (EIP-1193, e.g. Rabby) is used only to publish a record on ME:

- **Anchor** on an opened capsule that is not yet anchored;
- **Prepare attestation** on a ReleaseGuard PASS whose report is not yet attested.

The wallet signs and sends; CHAINREPLAY prepares calldata and never signs. The library's only capsule and the attested PASS report are already on-chain, so neither of those buttons shows in the current local data.

### Top-bar wallet button (added at the owner's request)

Every console page now has a wallet button in the top bar, beside "Inspect tx". It is optional: nothing else requires it.

- **No wallet installed:** "Connect wallet" opens a panel. The panel says no wallet was detected, that a wallet is needed only to publish on ME, and links to the two places it is used.
- **Wallet installed, not connected:** "Connect wallet" sends one `eth_requestAccounts` request. Page load uses only `eth_accounts`, which never opens a wallet popup.
- **Connected:** the button shows the short address and a status dot (green on chain 400). On another chain it says "Wrong network", and the panel offers "Switch to ME testnet", using the chain config from `/v1/meta`. The panel shows the account, the network and the MEC balance (one `eth_getBalance` read through the wallet).
- **"Disconnect from this app":** clears the account in CHAINREPLAY and remembers that across reloads. EIP-1193 has no disconnect, so the panel says to revoke the permission in the wallet itself.
- **Shared state:** the button and the Anchor / Prepare attestation dialogs now use one wallet store. A connection made in one place shows everywhere.
- **Dialogs:** they now render into `<body>`, so a dialog opened from the sticky top bar covers the whole page.

How it was tested: the headless browser has no wallet, so two interaction checks were added to `scripts/ui-check.mjs`.

- The no-provider panel: it opens, focus moves inside, and Escape closes it.
- A **mock EIP-1193 provider**, injected into that test page only:
  - it starts on chain 0x1, then connects, shows "Wrong network", switches to 0x190, and shows the balance;
  - the connection carries over to the ReleaseGuard page at 375 px with no overflow;
  - disconnect persists after a reload;
  - no `eth_sendTransaction` call is made, and the mock rejects any that is.

Screenshots: `wallet-none-detected.png`, `wallet-connected-mock.png`, `wallet-connected-mock-mobile.png`. **Not tested with a real Rabby wallet:** that needs the owner's browser.
