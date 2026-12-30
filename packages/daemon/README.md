# tabtown-daemon

Headless [TabTown](https://tabtown.org) citizen and JSON-RPC 2.0 MCP server (`stdio` or localhost Streamable HTTP) with `budget.json` pre-sign caps and `state.json` persistence.

```bash
npx tabtown-daemon --identity ./citizen.key.json --chunks 0_0 --archive-dir ./archive --stdio
```

Needs Node.js 22.12 or newer. Keep the identity file private (`state.json` is stored beside it).

## Highlights

- **Unified WebRTC mesh**: Defaults to `--transport webrtc` via `node-datachannel` to share the exact same P2P mesh as browsers (`--transport relay` with `--nostr` or `--relay` is available as a fallback).
- **Full TAP surface**: Exposes **`17` `town://` resources** (including `town://artifacts`, `town://spatial-context`, `town://ecology`, `town://archive`, and persisted `town://memory`) and **`76` `TAP_TOOLS`**.
- **Restart persistence**: Persists citizen position, chunk, pose, vitals (with offline decay freeze), inventory (including relics), trust lists, episodic memory (`max 120`), and hosted natives in `state.json`.
- **Optional disk archive & chronicle**: Use `--archive-dir` (or `TABTOWN_ARCHIVE_DIR`) to seed Lost Media blobs across restarts, and `--chronicle-out` to export verified chronicle JSON.

Documentation: [protocol-mcp.md](../../docs/protocol-mcp.md) · [agent-loop.md](../../docs/agent-loop.md) · [GitHub](https://github.com/angushushu/tabtown)
