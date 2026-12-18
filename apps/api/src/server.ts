/**
 * CHAINREPLAY API server (Fastify 5).
 *
 * Security posture: same-origin by default, strict CSP, no passthrough RPC,
 * zod validation everywhere, bounded bodies, read-only upstream access through
 * packages/core me-adapter (rate-limited, cached). Never signs or broadcasts.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { loadApiConfig, type ApiConfig } from "./config.js";
import { installErrorHandlers } from "./errors.js";
import { registerRoutes } from "./routes.js";
import { createDefaultServices, type ApiServices } from "./services.js";

const MIME: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json"
};

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
};

export interface BuildAppOptions {
  readonly config?: ApiConfig;
  /** Inject services (tests). */
  readonly services?: ApiServices;
  /** Disable serving the SPA (tests). */
  readonly serveWeb?: boolean;
  /** Directory used to resolve contract artifacts. */
  readonly cwd?: string;
}

/** Serve the built SPA with path-traversal protection and CSP headers. */
function registerStatic(app: FastifyInstance, webDist: string): void {
  const indexFile = join(webDist, "index.html");
  const assetsDir = join(webDist, "assets");
  app.get("/*", async (request, reply) => {
    const rawPath = decodeURIComponent((request.params as { "*": string })["*"] ?? "");
    if (rawPath.startsWith("v1/") || rawPath === "healthz") return reply.callNotFound();
    // Try a real static file first (only from webDist or webDist/assets).
    const candidate = normalize(join(webDist, rawPath));
    const allowedRoots = [normalize(webDist), normalize(assetsDir)];
    const withinAllowed = allowedRoots.some((root) => candidate === root || candidate.startsWith(root + sep));
    if (rawPath !== "" && withinAllowed && existsSync(candidate)) {
      try {
        const stats = statSync(candidate);
        if (stats.isFile()) {
          const ext = extname(candidate).toLowerCase();
          reply.header("Content-Type", MIME[ext] ?? "application/octet-stream");
          reply.header("Cache-Control", ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable");
          return reply.send(readFileSync(candidate));
        }
      } catch {
        // fall through to index
      }
    }
    if (existsSync(indexFile)) {
      reply.header("Content-Type", "text/html; charset=utf-8");
      reply.header("Cache-Control", "no-cache");
      return reply.send(readFileSync(indexFile));
    }
    return reply.code(404).type("application/json; charset=utf-8").send({ error: { code: "NOT_FOUND", message: "Web UI is not built. Run pnpm web:build." } });
  });
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const config = options.config ?? loadApiConfig();
  const cwd = options.cwd ?? process.cwd();
  const app = Fastify({
    logger: {
      level: config.logLevel,
      // Never log request bodies, headers or query values (T15).
      serializers: {
        req(request) {
          const url = request.url;
          const path = url.split("?")[0] ?? "";
          return { method: request.method, url: path, remoteAddress: request.ip };
        }
      }
    },
    bodyLimit: config.bodyLimit,
    trustProxy: false
  });

  // Raw body for capsule uploads: application/octet-stream or gzip payloads.
  app.addContentTypeParser(["application/octet-stream", "application/gzip"], { parseAs: "buffer" }, (_request, body, done) => {
    done(null, body);
  });
  app.addContentTypeParser("text/plain", { parseAs: "string" }, (_request, body, done) => {
    done(null, body);
  });

  // Security headers on every response.
  app.addHook("onSend", async (_request, reply, payload) => {
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) reply.header(key, value);
    return payload;
  });

  installErrorHandlers(app);

  const services = options.services ?? createDefaultServices(config);
  registerRoutes(app, { services, cwd, guardBodyLimit: config.guardBodyLimit ?? 2 * 1024 * 1024 });

  const webDist = config.webDist;
  if (options.serveWeb !== false && webDist !== null && existsSync(join(webDist, "index.html"))) {
    registerStatic(app, webDist);
  } else {
    app.get("/", async (_request, reply) => {
      reply.type("application/json; charset=utf-8");
      return { ok: true, service: "chainreplay-api", hint: "Web UI not built; use /v1/* routes or run pnpm web:build." };
    });
  }

  return app;
}

async function main(): Promise<void> {
  const config = loadApiConfig();
  const app = await buildApp({ config });
  try {
    await app.listen({ host: config.host, port: config.port });
    app.log.info({ host: config.host, port: config.port }, "chainreplay api listening");
  } catch (error) {
    app.log.error({ err: error instanceof Error ? error.message : "listen failed" }, "failed to start");
    process.exit(1);
  }
  const shutdown = async (): Promise<void> => {
    try {
      await app.close();
      process.exit(0);
    } catch {
      process.exit(1);
    }
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

const invokedDirectly = process.argv[1] !== undefined && /(?:^|[\\/])server\.js$/.test(process.argv[1]);
if (invokedDirectly) {
  void main();
}

export { loadApiConfig, resolve };
