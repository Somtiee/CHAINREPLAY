# Instructions for AI coding agents

Read `docs/CONTINUE_HERE.md` in full before doing anything. It holds the project state, the owner's rules, the network facts and the ordered work plan.

The rules that matter most:

- Never ask for, print, store or commit a private key or recovery phrase. The owner signs in Rabby.
- Testnet only (chain 400). Never broadcast a transaction without the owner's explicit yes.
- Compile contracts with `evm_version = "paris"`. ME rejects `PUSH0`.
- Never invent results. If you did not run it, say so.
- Do not hammer the live RPC. Use recorded fixtures in tests.
- Commands must work in Windows Command Prompt.
- Work through the plan one task at a time: run its check, commit, then update the progress log.
