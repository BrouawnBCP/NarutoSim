// Règles du NARUTO CARD GAME pour le mode assisté (docs/REGLES.md).
//
// Structure du tour (Refresh, Draw), apparition normale et EX, Support Area, [Recovery], limites de
// zones, mulligan, combat (attaquant, cible, [Rush]), moments des Soutiens et fenêtres de réponse,
// [Activate: Main] / [Once Per Turn], choix demandés par les effets. Les effets eux-mêmes sont dans
// game/effects.ts (analyse du texte des cartes).
//
// Ce module ne modifie jamais l'état : il lit et répond. Le reducer (game/reducer.ts) l'appelle.

import type { GameAction } from '../game/actions';
import { cardDef, isCharacter, isEx, type SupportTiming } from '../game/catalog';
import { cardRules, checkChoice, checkTargets, hasRush, requirementsMet } from '../game/effects';
import { chakraLocked } from '../game/ops';
import { findCardLocation, opponentOf } from '../game/queries';
import type { GameState, PlayerId } from '../game/types';
import { resolveRules, type RulesConfig } from './config';

export { RULES, RULES_RELIABILITY, resolveRules, type Reliability, type RulesConfig } from './config';

export type RulesMode = 'sandbox' | 'assisted';

export { opponentOf };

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
  'declareAttack', 'activateSupport', 'passResponse', 'activateAbility', 'chooseCards', 'summonEx',
];

/** Rien en cours : ni attaque, ni chaîne, ni fenêtre, ni choix en attente. */
export function isOpenState(state: GameState): boolean {
  return !state.battle && !state.chain.length && !state.window && !state.pending?.length;
}

/** Moments de Soutien permis maintenant à ce joueur (vide = aucune fenêtre). */
export function supportTimingsNow(state: GameState, player: PlayerId): SupportTiming[] {
  const w = state.window;
  if (w) {
    if (w.player !== player) return [];
    return w.kind === 'attack' ? ['opponentAttack', 'quick'] : ['supportActivated', 'quick'];
  }
  if (state.turn.activePlayer === player && state.turn.phase === 'main' && isOpenState(state)) return ['yourMain', 'quick'];
  return [];
}

/** Ce Personnage ou ce Leader peut-il attaquer maintenant ? Raison du refus, ou null. */
export function attackRefusal(state: GameState, player: PlayerId, attacker: string): string | null {
  const rules = rulesOf(state);
  if (state.turn.activePlayer !== player) return "ce n'est pas ton tour";
  if (state.turn.phase !== 'main') return 'attaque seulement pendant ta phase principale';
  if (!isOpenState(state)) return 'une attaque, une chaîne ou un choix est en cours';
  if (!rules.firstTurnAttack && playerTurnIndex(state, player) === 1) return "pas d'attaque pendant ton premier tour";
  const at = findCardLocation(state, attacker);
  if (!at || at.player !== player || (at.zone !== 'leader' && at.zone !== 'characters')) return 'seuls ton Leader et tes Personnages attaquent';
  const card = state.cards[attacker];
  if (card.rested) return 'carte déjà inclinée';
  if (card.cannotAttackTurn === state.turn.number) return 'cette carte ne peut pas attaquer ce tour';
  if (at.zone === 'characters' && card.playedTurn === state.turn.number && !hasRush(state, attacker)) {
    return "un Personnage n'attaque pas le tour de son arrivée (sauf [Rush])";
  }
  return null;
}

