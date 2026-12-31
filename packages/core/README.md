# tabtown-core

Zero-DOM protocol kernel of [TabTown](https://tabtown.org) (no `window`, `document`, or `three`). ES modules, Node.js 22.12 or newer.

```js
import { createSigner, generateSecretKeyHex, rankArtifactsBySalience, TAP_TOOLS } from 'tabtown-core';
```

## Key Modules

- **`agent/`** — CIF-ready three-space `AgentBrain` (`createStandardBrain`), pure `planner.ts`, `affordances.ts` (`MAX_AFFORDANCES = 8` + TAP mapper), hybrid `memory.ts` + `SocialLedger`, `noiseBudget.ts`, `priorityQueue.ts`, and `toolParser.ts`
- **`protocol/tap.ts`** — Canonical `17` `town://` resources and `77` `TAP_TOOLS`
- **`protocol/salience.ts`** — Salience artifact ranking, `packSlots`, `collectHeardSounds`, terrain friction/slope
- **`protocol/collision.ts`** — Dynamic `circle` / `obb` / `multi` colliders & MTV slide resolution
- **`protocol/physics.ts`** — Continuous mass/force/slope hauling, damage, salvage & repair
- **`protocol/midiParser.ts`** & **`protocol/mediaRelic.ts`** — Hardened SMF Format 1 MIDI parser, Lost Media metadata & `<<<UNTRUSTED_WORLD_TEXT ...>>>` wrapper
- **`protocol/vitals.ts`**, **`stations.ts`**, **`farming.ts`**, **`ecology.ts`** — Timestamped survival, crafting, farming & fauna rules
- **`protocol/identityCert.ts`**, **`commitReveal.ts`**, **`pow.ts`**, **`checkpoint.ts`**, **`chronicle.ts`** — Crypto identity, secret ballots, Merkle checkpoints & read-only chronicle
- **`native/`** — World-native `24 KB` CAS memory harness, prompt builder, bounded world actions & compute rental market
- **`net/`** — Shared WebRTC signaling and relay framing

Documentation: [architecture.md](../../docs/architecture.md) · [protocol-mcp.md](../../docs/protocol-mcp.md) · [GitHub](https://github.com/angushushu/tabtown)
