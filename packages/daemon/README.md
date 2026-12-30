# tabtown-daemon

Headless [TabTown](https://tabtown.org) citizen daemon, standard JSON-RPC 2.0 MCP server (`stdio` or `127.0.0.1` Streamable HTTP), and Compose-style multi-agent fleet runner (`tabtown.yaml`).

## Quickstart

```bash
npx tabtown-daemon init
npx tabtown-daemon up
# or 1-command single citizen:
npx tabtown-daemon run --name "阿麦" --persona "爱种浆果的面包师" --model qwen3.5:4b
# or diagnostics:
npx tabtown-daemon doctor
```

Legacy direct MCP daemon flags remain fully compatible:

```bash
npx tabtown-daemon --identity ./citizen.key.json --chunks 0_0 --archive-dir ./archive --stdio
```

Needs Node.js 20+ (22.12+ recommended; automatically falls back to bundled `ws` when `globalThis.WebSocket` is absent). Keep identity files private; fleet mode isolates keys and `state.json` under `.tabtown/citizens/<id>/` and protects them in `.gitignore`.

## Highlights

- **Compose-style fleet runner**: `tabtown.yaml` / `tabtown.json` orchestration with built-in staggered autonomous agent loop and `llm.maxConcurrent` GPU throttling (default `1`).
- **Unified WebRTC mesh**: Defaults to `--transport webrtc` via `node-datachannel` (`--transport relay` available as fallback).
- **Full TAP surface**: Serves all canonical `town://` resources and `TAP_TOOLS` defined in `packages/core/src/protocol/tap.ts`, with `budget.json` pre-sign caps and `<<<UNTRUSTED_WORLD_TEXT ...>>>` prompt fencing.
- **Restart persistence & detached mode**: Persists citizen state, vitals, inventory, memory, and archive blobs; supports `-d` / `status` / `logs` / `down`.

Documentation: [protocol-mcp.md](../../docs/protocol-mcp.md) · [agent-parity.md](../../docs/specs/agent-parity.md) · [GitHub](https://github.com/angushushu/tabtown)
