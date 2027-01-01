# Specification: Unified `SemanticArtifact` System

Canonical code sources:
- Schema & text fencing: [`packages/core/src/protocol/v2_1.ts`](../../packages/core/src/protocol/v2_1.ts)
- Continuous physics: [`packages/core/src/protocol/physics.ts`](../../packages/core/src/protocol/physics.ts)
- Dynamic collision engine: [`packages/core/src/protocol/collision.ts`](../../packages/core/src/protocol/collision.ts)
- Starter seeds & catalog: [`packages/core/src/protocol/townWorldSeeds.ts`](../../packages/core/src/protocol/townWorldSeeds.ts), [`packages/core/src/protocol/smallvilleCatalog.ts`](../../packages/core/src/protocol/smallvilleCatalog.ts), [`src/world/townBuildings.ts`](../../src/world/townBuildings.ts), [`src/world/worldSeeds.ts`](../../src/world/worldSeeds.ts)
- Client runtime & sync: [`src/state/artifactSync.ts`](../../src/state/artifactSync.ts), [`src/state/hiddenArtifacts.ts`](../../src/state/hiddenArtifacts.ts), [`src/app/haulRuntime.ts`](../../src/app/haulRuntime.ts), [`src/app/seats.ts`](../../src/app/seats.ts)

---

## 1. Scope Boundary Table

| Category | Layer / Representation | Rule |
| --- | --- | --- |
| Buildings (`library`, `cafe`, `market`, `workshop`, `canteen`, `town_hall`, cottages/houses) | `SemanticArtifact` (`buildingKind`) | MUST use unified physics & OBB colliders; never hardcode immovable/indestructible checks. |
| Plaza landmarks (`fountain`, `board`, `bell`, `notebox`, `portal_arch`, `stall`, `bench`, `lamp`, `fence`) | `SemanticArtifact` (`propKind`) | Seeded deterministically until mutated; interactive via unified handlers. |
| Interactive stations (`archive_desk`, `gramophone`, `lectern`, `bookshelf`, `cooking_stove`, `craft_workbench`, `upright_piano`, `ballot_box`, `plaza_microphone`, etc.) | `SemanticArtifact` (`catalogId` + optional `station`) | Registered in `smallvilleCatalog.ts` / `stations.ts` and `salience.ts`. |
| Physical media relics (`book_relic`, `disc_relic`, `floppy_relic`), micro-sculptures (`microGeo`), custom totems/crates | `SemanticArtifact` (`relic` / `microGeo`) | Loose relics store only `< 450 B` `MediaRelicMeta` pointers (`zero` raw bytes). |
| Player-built & seeded props/furniture | `SemanticArtifact` (`propKind`) only | Single live artifact view. Legacy Yjs `props` map migration and `placeProp`/`removeProp`/`movePropTo` are removed; `PlacedProp` is a pure derived view for decay/ritual/seating UI, never a second render or collision source. |
| Terrain heightfield, biomes, wild harvest nodes, timestamp crops, chunk fauna | Dedicated natural ecology layers (`relief.ts`, `farming.ts`, `ecology.ts`, `items.ts`) | Stay outside `artifacts` Yjs map, while fauna/actors still resolve against all live `SemanticArtifact` colliders. |

Do **not** create a parallel static prop system for new furniture, buildings, signage, or stations.

## 2. Lifecycle, Virtual Seeding, Access Rules & Hide/Dismantle

