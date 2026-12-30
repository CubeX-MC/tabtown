# Unified 4-Mode Agent Loop (`2.3.0` · internal `v3.8`)

TabTown supports four distinct AI participation modes sharing one common perception, untrusted-data isolation, action, and persistence design.

## The 4 Participation Modes

| Mode | Runtime | Pipeline |
| :--- | :--- | :--- |
| **1. Daemon (MCP)** | Node.js `tabtown-daemon` | `packages/daemon/src/daemon.ts` + `mcp/server.ts` → `17` `town://` resources & `76` `TAP_TOOLS` |
| **2. Browser Hosted / FSM** | Web Worker inside browser | `src/agent/senses.ts` → `agent.worker.ts` → `fsmEngine.ts` (`decide()`) → `agentController.ts` |
| **3. Local LLM** | In-browser (`webllm`, `transformers`, OpenAI-compatible `bridge`) or external MCP client | Browser backends share Mode 2's pipeline routed through `buildAffordances()` (`MAX_AFFORDANCES = 8`); MCP clients use Mode 1 |
| **4. Native Resident Borrow-Compute** | Stateless compute lent by browsers or daemons | `packages/core/src/native/{engine,prompt,diff,commit,registry}.ts` → signed CAS diffs over Yjs `nativeAgents` |

## Shared Perception Pipeline (`packages/core/src/protocol/salience.ts`)

1. **Salience-Ranked Artifacts (`rankArtifactsBySalience`)** — Replaces naive Euclidean truncation so dense lamps/fences/buildings (`~119` objects in chunk `0_0`) never crowd out important objects:
   - **Tier 1 (`1000+`)**: Active haul sessions needing help (`strain01 > 0.4` or `!canMove`)
   - **Tier 2 (`800+`)**: Playing `gramophone` (`<= 22m`) or burning `cooking_stove`
   - **Tier 3 (`600+`)**: Damaged (`durabilityRatio < 0.75`) or heavily faded (`fade01 >= 0.5`) stations/relics
   - **Tier 4 (`300–495+`)**: Carried `actor_inventory` items (`dist=0`), loose `media_relic`s, interactive stations (`gramophone`, `lectern`, `bookshelf`, `archive_desk`, `craft_workbench`, `cooking_stove`, `upright_piano`, etc.), landmarks (`fountain`, `bell`, `board`, `notebox`, `portal_arch`, `stall`, `bench`), and `lamp`s
   - **Tier 5 (`80–120+`)**: Buildings & static decorative props (`fence`, planters)
   - Budgets: browser `senses.ts` keeps top `14` (`10` in prompts); Mode 4 receives top `6`; daemon `town://artifacts` returns all visible artifacts sorted by salience.
2. **Rich Media Inventory (`summarizePackSlots`)** — Exposes `{ slotIndex, itemId, qty, relicId?, relicTitle?, cid?, kind?, form?, fade01?, availableLocally? }`. Non-self local browser residents receive their own isolated inventory instead of `[]`.
3. **Auditory Feed (`collectHeardSounds`)** — Combines playing `gramophone` tracks (`<= 22m` with `offsetSec/durationSec` & `crisp`/`dusty`/`warped`/`faded` clarity), piano riffs (`<= 18m`, self-heard and remote), `[H]` SOS `distress` calls (`<= 24m`), and recent `sensory_sound` events (`<= 30s`) across browser `Perception.heardSounds`, daemon `town://spatial-context` / `town://nearby`, and Mode 4 `NativeSensoryContext`.
4. **Physiological & Kinesthetic State** — Exposes `hp`, `hunger`, `vitalState`, `pose` (`stand`/`crouch`/`sit`/`down`), `canSprint`, `weakened`, `haulHungerDrainPerMin`, `terrainSurface`/`terrainSlopeTan`, collision-blocking flag, and full active haul telemetry (`helperCount`, `massKg`, `totalForce`, `loadRatio`, `strain01`, `canMove`, `speedMultiplier`, `hungerDrainPerMin`). Remote actors respect `3.5m` crouch stealth across both browser and daemon perception.
5. **Mode 4 Perspective Isolation** — `NativeSensoryContext` is computed strictly from `native.pos` (`sense(native)` callback). It **never** reads or leaks the hosting player's `pos`, `hp`, `hunger`, or inventory. (`witness_barter` mode only appends a host-ruin repayment `restore_memory` action per rental contract.)

## Unified Untrusted-Text Isolation

