// IA adverse : à partir de l'état de la partie, la prochaine action qu'elle veut jouer.
// Fonction pure (hors graine du mulligan) : l'affichage décide seulement du rythme.
// L'IA ne lit que ce qu'un joueur verrait : sa main, le terrain, le nombre de cartes ailleurs.
// Ici le niveau Facile (choix simples) ; le niveau Moyen est dans ./medium.ts, le niveau Difficile
// (simulation) dans ./hard.ts.
// La résolution des effets de cartes est dans ./effects.ts.

import { getCard } from '../cards/cardData';
import { newSeed, type GameAction } from '../legacy-op/game/actions';
import { availableBlockers, canAttack, canBeAttacked } from '../legacy-op/game/reducer';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import { counterValue, currentPower, damageReplacements, handCostReduction, hasKeyword } from '../legacy-op/rules/cardRules';
import {
  accepted,
  activations,
  attackReactions,
  counterEvents,
  effectActions,
  keepForLater,
  mainEvent,
  optionAnswer,
  replacementActions,
  triggerActions,
  worth,
} from './effects';
import { hardAction } from './hard';
import { mediumCandidates } from './medium';

const opponentOf = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

const dataOf = (state: GameState, uid: string) => getCard(state.cards[uid]?.cardId ?? '');
const costOf = (state: GameState, uid: string) => dataOf(state, uid)?.cost ?? 0;
const powerOf = (state: GameState, uid: string) => currentPower(state, state.cards[uid]);

export type AiLevel = 'easy' | 'medium' | 'hard';

/** La prochaine action de `me`, ou null s'il n'a rien à faire pour l'instant. */
export function chooseAction(state: GameState, me: PlayerId, level: AiLevel = 'easy'): GameAction | null {
  // Long à calculer : à l'écran, il tourne dans un fil à part (voir ./useAiOpponent.ts).
  if (level === 'hard') return hardAction(state, me);
  const list = level === 'medium' ? mediumCandidates(state, me) : candidates(state, me);
  return list.find((action) => accepted(state, action)) ?? null;
}

/** `me` a-t-il quelque chose à faire ? Réponse rapide, à tous les niveaux. */
export function hasChoice(state: GameState, me: PlayerId, level: AiLevel): boolean {
  // Les niveaux Moyen et Difficile ont les mêmes moments de décision.
  return chooseAction(state, me, level === 'hard' ? 'medium' : level) !== null;
}

/** Actions envisagées au niveau Facile, de la préférée à la solution de repli. */
function candidates(state: GameState, me: PlayerId): GameAction[] {
  if (state.gameOver) return [];
  const { lobby } = state;
  if (!state.turn.firstPlayer) {
    if (!lobby.dice) return [];
    if (!lobby.startingPlayer) return lobby.dice.first === me ? [{ type: 'chooseFirst', player: me, first: me }] : [];
    if (lobby.mulligan?.[me]) return [];
    // Mulligan si la main ne contient aucun Personnage jouable dans les premiers tours.
    const early = state.players[me].zones.hand.some((uid) => dataOf(state, uid)?.category === 'character' && costOf(state, uid) <= 3);
    return [{ type: 'mulligan', player: me, redraw: !early, seed: newSeed() }];
  }
  if (state.pending.length) return pendingChoice(state, me);
  if (state.battle) return defense(state, me);
  if (state.turn.activePlayer !== me || state.turn.phase !== 'main') return [];
  return [...plays(state, me), ...activations(state, me), ...attacks(state, me), { type: 'endTurn', player: me, at: Date.now() }];
}

/** Choix demandé par le moteur ou par un effet adverse. */
function pendingChoice(state: GameState, me: PlayerId): GameAction[] {
  const pending = state.pending[0];
  if (pending.player !== me) return [];
  const zones = state.players[me].zones;
  const weakestFirst = (uids: string[]) => [...uids].sort((a, b) => worth(state, a) - worth(state, b));
  switch (pending.kind) {
    case 'effect':
      return effectActions(state, me);
    case 'trigger':
      return triggerActions(state, me, pending.uid);
    case 'characterLimit':
      return weakestFirst(zones.characters).map((trashUid) => ({ type: 'resolveCharacterLimit', player: me, trashUid }));
    case 'damageReplacement': {
      // Le payer seulement quand la Vie est basse.
      const source = zones.life.length <= 1 ? damageReplacements(state, me)[0]?.source : undefined;
      const take: GameAction = { type: 'resolveDamageReplacement', player: me, source: null };
      return source ? [{ type: 'resolveDamageReplacement', player: me, source }, take] : [take];
    }
    case 'replacement':
      return replacementActions(state, me);
    case 'revealHand':
      return [{ type: 'resolveRevealHand', player: me }];
    case 'optionChoice':
      return optionAnswer(state, me, pending.options);
    case 'handChoice': {
      const pool = weakestFirst(pending.pool ?? zones.hand);
      // « Jouer » est un cadeau : la meilleure carte. Sinon les moins utiles, ou rien si c'est facultatif.
      if (pending.dest === 'play') pool.reverse();
      const count = pending.optional && pending.dest !== 'play' ? 0 : pending.count;
      return [
        { type: 'resolveHandChoice', player: me, uids: pool.slice(0, count) },
        { type: 'resolveHandChoice', player: me, uids: [] },
      ];
    }
  }
}

