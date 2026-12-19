// Fil de calcul du niveau Difficile : reçoit la base de cartes une fois, puis une partie à la fois et
// répond par l'action à jouer.

import { setCardDatabase, type CardData } from '../cards/cardData';
import type { GameState } from '../legacy-op/game/types';
import { hardAction } from './hard';

export type ThinkRequest = { cards: CardData[] } | { id: number; state: GameState };

self.onmessage = ({ data }: MessageEvent<ThinkRequest>) => {
  if ('cards' in data) setCardDatabase(data.cards);
  // L'IA est toujours p2.
  else self.postMessage({ id: data.id, action: hardAction(data.state, 'p2') });
};
