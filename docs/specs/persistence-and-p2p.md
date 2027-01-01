# Specification: Persistence, Cold/Hot Storage & P2P Transport

Canonical code sources:
- Core transport & net types: [`packages/core/src/net/`](../../packages/core/src/net/), [`packages/core/src/protocol/mediaRelic.ts`](../../packages/core/src/protocol/mediaRelic.ts), [`packages/core/src/protocol/farming.ts`](../../packages/core/src/protocol/farming.ts), [`packages/core/src/protocol/ecology.ts`](../../packages/core/src/protocol/ecology.ts), [`packages/core/src/protocol/stations.ts`](../../packages/core/src/protocol/stations.ts)
- Receiver validation: [`packages/core/src/protocol/validator.ts`](../../packages/core/src/protocol/validator.ts) (`src/net/validator.ts` is a thin browser re-export shim)
- Yjs world & cold store: [`src/state/yjsWorld.ts`](../../src/state/yjsWorld.ts), [`src/state/coldStore.ts`](../../src/state/coldStore.ts)
- Human player persistence: [`src/state/playerPersistence.ts`](../../src/state/playerPersistence.ts)
- Browser media blobs & Local Vault: [`src/state/mediaBlobStore.ts`](../../src/state/mediaBlobStore.ts), [`src/ui/ArchiveMintModal.tsx`](../../src/ui/ArchiveMintModal.tsx)
- Daemon persistence & archive: [`packages/daemon/src/daemon.ts`](../../packages/daemon/src/daemon.ts), [`packages/daemon/src/adapters/fileStorage.ts`](../../packages/daemon/src/adapters/fileStorage.ts), [`packages/daemon/src/archiveStore.ts`](../../packages/daemon/src/archiveStore.ts), [`packages/daemon/src/cli.ts`](../../packages/daemon/src/cli.ts)

---

## 1. Three-Channel Transport Boundary

Both browsers and `tabtown-daemon` default to a single unified WebRTC P2P mesh (`--transport webrtc`, using `node-datachannel` in Node). Public Nostr relays, WebTorrent trackers, and MQTT brokers serve solely as multiplexed signaling discovery sources; `--transport relay` remains a daemon fallback. Signaling topics are namespaced `town-v2-*`, and the signed `hello` handshake carries `protocolVersion` (`PROTOCOL_VERSION = 2`); version-mismatched peers receive a refresh prompt and never join the mesh.

| Channel | Reliability | Cadence | Permitted Payloads |
| --- | --- | --- | --- |
| **A — Transform** | Unreliable | `~15 Hz` (suppressed when idle) | `pos`, `rotY`, `anim`, `pose`, `heldItemId`, `hp`, `hunger`, `vitalState`, `poise` (never persisted) |
| **B — Signed Events** | Reliable, Ed25519-signed | Event-driven | `chat`, `distress_call`, `sensory_sound`, `haul_pose` (`120 ms` ephemeral), `media_probe`/`have`/`want`/`chunk`, `ballot_*`, `checkpoint_publish`, `claim_*`, `trust_list`, `native_*` |
| **C — Yjs CRDT** | State-vector anti-entropy | On mutation only | Signed envelopes in per-chunk `Y.Doc` maps (`notes`, `knowledge`, `log`, `portals`, `witness`, `activations`, `voxels`, `voxelTags`, `disputes`, `artifacts`, `artifactStates`, `groundItems`, `containers`, `incidents`, `crops`, `animals`, `relics`, `landmarks`, `nativeAgents`, `nativeSponsors`). The legacy `props` map is no longer read or written; see §5 for the clean-break details. |

**Receiver-side verification (`packages/core/src/protocol/validator.ts`)**: Receivers independently reject invalid records by checking Ed25519 signature (via `verifyCrossSignedEnvelope`), clock bounds (`isFromFuture`), per-type rate limits (`RATE_RULES`), replay `seq` window, reach distance, speed cap (`createMovementValidator`), downed-actor movement freeze (one falling displacement is allowed, then the reference freezes), and payload schema. Speed-class transport violations are diagnostic only and never consume the disconnect violation budget; other violation counts decay over time.

## 2. Cold/Hot Separation & Timestamp-Driven State

