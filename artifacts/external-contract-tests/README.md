# External contract test evidence (2026-12-20)

This folder holds the raw evidence for CHAINREPLAY's tests against ME testnet contracts written by other people.

Read these first:
- [docs/EXTERNAL_CONTRACT_TEST_REPORT.md](../../docs/EXTERNAL_CONTRACT_TEST_REPORT.md): results and issues.
- [docs/ECOSYSTEM_CONTRACT_CATALOG.md](../../docs/ECOSYSTEM_CONTRACT_CATALOG.md): contracts and sources.
- [docs/VIDEO_EVIDENCE_INDEX.md](../../docs/VIDEO_EVIDENCE_INDEX.md): screenshots and scenarios.

| Folder / file | Contents |
|---|---|
| `rpc-verification-1..5.json` | Read-only RPC checks: code, receipts, views, logs. Each records the RPC, chain ID, head, times and request counts. `-1.txt` is a one-line-per-item summary |
| `screens/`, `page-text/` | Full-page captures of the local app and the page text with URL and capture time. `s*-failure.png` are failed capture attempts, not results |
| `api/`, `replay-summary.json` | Replay results as returned by the local API `/v1/replays/:hash` |
| `capture-run-*.txt`, `capture-log-*.json` | Step-by-step logs of each capture run |
| `capsules/` | Exported capsules, a tampered copy, a decompression-bomb test file and the API re-check |
| `cli/` | CLI output: decoding with the builders' ABIs, and capsule verify |
| `abis/` | ABIs built from the builders' public sources (or taken from them) |
| `releaseguard/` | Artifacts compiled from Succession Registrar tags, bytecode provenance, guard outputs and the signed report; the official SDK artifact; internal controls |
| `tools/` | `capture-flow.mjs` (headless Edge driver) and flow files; `verify.mjs` (read-only RPC verifier: throttled, cached, stops on HTTP 403) and its `plans/`; `bisect.mjs` (deployment-block search) |

**Rules followed when making this evidence:**
- No transaction was sent, no wallet was connected, and no state-changing call was made.
- No builder was contacted, and none endorses CHAINREPLAY.
- Signatures in capsules and reports use the local test key `ed25519:b3bcf29a5c0b6a00`. Its private key is not in the repository.
