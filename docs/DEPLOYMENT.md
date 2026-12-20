# Deploying CHAINREPLAY for other people to use

## The short version

CHAINREPLAY needs a server that **keeps running** and can start **Anvil** (Foundry's local EVM) for every replay and ReleaseGuard run. That rules out serverless-only hosts:

| Host type | Works? | Why |
|---|---|---|
| **Container host** (Render, Railway, Fly.io, any VPS with Docker) | **Yes, all features** | The repository's `Dockerfile` packs the web console, the API and Anvil into one container |
| **Vercel alone** | **No** (pages load, but actions fail) | Vercel runs short serverless functions and static files. It cannot run Anvil or a long-lived server |
| **Vercel in front of a container host** | Yes (optional) | Vercel serves the pages and forwards `/v1/*` to the container. Useful only if you want a `vercel.app` address |

**Recommended:** Render (free tier), following the steps below. You need no environment variables.

## Option A (recommended): Render, from GitHub

**What it costs:** Render's free web service is enough for a hackathon demo.
**Its limits:**
- The service **sleeps after about 15 minutes without visits**. The next visit wakes it in roughly a minute.
- Capsules and reports stored on the server are **lost** when it restarts or redeploys. Users can download them.

**Steps:**

1. Sign in at https://render.com with your GitHub account. Give Render access to the `Somtiee/CHAINREPLAY` repository.
2. Click **New → Blueprint**, choose the `CHAINREPLAY` repository, and confirm. Render reads `render.yaml` and creates a **Docker** web service named `chainreplay`.
   - **Manual alternative:** **New → Web Service** → the repository → Language **Docker** → Instance type **Free** → Health check path `/healthz`.
3. **Environment variables: none are required.** The image already sets `API_HOST=0.0.0.0`, and Render provides `PORT` itself. Never add a wallet private key or recovery phrase; CHAINREPLAY never needs one.
4. Wait for the first build. It takes **about 5–10 minutes**: it installs Node packages, downloads Foundry 1.7.1 and solc 0.8.24, compiles the contracts and builds the app.
5. Open the URL Render shows (like `https://chainreplay-xxxx.onrender.com`) and check:
   - `/healthz` returns `{"ok":true,...}`;
   - the landing page loads;
   - **Inspect** → **Example: revert** shows `ZeroAmount()`;
   - **ME Network** shows chain 400.

**Optional environment variables** (Render → the service → Environment):

| Variable | When to set it |
|---|---|
| `CHAINREPLAY_OFFLINE=1` | ME's HTTPS proxy is rate-limiting Render's IP: only recorded examples and local runs will work |
| `API_LOG_LEVEL=warn` | Quieter logs |
| `CHAINREPLAY_FORK_MAX_CONCURRENCY` | Already `1` (one fork replay at a time) to keep the free instance's memory safe |

## Option B (optional): a Vercel address in front of Render

Do Option A first. Then, in the repository, create `vercel.json` with **your** Render URL in the three marked places:

```json
{
  "installCommand": "pnpm install --frozen-lockfile",
  "buildCommand": "pnpm --filter @chainreplay/web build",
  "outputDirectory": "apps/web/dist",
  "rewrites": [
    { "source": "/v1/:path*", "destination": "https://YOUR-RENDER-URL.onrender.com/v1/:path*" },
    { "source": "/healthz", "destination": "https://YOUR-RENDER-URL.onrender.com/healthz" },
    { "source": "/((?!assets/|shots/|favicon).*)", "destination": "/index.html" }
  ],
  "headers": [
    {
      "source": "/(.*)",
      "headers": [
        { "key": "Content-Security-Policy", "value": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" },
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "Referrer-Policy", "value": "no-referrer" },
        { "key": "X-Frame-Options", "value": "DENY" }
      ]
    }
  ]
}
```

**Then in Vercel:**

1. **Add New → Project** → import `Somtiee/CHAINREPLAY`.
2. Framework preset **Other**. Root directory: the repository root (leave it empty).
3. **Environment variables: none.** The Render address lives in `vercel.json`. Vercel rewrites cannot read environment variables.
4. Click **Deploy**, then open the `*.vercel.app` URL and repeat the checks from Option A step 5.

**What happens:** the browser only ever talks to the Vercel address. Vercel forwards API calls to Render, so the page's strict Content-Security-Policy (`connect-src 'self'`) still holds.

**Not tested:** this option was not deployed during development. Option A's container layout was tested locally (see below).

## Running the container yourself (any Docker host or VPS)

```bat
docker build -t chainreplay .
docker run --rm -p 8787:8787 chainreplay
```

Open http://127.0.0.1:8787/. On a server, put it behind HTTPS (for example Caddy or nginx).

## What a public deployment means

- **Read-only towards ME.** The server never signs or broadcasts. On-chain anchors and attestations are signed in the user's own wallet.
- **No login and no request rate limit.** Anyone with the URL can run inspections, replays and ReleaseGuard. Fork replays are limited to one at a time. Fine for a judged demo; add authentication before any long-term public use.
- **Shared ME rate limit.** Every visitor's live reads come from the host's IP. If ME's proxy starts answering 403, wait, or set `CHAINREPLAY_OFFLINE=1`.
- **Per-install signing key.** The container creates a new Ed25519 key (not a wallet key) at start, so capsules signed by one deployment show a different key id after a redeploy.
- **Trace endpoint.** Tier B traces need plain HTTP to `118.175.0.249:26657`. If the host or ME blocks it, the call tree falls back to tier C and says so.

## How this was verified

On 2026-12-20, on Windows, the exact runtime layout the image copies was started with the container's start command, `PORT=8799` and `API_HOST=0.0.0.0`. Those files are `apps/api/package.json`, `apps/api/dist/server.js`, `apps/web/dist`, `contracts/out` and `scripts/ensure-signing-key.mjs`, with no `node_modules`. Result:
- `/healthz` ok;
- the web console was served;
- a recorded inspect decoded `withdraw(uint256)` → `ZeroAmount`;
- ReleaseGuard VaultV1 → VaultV2Broken returned **FAIL** using Anvil;
- the signing key was generated at start.

**Image build:** `docker build` could not run on the development machine, because Docker Desktop's WSL backend failed to start. Render then built and deployed the image from `render.yaml` on 2026-12-20 at **https://chainreplay.onrender.com**.

**Hosted checks (2026-12-20 ~15:02 UTC):**
- `/healthz` ok; web console served with the CSP header;
- network: chain 400, Hub height 5,950,633, TraceTx reachable;
- live inspect `0x6460…2f34` → tier A `withdraw(uint256)` → `ZeroAmount`;
- call tree `0x57a8…9b2f` → **tier B** from the node (no fallback);
- ReleaseGuard VaultV1 → VaultV2Broken **FAIL**, → VaultV2Fixed **PASS** (Anvil inside the container, about 2 s each);
- fork replay `0x4293…6e30` → **MATCH** (6.1 s);
- capsule create (signed) → offline replay **MATCH**, tier C;
- `isAttested(0x913f…5724)` = true.