- **Zero raw bytes in Yjs**: `relics` stores only `MediaRelicMeta` (`<= MAX_RELIC_META_JSON_BYTES = 450 B`). `yjsWorld.putRelic()` enforces `isMediaRelicMeta()`.
- **Blob validation (`mediaRelic.ts`)**:
  - Hard size cap: `MAX_RELIC_BYTES = 65_536` (`64 KB`).
  - Content-addressed ID: SHA-256 hex digest computed via WebCrypto (`computeCid`), re-verified on every `put()` in both `mediaBlobStore.ts` and `archiveStore.ts`.
  - Format checks: `.mid`/`.midi` must pass `MThd` header check (`isMidiHeader`); text formats must be valid UTF-8 plain text; optional `pointerUri` must match `ALLOWED_POINTER_SCHEMES` (`https://`, `magnet:?xt=urn:btih:`, `ipfs://`, `nostr:`).
- **On-demand slice streaming**: Missing blobs exchange over WebRTC in `MEDIA_CHUNK_SLICE_BYTES = 16 KB` slices (`media_probe` → `media_have` → `media_want` → `media_chunk`). Zero online seeders surfaces as **Lost Media** until a holder returns.
- **Shared landmarks**: `landmarks` stores base records, per-author naming claims and destruction tombstones; natural wonders also derive deterministic virtual seeds from chunk layout, so names/aliases and tombstones survive reloads. When a landmark is linked to a live `SemanticArtifact`, `composeLandmarks` uses the latest composed `artifact.pos` as the single source of truth for its coordinates. Owner/creator canonical names resolve by LWW `(named_at DESC, peerId ASC, id ASC)` while non-owner names stay in `aliases[named_by]`; destroyed landmarks reject later renames ([`packages/core/src/protocol/landmarks.ts`](../../packages/core/src/protocol/landmarks.ts)).
- **Zero high-frequency Yjs writes**: Crop growth (`farming.ts`), animal breeding/yield cooldowns (`ecology.ts`), smelter burn progress (`stations.ts`), Gramophone playback offset (`evaluateGramophoneState`), and relic fade (`fading.ts`) MUST derive purely from stored timestamps (`settledAt`, `lastTouchedAt`, etc.).

## 3. Browser Human-Player Persistence (`playerPersistence.ts`)

Introduced in `v3.9.6` so returning players never lose items, media relics, vitals, or location across reloads:
- **Dual storage**: Writes both IndexedDB (`kvSet` via `src/crypto/idb.ts`) and a synchronous `localStorage` mirror (survives abrupt tab close / reload races). On load, `loadPlayerState()` picks the valid snapshot with the newer `savedAt`.
- **Keying & schema**: Key format `tabtown-player-v2:<normalizedRoom>:<stableActorId>` with `schemaVersion: 1` (`PLAYER_STATE_VERSION`). Debounced saves run at `PLAYER_SAVE_DEBOUNCE_MS = 150`, with explicit `flushNow()` on visibility/unload hooks and `dispose()` on shutdown. Legacy `tabtown-player-v1:*`, old room KV rows and `town-v1-*` IndexedDB databases are removed silently at boot (`legacyCleanup.ts`) and never migrated.
- **Hydration order**: `src/app/townClient.ts` calls `hydratePlayerState(stored.playerState ?? null, ...)` **before** any starter-pack/spawn initialization.
- **Non-stackable relic protection**: `sanitizeItemSlot()` explicitly allowlists compact `MediaRelicMeta` fields (stripping unexpected bytes) and enforces `qty: 1` on non-stackable / `slot.relic` items.
- **Offline vitals freeze**: `hydratePlayerState()` resets `lastVitalSyncAt = now` so offline elapsed time never starves or kills a returning player. Downed state persists cleanly with `downedReason`.
- **Post-seed anti-trap**: Restored positions set `needsPostSeedAntiTrap = true` so players are pushed cleanly outward if new world geometry overlaps their saved coordinates.

## 4. Browser Media Store & `Local Vault` (`mediaBlobStore.ts`, `ArchiveMintModal.tsx`)

- Stored in dedicated IndexedDB database **`tabtown-media-blobs`** (version 2: stores `blobs`, `meta` and `blocked`). Opening while an old tab holds the v1 connection surfaces a "close old tabs" prompt immediately via `onblocked`, with a 3 s timeout rejection as fallback; legacy connections close themselves on `versionchange`.
- Enforces `MAX_UNPINNED_BLOB_BYTES = 20 MB` LRU eviction on unpinned blobs; **pinned** blobs are exempt from eviction.
- Local sovereignty: `block(cid)` deletes local bytes and records the CID in `blocked` so the node refuses to store or seed it.
- **`Local Vault` tab (`ArchiveMintModal.tsx`)**: Lists locally pinned and cached blobs (`listMeta()`), showing CID prefix, size, format, and pin status, with one-click **Re-mint to Backpack** recovery (`handleRemint`) even if an original world relic copy was lost or hidden.

