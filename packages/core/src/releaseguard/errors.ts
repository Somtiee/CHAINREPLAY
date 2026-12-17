/** Typed errors for ReleaseGuard. Messages never embed artifact contents, keys or secrets. */

export type ReleaseGuardErrorCode =
  | "INVALID_ARTIFACT"
  | "INVALID_INPUT"
  | "ANVIL_UNAVAILABLE"
  | "REPLAY_FAILED"
  | "REPLAY_TIMEOUT"
  | "REPORT_INVALID"
  | "SIGNATURE_INVALID"
  | "POLICY_INVALID"
  | "KEY_ERROR";

export class ReleaseGuardError extends Error {
  readonly code: ReleaseGuardErrorCode;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(code: ReleaseGuardErrorCode, message: string, details?: Readonly<Record<string, unknown>>) {
    super(message);
    this.name = "ReleaseGuardError";
    this.code = code;
    this.details = details;
  }
}