/** Ce Soutien peut-il être activé maintenant par ce joueur (moment, provenance, coût) ? Cibles non vérifiées. */
export function supportRefusal(state: GameState, player: PlayerId, uid: string): string | null {
  if (notStarted(state)) return "la partie n'a pas encore commencé";
  const rules = rulesOf(state);
  const ownTurn = state.turn.activePlayer === player;
  const card = state.cards[uid];
  const def = cardDef(card?.cardId ?? '');
  if (!card || card.owner !== player) return "ce n'est pas ta carte";
  if (!def?.support) return "cette carte n'a pas de [SUPPORT]";
  const at = findCardLocation(state, uid);
  if (!at) return 'carte introuvable';
  if (at.zone === 'characters' && !rules.supportFromFieldCharacter) return "un Personnage en jeu n'active pas son Soutien";
  if (at.zone === 'support' && card.faceUp) return 'ce Soutien est déjà activé';
  if (at.zone !== 'hand' && at.zone !== 'support' && at.zone !== 'characters') return 'Soutien depuis la main ou la Support Area';
  if (state.pending?.length) return 'un choix est en attente';
  const timing = def.support.timing;
  const allowed = supportTimingsNow(state, player);
  if (!allowed.length) return 'pas de fenêtre de réponse pour toi maintenant';
  if (!allowed.includes(timing)) return `moment du Soutien (${timing}) non permis maintenant`;
  if (at.zone === 'hand') {
    if (rules.supportFromHand.ownTurnOnly && !ownTurn) return 'depuis la main, seulement pendant ton tour';
    if (!rules.supportFromHand.timings.includes(timing)) return `depuis la main : ${rules.supportFromHand.timings.join(' / ')} seulement`;
  }
  if (availableChakra(state, player) < (def.supportCost ?? 0)) return `${def.supportCost} Chakra nécessaires`;
  return null;
}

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
      if (isEx(def) || cardRules(def!.id).cannotNormalSummon) return 'un Personnage EX ne peut pas apparaître normalement';
      const summonCard = state.cards[zones.summon[0] ?? ''];
      if (!summonCard) return "pas de carte Apparition";
      if (summonCard.rested || normalSummonsThisTurn(state, player) >= rules.normalSummonsPerTurn) {
        return 'apparition normale déjà faite ce tour';
      }
      if (zones.characters.length >= rules.characterLimit) return `${rules.characterLimit} Personnages au plus`;
      if (!isOpenState(state)) return 'une attaque, une chaîne ou un choix est en cours';
      return null;
    }
    case 'setSupport': {
      const { player, uid } = action;
      if (!ownTurn(player)) return "ce n'est pas ton tour";
      if (state.turn.phase !== 'main') return 'pose seulement pendant ta phase principale';
      const zones = state.players[player].zones;
      if (!zones.hand.includes(uid)) return "la carte n'est pas dans ta main";
      if (zones.support.length >= rules.supportLimit) return `${rules.supportLimit} Soutiens au plus`;
      if (!isOpenState(state)) return 'une attaque, une chaîne ou un choix est en cours';
      return null;
    }
    case 'recovery': {
      const { player } = action;
      if (rules.recoveryOwnTurnOnly && !ownTurn(player)) return "[Recovery] pendant ton tour";
      if (playerTurnIndex(state, player) < rules.recoveryFromTurn) return '[Recovery] à partir de ton deuxième tour';
      const leader = state.cards[state.players[player].zones.leader[0] ?? ''];
      if (!leader) return 'pas de Leader';
      if (leader.rested) return 'le Leader est déjà incliné';
      if (chakraLocked(state, player)) return 'tes Chakra ne peuvent pas être retournés face visible (Koto Amatsukami)';
      return null;
    }
    case 'endTurn':
      if (!ownTurn(action.player)) return "ce n'est pas ton tour";
      if (!isOpenState(state)) return 'termine d\'abord l\'attaque, la chaîne ou le choix en cours';
      return null;
    case 'flipChakra':
      // Les Chakra ne se retournent jamais seuls ni à la main : seulement par [Recovery] ou un effet de carte [O].
      return action.faceUp ? 'les Chakra ne se retournent face visible que par [Recovery] ou un effet de carte' : null;
    case 'flip': {
      const card = state.cards[action.uid];
      const at = findCardLocation(state, action.uid);
      if (card && at?.zone === 'chakra' && !card.faceUp) return 'les Chakra ne se retournent face visible que par [Recovery] ou un effet de carte';
      return null;
    }
    case 'declareAttack': {
      const { player, attacker, target } = action;
      const refusal = attackRefusal(state, player, attacker);
      if (refusal) return refusal;
      const tg = findCardLocation(state, target);
      if (!tg || tg.player === player || (tg.zone !== 'leader' && tg.zone !== 'characters')) return 'vise le Leader ou un Personnage adverse';
      if (tg.zone === 'characters' && rules.attackRestedOnly && !state.cards[target].rested) return 'un Personnage adverse doit être incliné pour être attaqué';
      return null;
    }
    case 'activateSupport': {
      const refusal = supportRefusal(state, action.player, action.uid);
      if (refusal) return refusal;
      return checkTargets(state, cardRules(state.cards[action.uid].cardId).support?.choose, action.targets);
    }
    case 'passResponse':
      return state.window?.player === action.player ? null : "tu n'as pas de réponse à donner";
    case 'activateAbility': {
      const { player, uid } = action;
      if (!ownTurn(player)) return "ce n'est pas ton tour";
      if (state.turn.phase !== 'main' || !isOpenState(state)) return '[Activate: Main] seulement pendant ta phase principale, rien en cours';
      const at = findCardLocation(state, uid);
      if (!at || at.player !== player || (at.zone !== 'leader' && at.zone !== 'characters')) return 'carte pas en jeu de ton côté';
      const card = state.cards[uid];
      if (card.negated) return 'les effets de cette carte sont annulés';
      const ability = cardRules(card.cardId).abilities.find((a) => a.trigger === 'activateMain');
      if (!ability) return "pas de capacité [Activate: Main]";
      if (ability.once && card.usedOnce?.activateMain === state.turn.number) return '[Once Per Turn] déjà utilisé ce tour';
      if (availableChakra(state, player) < ability.cost) return `${ability.cost} Chakra nécessaires`;
      return checkTargets(state, ability.choose, action.targets);
    }
    case 'chooseCards':
      return checkChoice(state, action.player, action.uids);
    case 'summonEx': {
      const { player, uid, sacrifices } = action;
      if (!ownTurn(player)) return "ce n'est pas ton tour";
      if (state.turn.phase !== 'main' || !isOpenState(state)) return 'apparition seulement pendant ta phase principale, rien en cours';
      if (!state.players[player].zones.hand.includes(uid)) return "la carte n'est pas dans ta main";
      const def = cardDef(state.cards[uid].cardId);
      if (!isEx(def)) return "seul un Personnage EX s'invoque ainsi";
      const reqs = cardRules(def!.id).requirements;
      if (!reqs) return '[Summon Requirements] non reconnues : fais-le à la main';
      if (!requirementsMet(state, player, reqs, sacrifices)) return `[Summon Requirements] non remplies : ${def!.summonRequirements}`;
      if (state.players[player].zones.characters.length - sacrifices.length >= rules.characterLimit) return `${rules.characterLimit} Personnages au plus`;
      if (rules.exUsesSummonCard) {
        const summon = state.cards[state.players[player].zones.summon[0] ?? ''];
        if (!summon || summon.rested) return 'apparition normale déjà faite ce tour';
      }
      return null;
    }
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
