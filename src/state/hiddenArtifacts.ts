const KEY = 'tabtown-hidden-artifacts';
let memory: string[] = [];

const read = (): string[] => {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw == null) return [...memory];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [...memory];
  } catch {
    return [...memory];
  }
};

const write = (ids: readonly string[]) => {
  memory = [...new Set(ids)];
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(memory));
  } catch {
    /* private mode */
  }
};

export const hiddenArtifactIds = (): string[] => read();

export const isArtifactHidden = (artifactId: string): boolean => read().includes(artifactId);

export const hideArtifactLocally = (artifactId: string): string[] => {
  const next = [...new Set([...read(), artifactId])];
  write(next);
  return next;
};

export const unhideAllArtifacts = (): string[] => {
  write([]);
  return [];
};

export const filterHiddenArtifacts = <T extends { artifactId: string }>(
  artifacts: readonly T[],
  hidden: readonly string[] = read(),
): T[] => artifacts.filter((artifact) => !hidden.includes(artifact.artifactId));