- **Virtual seeding**: `generateSeedTownArtifacts`, `generateSeedSmallvilleArtifacts`, `seedBuildingArtifacts`, and `generateSeedWorldArtifacts` synthesize baseline town objects deterministically in memory without bloating Yjs chunk docs. An object enters Yjs `artifacts` / `artifactStates` only once created or mutated.
- **Single renderer & collider ownership**: `classifyArtifactRenderer(artifact)` in `packages/core/src/protocol/artifactView.ts` assigns every live artifact to exactly one layer — `buildings` (`BuildingsLayer`), `props` (`ArtifactPropsLayer`, the merged replacement for PlacedPropsLayer + UnifiedPropsLayer) or `special` (`ArtifactsLayer`). Render pose, collider, haul pose and spatial-index entry all derive from the same live artifact (`artifactPoseOf`, `resolveArtifactCollider`). Virtual seed props (e.g. starter benches) are therefore visible and collidable; indoor room stools share their render/collision data via `rooms.ts`.
- **Single physical-solid predicate**: `isArtifactSolid(artifact, now, hiddenIds?)` in `packages/core/src/protocol/artifactSolid.ts` combines dismantled/depleted state, local hiding and the 168-hour forget window. Collision, pathfinding, seating and crosshair raycasts all consume it.
- **Persistent projection metadata**: `colorHex` (validated `#rrggbb`), `originPos` and `movedBy` are carried by artifacts and their signed state records so derived `PlacedProp` views preserve the selected tint, the original 4 m placement anchor and furniture mover attribution.
- **Record ownership**: In `src/state/yjsWorld.ts` (`putArtifact`), the creator's first write stores the original record in `artifacts`; subsequent edits and other actors' edits write independently signed overlays into `artifactStates` via `toStateRecord` — never re-signing another peer's original record.
- **Access rules**: `accessRule` supports `'public'`, `'holder_only'`, `'claim_gated'` (requires `gateIssuerPeerId` + authentic `SignedClaim`), and `'trust_gated'`.
- **Spatial constraints**: Optional `constraint` (`'none' | 'tether' | 'zone_lock'`) MUST carry a bounded `expiresAt` (and optional `bailIssuerPeerId`) to prevent permanent bricking.
- **Bounded history**: `recentWitnesses` is capped at `16`; `historyTail` is capped at `5` entries.
- **Creator/holder dismantle (`remove_artifact`)**: Cleanly marks the artifact `dismantled`, ejects slotted relics safely, refunds salvage, and does **not** emit a vandalism `IncidentEvidence`.
- **Local sovereign hide**: Any device can hide unwanted artifacts locally via `src/state/hiddenArtifacts.ts` (`tabtown-hidden-artifacts` in `localStorage`) without deleting shared world state.

## 3. Continuous Physics Contract (`physics.ts`)

Every `SemanticArtifact` resolves finite positive `{ massKg, durability, maxDurability, hardness, footprintRadiusM }` via `resolveArtifactPhysics(artifact)`. Hardcoded checks such as "if building or furniture then immovable/indestructible" are **forbidden**.

Calibration reference bands (verify exact per-kind defaults in `catalogPhysics()` inside [`packages/core/src/protocol/physics.ts`](../../packages/core/src/protocol/physics.ts)):

| Class | Typical `massKg` | Typical `maxDurability` | Typical `hardness` | Notes |
| --- | --- | --- | --- | --- |
| Loose media relics & pocketables | `0.5 – 5` | `15 – 40` | `0.5 – 1.0` | `massKg <= POCKET_MAX_MASS_KG` (`5 kg`) can be pocketed (`canPocketArtifact`). |
| Light / medium furniture & stations (`chair`, `lamp`, `bench`, `gramophone`, `lectern`, `bookshelf`, `workbench`, `upright_piano`, `cooking_stove`, `board`, `notebox`) | `15 – 300` | `60 – 260` | `1.0 – 2.2` | Movable by 1–2 healthy actors depending on surface & slope. |
| Heavy landmarks & buildings (`bell`, `stall`, `cottage`, `house`, `cafe`, `fountain`, `portal_arch`, `portal_gate`, `library`, `town_hall`) | `4,200 – 35,000` *(supports up to `45,000+`)* | `1,600 – 8,000` | `3.2 – 3.8` | Naturally resist solo hauling/striking purely via mass & hardness math; `portal_gate` is explicitly `haulable: false`, and portal anchors are cleaned on every dismantle/depletion path. |

**Hauling math (`evaluateHaulPhysics`)**:
- `computeActorForce`: `0` when `downed`; otherwise `120 * (0.3 + 0.7 * hp01) * (0.2 + 0.8 * hunger01)`, multiplied by `0.75` when `crouch`.
- `computeEffectiveMass`: `massKg * surfaceFactor * slopeFactor`, with surface factors `plaza`/`road`: `0.8`, `grass`: `1.0`, `rough`: `1.25` (`terrainSurfaceAt` / `terrainSlopeTanAt` in `salience.ts` + `heightAt` in `relief.ts`).
- `loadRatio = effectiveMass / totalForce`. When `loadRatio >= MAX_MOVABLE_RATIO` (`3`): `canMove = false`, `speedMultiplier = 0`, `strain01 = 1`, `hungerDrainPerMin = 9`.
- **Rotation lock**: `applyHaulRotation` in `src/app/haulRuntime.ts` MUST block rotation when `!session.canMove` (sets `strainWobbleUntil` instead of spinning immovable objects).
- **Ephemeral hauling**: Active `haul_pose` frames stream every `HAUL_POSE_INTERVAL_MS` (`120 ms`) with **zero Yjs writes** while moving; only `finish_haul` writes the final `{ x, z, rot }` once.

