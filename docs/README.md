# TabTown Documentation

Welcome to the technical documentation for **TabTown** (public package release: **`2.3.0`**; internal development milestones: `v3.1`–`v3.8`). These docs describe the repository structure, unified decentralized world design, TAP/MCP protocol catalog, and the 4-mode AI agent loop.

## Reading Order

| Document | Audience | What It Covers |
| :--- | :--- | :--- |
| [architecture.md](architecture.md) | Contributors & engineers | 3-layer monorepo layout, module map, unified WebRTC P2P mesh, Yjs CRDT schema, cold/hot storage boundaries |
| [world-systems.md](world-systems.md) | Gameplay & rendering devs | `SemanticArtifact` unification, dynamic collisions, continuous hauling/damage/repair, locomotion animation, survival, ecology, and Lost Media / Gramophone audio |
| [agent-loop.md](agent-loop.md) | AI / agent builders | All 4 AI modes, salience-ranked perception, sound/SOS/kinesthetics, untrusted-text isolation, action parity, and memory persistence lifecycle |
| [protocol-mcp.md](protocol-mcp.md) | Daemon & MCP developers | All `17` `town://` resources, all `76` `TAP_TOOLS`, CLI flags, `budget.json`, crypto primitives, and quick-start examples |

Also see the [English README](../README.md), [中文 README](../README.zh.md), and the [minimal MCP agent example](../examples/minimal-mcp-agent/README.md).

## Release & Internal Milestone Summary

| Version / Internal Milestone | Key Addition |
| :--- | :--- |
| **v1.0 – v1.8** | Zero-server WebRTC + Yjs town, Ed25519 signatures, weather/timekeeper, decay/remembering, signed claims, Web of Trust, voxel plot, Turing fog, 2D/2.5D/3D views, MBTI avatars |
| **2.0 – 2.1.2** *(internal v2.0–v2.4)* | `tabtown-core` & `tabtown-daemon` packages, TAP/MCP server, `SemanticArtifact`, world-native agents (`24 KB` CAS harness, compute rental), unified browser ↔ daemon WebRTC mesh (`node-datachannel`), 8-slot backpack, containers, combat/poise |
| **2.2.0** *(internal v3.1–v3.6)* | Bounded `microGeo`, Smallville catalog, cross-signed device certs, key rotation, commit-reveal ballots, PoW, Merkle checkpoints, chronicle; survival vitals, smelters/workbenches, farming, fauna/shepherd breeding; Fading Archive / Lost Media (`< 450 B` Yjs metadata, `--archive-dir`), physical `book_relic`/`disc_relic`/`floppy_relic`, Gramophone, Lectern, Bookshelf |
| **2.3.0** *(internal v3.7–v3.8)* | Continuous mass/force/slope hauling & damage/repair, hardened Format 1 MIDI parser + rolling lookahead Web Audio + direct Minecraft-style `[E]` Gramophone UX, full `SemanticArtifact` landmark unification, universal `circle`/`obb`/`multi` dynamic collisions, restored actor locomotion gait, and the unified 4-mode agent loop (`rankArtifactsBySalience`, rich `packSlots`, 22m Gramophone/piano/`[H]` SOS sound feeds, kinesthetic haul/terrain feedback, `<<<UNTRUSTED_WORLD_TEXT ...>>>` unification, browser `working:*` IDB persistence, daemon `state.json` persistence + `town://memory`, Mode 4 resident sensory snapshots & bounded world actions) |
