# TabTown Documentation — Human & AI Contributor Hub

Welcome to the documentation for **TabTown** (public package version: **`2.4.0`**; latest internal milestones on `main`: `v3.9`–`v3.10.3`). Start at [`AGENTS.md`](../AGENTS.md) if you or an AI coding agent are preparing a code change.

## 1. Root Agent Entry Points

| File | Purpose |
| :--- | :--- |
| [AGENTS.md](../AGENTS.md) | Concise engineering guide: redlines, task-to-doc routing, spec-first workflow, and verification commands |
| [CLAUDE.md](../CLAUDE.md) | Minimal pointer routing Claude Code to `AGENTS.md` |
| [PULL_REQUEST_TEMPLATE.md](../.github/PULL_REQUEST_TEMPLATE.md) | PR checklist enforcing redlines, tests/coverage, and spec updates |

## 2. Hard Engineering Specifications (`docs/specs/`)

| Specification | Contract Scope |
| :--- | :--- |
| [specs/semantic-artifact.md](specs/semantic-artifact.md) | Unified `SemanticArtifact` scope, virtual seeding, access rules, continuous physics, `+Z` orientation, dynamic colliders, destruction/ejection, AI registration |
| [specs/3d-craft-and-audio.md](specs/3d-craft-and-audio.md) | Asset policy, matte clay palette, triangle budgets, `.dispose()` hygiene, articulated fauna, `useFrame` gait, MIDI, foley & ambient Web Audio |
| [specs/interaction-and-camera.md](specs/interaction-and-camera.md) | 4-preset camera system (`2.5d` / `3d` / `1p` / `overview`), pointer lock, wheel hotbar, live hotkeys, direct actions, mobile symmetry, ZH/EN i18n |
| [specs/agent-parity.md](specs/agent-parity.md) | 4-mode AI loop, salience ranking, `packSlots`, auditory feed, Mode 4 isolation & `24 KB` CAS cap, `<<<UNTRUSTED_WORLD_TEXT ...>>>` fencing, memory lifecycle |
| [specs/persistence-and-p2p.md](specs/persistence-and-p2p.md) | 3-channel transport, cold/hot media separation, `playerPersistence.ts` & `Local Vault`, room-scoped chunk IndexedDB, daemon `state.json` & `--archive-dir` |

## 3. Executable Contributor Playbooks (`.agents/playbooks/`)

| Playbook | When to Follow |
| :--- | :--- |
| [add-semantic-artifact.md](../.agents/playbooks/add-semantic-artifact.md) | Adding or modifying any world object, furniture, building, landmark, or station |
| [add-mcp-tool.md](../.agents/playbooks/add-mcp-tool.md) | Adding or extending a `TAP_TOOL` or `TAP_RESOURCE` across core, validator, daemon, and browser agents |
| [add-ecology-survival.md](../.agents/playbooks/add-ecology-survival.md) | Adding crops, fauna, recipes, items, or survival mechanics |
| [pr-verification-gate.md](../.agents/playbooks/pr-verification-gate.md) | Pre-commit / pre-PR verification commands, offline WebRTC E2E, live QA, and cleanup |

## 4. Architecture & Reference Overviews

| Document | What It Covers |
| :--- | :--- |
| [architecture.md](architecture.md) | 3-layer monorepo directory map, WebRTC mesh, Yjs CRDT schema, cold/hot storage |
| [world-systems.md](world-systems.md) | High-level overview of world systems, hauling, models, audio, ecology & Lost Media |
| [protocol-mcp.md](protocol-mcp.md) | `town://` resources, `TAP_TOOLS`, CLI flags, `budget.json`, crypto primitives (canonical source: `packages/core/src/protocol/tap.ts`) |
| [agent-loop.md](agent-loop.md) | Legacy redirect pointing to [specs/agent-parity.md](specs/agent-parity.md) |

Also see the [English README](../README.md), [中文 README](../README.zh.md), and the [minimal MCP agent example](../examples/minimal-mcp-agent/README.md).

## 5. Release & Internal Milestone Summary