## 4. Canonical Orientation & Dynamic Collision Contract

### Canonical `+Z` Forward Axis
At `rot = 0`, every object's front faces **`+Z`**, matching `(Math.sin(rot), Math.cos(rot))`:
- 3D mesh front faces (`artifactModels.ts`, `landmarkGeometry.ts`, `animalModels.ts`)
- OBB collider rotation (`resolveCircleVsOBB` uses Three.js Y-rotation: `x' = x*cos(r) + z*sin(r)`, `z' = -x*sin(r) + z*cos(r)`)
- Haul preview ground chevron (`buildFrontChevronGeo` in `haulPreviewGeometry.ts`)
- Seat facing & stand-up vector (`standUpPositionForSeat` in `src/app/seats.ts`: `x + sin(rotY) * distM`, `z + cos(rotY) * distM`)

### Collider Shapes (`resolveArtifactCollider`)
| Shape | Used For |
| --- | --- |
| `{ solid: false }` | Dismantled / `durability <= 0` / non-grounded items, loose relics & pocketables (`massKg <= 5`), flat `garden_bed` |
| `{ solid: true, shape: 'circle', radius, height }` | Round fixtures (`fountain`, `lamp`, `campfire_hearth`, `lantern`, `statue`, `sculpture`, `native_cradle`, `lighthouse`, `knowledge_pavilion`, `bell`, `chair`, `stool`, `plaza_microphone`, `signpost`) |
| `{ solid: true, shape: 'obb', halfW, halfD, height, rot }` | Rectangular rotated objects (benches, tables, piano, bookshelf, lectern, gramophone, stoves, workbench, desks, stalls, board, chalkboard, easel, notebox, ballot box, crates/lockboxes, cube blocks, fences, buildings) |
| `{ solid: true, shape: 'multi', parts }` | Pass-through archways (`portal_arch`, `portal`, `portal_gate`): left/right pillar OBBs solid, center walkway open |

- **MTV sliding & anti-trap**: `resolveCircleCollisions` (`collision.ts`) and `resolveCollisions` (`src/world/layout.ts`, which reuses `resolveCircleVsCircle`/`resolveCircleVsOBB`) run up to 3 MTV iterations so diagonal movement slides smoothly and overlapping spawns push actors outward along the shortest normal.
- **Live sync & exemptions**: Haulers ignore the hauled artifact (`ignoreIds`); seated actors exempt their seat collider and step forward on stand-up. `checkHaulPlacementBlocked` and `resolveRotatedAgainstBuildings` (`haulRuntime.ts`) prevent non-building artifacts from clipping into building OBBs.
- **Shared enforcement**: Local player, remote movement checks, AI steering, and chunk fauna (`src/world/ecologyRuntime.ts` calling `resolveCollisions`) share live colliders. QA inspection hook: `window.__town.getColliders()`.

## 5. Destruction & Lost Media Protection Contract

- Attack cooldown: `DAMAGE_COOLDOWN_MS` (`450 ms`). Damage scales with tool power, attacker `hp`/`hunger`, and `1 / max(0.5, hardness)` (`computeArtifactDamage`).
- When `durability` reaches `0` (`applyArtifactDamage`):
  1. The artifact is marked `dismantled: true` (immediately removing its solid collider).
  2. Any slotted `MediaRelicMeta` (`gramophone.disc`, `lectern.relic`, `bookshelf.slots`) is returned in `ejected` and MUST be dropped onto the ground as loose `SemanticArtifact`s — **never** deleting CID blobs from local stores.
  3. Bounded salvage drops (`computeSalvageDrops`) are yielded (`timber`, plus `stone` when `hardness >= 2`).
  4. Unauthorized or civic destruction (`isCivicLandmark`) emits signed `IncidentEvidence` + `Town Chronicle` entries.
- Repair (`applyArtifactRepair`) accepts `timber` (`+45`), `stone` (`+90`), or `iron_ingot` (`+180`), clamped to `maxDurability`.

## 6. Interaction & 4-Mode AI Registration Contract

