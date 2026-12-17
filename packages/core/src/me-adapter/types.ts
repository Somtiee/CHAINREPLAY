/** Shared adapter types (network endpoints, source provenance, evidence tiers). */

export type EndpointKind = "evm" | "hub-rpc" | "hub-rest" | "trace";

export type EndpointTransport = "https" | "http" | "recorded";

export interface EndpointSpec {
  readonly id: string;
  readonly kind: EndpointKind;
  readonly url: string;
  readonly transport: EndpointTransport;
  /** Plain-HTTP raw-IP endpoints are only ever used server-side. */
  readonly serverSideOnly: boolean;
}

export interface EndpointProvenance {
  readonly id: string;
  readonly host: string;
  readonly transport: EndpointTransport;
  /** Stable short fingerprint, safe to show in evidence. Never contains a secret. */
  readonly fingerprint: string;
}

export type SourceComponent = "evm-rpc" | "hub-rpc" | "hub-rest" | "trace-tx";

export interface SourceProvenance {
  readonly component: SourceComponent;
  readonly endpoints: readonly EndpointProvenance[];
  /** True when the data came from a recorded fixture, never from the live network. */
  readonly recorded: boolean;
  /** Present only for recorded fixtures. */
  readonly label?: "RECORDED";
  readonly recordedAt?: string;
}

export type EvidenceTier = "A" | "B" | "C" | "D";