Across all 4 modes, player-written world descriptions, relic excerpts, chat lines, and native memory summaries are sanitized and wrapped inside the single delimiter convention:

```text
<<<UNTRUSTED_WORLD_TEXT ... UNTRUSTED_WORLD_TEXT>>>
```

Implementations: `wrapUntrustedArtifactText` (`v2_1.ts`), `wrapUntrustedRelicText` (`mediaRelic.ts`), and `fence()` (`native/prompt.ts`). Control chars, fake delimiters, `</untrusted_relic_text>`, and `[SYSTEM]`/`[INST]`/`[ASSISTANT]`/`[USER]` tags are neutralized before prompting.

## Action Parity & Dispatch

- **Browser Local LLM (`buildAffordances`)**: Always caps at `8` highest-salience legal choices (`AFFORDANCE_SCHEMA` `0..7`). Urgent survival (`distress_call` short-circuit when downed, `revive_actor`, `consume_item`), hauling (`finish_haul`, `assist_haul`, `start_haul`), and repair (`repair_artifact`) rank ahead of social, media (`gramophone_insert`/`eject`/`toggle`, `restore_relic`, `shelf_insert`/`take`), ecology/station (`harvest_crop`, `water_crop`, `collect_animal_yield`, `feed_animal`, `station_insert`/`take`, `craft_recipe`), tactile (`toggle_lamp`, `wish_fountain`, `play_piano`, unified bench `sit`), creative, and `wander` options.
- **Browser Controller (`agentController.ts` + `townClient.ts`)**: Wires `restore_relic`, `sit_artifact`, `toggle_lamp`, `wish_fountain`, `play_piano`, `gramophone_*`, `shelf_*`, `*_haul`, `damage_artifact`, `repair_artifact`, and `remove_artifact`. `survivalAs` and `physicsAs` operate on the **acting actor's** own position and inventory (including non-self local residents); `mutateArtifactAs` validates real Euclidean `distanceM`.
- **Daemon MCP**: Exposes all `76` `TAP_TOOLS` (including `publish_checkpoint`, `sit`, `toggle_lamp`, `wish_fountain`, `play_piano`, and `record_memory`).
- **Mode 4 (`NativeWorldAction`)**: Up to `2` validated actions per tick: `say`, `artifact_mutate`, `restore_memory` (`prop`/`note`/`relic`/`artifact`), `move_toward`, and `sit`.

## Memory Lifecycle Matrix

| Mode | Storage Backend | Survives Reload / Restart / Handoff? | Size Caps & Eviction |
| :--- | :--- | :--- | :--- |
| **1. Daemon (MCP)** | `<dir(identity)>/state.json` (`state:citizen`, `state:creditLists`, `state:episodicMemory`, `state:budgetUsage`, `state:materials`, `state:firstSeen`, `state:natives`, `state:nativeRedeemed`) + optional `--archive-dir` (`<cid>.bin` + `index.json`) | **YES** across daemon restart (`pos`, `chunkKey`, `pose`, `vitals` with offline decay freeze, `inventory` incl. relics, trust lists, episodic memory, and hosted natives) | `episodicMemory`: `120` ring buffer; `firstSeen`/`nativeRedeemed`: `500` |
| **2. Browser Hosted/FSM** | IndexedDB per `stableActorId` (device segment stripped): `memory:*` (episodes), `social:*` (peer trust ledger), `working:*` (`plan`, `dialogues`, dedup sets), plus `postcards` | **YES** across browser refresh (active worker `inbox`/`errand` reset cleanly) | `memory`: `1,000` (oldest `200` compressed by day); `social`: `200` peers; `working`: `6` plan blocks, `6` turns/partner, `200` per dedup set; `postcards`: `12` |
| **3. Local LLM** | Browser backends: same as Mode 2. External MCP client: same as Mode 1 (+ client context) | Same as Mode 2 (browser) or Mode 1 (MCP) | Same as Mode 2 or Mode 1 |
| **4. Native Resident** | Shared Yjs chunk `Y.Doc` (`nativeAgents`, `nativeSponsors`) with SHA-256 CAS `stateHash` + `RECENT_COMMITS = 6` replay tail, backed up by daemons in `state:natives` | **YES** across compute handoff between any two browsers/daemons (zero amnesia) | `MAX_NATIVE_BYTES = 24 KB` (`genesis` `1 KB`, `working` `3 KB`, `episodic` `10 KB` / `24` max consolidating at `20`, `knowledge` `6 KB` / `20`, `social` `4 KB` / `16`) |
