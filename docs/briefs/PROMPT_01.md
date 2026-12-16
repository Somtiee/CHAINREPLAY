<!-- The owner's original Phase 01 brief, kept for product vision and constraints. That phase is complete. -->

PROMPT 1 — Principal architecture, competition audit and ME Network reconnaissance
(Claude Opus 5.5) (High effort) First prompt

This is the most important prompt in the entire build. We are making Claude understand the competition, investigate the actual technology, decide the architecture and identify potential blockers before writing application features.
# CHAINREPLAY — PHASE 01: PRINCIPAL ARCHITECTURE, HARBOR COMPLIANCE & METAEARTH TECHNICAL RECONNAISSANCE

Act as a Principal Software Architect, Staff Blockchain Engineer, Protocol Integration Specialist, Product Strategist and Security Architect.

We are officially building CHAINREPLAY for the MetaEarth HARBOR 2026 Hackathon.

This is not a disposable hackathon prototype. We intend to develop a serious, production-minded blockchain developer platform with exceptional technical implementation, real MetaEarth integration, distinctive innovation and world-class usability.

Your first responsibility is to establish the technical and architectural foundation correctly.

## 1. PROJECT IDENTITY

Project: CHAINREPLAY

Primary competition track: Developer Tools and Infrastructure.

Product positioning:

CHAINREPLAY is an intelligent blockchain debugging, transaction investigation, simulation and release-assurance platform that helps developers inspect, reproduce, understand and prevent smart contract failures.

Two flagship innovations:

1. ReplayCapsules — Portable, verifiable and reproducible blockchain debugging packages.
2. ReleaseGuard — Smart contract regression testing, version comparison and release assurance.

Supporting capabilities include transaction inspection, execution diagnostics, gas profiling, contract interaction, network observability, developer APIs and CLI tooling.

Our core product experience should follow this lifecycle:

INSPECT → UNDERSTAND → REPRODUCE → FIX → TEST → VERIFY → RELEASE.

## 2. OFFICIAL COMPETITION MATERIALS — READ THESE

You MUST inspect the original sources, not just this prompt.

HARBOR rules and submission requirements:
https://www.mec.me/en-US/hackathon/harbor

Developer Center:
https://www.mec.me/en-US/developer-center

Official ME technical documentation:
https://github.com/openmetaearth/me-docs

ME network details:
https://github.com/openmetaearth/me-docs/blob/main/docs/getting-started-for-developers/network-details.md

ME developer guide:
https://github.com/openmetaearth/me-docs/blob/main/docs/development-guides/for-developers.md

Official MetaEarth core repository:
https://github.com/openmetaearth/meta-earth

Official MetaEarth JavaScript SDK:
https://github.com/openmetaearth/meta-earth-js-sdk

Study the complete relevant documentation, repository READMEs, available source code, examples and API definitions.

Pay particular attention to HARBOR's five judging categories:

- Technical Implementation: 30%.
- ME Application: 25%.
- Product Value: 20%.
- Innovation: 15%.
- User Experience: 10%.

Translate each criterion into concrete engineering deliverables and acceptance criteria.

Verify the team certification requirements, registration deadline, submission deadline, permitted project types and every submission requirement. Do not assume registration is still open.

## 3. METAEARTH CAPABILITY AUDIT

Investigate the official JavaScript SDK before deciding the integration architecture.

Inspect its actual implementation and identify the available methods, signatures, types, configuration requirements and limitations.

Investigate these documented capabilities:

- MetaEarthSDK initialization.
- Network switching.
- Network status queries.
- Hub transaction retrieval.
- Gas simulation.
- WASM contract interaction.
- EVM contract metadata queries.
- EVM read-only contract interaction.
- EVM contract deployment and execution interfaces.

Pay particular attention to:

sdk.transaction.getTransaction()
sdk.transaction.simulateGas()
sdk.wallet.getNetworkStatus()
sdk.contract.getEvmContractInfo()
sdk.contract.queryEvmContract()

Verify every method against the actual SDK source and types.

Do not invent methods or assume that an advertised feature works identically across Hub and EVM.

## 4. LIVE NETWORK CAPABILITY PROBES

We need a genuine technical assessment of the ME testnet.

Investigate the documented network configuration:

Hub chain ID: mechain_400-1

Hub RPC:
https://beta-hub-26657.explorer-testnet.me

Hub REST:
https://beta-hub-1317.explorer-testnet.me

Hub gRPC:
https://beta-da-9090.explorer-testnet.me:9090

Testnet explorer:
https://www.explorer-testnet.me/

Use the official SDK's testnet configuration wherever appropriate.

