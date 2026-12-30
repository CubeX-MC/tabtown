/**
 * clig.dev-aligned terminal styling helpers.
 * Automatically disables ANSI color when `NO_COLOR` is set, `--no-color` is passed,
 * or the output stream is not a TTY (unless `FORCE_COLOR` is explicitly truthy).
 */

export interface Colorizer {
  readonly enabled: boolean;
  dim: (s: string) => string;
  bold: (s: string) => string;
  green: (s: string) => string;
  yellow: (s: string) => string;
  red: (s: string) => string;
  cyan: (s: string) => string;
  role: (index: number, label: string) => string;
}

const ROLE_CODES = [36, 33, 35, 32, 34, 96, 93, 95] as const;

export const shouldUseColor = (
  opts: { noColor?: boolean; stream?: { isTTY?: boolean } } = {},
  env: Record<string, string | undefined> = process.env,
): boolean => {
  if (opts.noColor) return false;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '' && env.FORCE_COLOR !== '0') return true;
  return Boolean(opts.stream?.isTTY);
};

export const createColorizer = (enabled: boolean): Colorizer => {
  const wrap = (code: number) => (s: string) => (enabled ? `\u001b[${code}m${s}\u001b[0m` : s);
  return {
    enabled,
    dim: wrap(2),
    bold: wrap(1),
    green: wrap(32),
    yellow: wrap(33),
    red: wrap(31),
    cyan: wrap(36),
    role: (index: number, label: string) => {
      const code = ROLE_CODES[Math.abs(index) % ROLE_CODES.length]!;
      return enabled ? `\u001b[${code}m[${label}]\u001b[0m` : `[${label}]`;
    },
  };
};

export const formatPrefixLog = (color: Colorizer, index: number, name: string, message: string): string =>
  `${color.role(index, name)} ${message}`;