/** Défense : bloquer et contrer, surtout quand la Vie devient basse. */
function defense(state: GameState, me: PlayerId): GameAction[] {
  const battle = state.battle!;
  if (state.cards[battle.target].owner !== me) return [];
  const zones = state.players[me].zones;
  const onLeader = zones.leader.includes(battle.target);
  const life = zones.life.length;
  const attack = powerOf(state, battle.attacker) + battle.attackBonus;
  const hits = attack >= powerOf(state, battle.target) + battle.defenseBonus;

  // [On Your Opponent's Attack] : quand l'attaque va toucher.
  const reactions = hits ? attackReactions(state, me) : [];

  if (battle.step === 'block') {
    const options: GameAction[] = [...reactions];
    if (hits && onLeader && life <= 2) {
      // Un Bloqueur qui résiste d'abord, sinon le moins précieux.
      const survives = (uid: string) => (powerOf(state, uid) > attack ? 1 : 0);
      const blockers = availableBlockers(state, me).sort((a, b) => survives(b) - survives(a) || worth(state, a) - worth(state, b));
      for (const blocker of blockers) options.push({ type: 'block', player: me, blocker });
    }
    return [...options, { type: 'block', player: me, blocker: null }];
  }

  const done: GameAction = { type: 'endCounters', player: me };
  const worthSaving = onLeader ? life <= 2 : costOf(state, battle.target) >= 5;
  if (!hits || !worthSaving) return [...reactions, done];
  // Il faut dépasser la puissance de l'attaque.
  const need = attack - powerOf(state, battle.target) - battle.defenseBonus + 1;
  const cards = zones.hand
    .map((uid) => ({ uid, value: counterValue(state, state.cards[uid]), action: { type: 'counterCard', player: me, uid } as GameAction }))
    .filter((c) => c.value > 0);
  const counters = [...cards, ...counterEvents(state, me)].sort((a, b) => b.value - a.value);
  // Au dernier souffle, toute la main y passe ; sinon deux cartes au plus.
  const limit = onLeader && life === 0 ? counters.length : 2;
  const reachable = counters.slice(0, limit).reduce((total, c) => total + c.value, 0);
  if (reachable < need) return [...reactions, done];
  const single = counters.filter((c) => c.value >= need).pop();
  return [...reactions, (single ?? counters[0]).action, done];
}

/** Personnages, Terrain et Événements à jouer, le plus cher d'abord. */
function plays(state: GameState, me: PlayerId): GameAction[] {
  const zones = state.players[me].zones;
  const active = zones.cost.filter((uid) => !state.cards[uid].rested).length;
  return zones.hand
    .filter((uid) => {
      const category = dataOf(state, uid)?.category;
      if (category === 'character' && zones.characters.length >= 5) return false;
      if (category === 'stage' && zones.stage.length > 0) return false;
      if (keepForLater(state, me, uid)) return false;
      return Math.max(0, costOf(state, uid) - handCostReduction(state, state.cards[uid])) <= active;
    })
    .sort((a, b) => worth(state, b) - worth(state, a))
    .flatMap((uid): GameAction[] =>
      // Un Événement seulement si son effet [Main] fait quelque chose maintenant.
      dataOf(state, uid)?.category === 'event' ? mainEvent(state, me, uid) : [{ type: 'playCard', player: me, uid }],
    );
}

/** Attaques : les plus petites cartes d'abord, avec juste assez de DON!! pour toucher. */
function attacks(state: GameState, me: PlayerId): GameAction[] {
  const mine = state.players[me].zones;
  const theirs = state.players[opponentOf(me)].zones;
  const don = mine.cost.filter((uid) => !state.cards[uid].rested);
  const printed = (uid: string) => dataOf(state, uid)?.power ?? 0;
  const attackers = [...mine.leader, ...mine.characters]
    .filter((uid) => !canAttack(state, me, uid))
    .sort((a, b) => printed(a) - printed(b) || a.localeCompare(b));

  const actions: GameAction[] = [];
  for (const attacker of attackers) {
    /** DON!! à attacher pour atteindre la puissance de la cible. */
    const need = (target: string) => Math.max(0, Math.ceil((powerOf(state, target) - powerOf(state, attacker)) / 1000));
    const reachable = (uid: string) => canBeAttacked(state, me, uid, attacker) && need(uid) <= don.length;
    const characters = theirs.characters.filter(reachable).sort((a, b) => worth(state, b) - worth(state, a));
    const valuable = characters.find((uid) => need(uid) <= 2 && (costOf(state, uid) >= 4 || hasKeyword(state, state.cards[uid], 'Blocker')));
    const leader = theirs.leader.find(reachable);
    for (const target of [valuable, leader, characters[0]]) {
      if (!target) continue;
      actions.push(
        need(target) > 0
          ? { type: 'attachDon', donUid: don[0], targetUid: attacker }
          : { type: 'declareAttack', player: me, attacker, target },
      );
    }
  }
  return actions;
}
