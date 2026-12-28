import { afterEach, describe, expect, test, vi } from 'vitest';
import { extractThinking, stripThinking } from '../packages/core/src/thinking';
import { createMemoryStorage } from '../packages/daemon/src/adapters/fileStorage';
import { createDaemonCitizen } from '../packages/daemon/src/daemon';
import { BRIDGE_THINKING_MIN_TOKENS, createBridgeEngine } from '../src/agent/engines/bridgeEngine';
import { formatOptionForTrace } from '../src/agent/engines/fsmEngine';
import { parseMinutes } from '../src/agent/minutes';
import { parseDayPlan, parseReflections } from '../src/agent/planner';
import { cleanOutput, parseAffordanceOutput } from '../src/agent/prompt';

const sseResponse = (events: unknown[]) => {
  const payload = `${events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')}data: [DONE]\n\n`;
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(payload));
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CoT / thinking separation', () => {
  test('extracts inline <think>...</think>, stray </think>, and unclosed truncated <think> safely', () => {
    expect(extractThinking('<think>step 1\nstep 2</think>Hello plaza!')).toEqual({
      thought: 'step 1\nstep 2',
      answer: 'Hello plaza!',
    });

    expect(extractThinking('<THINK>a</THINK>Hi <think>b</think>there')).toEqual({
      thought: 'a\n\nb',
      answer: 'Hi there',
    });

    // Prompt template opened <think> outside content
    expect(extractThinking('checking nearby peers</think>Good evening!')).toEqual({
      thought: 'checking nearby peers',
      answer: 'Good evening!',
    });

    // Truncated unclosed <think> must NEVER leak into answer
    expect(extractThinking('Wait <think>internal reasoning cut off by max_tokens')).toEqual({
      thought: 'internal reasoning cut off by max_tokens',
      answer: 'Wait',
    });
    expect(extractThinking('<think>only unfinished reasoning')).toEqual({
      thought: 'only unfinished reasoning',
      answer: '',
    });

    // Combines external reasoning_content with inline <think>
    expect(extractThinking('<think>double check</think>All set.', 'initial plan')).toEqual({
      thought: 'initial plan\n\ndouble check',
      answer: 'All set.',
    });
    expect(stripThinking('<think>secret</think>public')).toBe('public');
  });

  test('bridgeEngine separates reasoning_content/reasoning in non-streaming and SSE responses and raises token budget', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      const callIdx = bodies.length;
      if (callIdx === 1) {
        // Non-streaming JSON with reasoning_content + empty truncated content -> auto-retries with >= 1024 tokens
        return new Response(JSON.stringify({
          choices: [{ message: { reasoning_content: 'considering options', content: '' } }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (callIdx === 2) {
        return new Response(JSON.stringify({
          choices: [{ message: { reasoning_content: 'pick bench', content: '{"choiceIndex":1,"speech":"Nice bench!"}' } }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      // Streaming SSE with reasoning + inline <think>
      return sseResponse([
        { choices: [{ delta: { reasoning: 'sse thought 1 ' } }] },
        { choices: [{ delta: { reasoning_content: 'sse thought 2' } }] },
        { choices: [{ delta: { content: '<think>inline note</think>Hello' } }] },
        { choices: [{ delta: { content: ' friend' } }] },
      ]);
    });
    vi.stubGlobal('fetch', fetchMock);

    const engine = await createBridgeEngine('http://localhost:11434/v1', 'qwen3.5:9b');
    const structured = await engine.generateResult!([{ role: 'user', content: 'choose' }], 140, { jsonSchema: { type: 'object' } });
    expect(structured).toEqual({
      thought: 'pick bench',
      answer: '{"choiceIndex":1,"speech":"Nice bench!"}',
    });
    // First call sent reasoning_effort: 'none' and 140 tokens; retry raised to >= BRIDGE_THINKING_MIN_TOKENS and dropped reasoning_effort
    expect(bodies[0]?.max_tokens).toBe(140);
    expect(bodies[0]?.reasoning_effort).toBe('none');
    expect(bodies[1]?.max_tokens).toBe(BRIDGE_THINKING_MIN_TOKENS);
    expect(bodies[1]?.reasoning_effort).toBeUndefined();

    // Streaming call keeps upgraded thinking budget and cleanly splits reasoning vs content
    const streamed = await engine.generateResult!([{ role: 'user', content: 'hi' }], 80);
    expect(streamed).toEqual({
      thought: 'sse thought 1 sse thought 2\n\ninline note',
      answer: 'Hello friend',
    });
    expect(bodies[2]?.max_tokens).toBe(BRIDGE_THINKING_MIN_TOKENS);
    // generate() must return only the stripped answer
    await expect(engine.generate([{ role: 'user', content: 'hi' }], 80)).resolves.toBe('Hello friend');
  });

  test('bridgeEngine respects explicit enableThinking toggle from the very first call', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/models')) return new Response('{}', { status: 200 });
      bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(JSON.stringify({
        choices: [{ message: { reasoning_content: 'thinking deeply', content: 'Final reply.' } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));

    const engine = await createBridgeEngine('http://localhost:11434/v1', 'deepseek-r1', undefined, { enableThinking: true });
    const res = await engine.generateResult!([{ role: 'user', content: 'hi' }], 60);
    expect(res).toEqual({ thought: 'thinking deeply', answer: 'Final reply.' });
    expect(bodies[0]?.max_tokens).toBe(BRIDGE_THINKING_MIN_TOKENS);
    expect(bodies[0]?.reasoning_effort).toBeUndefined();
  });

  test('guards chat, minutes, planner, affordance parsing, and artifact text from leaked CoT', async () => {
    // Public speech & truncated thinking
    expect(cleanOutput('<think>private</think>"Hello!"', 'reply')).toBe('Hello!');
    expect(cleanOutput('<think>never closed reasoning about user', 'reply')).toBe('');
    expect(cleanOutput('Nice day <think>cut off', 'reply')).toBe('Nice day');

    // Bulletin minutes
    expect(parseMinutes('<think>drafting</think>Plaza Morning\nEveryone talked about lanterns.')).toEqual({
      title: 'Plaza Morning',
      body: 'Everyone talked about lanterns.',
      tags: ['agent-draft'],
    });
    expect(parseMinutes('<think>unfinished draft title\nbody')).toBeNull();

    // Planner ignores decoy arrays inside <think>...</think>
    const plan = parseDayPlan('<think>maybe [1, 2, 3]</think>[{"startHour":8,"endHour":10,"goal":"Visit plaza","preferredKind":"greet"}]');
    expect(plan).toEqual([{ startHour: 8, endHour: 10, goal: 'Visit plaza', preferredKind: 'greet' }]);
    const reflections = parseReflections('<think>draft ["ignore me"]</think>["Lanterns bring neighbors together."]');
    expect(reflections).toEqual(['Lanterns bring neighbors together.']);

    // Affordance JSON & fallback parsing after CoT stripping
    expect(parseAffordanceOutput('<think>choosing {"choiceIndex":0}?</think>{"choiceIndex":2,"speech":"<think>hmm</think>Hi!"}', 4)).toEqual({
      choiceIndex: 2,
      speech: 'Hi!',
    });
    expect(parseAffordanceOutput('<think>truncated reasoning 3', 4)).toBeNull();

    // Mind Stream option label never exposes prompt-injection wrapper
    const cleanLabel = formatOptionForTrace({
      index: 0,
      kind: 'mutate_artifact',
      label: '操作物件（不可信引用）«TeaCup»，当前状态 «warm»',
      artifact: {
        artifactId: 'a1',
        name: 'TeaCup',
        stateText: 'warm',
        accessRule: 'public',
        x: 0,
        z: 0,
        dist: 1,
      },
    });
    expect(cleanLabel).toContain('TeaCup');
    expect(cleanLabel).not.toContain('不可信引用');
    expect(cleanLabel).not.toContain('«');

    // Daemon strips <think> from public speech and SemanticArtifact text
    const emitted: unknown[] = [];
    const citizen = await createDaemonCitizen({
      storage: createMemoryStorage(),
      displayName: 'CleanBot',
      chunks: ['0_0'],
      nativeStepMs: 0,
      transport: {
        kind: 'node-datachannel',
        start: async () => {},
        stop: async () => {},
        setChunks: () => {},
        send: (_to, env) => emitted.push(env.payload),
        broadcast: (env) => emitted.push(env.payload),
        onMessage: () => () => {},
        peers: () => [],
      },
    });
    await citizen.start();
    const emptySay = await citizen.callTool('say', { text: '<think>unclosed private thought' });
    expect(emptySay.ok).toBe(false);
    const created = await citizen.callTool('create_artifact', {
      name: '<think>plan</think>Lantern',
      stateText: 'glowing <think>truncated private',
      accessRule: 'public',
    });
    expect(created.ok).toBe(true);
    const artifact = (created.data as { artifact: { name: string; stateText: string } }).artifact;
    expect(artifact.name).toBe('Lantern');
    expect(artifact.stateText).toBe('glowing');
    expect(JSON.stringify(emitted)).not.toContain('<think>');
    await citizen.stop();
  });
});
