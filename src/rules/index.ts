// Règles du NARUTO CARD GAME pour le mode assisté (docs/REGLES.md).
//
// Aujourd'hui : structure du tour (Refresh, Draw), apparition normale, Support Area, [Recovery],
// limites de zones, mulligan. Le combat, la chaîne de Soutiens et les effets de cartes viendront
// ensuite, en s'appuyant sur les mêmes réglages (`RULES`).
//
// Ce module ne modifie jamais l'état : il lit et répond. Le reducer (game/reducer.ts) l'appelle.

import type { GameAction } from '../game/actions';
import { cardDef, isCharacter, isEx } from '../game/catalog';
import type { GameState, PlayerId } from '../game/types';
import { resolveRules, type RulesConfig } from './config';

export { RULES, RULES_RELIABILITY, resolveRules, type Reliability, type RulesConfig } from './config';

export type RulesMode = 'sandbox' | 'assisted';

export const opponentOf = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

/** Réglages en vigueur à cette table. */
export function rulesOf(state: GameState): RulesConfig {
  return resolveRules(state.settings?.rules);
}

/**
 * Nombre de tours commencés par ce joueur (1 pendant son premier tour). 0 avant la partie.
 * Le premier joueur joue les tours impairs, le second les tours pairs.
 */
export function playerTurnIndex(state: GameState, player: PlayerId): number {
  const first = state.turn.firstPlayer;
  const n = state.turn.number;
  if (!first || n <= 0) return 0;
  return player === first ? Math.ceil(n / 2) : Math.floor(n / 2);
}

/** Premier tour de ce joueur (pas d'attaque ; pioche réduite). */
export function isFirstTurnOf(state: GameState, player: PlayerId): boolean {
  return state.turn.activePlayer === player && playerTurnIndex(state, player) === 1;
}

/** Cartes à piocher pendant la phase Draw du tour en cours de `player`. */
export function drawCountFor(state: GameState, player: PlayerId): number {
  const rules = rulesOf(state);
  if (playerTurnIndex(state, player) !== 1) return rules.drawPerTurn;
  return player === state.turn.firstPlayer ? rules.firstTurnDraw.first : rules.firstTurnDraw.second;
}

/** Ce joueur a-t-il le droit de faire un mulligan (une fois, avant le début) ? */
export function mayMulligan(state: GameState, player: PlayerId): boolean {
  const { mulligan } = rulesOf(state);
  if (mulligan === 'none') return false;
  if (mulligan === 'both') return true;
  const starting = state.lobby?.startingPlayer;
  return !!starting && starting !== player;
}

/** Chakra disponibles (face visible). */
export function availableChakra(state: GameState, player: PlayerId): number {
  return state.players[player].zones.chakra.filter((uid) => state.cards[uid]?.faceUp).length;
}

/** Apparitions normales déjà faites par ce joueur pendant le tour en cours. */
export function normalSummonsThisTurn(state: GameState, player: PlayerId): number {
  const used = state.players[player].normalSummons;
  return used && used.turn === state.turn.number ? used.count : 0;
}

/** Salle à deux dont la partie n'a pas commencé (dés, choix du premier joueur ou mulligan en cours). */
export function notStarted(state: GameState): boolean {
  return !!state.lobby?.dice && !state.turn.firstPlayer;
}

const GAME_ACTIONS: readonly GameAction['type'][] = [
  'draw', 'mill', 'moveCard', 'setRested', 'flip', 'flipChakra', 'changeLife', 'setLife', 'setDamage',
  'setPowerModifier', 'readyAll', 'normalSummon', 'setSupport', 'recovery', 'endTurn',
];

/**
 * Mode assisté : raison du refus de l'action, ou null si elle est permise. Le bac à sable ne
 * demande rien à ce module (tout est permis).
 */
export function checkAction(state: GameState, action: GameAction): string | null {
  if (!GAME_ACTIONS.includes(action.type)) return null;
  if (notStarted(state)) return "la partie n'a pas encore commencé";
  const rules = rulesOf(state);
  const ownTurn = (p: PlayerId) => state.turn.activePlayer === p;

  switch (action.type) {
    case 'normalSummon': {
      const { player, uid } = action;
      if (!ownTurn(player)) return "ce n'est pas ton tour";
      if (state.turn.phase !== 'main') return 'apparition seulement pendant ta phase principale';
      const zones = state.players[player].zones;
      if (!zones.hand.includes(uid)) return "la carte n'est pas dans ta main";
      const def = cardDef(state.cards[uid]?.cardId ?? '');
      if (!isCharacter(def)) return "seul un Personnage peut apparaître";
      if (isEx(def)) return 'un Personnage EX ne peut pas apparaître normalement';
      const summonCard = state.cards[zones.summon[0] ?? ''];
      if (!summonCard) return "pas de carte Apparition";
      if (summonCard.rested || normalSummonsThisTurn(state, player) >= rules.normalSummonsPerTurn) {
        return 'apparition normale déjà faite ce tour';
      }
      if (zones.characters.length >= rules.characterLimit) return `${rules.characterLimit} Personnages au plus`;
      return null;
    }
    case 'setSupport': {
      const { player, uid } = action;
      if (!ownTurn(player)) return "ce n'est pas ton tour";
      if (state.turn.phase !== 'main') return 'pose seulement pendant ta phase principale';
      const zones = state.players[player].zones;
      if (!zones.hand.includes(uid)) return "la carte n'est pas dans ta main";
      if (zones.support.length >= rules.supportLimit) return `${rules.supportLimit} Soutiens au plus`;
      return null;
    }
    case 'recovery': {
      const { player } = action;
      if (!ownTurn(player)) return "ce n'est pas ton tour";
      if (playerTurnIndex(state, player) < rules.recoveryFromTurn) return '[Recovery] à partir de ton deuxième tour';
      const leader = state.cards[state.players[player].zones.leader[0] ?? ''];
      if (!leader) return 'pas de Leader';
      if (leader.rested) return 'le Leader est déjà incliné';
      return null;
    }
    case 'endTurn':
      return ownTurn(action.player) ? null : "ce n'est pas ton tour";
    case 'moveCard': {
      const { to, uid } = action;
      const zone = state.players[to.player].zones[to.zone];
      if (zone.includes(uid)) return null; // Simple déplacement dans la zone.
      if (to.zone === 'characters' && zone.length >= rules.characterLimit) return `${rules.characterLimit} Personnages au plus`;
      if (to.zone === 'support' && zone.length >= rules.supportLimit) return `${rules.supportLimit} Soutiens au plus`;
      return null;
    }
    default:
      return null;
  }
}