Determine the EVM numeric chain ID independently using eth_chainId. Do not confuse it with the Hub chain identifier.

Create safe, read-only connectivity probes for applicable methods:

eth_chainId
eth_blockNumber
eth_getTransactionByHash
eth_getTransactionReceipt
eth_call
eth_estimateGas
eth_getLogs

Investigate optional execution-tracing methods:

debug_traceTransaction
trace_transaction

Also examine historical state availability and whether the RPC supports the requirements for reproducible historical execution.

IMPORTANT:

- Do not assume historical execution traces are supported.
- Do not claim complete historical replay unless technically demonstrated.
- Do not confuse gas estimation with a complete transaction replay.
- Do not perform real-money operations.
- Do not broadcast transactions in this phase.
- Do not request or expose wallet seed phrases or private keys.
- Do not use fake network responses as genuine integration evidence.

If advanced tracing is unavailable, identify exactly what information is available and design an honest fallback using reproducible local EVM simulation.

Distinguish clearly between:

A. Actual historical transaction inspection.

B. Historical execution trace inspection, if supported.

C. Local reproduction using recorded inputs and available state.

D. Fresh simulation using modified inputs.

These must never be presented as interchangeable capabilities.

## 5. TECHNICAL ARCHITECTURE

Design a modular architecture for CHAINREPLAY.

Evaluate the appropriate technologies for:

- Frontend application.
- Backend API.
- ME network adapters.
- EVM contract integration.
- Local simulation and replay.
- Transaction and error decoding.
- ReplayCapsule serialization.
- ReleaseGuard regression engine.
- Database and persistence.
- Authentication and workspaces.
- CLI and developer SDK.
- Testing and CI/CD.
- Production deployment.

Prioritize TypeScript, strong typing, separation of concerns, modular services and testability.

Use only technologies whose integration and maintenance requirements are justified.

Do not introduce expensive infrastructure, paid APIs or unnecessary microservices.

Determine whether a local EVM execution environment such as Hardhat, Anvil or another appropriate engine is the best fit for our Windows development environment.

Do not force a tool into the architecture without testing its suitability.

## 6. SECURITY AND DATA ARCHITECTURE

Produce an initial threat model.

Address:

- Malicious transaction inputs.
- Untrusted ABIs and contract artifacts.
- RPC endpoint abuse.
- Private workspace access.
- Sensitive data accidentally included in ReplayCapsules.
- Malicious imported replay packages.
- Request validation.
- Rate limiting.
- Resource exhaustion during simulation.
- Incorrect or misleading diagnostic output.
- Compromised third-party dependencies.

Never store wallet recovery phrases.

On-chain records should contain cryptographic commitments and necessary public metadata, not sensitive debugging files or confidential user information.

## 7. SCOPE AND PRIORITIES

Categorize every proposed feature into:

MUST BUILD:
Features essential to a credible, functional HARBOR submission.

SHOULD BUILD:
Features that materially improve judging potential.

STRETCH:
Features that should only be implemented if the core platform is stable.

Protect the central experience: transaction inspection, genuine reproduction, ReplayCapsules and ReleaseGuard.

Do not sacrifice working core features to accumulate unnecessary features.

## 8. REQUIRED DELIVERABLES

Create these documents in the repository:

docs/HARBOR_REQUIREMENTS.md
docs/ME_CAPABILITY_MATRIX.md
docs/ARCHITECTURE.md
docs/THREAT_MODEL.md
docs/BUILD_ROADMAP.md
docs/HANDOFF.md
docs/ADR/0001-architecture-decisions.md

Create safe network-audit scripts under:

scripts/network-audit/

Create or update:

.env.example

The capability matrix must use these classifications:

DOCUMENTED
LIVE VERIFIED
PARTIALLY VERIFIED
UNAVAILABLE
NOT YET VERIFIED

Include actual evidence and test results.

## 9. QUALITY GATE

Do not begin implementing application features yet.

First complete the research, architecture, documentation and safe capability audits.

Do not destroy or overwrite existing project files. Inspect the repository before making changes.

Use Windows Command Prompt-compatible setup and testing commands.

At completion, provide:

1. Competition requirements summary.
2. ME Network capability findings.
3. Recommended stack and architecture.
4. Network limitations and workarounds.
5. Security assessment.
6. Prioritized implementation roadmap.
7. Files created or updated.
8. Commands executed and test results.
9. Any unresolved blockers that require organizer or developer-team clarification.

Be precise. Challenge unsupported assumptions. Do not invent successful tests.

This is the technical constitution for the entire CHAINREPLAY project.

Completion gate: We review this architecture and capability matrix before building application features.
