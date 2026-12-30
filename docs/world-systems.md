# World Systems Design

This document summarizes the unified physical, ecological, media, and rendering systems shared by humans and AI citizens.

## 1. Unified `SemanticArtifact` World (internal `v3.1` / `v3.7` / `v3.7.2`)

Every man-made, interactive, or decorative object in town is represented as a `SemanticArtifact` — buildings, plaza fountain, notice board, resonance bell, note box, portal arch, benches, street lamps, market stalls, upright piano, cooking stoves, workbenches, campfires, easels, ballot boxes, microphones, archive desk, gramophones, lecterns, bookshelves, loose media relics, and custom `microGeo` sculptures.

- **Deterministic virtual seeds**: `packages/core/src/protocol/townWorldSeeds.ts` and `smallvilleCatalog.ts` synthesize baseline town objects (buildings, lamps defaulting to `activityKind: 'lit'`, benches, fences, plaza landmarks, starter stations) virtually until mutated, avoiding unnecessary Yjs bloat.
- **Natural ecology stays separate**: Terrain (`relief.ts`), wilderness harvest nodes, timestamped crops (`FarmingLayer`), and breeding fauna (`AnimalsLayer`) stay in dedicated layers while respecting all unified `SemanticArtifact` colliders.
- **Access & constraints**: Supports `public`, `holder_only`, `claim_gated`, and `trust_gated` rules, optional bounded spatial constraints (`tether`, `zone_lock`), and `historyTail` (last `5` entries).
- **Local hide & clean dismantle**: Creators/holders can cleanly dismantle artifacts (ejecting any slotted relics and refunding salvage without logging vandalism); anyone can locally hide unwanted artifacts (`src/state/hiddenArtifacts.ts`).

## 2. Universal Dynamic Collision Engine (`packages/core/src/protocol/collision.ts`)

Every solid `SemanticArtifact` derives a shape-accurate collider dynamically from `artifacts` + ephemeral `activeHauls`:

| Shape | Used For |
| :--- | :--- |
| `{ solid: false }` | Loose pocketable items (`massKg <= 5`, e.g., ground `book`/`disc`/`floppy`) and flat rugs |
| `{ solid: true, shape: 'circle', radius, height }` | Round fixtures (`fountain`, `lamp`, `campfire_hearth`, stools, pillars, statues) |
| `{ solid: true, shape: 'obb', halfW, halfD, height, rot }` | Rectangular rotated objects (`bench`, `table`, `piano`, `bookshelf`, `lectern`, `gramophone`, `cooking_stove`, `craft_workbench`, `stall`, `fence`, `board`, `buildings`, containers) |
| `{ solid: true, shape: 'multi', parts }` | Pass-through archways (`portal_arch`), keeping left/right pillar bases solid and the center archway walkable |

- **Smooth slide resolution**: `resolveCircleCollisions` runs iterative Minimum Translation Vector (MTV) resolution across circles and OBBs so diagonal movement slides along walls and corners without snagging.
- **Live sync & anti-trap**: Moving or hauling updates collider coordinates live; dismantling removes the collider immediately. Haulers ignore the hauled artifact (`ignoreIds`) and cannot drag non-building artifacts inside building OBBs. Seated actors exempt their seat collider and step cleanly onto the front side when standing up. Overlapping drops push actors outward along the shortest MTV normal.
- **Shared enforcement**: Local player, remote validation, FSM agents, and wandering animals (`ecologyRuntime.ts`) all resolve against the same live colliders. QA hook: `window.__town.getColliders()`.

## 3. Continuous Hauling, Damage & Repair (`packages/core/src/protocol/physics.ts`)

Every artifact resolves `{ massKg, durability, maxDurability, hardness, footprintRadiusM }`.

- **Force & load math**: Actor force scales with `hp`, `hunger`, and posture (`crouch` × `0.75`; `downed` = `0`). Effective mass scales with terrain surface (`plaza`/`road` × `0.8`, `grass` × `1.0`, `rough` × `1.25`) and `slopeTan` (shared via `terrainSurfaceAt` / `terrainSlopeTanAt` in `salience.ts`). If `effectiveMass / totalForce >= 3`, the object strains (`strain01 = 1`, `canMove = false`) until helpers join (`assist_haul`).
- **Ephemeral hauling**: Active haul poses stream on `haul_pose` every `120ms` with **zero Yjs writes** during movement; only `finish_haul` writes the final `{ x, z, rot }` once.
- **Damage & salvage**: Struck artifacts take tool-, vital-, and hardness-scaled damage (`450ms` cooldown). Reaching `0` durability marks the artifact `dismantled`, ejects any slotted books/discs/floppies onto the ground as loose `SemanticArtifact`s, drops timber/stone salvage, and logs a signed `IncidentEvidence` if unauthorized or civic. Repair accepts `timber`, `stone`, or `iron_ingot`.