## 5. Room-Scoped Chunk IndexedDB (`yjsWorld.ts`, `coldStore.ts`)

Chunk persistence IS room-scoped as of `v3.10`:
- **Default / public main room** (`DEFAULT_ROOM_ID = 'town'`; `normalizeRoomId()` maps `undefined`, `''`, `'default'`, `'main'`, and `'town'` identically): **`town-v2-chunk-<chunk>`** (`DB_PREFIX`).
- **Custom `?room=<id>` rooms**: sanitized (`[a-zA-Z0-9_-]`, max 48 chars) and namespaced to **`town-v2-room-<safeId>-chunk-<chunk>`** (`ROOM_DB_PREFIX`).
- **Clean break**: v1 browser IndexedDB databases are never opened for reads, and `cleanupLegacyV1Storage()` deletes legacy v1 databases/local keys silently so pre-P5 `props` records cannot leak into the artifact track. Room-scoped KV keys use **`v2:<normalizedRoomId>:<base>`** (`roomStorageKey`) with no legacy bare-key fallback; output-claim redemption keys use `tabtown-v2-output-redeemed:<roomId>`.
- Both live docs (`createYjsWorld`) and cold-store access (`readCold`, `writeCold`, `listStoredChunks`) take `roomId` and route through `chunkDbName(chunk, roomId)`.
- `wipeLocalWorld(roomId?)` clears only the targeted room when `roomId` is passed, or all `DB_PREFIX` / `ROOM_DB_PREFIX` chunk DBs plus legacy `town-v1-*` databases when omitted.

## 6. Daemon Persistence (`daemon.ts`, `archiveStore.ts`)

- **State file**: `createFileStorage(dirname(resolve(identityFile)))` persists JSON keys in **`state.json`** beside `--identity` (`state:citizen`, `state:creditLists`, `state:episodicMemory`, `state:budgetUsage`, `state:materials`, `state:firstSeen`, `state:nativeRedeemed`, `state:outputRedeemed`).
- **Clean flush**: `flushCitizenState()` runs debounced (`250 ms`), immediately after `record_memory`, after critical tool results, and unconditionally inside `stop()` before shutdown exits.
- **Disk archive (`--archive-dir` / `TABTOWN_ARCHIVE_DIR`)**: When set, `createDaemonArchiveStore()` persists `<archiveDir>/<cid>.bin` plus `index.json`, re-verifying SHA-256 on every `put()` and enforcing `MAX_RELIC_BYTES`. When unset, it runs cleanly in memory.
- **Chunk snapshots (`chunkStore`)**: raw per-chunk Yjs snapshots live under **`<dataDir>/chunks-v2/<roomId>/<chunkKey>.ydoc`** (atomic tmp-write + rename, debounced). Pre-P5 `chunks/` snapshots are intentionally ignored.
- Native residents and sponsors live in the room's chunk documents. Successful `create_native` and `sponsor_native` replies wait for both the citizen save and the chunk flush. The two stores do not form a single disk transaction. A failed checkpoint can return `native_persistence_failed` with `applied: true`.
- An explicit chunk flush makes one pass over pending snapshots. A failed write rejects the flush and retains the bytes for the next debounced pass unless a newer edit supersedes them. Reads during a retry prefer the pending snapshot. Shutdown attempts a final flush and reports errors.

### Offline recovery of legacy native residents

The P5 startup path ignores legacy `state:natives` data. To inspect a pre-P5 backup, use the explicit room ID and a **new** output directory whose parent exists. Run from the repository root after installing dependencies.

```sh
npm run build:packages
node scripts/export-legacy-natives.mjs --state ./backup/state.json --room example-town --out ./native-recovery
```

The exporter reads the backup without modifying it and rebuilds only the native and sponsor maps from verified registry entries under `native-recovery/chunks-v2/<room>/<chunk>.ydoc`. It refuses an existing output directory. Compare `residents`, `sponsors` and `sourceSponsors` against the backup and test the result in a separate data directory. A smaller sponsor count can indicate skipped records. The exporter does not merge with a live room or recover unrelated world maps.