| Version / Internal Milestone | Key Addition |
| :--- | :--- |
| **v1.0 – v1.8** | Zero-server WebRTC + Yjs town, Ed25519 signatures, weather/timekeeper, decay/remembering, signed claims, Web of Trust, voxel plot, Turing fog, 2D/2.5D/3D views, MBTI avatars |
| **2.0 – 2.1.2** *(internal v2.0–v2.4)* | `tabtown-core` & `tabtown-daemon` packages, TAP/MCP server, `SemanticArtifact`, world-native agents (`24 KB` CAS harness, compute rental), unified browser ↔ daemon WebRTC mesh (`node-datachannel`), 8-slot backpack, containers, combat/poise |
| **2.2.0** *(internal v3.1–v3.6)* | Bounded `microGeo`, Smallville catalog, cross-signed device certs, key rotation, commit-reveal ballots, PoW, Merkle checkpoints, chronicle; survival vitals, smelters/workbenches, farming, fauna/shepherd breeding; Fading Archive / Lost Media (`< 450 B` Yjs metadata, `--archive-dir`), physical `book_relic`/`disc_relic`/`floppy_relic`, Gramophone, Lectern, Bookshelf |
| **2.3.0** *(internal v3.7–v3.8)* | Continuous mass/force/slope hauling & damage/repair, hardened Format 1 MIDI parser + rolling lookahead Web Audio + direct Minecraft-style `[E]` Gramophone UX, full `SemanticArtifact` landmark unification, universal `circle`/`obb`/`multi` dynamic collisions, restored actor locomotion gait, and the unified 4-mode agent loop (`rankArtifactsBySalience`, rich `packSlots`, 22m Gramophone/piano/`[H]` SOS sound feeds, kinesthetic haul/terrain feedback, `<<<UNTRUSTED_WORLD_TEXT ...>>>` unification, browser `working:*` IDB persistence, daemon `state.json` persistence + `town://memory`, Mode 4 resident sensory snapshots & bounded world actions) |
| **internal v3.9 – v3.9.5** | Haul rotation (`Q/R` ±45° / fine ±15°, `F` cardinal snap, `ArrowUp/Down` hold offset, blocked when `!canMove`), rotated OBB ground chevron preview (`HaulPreview.tsx`), canonical `+Z` seat stand-up sync, handcrafted articulated low-poly procedural models (`animalModels.ts`, `cropModels.ts`, `artifactModels.ts`), atmosphere & meadow layers (`AtmosphereLayer.tsx`, `MeadowDecorLayer.tsx`, `dropJuice.ts`), procedural Web Audio foley (`foley.ts`) & auto-ducking spatial ambient soundscape (`ambient.ts`), compact mobile haul bar |
| **internal v3.9.6 – v3.10.3** | Human player persistence (`playerPersistence.ts`: dual IDB + `localStorage`, offline vitals freeze, non-stackable relic protection, post-seed anti-trap), `Local Vault` tab in `ArchiveMintModal.tsx`, room-scoped chunk IndexedDB, unified 4-preset camera (`2.5d` / `3d` / `1p` / `overview`), global wheel hotbar, MC `E`/`Q`/`F` controls & `ArtifactStage` redesign, Settings Turing Fog + China STUN/signaling + diagnostics, perf pass, `32m`/`45m` chat/SOS ranges, and cross-chunk `portal_arch` roundtrip fix |
| **2.4.0** | clig.dev CLI redesign (`-h/--help`, `-v/--version`, `NO_COLOR`), Node 20 `ws` WebSocket fallback, Compose-style `tabtown.yaml` fleet runner (`init`, `up`, `run`, `status`, `logs`, `down`, `doctor`), built-in staggered GPU-throttled autonomous agent loop (`llm.maxConcurrent: 1` default), and automatic `.tabtown/` `.gitignore` key protection |
| **2.4.1** | Waves 1–4 architectural consolidation in `tabtown-core` (single-source wire types/signing/validator/seeds/CRDT sync, claim ledger/reputation/trust/policy/hearing/ritual, hybrid memory + `SocialLedger`), CIF-ready three-space `AgentBrain` seam (`brain.ts`, `planner.ts`, `affordances.ts`), `evaluateConstraint`, `melody_play` perception, outbound `ask_agent`, `setWatch` / `isQuizzable`, and `probe-relays.mjs` kind `25127` fix |
