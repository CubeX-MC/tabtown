# Playbook: Add Crops, Fauna, Items, Recipes, or Survival Mechanics

Read [docs/specs/persistence-and-p2p.md](../../docs/specs/persistence-and-p2p.md) and [docs/specs/3d-craft-and-audio.md](../../docs/specs/3d-craft-and-audio.md) before editing.

## 1. Pure Timestamp & Zero-Tick-Spam Rules

- [ ] **Crops** ([`packages/core/src/protocol/farming.ts`](../../packages/core/src/protocol/farming.ts)): Derive stage (`0..3`), `progress01`, and `isRipe` purely from planted/watered timestamps (`evaluateCropStage`). Never run a `setInterval` that writes growth ticks into Yjs.
- [ ] **Fauna** ([`packages/core/src/protocol/ecology.ts`](../../packages/core/src/protocol/ecology.ts)):
  - Derive growth (`isAnimalAdult`), love mode, and yield readiness (`yieldReady`) from timestamps.
  - Respect per-chunk carrying capacity (`MAX_ANIMALS_PER_CHUNK`) enforced in `yjsWorld.putAnimal()`.
  - Keep interpolated animal positions local inside `liveAnimalPoses` (`src/world/ecologyRuntime.ts`) — never write movement ticks to Yjs.
  - Keep wandering obstacle-aware via `resolveCollisions()` in [`src/world/layout.ts`](../../src/world/layout.ts) (tangent slide steering around all live `SemanticArtifact` colliders).
- [ ] **Workstations / Recipes** ([`packages/core/src/protocol/stations.ts`](../../packages/core/src/protocol/stations.ts)): Settle fuel/input/output strictly from `settledAt` timestamps when inspected or touched.
- [ ] **Vitals** ([`packages/core/src/protocol/vitals.ts`](../../packages/core/src/protocol/vitals.ts)): Respect `hp`/`hunger` sprint gate (`>= 30`), no auto-respawn when `downed`, `24m` `[H]` SOS distress call, and offline vitals freeze on player reload (`playerPersistence.ts`).

## 2. Item & Inventory Discipline (`items.ts`)

- [ ] Register new items in `ITEM_SPECS` inside [`packages/core/src/protocol/items.ts`](../../packages/core/src/protocol/items.ts) and visual metadata in [`src/world/itemCatalog.ts`](../../src/world/itemCatalog.ts).
- [ ] **Non-stackable items**: Any unique item carrying metadata (e.g., `relic` pointers, bound keys) MUST set `nonStackable: true` and enforce `qty: 1`.
- [ ] **Zero raw bytes in slots**: Never embed raw binary payloads in `ItemSlot` — store only compact metadata (e.g., `MediaRelicMeta`). Verify [`src/state/playerPersistence.ts`](../../src/state/playerPersistence.ts) (`sanitizeItemSlot`) preserves any new metadata field cleanly.
- [ ] Check compatibility with first-person held viewmodel rendering in [`src/world/FirstPersonHand.tsx`](../../src/world/FirstPersonHand.tsx) and hotbar rendering in [`src/ui/InventoryHotbar.tsx`](../../src/ui/InventoryHotbar.tsx).

## 3. Procedural Low-Poly 3D Models

- [ ] **Crops** ([`src/world/cropModels.ts`](../../src/world/cropModels.ts) + [`src/world/FarmingLayer.tsx`](../../src/world/FarmingLayer.tsx)):
  - Build distinct low-poly stages `0` (seed) → `1` (sprout) → `2` (growing) → `3` (ripe) with **monotonic** height/volume growth.
  - Use matte painted clay (`roughness: 0.85, metalness: 0.05`) and expose `.dispose()` in `CropBedLibrary`.
- [ ] **Animals** ([`src/world/animalModels.ts`](../../src/world/animalModels.ts) + [`src/world/AnimalsLayer.tsx`](../../src/world/AnimalsLayer.tsx)):
  - Orient front/head/beak strictly toward local **`+Z`** at `rot = 0`.
  - Provide articulated `body`, `head`, `legs[]`, `tail` (plus optional ears), explicit `AnimalPartAnchors`, juvenile scaling (`babyHeadScale`, `babyBodyScale`, `babyLegScale`, `babyTailScale`), and `readyPos`.
  - Target ~100–350 triangles per species, share `MeshStandardMaterial`, and call `.dispose()` on unmount.

## 4. Interaction, Audio, i18n & AI/MCP Parity

- [ ] Wire direct interactions in [`src/app/interact.ts`](../../src/app/interact.ts), [`src/world/controls/mouseControls.ts`](../../src/world/controls/mouseControls.ts), [`src/world/crosshairTarget.ts`](../../src/world/crosshairTarget.ts), and [`src/ui/PlayOverlay.tsx`](../../src/ui/PlayOverlay.tsx).
- [ ] Add optional subtle procedural Web Audio feedback in [`src/audio/foley.ts`](../../src/audio/foley.ts) (gesture-safe, zero external audio files).
- [ ] Wrap every new UI string in pure ZH `t(...)` with EN mappings in [`src/i18n/en.ts`](../../src/i18n/en.ts).
- [ ] Sync perception & tools across `senses.ts`, `fsmEngine.ts` (`buildAffordances()`), `agentController.ts`, `tap.ts` (see [add-mcp-tool.md](add-mcp-tool.md)), and `daemon.ts`.

## 5. Verification

- [ ] Add unit tests (e.g., following `tests/ecology-farming.test.ts`, `tests/survival-stations.test.ts`, and `tests/v39-haul-rotation-models.test.ts`).
- [ ] Run [.agents/playbooks/pr-verification-gate.md](pr-verification-gate.md) and relevant E2E (`e2e/v33-survival-workshop.mjs`, `e2e/v34-ecology-breeding.mjs`, `e2e/v396-player-persistence.mjs`).
