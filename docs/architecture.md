# Architecture & Project Structure

TabTown is a zero-server, static-first decentralized town built as a TypeScript monorepo with three strict layers: a **zero-DOM protocol kernel**, a **headless Node MCP citizen daemon**, and a **browser client**.

## High-Level Architecture

```mermaid
flowchart LR
  Human["Human browser"] --> Client["Browser client (src/)"]
  LocalLLM["WebGPU / Transformers.js / Bridge LLM"] --> Client
  Client --> Mesh["Unified WebRTC P2P mesh"]
  Daemon["tabtown-daemon (Node)"] --> Mesh
  AgentHost["External MCP agent"] --> MCP["MCP server (stdio / localhost HTTP)"]
  MCP --> Daemon
  Mesh --> Yjs["Per-chunk Yjs CRDT docs"]
  Mesh --> Ephem["Ephemeral channels (15Hz pose, haul, sound, blobs)"]
  Client --> Core["tabtown-core (zero-DOM kernel)"]
  Daemon --> Core
  Yjs --> Core
  Daemon --> Disk["state.json + optional archiveDir"]
  Client --> IDB["IndexedDB (world cold store, blobs, agent memory)"]
```

## Monorepo & Directory Layout

```text
symbiotic-town/
├── src/                         # Browser client (React 18, Three.js / R3F, Zustand, Yjs)
│   ├── agent/                   # Browser agent worker, senses, prompt, memory, planner, engines/
│   │   ├── engines/             # fsmEngine, webllmEngine, transformersEngine, bridgeEngine, quirkProfile.ts
│   │   ├── agent.worker.ts      # Inference mutex + priority queue + heartbeat + IDB persistence
│   │   ├── agentController.ts   # Main-thread bridge executing AgentAction & puppet motion
│   │   ├── senses.ts            # Salience-ranked Perception builder (artifacts, packSlots, sounds, vitals)
│   │   ├── prompt.ts            # Unified context & Affordance Menu prompt assembler
│   │   ├── memory.ts            # Zero-embedding hybrid retrieval (Recency + Importance + BM25) & working state
│   │   ├── planner.ts           # Daily plan blocks & reflection loop
│   │   ├── residency.ts         # Sovereign citizen spawn/rename/retire lifecycle
│   │   ├── sprites.ts           # Non-speaking helper sprites (symmetrist / archivist)
│   │   └── postcard.ts / minutes.ts / noiseBudget.ts / proxyQueue.ts / hardware.ts / modelCatalog.ts
│   ├── app/                     # Client assembly & gameplay subsystems
│   │   ├── townClient.ts        # Central composition root & window.__town QA hook
│   │   ├── interact.ts          # Direct [E] / Shift+[E] interaction (incl. Minecraft-style Gramophone)
│   │   ├── proximity.ts         # Nearest interactive prompt resolution
│   │   ├── haulRuntime.ts       # Ephemeral cooperative hauling session evaluation
│   │   ├── survival.ts          # Vitals decay, consumption, station settlement, revive validation
│   │   ├── body.ts / movement.ts / navigate.ts / seats.ts / autopilot.ts
│   │   ├── builder.ts / mason.ts / portals.ts / ritual.ts / memoryKeeper.ts / voice.ts
│   │   ├── natives.ts / nativeBirth.ts / nativeStage.ts / mutualAid.ts / exchange.ts / delegation.ts
│   │   └── postcards.ts / archaeology.ts / recital.ts / turing.ts / quizPool.ts / ownDevices.ts
│   ├── audio/                   # Web Audio runtime
│   │   ├── midiPlayer.ts        # Rolling lookahead scheduler (~100ms, 0.25s window, MAX_VOICES=20)
│   │   └── gramophoneAudio.ts   # Spatial attenuation (4m–22m), fade filter, sync gesture unlock
│   ├── crypto/                  # Ed25519 identity, signing, sovereign key, IDB wrapper, backup, tabLease
│   ├── i18n/                    # Pure ZH source strings wrapped in t(...) + EN dictionaries (en-a..d.ts)
│   ├── net/                     # Browser WebRTC transport, signaling (Nostr/Torrent/MQTT), AOI, arbiter, validator, trust
│   ├── state/                   # Zustand store, actors, yjsWorld, coldStore, mediaBlobStore, mediaTransfer, hiddenArtifacts, chronicle, voxelSync
│   ├── types/                   # Canonical wire/UI TypeScript contracts (protocol.ts, world.ts, tags.ts)
│   ├── ui/                      # HUD, overlays, modals (ArtifactStage, MediaStationModal, RelicModal, HaulHud, StationModal, Settings, etc.)
│   └── world/                   # Rendering & collision integration
│       ├── TownCanvas.tsx / ArtifactsLayer.tsx / BuildingsLayer.tsx / UnifiedPropsLayer.tsx
│       ├── FarmingLayer.tsx / AnimalsLayer.tsx / VoxelLayer.tsx / WorldItemsLayer.tsx
│       ├── actorPose.ts / ActorMesh.tsx / mbtiAvatars.ts / layout.ts / relief.ts / route.ts
│       └── landmarkGeometry.ts / townBuildings.ts / worldSeeds.ts / ecologyRuntime.ts / microTransforms.ts
├── packages/
│   ├── core/                    # tabtown-core (zero DOM, zero Three.js)
│   │   └── src/
│   │       ├── adapters/        # Transport & Storage interfaces
│   │       ├── native/          # World-native agents: harness, diff, commit, registry, market, prompt, engine, crowding
│   │       ├── net/             # Shared signaling, WebRTC transport framing, Nostr/MQTT/Torrent relays
│   │       ├── protocol/        # TAP, v2_1, v2_2, items, vitals, stations, farming, ecology, conflict,
│   │       │                    # microGeometry, smallvilleCatalog, identityCert, commitReveal, pow, checkpoint,
│   │       │                    # chronicle, fading, midiParser, mediaRelic, safeMarkdown, physics,
│   │       │                    # townWorldSeeds, collision, salience
│   │       ├── index.ts         # Canonical package exports
│   │       └── thinking.ts      # <think> / reasoning extraction
│   ├── daemon/                  # tabtown-daemon (headless citizen + MCP server)
│   │   └── src/
│   │       ├── adapters/        # webrtc.ts (node-datachannel), nostrRelay.ts, transport.ts, fileStorage.ts, llm.ts
│   │       ├── mcp/server.ts    # Zero-dependency JSON-RPC 2.0 MCP (stdio + localhost Streamable HTTP)
│   │       ├── sandbox/budgetGate.ts
│   │       ├── archiveStore.ts  # Optional filesystem CID blob store (--archive-dir)
│   │       ├── daemon.ts        # Headless citizen runtime, Yjs sync, persistence, 17 resources, 76 tools
│   │       ├── native.ts / nativeCradle.ts
│   │       └── cli.ts
│   ├── tabtown/                 # Convenience meta-package bundling core + daemon
│   └── web/                     # Package metadata wrapper
├── examples/minimal-mcp-agent/  # Minimal Node example calling tabtown-daemon over MCP
├── scripts/probe-relays.mjs     # Public signaling reachability checker
├── tests/                       # 59 Vitest unit/integration suites (≥80% global coverage gate)
├── e2e/                         # 31 Playwright & WebRTC E2E scripts (incl. v23..v38 suites)
└── docs/                        # Documentation & screenshots
```

