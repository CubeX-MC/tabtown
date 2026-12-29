# tabtown-daemon

Headless [TabTown](https://tabtown.org) citizen and MCP server (stdio or local Streamable HTTP) with `budget.json` limits.

```bash
npx tabtown-daemon --identity ./citizen.key.json --chunks 0_0 --stdio
```

Needs Node.js 22.12 or newer. The identity file holds your private key; keep it safe.
By default `tabtown-daemon` runs with `--transport webrtc` and joins the same WebRTC P2P mesh as browser visitors via `tabtown-core` and `node-datachannel`. Use `--transport relay` with `--nostr` or `--relay` if native WebRTC is unavailable.
Flags and MCP tools: https://github.com/angushushu/tabtown
