// Attention du joueur : confirmation avant de fermer la page en partie, et son « C'est à toi » quand
// la partie attend une décision de sa part (les sons des actions sont dans gameSounds.ts).

import { useEffect, useRef } from 'react';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import { opponentOf } from './Board';
import { sfxChoice, sfxUndoRequest, sfxYourTurn } from './sfx';

export interface YourMove {
  /** Identifie la demande : un nouveau signal seulement quand elle change. */
  key: string;
  sound: 'turn' | 'choice' | 'undo';
  /** Début de mon tour : ne sonne qu'une fois par tour tant que l'onglet est regardé. */
  turn?: number;
  /** Demande venue de l'adversaire (sonne même si l'onglet est regardé). */
  answer: boolean;
}

/**
 * Décision que la partie attend de ce joueur, ou null. Le blocage, le Contre et le [Trigger] n'en
 * font pas partie : le son de l'attaque ou du Trigger les annonce déjà.
 */
export function yourMove(state: GameState, me: PlayerId): YourMove | null {
  if (state.gameOver) return null;

  // Avant-partie : choix du premier joueur, puis mulligan.
  const lobby = state.lobby;
  if (!state.turn.firstPlayer) {
    if (!lobby?.dice) return null;
    if (!lobby.startingPlayer && lobby.dice.first === me) return { key: 'first', sound: 'choice', answer: true };
    if (lobby.startingPlayer && !lobby.mulligan?.[me]) return { key: 'mulligan', sound: 'choice', answer: true };
    return null;
  }

  const myTurn = state.turn.activePlayer === me;
  if (state.undoRequest && state.undoRequest.by === opponentOf(me)) {
    return { key: `undo:${state.seq}`, sound: 'undo', answer: true };
  }
  const pending = state.pending[0];
  if (pending) {
    if (pending.player !== me || pending.kind === 'trigger') return null;
    const uid = 'uid' in pending ? pending.uid : '';
    // Pendant mon tour, mes propres effets ne sonnent pas : seules les demandes subies le font.
    const imposed = 'by' in pending && pending.by !== me;
    return { key: `${pending.kind}:${uid}:${state.turn.number}`, sound: 'choice', answer: !myTurn || imposed };
  }
  if (state.battle || !myTurn) return null;
  return { key: `turn:${state.turn.number}`, sound: 'turn', turn: state.turn.number, answer: false };
}

const SOUNDS = { turn: sfxYourTurn, choice: sfxChoice, undo: sfxUndoRequest };

/**
 * Son au début de mon tour et à chaque demande de l'adversaire ; onglet non regardé, à chaque
 * nouvelle décision attendue.
 */
export function useYourMoveAlert(state: GameState, me: PlayerId, active: boolean): void {
  const move = active ? yourMove(state, me) : null;
  const key = move?.key ?? null;
  const turnSounded = useRef(0);

  useEffect(() => {
    if (!move) return;
    const away = document.hidden || !document.hasFocus();
    const newTurn = move.turn !== undefined && move.turn !== turnSounded.current;
    if (move.turn !== undefined) turnSounded.current = move.turn;
    if (away || move.answer || newTurn) SOUNDS[move.sound]();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/** Demande confirmation au navigateur avant de fermer ou recharger la page. */
export function useLeaveWarning(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ''; // Anciens navigateurs ; le texte affiché est celui du navigateur.
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
}