## 4. Actor Locomotion & Posture Animation (`src/world/actorPose.ts`, `mbtiAvatars.ts`)

Movement animations run purely client-side inside `useFrame` using persistent `useRef` state:
- Ground speed derives from actual frame-to-frame world position delta (`Math.hypot(dx, dz) / dt`, exponentially smoothed), so local players, remote WebRTC peers, and AI agents animate identically.
- Persistent `walkPhase` drives distinct non-conflicting gaits: **idle** breathing bob, **walk** opposite-phase swing, **sprint** wider cadence + forward lean, **crouch / crouch-walk** lowered stance with active stealth stepping, **weakened** heavy asymmetric limp, **cooperative haul** forward gripping arms with active stepping or strain wobble, and **sit** bent legs resting flush on benches.

## 5. Survival, Workstations & Ecology

- **Vitals (`packages/core/src/protocol/vitals.ts`)**: `hp` (`0–100`), `hunger` (`0–100`), `state` (`healthy` / `weakened` / `downed`), `stamina`, and `poise`. Below `30`, sprinting is blocked; at `hp <= 0`, actors stay `downed` (no auto-respawn, movement rejected) and can broadcast a `24m` `[H]` SOS `distress_call` until another actor revives them with `bandage` or cooked food. Nearby `campfire_hearth` boosts regen × `2.5`.
- **Workstations (`stations.ts`)**: `cooking_stove` (smelter) and `craft_workbench` (3×3 shaped / shapeless recipes) settle progress purely from `settledAt` timestamps when read or touched — zero tick spam.
- **Farming & Breeding (`farming.ts`, `ecology.ts`)**: Timestamped `wheat`/`herb`/`berry` plots (watering speeds growth `1.6×` for `120s`). Chunk fauna (`chicken`, `sheep`, `rabbit`, `boar`) respects carrying capacity (`14` per chunk), feeds/breeds/yields eggs & wool, and follows wander waypoints emitted by an elected chunk shepherd (preferring online daemons).

## 6. Lost Media Archive, Real-World MIDI & Direct Gramophone UX

- **Metadata vs. Blobs**: Yjs `relics` stores only `MediaRelicMeta` (`< 450 B`: `id`, `title`, `kind`, `form`, `ext`, `cid`, `byteLength`, `lastTouchedAt`, optional whitelisted `pointerUri`). Raw files (`<= 64 KB`, UTF-8 text or `MThd` MIDI) stay in IndexedDB / `--archive-dir` and stream over WebRTC on demand (`media_probe` → `media_have` → `media_want` → `media_chunk`). If `0 Seeders` are online, the relic surfaces as **Lost Media** until a holder or Archivist Daemon returns.
- **Fading & Restoration**: Neglect increases `fade01` (`text_ink` vs `midi_tape` profiles), adding visual dust and audio lowpass/wow-flutter warble. Wiping dust (`restore_relic`) resets `lastTouchedAt` back to `0%` fade.
- **Physical Forms**: Relics materialize as non-stackable `book_relic`, `disc_relic`, or `floppy_relic` items (`qty=1`), placeable on the ground as loose `SemanticArtifact`s or slotted into the `bookshelf` (`6` slots), `lectern` (`1` slot, book/floppy), or `gramophone` (`1` vinyl disc).
- **Hardened SMF MIDI & Rolling Lookahead Audio** (`packages/core/src/protocol/midiParser.ts`, `src/audio/midiPlayer.ts`, `gramophoneAudio.ts`):
  - Full support for Format 0 & Format 1 multi-track files, **Running Status**, `Note On vel=0` as `Note Off`, cross-track Set Tempo maps, SMPTE negative division fallback, Meta/SysEx/channel message alignment, channel 10 percussion safety, unclosed-note clamping (`<= 2.5s`), and generous note caps (`12,000` notes) with structured diagnostics.
  - Synchronous `unlockGramophoneAudio()` on user gesture, `~100ms` rolling lookahead scheduler (`windowSec = 0.25s`), `MAX_VOICES = 20` polyphony cap, gentle compressor mastering, and pure-timestamp distance attenuation (`4m` full → `22m` silent).
- **Minecraft-Style Direct `[E]` Gramophone UX** (`src/app/interact.ts`):
  - Empty + holding `disc_relic` → insert & play immediately (zero modal popup)
  - Loaded + holding different `disc_relic` → 1-step swap
  - Loaded + not holding a disc → pop disc back to backpack (or ground if full)
  - Empty + not holding a disc → subtle slot hint toast
  - `Shift + E` or direct 3D click opens the compact `ArtifactStage` card for haul/repair/dust/toggle/dismantle.
