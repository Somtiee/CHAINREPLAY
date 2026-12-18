/** Structured error shape and Fastify error helpers: `{ error: { code, message } }`. */

import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { CapsuleError } from "@chainreplay/core";

export interface ApiErrorBody {
  readonly error: { readonly code: string; readonly message: string };
}

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function apiError(statusCode: number, code: string, message: string): ApiError {
  return new ApiError(statusCode, code, message);
}

/** Sanitize any thrown error into a safe message (no stack, no bodies). */
export function safeErrorMessage(error: unknown): { statusCode: number; code: string; message: string } {
  if (error instanceof ApiError) return { statusCode: error.statusCode, code: error.code, message: error.message };
  if (error instanceof ZodError) {
    const first = error.issues[0];
    const path = first === undefined ? "" : first.path.map(String).join(".");
    return { statusCode: 400, code: "INVALID_INPUT", message: `Invalid request${path === "" ? "" : ` at ${path}`}: ${first?.message ?? "validation failed"}`.slice(0, 300) };
  }
  if (error instanceof CapsuleError) {
    const status = error.code === "REDACTION_BLOCK" ? 422 : error.code === "INVALID_SCHEMA" || error.code === "INVALID_INPUT" || error.code === "INVALID_CONTAINER" ? 400 : error.code === "SIZE_LIMIT" ? 413 : 422;
    return { statusCode: status, code: error.code, message: error.message.slice(0, 300) };
  }
  if (error instanceof Error) {
    const maybeStatus = (error as { statusCode?: unknown }).statusCode;
    if (typeof maybeStatus === "number" && maybeStatus >= 400 && maybeStatus < 500) {
      return { statusCode: maybeStatus, code: "REQUEST_ERROR", message: "The request could not be processed.".slice(0, 300) };
    }
    return { statusCode: 500, code: "INTERNAL_ERROR", message: "Internal server error." };
  }
  return { statusCode: 500, code: "INTERNAL_ERROR", message: "Internal server error." };
}

export function sendError(reply: FastifyReply, statusCode: number, code: string, message: string): void {
  reply.code(statusCode).type("application/json; charset=utf-8").send({ error: { code, message } } satisfies ApiErrorBody);
}

/** Install the error handler and not-found handler on a Fastify instance. */
export function installErrorHandlers(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply) => {
    const safe = safeErrorMessage(error);
    if (safe.statusCode >= 500) {
      request.log.error({ err: safe.code, reqId: request.id }, "request failed");
    }
    sendError(reply, safe.statusCode, safe.code, safe.message);
  });
  app.setNotFoundHandler((_request: FastifyRequest, reply: FastifyReply) => {
    sendError(reply, 404, "NOT_FOUND", "Route not found.");
  });
}
