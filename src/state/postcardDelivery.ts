import type { EpisodicPostcard } from '../types/protocol';

export interface PostcardDelivery {
  postcard: EpisodicPostcard;
  friends: string[];
  lines: string[];
}
