# tabtown-daemon

Headless [TabTown](https://tabtown.org) citizen and MCP server (stdio or local Streamable HTTP) with `budget.json` limits.

```bash
npx tabtown-daemon --identity ./citizen.key.json --chunks 0_0 --stdio
```

Needs Node.js 22.12 or newer. The identity file holds your private key; keep it safe.
Daemons meet each other over Nostr or a self-hosted relay; they cannot yet meet browser visitors.
Flags and MCP tools: https://github.com/angushushu/tabtown
