# CHAINREPLAY: one container with the web console, the API and Anvil (for replay and ReleaseGuard).
#
#   docker build -t chainreplay .
#   docker run --rm -p 8787:8787 chainreplay        then open http://127.0.0.1:8787/
#
# Hosts such as Render, Railway or Fly.io build this file straight from the GitHub repository and set PORT.
# The container never holds a wallet key and never signs or broadcasts a transaction.

ARG NODE_IMAGE=node:22-bookworm-slim
ARG FOUNDRY_VERSION=v1.7.1

# ---------------------------------------------------------------- build stage
FROM ${NODE_IMAGE} AS build
ARG FOUNDRY_VERSION
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git \
 && rm -rf /var/lib/apt/lists/*

# Foundry (forge for contracts/out, anvil for the runtime image), pinned to the version the project is tested with.
RUN mkdir -p /opt/foundry \
 && curl -fsSL "https://github.com/foundry-rs/foundry/releases/download/${FOUNDRY_VERSION}/foundry_${FOUNDRY_VERSION}_linux_amd64.tar.gz" \
    | tar -xz -C /opt/foundry \
 && /opt/foundry/forge --version && /opt/foundry/anvil --version
ENV FORGE_BIN=/opt/foundry/forge ANVIL_BIN=/opt/foundry/anvil

RUN corepack enable && corepack prepare pnpm@10.30.1 --activate
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile \
 && node scripts/build-all.mjs \
 && rm -rf .secrets

# ---------------------------------------------------------------- runtime stage
FROM ${NODE_IMAGE}
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /opt/foundry/anvil /usr/local/bin/anvil

WORKDIR /app
COPY --from=build /src/apps/api/package.json apps/api/package.json
COPY --from=build /src/apps/api/dist/server.js apps/api/dist/server.js
COPY --from=build /src/apps/web/dist apps/web/dist
COPY --from=build /src/contracts/out contracts/out
COPY --from=build /src/scripts/ensure-signing-key.mjs scripts/ensure-signing-key.mjs
RUN mkdir -p data .secrets && chown -R node:node /app

# A public host must listen on all interfaces inside the container. PORT is set by the host (default 8787).
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    PORT=8787 \
    ANVIL_BIN=/usr/local/bin/anvil \
    CHAINREPLAY_FORK_MAX_CONCURRENCY=1

USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# The capsule/report signing key (Ed25519, NOT a wallet key) is created when the container starts, so it is
# never baked into the image. Data under /app/data is lost when the container is replaced.
CMD ["sh", "-c", "node scripts/ensure-signing-key.mjs && exec node apps/api/dist/server.js"]
