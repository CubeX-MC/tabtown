## Summary

<!-- Briefly describe what changed and why. -->

## Architecture & Redline Checklist

Before merging, confirm compliance with [AGENTS.md](../AGENTS.md):

- [ ] Read the routed spec(s) in `docs/specs/` and playbook(s) in `.agents/playbooks/`
- [ ] `packages/core/src/` remains zero-DOM and zero-Three.js (`.js` extensions on relative imports)
- [ ] New man-made/interactive/decorative world objects are unified `SemanticArtifact`s (continuous physics + dynamic colliders + `+Z` canonical forward axis; no hardcoded immovable/indestructible rules)
- [ ] Zero raw media bytes in Yjs (`< 450 B` `MediaRelicMeta` pointers only) and zero high-frequency Yjs writes (ephemeral channels or pure timestamps)
- [ ] All user-/world-/relic-/native-authored text entering prompts or MCP outputs uses `<<<UNTRUSTED_WORLD_TEXT ... UNTRUSTED_WORLD_TEXT>>>`
- [ ] No new external `.glb`, texture, or audio downloads; procedural meshes expose and call `.dispose()`
- [ ] UI source strings are pure ZH wrapped in `t(...)` with matching EN entries in `src/i18n/`
- [ ] Human–agent parity updated across browser UI, `salience.ts`, agent senses/affordances/controller, Mode 4 snapshots (if applicable), and Daemon MCP (`tap.ts` + `daemon.ts`)
- [ ] Affected `docs/specs/` (and `docs/protocol-mcp.md` if `tap.ts` changed) updated; no brittle hardcoded counts in prose

## Verification

- [ ] `npm run build:packages` (if `packages/` changed)
- [ ] `npm run typecheck` (exit `0`)
- [ ] `npm run test:coverage` (all tests green incl. `tests/architecture-invariants.test.ts`; all 4 coverage metrics ≥ 80%)
- [ ] `npm run build` (exit `0`)
- [ ] Targeted offline WebRTC E2E (`TABTOWN_LOCAL_SIGNALING=1 node e2e/<suite>.mjs`) if runtime/UI/P2P changed
- [ ] Desktop (`1280×720` pure ZH) & Mobile (`390×844` `scrollWidth <= innerWidth`) visual QA (if UI/3D changed)
- [ ] Removed any temporary `scratch-*`, screenshot, or debug log files
