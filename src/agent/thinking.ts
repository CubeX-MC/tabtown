/**
 * Canonical browser-side entrypoint for Chain-of-Thought extraction.
 * Re-exports the shared zero-DOM implementation from `packages/core/src/thinking.ts`.
 */
export { extractThinking, stripThinking, type ThinkingResult } from '../../packages/core/src/thinking';
