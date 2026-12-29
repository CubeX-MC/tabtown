export const hexToCssSafe = (hex: number): string =>
  `#${(hex & 0xffffff).toString(16).padStart(6, '0')}`;

export { discLabelColor } from '../../packages/core/src/protocol/mediaRelic';
