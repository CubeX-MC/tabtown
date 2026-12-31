# Architecture & Project Structure

TabTown is a zero-server, static-first decentralized town built as a TypeScript monorepo with three strict layers: a **zero-DOM protocol kernel**, a **headless Node MCP citizen daemon**, and a **browser client**. For normative persistence, P2P, and security rules, see [specs/persistence-and-p2p.md](specs/persistence-and-p2p.md) and [specs/agent-parity.md](specs/agent-parity.md).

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
  Client --> IDB["IndexedDB (room-scoped chunks, player save, blobs, agent memory)"]
```

## Monorepo & Directory Layout

```text
symbiotic-town/
├── AGENTS.md / CLAUDE.md        # AI & human engineering entry point (single source of truth)
├── .agents/playbooks/           # Step-by-step contributor wiring & verification checklists
├── .github/
│   ├── PULL_REQUEST_TEMPLATE.md # Redline & verification PR checklist
│   └── workflows/deploy.yml     # GitHub Pages static deployment
├── public/models/               # Sole bundled static asset: mbti_16personalities_avatars.glb
├── src/                         # Browser client (React 18, Three.js / R3F, Zustand, Yjs)
│   ├── agent/                   # Browser agent worker, senses, prompt, memory, planner, engines/
│   │   ├── engines/             # fsmEngine, webllmEngine, transformersEngine, bridgeEngine, quirks
│   │   ├── agent.worker.ts      # Inference mutex + priority queue + heartbeat + IDB persistence
│   │   ├── agentController.ts   # Main-thread bridge executing AgentAction & puppet motion
│   │   ├── senses.ts            # Salience-ranked Perception builder (artifacts, packSlots, sounds, vitals)
│   │   ├── prompt.ts            # Thin localized wrapper over packages/core/src/agent/affordances.ts
│   │   ├── memory.ts            # IndexedDB wrappers delegating retrieval math & SocialLedger to core
│   │   └── planner.ts / residency.ts / sprites.ts / postcard.ts / minutes.ts / hardware.ts / modelCatalog.ts
│   ├── app/                     # Client assembly & gameplay subsystems
│   │   ├── townClient.ts        # Central composition root & window.__town QA hook
│   │   ├── interact.ts          # Direct [E]/[G]/[I]/[Del] & Gramophone interactions
│   │   ├── proximity.ts         # Nearest interactive prompt resolution
│   │   ├── haulRuntime.ts       # Ephemeral cooperative hauling, rotation, offset & wall-clip guards
│   │   ├── seats.ts             # Canonical +Z seat spots & front stand-up vectors
│   │   ├── survival.ts          # Vitals decay, consumption, station settlement, revive validation
│   │   └── body.ts / movement.ts / navigate.ts / builder.ts / mason.ts / portals.ts / ritual.ts / natives.ts / ...
│   ├── audio/                   # Procedural Web Audio runtime (zero external audio files)
│   │   ├── midiPlayer.ts        # Rolling lookahead scheduler, MAX_VOICES cap, fade lowpass & wow/flutter
│   │   ├── gramophoneAudio.ts   # Pure-timestamp spatial attenuation (4m–22m) & sync gesture unlock
│   │   ├── foley.ts             # Footsteps, haul rotate/drop/strain, lamp, piano, harvest, repair SFX
│   │   └── ambient.ts           # Pink-noise fountain, campfire crackle, breeze/crickets & auto-ducking
│   ├── crypto/                  # Ed25519 identity, signing, sovereign key, IDB wrapper, backup, tabLease
│   ├── i18n/                    # Pure ZH source strings wrapped in t(...) + EN dictionaries (en.ts, en-a..d.ts)
│   ├── net/                     # Browser WebRTC transport, signaling (Nostr/Torrent/MQTT), AOI, arbiter, validator, trust
│   ├── state/                   # Zustand store, actors, yjsWorld, coldStore, playerPersistence,
│   │                            # mediaBlobStore, mediaTransfer, hiddenArtifacts, cameraMode, chronicle, voxelSync
│   ├── types/                   # Canonical wire/UI TypeScript contracts (protocol.ts, world.ts, tags.ts)
│   ├── ui/                      # HUD, overlays, modals (ArtifactStage, MediaStationModal, RelicModal,
│   │                            # ArchiveMintModal incl. Local Vault, HaulHud, MobileControls, PlayOverlay, Toolbar, Settings)
│   └── world/                   # Procedural 3D rendering, controls & collision integration
│       ├── controls/            # cameraRig, keyboard, lockedMouse, freePointer, mouseControls, wheelHotbar, picker, jolt
│       ├── artifactModels.ts    # Low-poly procedural furniture, media stations & loose relics (+Z, .dispose())
│       ├── animalModels.ts      # Articulated fauna geometries & juvenile proportions (+Z, .dispose())
│       ├── cropModels.ts        # Monotonic 4-stage low-poly crop geometries & garden beds (.dispose())
│       ├── landmarkGeometry.ts  # Hero plaza landmarks (fountain, bell, board, etc.)
│       ├── HaulPreview.tsx / haulPreviewGeometry.ts  # Rotated OBB footprint & +Z ground chevron overlay
│       ├── FirstPersonHand.tsx / crosshairTarget.ts / directActions.ts
│       ├── AtmosphereLayer.tsx / MeadowDecorLayer.tsx / AmbientAudioDriver.tsx / dropJuice.ts
│       ├── TownCanvas.tsx / PlayerController.tsx / ArtifactsLayer.tsx / BuildingsLayer.tsx / UnifiedPropsLayer.tsx
│       ├── FarmingLayer.tsx / AnimalsLayer.tsx / VoxelLayer.tsx / WorldItemsLayer.tsx
│       └── actorPose.ts / ActorMesh.tsx / mbtiAvatars.ts / layout.ts / relief.ts / route.ts / townBuildings.ts / worldSeeds.ts / ecologyRuntime.ts
├── packages/
│   ├── core/                    # tabtown-core (zero DOM, zero Three.js)
│   │   └── src/
│   │       ├── adapters/        # Transport & Storage interfaces
│   │       ├── native/          # World-native agents: harness, diff, commit, registry, market, prompt, engine, crowding
│   │       ├── net/             # Shared signaling, WebRTC transport framing, Nostr/MQTT/Torrent relays
│   │       ├── protocol/        # Canonical modules (tap, v2_1, v2_2, physics, collision, salience,
│   │       │                    # mediaRelic, midiParser, stations, items, vitals, farming, ecology,
│   │       │                    # townWorldSeeds, smallvilleCatalog, microGeometry, conflict, fading,
│   │       │                    # identityCert, commitReveal, pow, checkpoint, chronicle, safeMarkdown, blueprints, agentCard)
│   │       ├── index.ts         # Canonical package exports
│   │       └── thinking.ts      # <think> / reasoning extraction
│   ├── daemon/                  # tabtown-daemon (headless citizen, MCP server & Compose-style fleet runner)
│   │   └── src/
│   │       ├── adapters/        # webrtc.ts (node-datachannel), wsFallback.ts, nostrRelay.ts, transport.ts, fileStorage.ts, llm.ts
│   │       ├── fleet/           # manifest.ts, initWizard.ts, llmQueue.ts, agentLoop.ts, runner.ts, doctor.ts, ui.ts
│   │       ├── mcp/server.ts    # Zero-dependency JSON-RPC 2.0 MCP (stdio + localhost Streamable HTTP)
│   │       ├── sandbox/budgetGate.ts
│   │       ├── archiveStore.ts  # Optional filesystem CID blob store (--archive-dir)
│   │       ├── daemon.ts        # Headless citizen runtime, Yjs sync, state.json persistence & TAP handlers
│   │       ├── native.ts / nativeCradle.ts
│   │       └── cli.ts
│   ├── tabtown/                 # Convenience meta-package bundling core + daemon
│   └── web/                     # Package metadata wrapper
├── examples/minimal-mcp-agent/  # Minimal Node example calling tabtown-daemon over MCP
├── scripts/probe-relays.mjs     # Public signaling reachability checker
├── tests/                       # Vitest unit, integration & architecture invariant suites (≥80% coverage gate)
├── e2e/                         # Playwright & real WebRTC E2E scripts (TABTOWN_LOCAL_SIGNALING=1 for local runs)
└── docs/                        # Contributor hub, specs/ contracts, overviews, and screenshots
```

## Three-Channel Transport & Per-Chunk Yjs Schema

Full normative contracts — including the three-channel transport table, room-scoped IndexedDB chunk naming (`town-v1-chunk-*` vs `town-v1-room-<id>-chunk-*`), `playerPersistence.ts`, `Local Vault`, `mediaBlobStore`, `state.json`, and receiver validation — live in [specs/persistence-and-p2p.md](specs/persistence-and-p2p.md).

Summary of Yjs `Y.Doc` maps per chunk (`cx_cz`, 64m × 64m, radius 12):

| Map Name | Contents |
| :--- | :--- |
| `props` | Legacy/player-placed props and blueprints (`activationState: 'blueprint' \| 'active'`) |
| `notes` / `knowledge` / `log` | Bulletin posts, library Q&A, and world log entries |
| `witness` / `activations` / `poses` | Independent signatures for memory tending, ritual completion, and legacy prop moves |
| `voxels` / `voxelTags` | Sparse RLE-encoded 16×16×16 plot block deltas and text tags |
| `disputes` | Signed claim conflict / double-spend evidence bundles |
| `artifacts` / `artifactStates` | Unified `SemanticArtifact` bases & per-actor signed state overlays |
| `groundItems` / `containers` / `incidents` | Dropped stacks, physical crates/lockboxes, and signed conflict evidence |
| `crops` / `animals` | Timestamped farming plots and breeding fauna state records |
| `relics` | Compact `MediaRelicMeta` pointers (`< 450 B`, **zero raw bytes**) |
| `nativeAgents` / `nativeSponsors` | World-native `NativeRecord` (genesis + `≤ 24 KB` harness + recent commits) and sponsor claims |