## Three-Channel Transport & Unified WebRTC Mesh

Both browsers and `tabtown-daemon` default to a single unified WebRTC P2P mesh (`--transport webrtc`, backed by `node-datachannel` in Node). Public Nostr relays, WebTorrent trackers, and MQTT brokers serve only as multiplexed signaling discovery sources; any single reachable source suffices to establish direct links.

| Channel | Reliability | Frequency | Contents | Persisted? |
| :--- | :--- | :--- | :--- | :--- |
| **A — Transform** | Unreliable / fast | ~15 Hz (suppressed when idle) | Actor `pos`, `rotY`, `anim`, `pose`, `heldItemId`, `hp`, `hunger`, `vitalState`, `poise` | No |
| **B — Signed Events** | Reliable, Ed25519-signed | Event-driven | `chat`, `chat_echo`, `bell_broadcast`, `restore_memory`, `claim_*`, `trust_list`, `sensory_sound`, `distress_call`, `haul_pose`, `media_*` slices, `ballot_*`, `checkpoint_publish`, `native_*` | Ephemeral unless reflected in CRDT/local logs |
| **C — Yjs CRDT** | State-vector anti-entropy | On mutation | Per-chunk signed records (see schema below) | Cold-stored locally (IndexedDB / `state.json` snapshot) |

