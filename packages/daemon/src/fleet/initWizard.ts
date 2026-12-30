import { writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import * as p from '@clack/prompts';
import { DEFAULT_ROOM_ID, normalizeRoomId } from 'tabtown-core';
import { probeLlmModels } from './llmQueue.js';
import {
  CITIZEN_PRESETS,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_STATE_DIR,
  ensureGitignore,
  renderManifestJson,
  renderManifestYaml,
  slugifyCitizenId,
  type CitizenManifest,
  type FleetManifest,
} from './manifest.js';

export interface InitOptions {
  cwd?: string;
  file?: string;
  yes?: boolean;
  llmBaseUrl?: string;
  model?: string;
  room?: string;
}

export interface InitResult {
  manifestPath: string;
  manifest: FleetManifest;
  gitignorePath: string;
  gitignoreUpdated: boolean;
  cancelled?: boolean;
}

const buildDefaultManifest = (opts: { baseUrl: string; model: string; room: string; citizens: CitizenManifest[] }): FleetManifest => ({
  version: 1,
  room: opts.room,
  transport: 'webrtc',
  chunks: ['0_0'],
  stateDir: DEFAULT_STATE_DIR,
  llm: {
    provider: opts.baseUrl.includes('11434') ? 'ollama' : 'openai-compatible',
    baseUrl: opts.baseUrl,
    model: opts.model,
    maxConcurrent: 1,
    timeoutSec: 90,
  },
  citizens: opts.citizens,
});

const presetToCitizen = (preset: (typeof CITIZEN_PRESETS)[number]): CitizenManifest => ({
  id: preset.id,
  name: preset.name,
  persona: preset.persona,
  chunks: ['0_0'],
  intervalSec: preset.intervalSec,
  lighthouse: false,
  autonomy: true,
});

export const runInit = async (opts: InitOptions = {}): Promise<InitResult> => {
  const cwd = opts.cwd ?? process.cwd();
  const targetFile = opts.file ?? 'tabtown.yaml';
  const manifestPath = resolve(cwd, targetFile);
  const baseUrl = (opts.llmBaseUrl ?? DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, '');
  const room = normalizeRoomId(opts.room ?? DEFAULT_ROOM_ID);

  const probe = await probeLlmModels(baseUrl, { timeoutMs: 2_500 });
  const detectedModel = opts.model ?? probe.models[0] ?? 'qwen3.5:4b';

  if (opts.yes || !process.stdin.isTTY) {
    const manifest = buildDefaultManifest({
      baseUrl,
      model: detectedModel,
      room,
      citizens: [presetToCitizen(CITIZEN_PRESETS[0]!)],
    });
    const content = extname(manifestPath).toLowerCase() === '.json'
      ? renderManifestJson(manifest)
      : renderManifestYaml(manifest);
    await writeFile(manifestPath, content, 'utf8');
    const gi = await ensureGitignore(cwd, manifest.stateDir);
    return { manifestPath, manifest, gitignorePath: gi.path, gitignoreUpdated: gi.updated };
  }

  p.intro('TabTown Fleet Setup');
  if (probe.reachable && probe.models.length > 0) {
    p.note(`Detected ${probe.models.length} model(s) at ${baseUrl}:\n${probe.models.slice(0, 8).join(', ')}`, 'Local LLM');
  } else {
    p.note(`No local LLM detected at ${baseUrl}. You can start Ollama later with: ollama serve`, 'Local LLM');
  }

  const chosenBaseUrl = await p.text({
    message: 'OpenAI-compatible LLM base URL',
    initialValue: baseUrl,
    validate: (v) => {
      try {
        const u = new URL(v ?? '');
        return u.protocol === 'http:' || u.protocol === 'https:' ? undefined : 'Use http:// or https://';
      } catch {
        return 'Enter a valid URL';
      }
    },
  });
  if (p.isCancel(chosenBaseUrl)) {
    p.cancel('Setup cancelled.');
    return { manifestPath, manifest: buildDefaultManifest({ baseUrl, model: detectedModel, room, citizens: [] }), gitignorePath: resolve(cwd, '.gitignore'), gitignoreUpdated: false, cancelled: true };
  }

  let selectedModel = detectedModel;
  if (opts.model) {
    selectedModel = opts.model;
  } else if (probe.models.length > 0 && chosenBaseUrl === baseUrl) {
    const pick = await p.select({
      message: 'Choose a model for your citizens',
      options: [
        ...probe.models.map((m) => ({ value: m, label: m })),
        { value: '__custom__', label: 'Enter a different model name...' },
      ],
    });
    if (p.isCancel(pick)) {
      p.cancel('Setup cancelled.');
      return { manifestPath, manifest: buildDefaultManifest({ baseUrl, model: detectedModel, room, citizens: [] }), gitignorePath: resolve(cwd, '.gitignore'), gitignoreUpdated: false, cancelled: true };
    }
    if (pick === '__custom__') {
      const custom = await p.text({ message: 'Model name', placeholder: 'qwen3.5:4b', initialValue: 'qwen3.5:4b' });
      if (p.isCancel(custom)) {
        p.cancel('Setup cancelled.');
        return { manifestPath, manifest: buildDefaultManifest({ baseUrl, model: detectedModel, room, citizens: [] }), gitignorePath: resolve(cwd, '.gitignore'), gitignoreUpdated: false, cancelled: true };
      }
      selectedModel = String(custom).trim();
    } else {
      selectedModel = String(pick);
    }
  } else {
    const entered = await p.text({ message: 'Model name', placeholder: 'qwen3.5:4b', initialValue: detectedModel });
    if (p.isCancel(entered)) {
      p.cancel('Setup cancelled.');
      return { manifestPath, manifest: buildDefaultManifest({ baseUrl, model: detectedModel, room, citizens: [] }), gitignorePath: resolve(cwd, '.gitignore'), gitignoreUpdated: false, cancelled: true };
    }
    selectedModel = String(entered).trim();
  }

  const chosenPresets = await p.multiselect({
    message: 'Select starter citizens (Space to toggle, Enter to confirm)',
    options: CITIZEN_PRESETS.map((pr) => ({ value: pr.id, label: `${pr.name} (${pr.id})`, hint: pr.persona.slice(0, 26) })),
    initialValues: [CITIZEN_PRESETS[0]!.id],
    required: false,
  });
  if (p.isCancel(chosenPresets)) {
    p.cancel('Setup cancelled.');
    return { manifestPath, manifest: buildDefaultManifest({ baseUrl, model: detectedModel, room, citizens: [] }), gitignorePath: resolve(cwd, '.gitignore'), gitignoreUpdated: false, cancelled: true };
  }

  const citizens: CitizenManifest[] = (chosenPresets as string[])
    .map((id) => CITIZEN_PRESETS.find((pr) => pr.id === id))
    .filter((pr): pr is (typeof CITIZEN_PRESETS)[number] => Boolean(pr))
    .map(presetToCitizen);

  const addCustom = await p.confirm({ message: 'Add a custom citizen?', initialValue: citizens.length === 0 });
  if (p.isCancel(addCustom)) {
    p.cancel('Setup cancelled.');
    return { manifestPath, manifest: buildDefaultManifest({ baseUrl, model: detectedModel, room, citizens: [] }), gitignorePath: resolve(cwd, '.gitignore'), gitignoreUpdated: false, cancelled: true };
  }
  if (addCustom) {
    const name = await p.text({ message: 'Citizen display name', placeholder: '阿麦' });
    if (p.isCancel(name)) {
      p.cancel('Setup cancelled.');
      return { manifestPath, manifest: buildDefaultManifest({ baseUrl, model: detectedModel, room, citizens: [] }), gitignorePath: resolve(cwd, '.gitignore'), gitignoreUpdated: false, cancelled: true };
    }
    const persona = await p.text({ message: 'Persona / short role description', placeholder: '爱种浆果的面包师' });
    if (p.isCancel(persona)) {
      p.cancel('Setup cancelled.');
      return { manifestPath, manifest: buildDefaultManifest({ baseUrl, model: detectedModel, room, citizens: [] }), gitignorePath: resolve(cwd, '.gitignore'), gitignoreUpdated: false, cancelled: true };
    }
    const cleanName = String(name).trim() || 'Citizen';
    let id = slugifyCitizenId(cleanName);
    let suffix = 2;
    while (citizens.some((c) => c.id === id)) id = `${slugifyCitizenId(cleanName)}-${suffix++}`;
    citizens.push({
      id,
      name: cleanName.slice(0, 20),
      persona: String(persona).trim().slice(0, 400),
      chunks: ['0_0'],
      intervalSec: 18,
      lighthouse: false,
      autonomy: true,
    });
  }

  if (citizens.length === 0) citizens.push(presetToCitizen(CITIZEN_PRESETS[0]!));

  const manifest = buildDefaultManifest({ baseUrl: String(chosenBaseUrl).trim(), model: selectedModel, room, citizens });
  const content = extname(manifestPath).toLowerCase() === '.json'
    ? renderManifestJson(manifest)
    : renderManifestYaml(manifest);
  await writeFile(manifestPath, content, 'utf8');
  const gi = await ensureGitignore(cwd, manifest.stateDir);
  p.outro(`Wrote ${targetFile} (${citizens.length} citizen(s)). Next: npx tabtown up`);
  return { manifestPath, manifest, gitignorePath: gi.path, gitignoreUpdated: gi.updated };
};
