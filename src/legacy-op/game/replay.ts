// Replays : état de départ + liste des actions appliquées par l'hôte. Le moteur est pur et tout le
// hasard passe par des `seed` inscrits dans les actions : rejouer les actions redonne la partie.

import type { GameAction } from './actions';
import { applyAction } from './reducer';
import {
  PLAYER_IDS,
  type Battle,
  type CardInstance,
  type GameOver,
  type GameState,
  type LogEntry,
  type PlayerId,
  type TurnState,
  type ZoneId,
} from './types';

/**
 * Une étape : une action appliquée (`a`), ou une annulation acceptée qui ramène la table à l'état
 * numéro `back` (index dans la liste des états, 0 = état de départ).
 */
export type ReplayFrame = { a: GameAction } | { back: number } | { p: ReplayPatch };

/**
 * Retouche directe de la table, pour les parties importées d'un autre simulateur (game/optcgsim.ts) :
 * seul le lecteur de replay l'applique, jamais une partie en cours.
 */
export interface ReplayPatch {
  cards?: Record<string, CardInstance>;
  zones?: Partial<Record<PlayerId, Partial<Record<ZoneId, string[]>>>>;
  turn?: TurnState;
  /** null = le combat est terminé. */
  battle?: Battle | null;
  lastBattle?: GameState['lastBattle'];
  gameOver?: GameOver;
  log?: LogEntry[];
}

export function applyPatch(state: GameState, patch: ReplayPatch): GameState {
  const players = { ...state.players };
  for (const p of PLAYER_IDS) {
    const zones = patch.zones?.[p];
    if (zones) players[p] = { ...players[p], zones: { ...players[p].zones, ...zones } };
  }
  const next: GameState = {
    ...state,
    seq: state.seq + 1,
    players,
    cards: patch.cards ? { ...state.cards, ...patch.cards } : state.cards,
    turn: patch.turn ?? state.turn,
    battle: patch.battle === undefined ? state.battle : (patch.battle ?? undefined),
    lastBattle: patch.lastBattle ?? state.lastBattle,
    gameOver: patch.gameOver ?? state.gameOver,
    log: patch.log ? [...state.log, ...patch.log].slice(-200) : state.log,
  };
  return next;
}

export interface ReplayData {
  v: 1;
  start: GameState;
  frames: ReplayFrame[];
}

/** Actions non enregistrées (sans effet sur la partie). */
export const UNRECORDED: ReadonlySet<GameAction['type']> = new Set(['chat', 'ping']);

/** Tous les états de la partie : `states[0]` = départ, `states[i + 1]` = après l'étape i. */
export function replayStates(data: ReplayData): GameState[] {
  const states: GameState[] = [data.start];
  for (const frame of data.frames) {
    const current = states[states.length - 1];
    let next: GameState;
    if ('back' in frame) {
      next = states[frame.back] ?? current;
    } else if ('p' in frame) {
      next = applyPatch(current, frame.p);
    } else {
      try {
        next = applyAction(current, frame.a);
      } catch {
        // Moteur modifié depuis la partie : on saute l'action plutôt que de tout perdre.
        next = current;
      }
    }
    states.push(next);
  }
  return states;
}

/** Résumé affiché dans la liste des replays. */
export interface ReplaySummary {
  p1_name: string;
  p2_name: string;
  p1_leader: string;
  p2_leader: string;
  winner: PlayerId | null;
  turns: number;
}

export function summarize(state: GameState): ReplaySummary {
  const leader = (p: PlayerId) => {
    const uid = state.players[p].zones.leader[0];
    return (uid && state.cards[uid]?.cardId) || state.lobby?.decks[p]?.leader || '';
  };
  return {
    p1_name: state.players.p1.name.slice(0, 60),
    p2_name: state.players.p2.name.slice(0, 60),
    p1_leader: leader('p1'),
    p2_leader: leader('p2'),
    winner: state.gameOver?.winner ?? null,
    turns: state.turn.number,
  };
}