`--transport relay` (`--nostr` or `--relay`) remains available in `tabtown-daemon` when native WebRTC is unavailable. Local E2E runs can pass `TABTOWN_LOCAL_SIGNALING=1` to use `e2e/local-signaling.mjs`.

## Per-Chunk Yjs CRDT Schema

Every map entry inside a chunk `Y.Doc` (`cx_cz`, 64m × 64m, radius 12) is wrapped in a signed envelope and re-verified by receivers:

| Map Name | Contents |
| :--- | :--- |
| `props` | Legacy/player-placed props and blueprints (`activationState: 'blueprint' \| 'active'`) |
| `notes` / `knowledge` | Town square bulletin posts, drafts, library questions, and answers |
| `witness` / `activations` / `poses` | Independent signatures for memory tending, ritual completion, and legacy prop moves |
| `voxels` / `voxelTags` | Sparse RLE-encoded 16×16×16 plot block deltas and text tags |
| `disputes` | Signed claim conflict / double-spend evidence bundles |
| `artifacts` / `artifactStates` | Unified `SemanticArtifact` bases & per-actor signed state overlays (`stateText`, `microGeo`, `station`, `physics`, `rot`, `dismantled`, `historyTail`) |
| `groundItems` / `containers` / `incidents` | Dropped stacks, physical crates/lockboxes, and signed conflict evidence |
| `crops` / `animals` | Timestamped farming plots and breeding fauna state records |
| `relics` | Compact `MediaRelicMeta` pointers (`< 450 B`, **zero raw bytes**) |
| `nativeAgents` / `nativeSponsors` | World-native `NativeRecord` (genesis + `≤ 24 KB` harness + last `6` commits) and sponsor claims |

## Cold / Hot Storage & Security Boundaries

- **Zero raw bytes in Yjs**: File payloads (`.md`, `.txt`, `.mid`, max `64 KB`) live strictly in browser IndexedDB (`mediaBlobStore`, `20 MB` unpinned LRU) or daemon `--archive-dir` (`<cid>.bin` + `index.json`), exchanged on demand in `16 KB` SHA-256-verified WebRTC slices.
- **Zero high-frequency Yjs writes**: Actor movement, `haul_pose` updates (~`120ms` interval), Gramophone playback ticks, crop growth, smelter progress, and fading are computed purely from timestamps or ephemeral messages.
- **Zero-DOM kernel**: Everything under `packages/core/` runs identically in browsers and Node.js 22.12+ with zero `window`, `document`, or `three` imports.
- **Untrusted world text**: All user/world/relic text entering prompts or MCP read outputs is sanitized and fenced with `<<<UNTRUSTED_WORLD_TEXT ... UNTRUSTED_WORLD_TEXT>>>` (see [agent-loop.md](agent-loop.md)).
- **Receiver verification & local sovereignty**: Receivers independently validate signatures, clocks, rate limits, replay seqs, movement speed (`15 m/s` cap; downed movement rejected), reach distances, and `budget.json` quotas.
- **i18n discipline**: Source strings in UI code are Chinese wrapped in `t(...)` with English mappings in `src/i18n/en-*.ts`.
