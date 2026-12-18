# Task 10 — API and web console implementation notes

**Date:** 2026-12-18. **Code:** `apps/api/`, `apps/web/`. **Status: PASS** (see `docs/CONTINUE_HERE.md` progress log).

## API (`apps/api`)

- Fastify 5 on `127.0.0.1:8787` (env `API_HOST` / `API_PORT`). Same-origin only; strict CSP on every response
  (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`),
  `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.
- Bundled with rolldown to `apps/api/dist/server.js` (`pnpm api:build`); serves the built SPA from `apps/web/dist`
  with path-traversal protection and SPA fallback for client routes.
- Errors: `{ error: { code, message } }`; zod validation everywhere; body limits 1 MB (capsule upload 20 MB via
  base64/octet-stream, ReleaseGuard artifact upload 2 MB). No passthrough RPC; read-only adapter only
  (EndpointPool ≤ 4 rps, disk cache under `data/cache`). No secrets in logs; request logs keep method + path only.
- Services (`src/services.ts`) call `@chainreplay/core` directly; injectable for tests. File storage under `data/`:
  `capsules/` (Task 07 store), `replays/<hash>.json`, `traces/<hash>.json`, `releaseguard/<reportHash>.json`.
  Recorded-fixture mode (`recorded=1`, or `CHAINREPLAY_OFFLINE=1`) uses the Task 04 recorded channels and labels
  results RECORDED.
- Routes as listed in `apps/api/README.md`.

## Tier-A decoding

`apps/api` registers the compiled `VaultV2Fixed` artifact from `contracts/out/VaultV2Fixed.sol/VaultV2Fixed.json`
against the deployed address `0xf9Ac164420c6aCD08C921b68E1b1DE715023aFCc` (from `docs/RUN_RECORDS.md`) when it calls
`inspectTransaction`. `inspect.test.ts`-style decoding therefore works in the console: the recorded Task 03 revert
`0x6460…2f34` decodes as `withdraw(uint256) 0` with the parent-state `eth_call` revert `ZeroAmount()` (`0x1f2a2005`),
labelled approximate. Transactions targeting other addresses are not decoded with it (`abiRegisteredForAddress: false`);
the API never guesses an ABI. If the artifact is not built (`forge build`), inspection still works without decoding.

## Theme default

Graphite dark is the documented default on first visit; the viewer's explicit toggle choice is stored in
`localStorage` (`chainreplay.theme`). All `ThemeToggle` instances share one store so the sidebar and mobile drawer stay
in sync. The OS `prefers-color-scheme` is not used to override the default.

## Tier-B trace with tier-C fallback

`GET /v1/tx/:hash/trace` first calls `TraceTxClient.traceTransaction(hash, { tracer: "callTracer" })` (tier B,
`source` records endpoint transport/host/fingerprint and recorded flag). If TraceTx is unavailable the API runs
`replayForkTransaction(hash, { evm, captureLocalTrace: true })` (new core option: loopback Anvil
`debug_traceTransaction` with `callTracer` after local replay) and returns the frame as tier C with
`fallback: true` and the TraceTx failure reason. Results are cached under `data/traces/<hash>.json`.

## Web (`apps/web`)

- React 19 + Vite 8 + Tailwind CSS 4 (only the Vite plugin/import is used; design tokens are handwritten CSS
  variables in `src/styles.css`). No UI kit dependency; primitives are local components in `src/ui.tsx`.
- Typed `fetch` client in `src/api.ts`; history router in `src/router.tsx`; hooks in `src/hooks.ts`; wallet
  integration in `src/wallet.ts`.
- Design tokens: dark graphite theme by default (`--bg #0b0e14`, elevated surfaces, indigo accent `#7c8cff`,
  teal success, amber warning, red failure); light off-white theme (`data-theme="light"`), persisted per viewer
  in `localStorage` (`chainreplay.theme`) and applied before first paint by an inline script in `index.html`.
- Layout: sticky sidebar on ≥ 961 px; top bar + slide-in drawer (focus, Esc, backdrop click) below.
- Components: `Badge`, `TierBadge` (A/B/C/D colours), `RecordedBadge` (RECORDED/LIVE), `StatusBadge`, `Hash`
  (ellipsis + copy), `CodeBlock` (copy, wrap option), `Dialog` (focus trap, Esc, ARIA), `Tooltip`, `Tabs`,
  `Loading`, `EmptyState`, `ErrorBox`, trace `FrameView` tree, verdict banners.
- Pages: `/` landing; `/app` console; `/inspect` + `/inspect/:hash`; `/replay` + `/replay/:hash`;
  `/capsules`; `/guard`; `/network`. Error boundary at the root.
- Wallet anchoring: `src/wallet.ts` uses EIP-1193 (`eth_requestAccounts`, `eth_chainId`,
  `wallet_switchEthereumChain`, `wallet_addEthereumChain`, `eth_sendTransaction`). The dialog shows contract,
  function, calldata, value 0 and hash before asking the wallet to send. The API only prepares calldata and reads
  `isAnchored` / `isAttested`; it never signs or broadcasts. Without a browser wallet the dialog says so and offers
  the read-only state check.
- Styling note: Tailwind is listed per approved stack; the visual system itself is explicit CSS custom properties
  + component classes for full control of contrast and the two themes.

## Accessibility / responsive

- Skip link, semantic landmarks, focus-visible ring, 40 px minimum button height, tables collapse to cards below
  640 px, code blocks wrap/scroll with copy, reduced-motion media query, dialogs trap focus and restore it.
- Screenshots captured with Playwright Chromium at 1440×900, 768×1024, 390×844 and 320×640, plus a light-theme
  capture and the Decoded tab, via `node scripts\screenshots.mjs`; the script fails if `scrollWidth > clientWidth`.
  19 PNGs (2.2 MB total) in `docs/screenshots/`.
- Visual review of the first capture pass found two defects, both fixed before commit: (1) `inspect` returned
  `ABI_NOT_SUPPLIED` because the API passed no ABI registry to `inspectTransaction`; (2) headless Chromium reported
  `prefers-color-scheme: light`, so the documented graphite dark default never rendered and the "light" screenshot was
  identical to the default one. After the fixes, the default screenshots are dark, the light capture differs, and the
  Decoded tab shows `withdraw(uint256) 0` + `ZeroAmount()`.

## Commands (Windows cmd)

```bat
pnpm install
pnpm typecheck
pnpm test
pnpm api:build
pnpm web:build
pnpm web:start
```

`pnpm web:start` serves the built SPA and API on `http://127.0.0.1:8787/`. Dev: `pnpm api:start` + `pnpm web:dev`
(Vite on 5173 proxies `/v1` to 8787).

## Honest limits

- No accounts, auth, workspaces, API keys, database, GitHub Actions (approved reduced scope).
- The Rabby anchor flow is implemented and wired to EIP-1193 but no browser wallet existed in the screenshot
  environment, so no wallet send was exercised here; the owner sends in their wallet.
- Live ME calls are throttled; the HTTPS proxy may rate-limit. Recorded fixtures cover two transactions and are
  labelled RECORDED.
- ReleaseGuard replay is tier D on deterministic seeded state; capsule replay is tier C offline (Task 06 PROVEN).
- `apps/api` uses a hand-rolled static file handler instead of `@fastify/static` (one fewer dependency).
