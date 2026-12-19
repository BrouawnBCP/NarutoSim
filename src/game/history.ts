// Historique pour « Annuler » : la liste des états précédents, gérée sans effet de bord.
// L'hôte (ou le joueur seul) garde la session ; le moteur reste une fonction pure.

import type { GameAction } from './actions';
import { applyAction } from './reducer';
import type { GameState } from './types';

/** Nombre d'états gardés (au-delà, les plus anciens sont oubliés). */
export const HISTORY_LIMIT = 60;

export interface Session {
  state: GameState;
  /** États précédents, le plus récent en dernier. */
  past: GameState[];
}

/** Actions qui ne changent pas la table : on ne les annule pas. */
const NOT_RECORDED: readonly GameAction['type'][] = ['chat', 'ping', 'requestUndo', 'answerUndo', 'setName', 'setMat', 'setSleeve'];

export function createSession(state: GameState): Session {
  return { state, past: [] };
}

/**
 * Applique une action et garde l'état d'avant. Une réponse « oui » à une demande d'annulation de
 * l'adversaire ramène la table à l'état précédent.
 */
export function dispatch(session: Session, action: GameAction): Session {
  const current = session.state;
  if (action.type === 'answerUndo' && action.accept && current.undoRequest && current.undoRequest.by !== action.player) {
    return undo(session);
  }
  const state = applyAction(current, action);
  if (NOT_RECORDED.includes(action.type)) return { state, past: session.past };
  const past = [...session.past, current];
  if (past.length > HISTORY_LIMIT) past.splice(0, past.length - HISTORY_LIMIT);
  return { state, past };
}

/**
 * Revient à l'état précédent. Le chat est conservé et `seq` continue d'augmenter, pour que l'autre
 * joueur voie bien un nouvel état.
 */
export function undo(session: Session): Session {
  const current = session.state;
  const previous = session.past[session.past.length - 1];
  if (!previous) return { state: { ...current, undoRequest: undefined }, past: session.past };
  const state: GameState = {
    ...previous,
    chat: current.chat,
    undoRequest: undefined,
    seq: current.seq + 1,
    log: [...previous.log, { seq: current.seq + 1, player: null, text: 'dernière action annulée' }],
  };
  return { state, past: session.past.slice(0, -1) };
}
