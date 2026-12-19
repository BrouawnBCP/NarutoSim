// Demande son coup au niveau Difficile, dans un fil à part. Si ce fil ne peut pas répondre
// (navigateur trop ancien, erreur), le niveau Moyen joue à sa place : la partie ne reste pas bloquée.

import { getCardsWhere } from '../cards/cardData';
import type { GameAction } from '../legacy-op/game/actions';
import type { GameState } from '../legacy-op/game/types';
import type { ThinkRequest } from './hard.worker';
import { chooseAction } from './player';

/** Au-delà, le fil de calcul est considéré comme perdu (ms). */
const GIVE_UP_MS = 20000;

let worker: Worker | null = null;
let requests = 0;

function start(): Worker {
  const next = new Worker(new URL('./hard.worker.ts', import.meta.url), { type: 'module' });
  next.postMessage({ cards: getCardsWhere(() => true) } satisfies ThinkRequest);
  return next;
}

function stop(): void {
  worker?.terminate();
  worker = null;
}

/** Appelle `done` avec le coup de l'IA (p2) ; retourne de quoi abandonner la demande. */
export function thinkHard(state: GameState, done: (action: GameAction) => void): () => void {
  const id = ++requests;
  let waiting = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const answer = (action: GameAction | null) => {
    if (!waiting) return;
    waiting = false;
    clearTimeout(timer);
    if (action) done(action);
  };
  const fallBack = (reason: unknown) => {
    console.warn('IA Difficile indisponible, le niveau Moyen joue ce coup.', reason);
    stop();
    answer(chooseAction(state, 'p2', 'medium'));
  };
  try {
    worker ??= start();
    worker.onmessage = ({ data }: MessageEvent<{ id: number; action: GameAction | null }>) => {
      if (data.id === id) answer(data.action ?? chooseAction(state, 'p2', 'medium'));
    };
    worker.onerror = fallBack;
    worker.postMessage({ id, state: { ...state, chat: undefined } } satisfies ThinkRequest);
    timer = setTimeout(() => fallBack('aucune réponse'), GIVE_UP_MS);
  } catch (error) {
    timer = setTimeout(() => fallBack(error), 0);
  }
  return () => {
    if (!waiting) return;
    waiting = false;
    clearTimeout(timer);
    // Un calcul devenu inutile retarderait le suivant : on repart d'un fil neuf.
    stop();
  };
}