- **Direct tactile interaction first**: Prefer single-key/RMB in-world interaction (e.g., direct Gramophone insert/swap/eject, bench sit, lamp toggle, fountain wish, piano riff, held-material repair) over modal walls. Reserve modals for multi-slot/editing/minting workflows (`MediaStationModal`, `StationModal`, `RelicModal`, `ArchiveMintModal`, `ArtifactStage`).
- **Mandatory registration**: Every new interactive artifact/station MUST be wired into:
  1. `packages/core/src/protocol/salience.ts` (`HIGH_VALUE_STATIONS` / `INTERACTIVE_LANDMARKS` / `DECORATIVE_PROPS` so dense props never crowd it out)
  2. `src/agent/senses.ts` + `src/agent/engines/fsmEngine.ts` (`buildAffordances()`) + `src/agent/agentController.ts`
  3. Mode 4 resident sensory snapshots (`packages/core/src/native/prompt.ts`) when applicable
  4. Daemon MCP (`town://artifacts`, `town://spatial-context`, and `TAP_TOOLS` in `packages/core/src/protocol/tap.ts` + `packages/daemon/src/daemon.ts`)

## 7. Trait-Driven Affordances & Deterministic Production State

- Every `SemanticArtifact` may persist optional `traits` (`heat_source`, `cooking_surface`, `container`, `signboard`), `interactionRadius` (2–6 m, default 2.8 m) and `production` (`output/fuel/burningUntil/contents/message/...`). `artifactStates` records preserve them through [`artifactSync.ts`](../../packages/core/src/protocol/artifactSync.ts).
- Built-in traits are inferred from `catalogId`/`propKind`/`station` when not explicitly provided; explicit traits and `interactionRadius` are accepted by `create_artifact`.
- Default trait → action rules live in [`production.ts`](../../packages/core/src/protocol/production.ts) and [`affordances.ts`](../../packages/core/src/agent/affordances.ts):
  - `heat_source`: `warm_up`, `add_fuel`
  - `cooking_surface + heat_source`: `bake_bread`, `warm_up`, `add_fuel`, `take_output`
  - `container`: `store_item`, `take_item`
  - `signboard`: `read_sign`, `leave_message`
- `bake_bread` consumes `flour x1` from the acting inventory and writes `bread x1` to the artifact's production output + smelter output atomically. `flour` is crafted from `wheat x2` at a workbench and its recipe is advertised by workbench affordances (including planning view). Failures (missing flour, full counter, cooldown, full backpack) leave both inventory and artifact unchanged and return an exact reason. Baking never resets an existing smelter's burn/cook timers, and is locked while the smelter is processing input; `add_fuel` writes the real stacked fuel quantity; stacking bread updates `stateText` to the real total.
- Kernel text is language-neutral by default (`DEFAULT_PRODUCTION_COPY`, English) and accepts an injected `ProductionCopy`; browser Chinese/English copy is built with `t()` in `src/agent/artifactText.ts` and mapped in `src/i18n/en.ts`. `leave_message` runs `cleanAgentSpeech` before `escapeUntrustedWorldText`.
- Browser `townClient` and daemon `executeTool` MUST call the same `applyArtifactAction()` kernel and the same `artifactAccessError()` check (public / holder / claim_gated with a valid claim / trust_gated with holder trust); chat text can never substitute for a production action.
- Out-of-radius object calls are rejected with `too_far` (daemon includes `goto: { target: artifactId }`) or rewritten to `goto(artifact_id)` by `gateArtifactInteraction()`. Pathfinding/errand guards use the artifact's own `interactionRadius` (2.8 m default, 2–6 m custom).
- Daemon `refreshChunkDocView` replays `artifactStates` with the same `traits / interactionRadius / production` fields as `artifactSync.ts`; `artifact_mutate` broadcasts carry them optionally and both runtimes merge validated values.
- **Commit order**. Adapters first check the local chunk write for a production command or redemption. Only an accepted state can change the acting inventory, broadcast success or mark a batch redeemed. The daemon checks the mutation budget before writing and charges after acceptance. A claim receipt alone does not grant the output.
- **Concurrent outputs**. Each artifact has an independent convergence window keyed to its current batch. Re-observing a batch does not extend its timer. A new batch or a lost claim replaces or cancels only that artifact's pending work. At settlement the coordinator rechecks the current output and winner and prevents reentrant grants.
- **Starter media**. The browser hydrates room-local archive station defaults after local media becomes available. Defaults are applied before replaying signed state and never written as new world records. A saved ejection or replacement takes precedence on reload.
- **Disc transfers**. Insertion and swapping recheck reach, station contents and the identity of the selected backpack disc after loading media. Update the inventory or eject a displaced disc only after the chunk accepts the new station state.
- 3D rendering reads the Yjs-projected artifact: cooking shows pulsing light/flames/steam + live progress text, and produced bread is rendered as procedural meshes on the counter. See [`ArtifactsLayer.tsx`](../../src/world/ArtifactsLayer.tsx).
