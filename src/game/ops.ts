// Gestes élémentaires sur un état déjà copié (le reducer clone l'état avant de les appeler).
// Partagés par le reducer, les effets de cartes (effects.ts) et le combat (combat.ts).

import { cardDef } from './catalog';
import { cardName, findCardLocation, opponentOf } from './queries';
import { resolveRules } from '../rules/config';
import type { CardInstance, GameState, PlayerId, ZoneId } from './types';

const MAX_LOG = 200;

export function log(state: GameState, player: PlayerId | null, text: string): void {
  state.log.push({ seq: state.seq, player, text });
  if (state.log.length > MAX_LOG) state.log.splice(0, state.log.length - MAX_LOG);
}

/** Une carte qui quitte le terrain (ou y arrive) repart à neuf : redressée, sans dégâts ni bonus. */
export function resetCard(card: CardInstance): void {
  card.rested = false;
  card.damage = 0;
  card.powerModifier = 0;
  card.playedTurn = undefined;
  card.usedOnce = undefined;
  card.dmgModifier = undefined;
  card.rushTurn = undefined;
  card.cannotAttackTurn = undefined;
  card.shield = undefined;
  card.negated = undefined;
}

export function removeFromZones(state: GameState, uid: string): void {
  const at = findCardLocation(state, uid);
  if (at) state.players[at.player].zones[at.zone].splice(at.index, 1);
}

/** Déplace une carte dans une zone de son propriétaire (remise à neuf si elle change de zone). */
export function moveTo(state: GameState, uid: string, zone: ZoneId, faceUp: boolean, top = false): void {
  const card = state.cards[uid];
  if (!card) return;
  const from = findCardLocation(state, uid);
  removeFromZones(state, uid);
  if (from?.zone !== zone) resetCard(card);
  card.faceUp = faceUp;
  const target = state.players[card.owner].zones[zone];
  if (top) target.unshift(uid);
  else target.push(uid);
}

/** Défaite : le jeu s'arrête, l'écran de fin s'affiche. */
export function lose(state: GameState, loser: PlayerId, reason: string): void {
  if (state.gameOver) return;
  const winner = opponentOf(loser);
  state.gameOver = { winner, reason };
  state.battle = undefined;
  state.window = undefined;
  state.pending = undefined;
  state.chain = [];
  log(state, null, `🏆 ${state.players[winner].name} gagne la partie (${reason})`);
}

/** Pioche ; en mode assisté, piocher dans un deck vide fait perdre si RULES.deckOut vaut `drawFromEmpty`. */
export function drawCards(state: GameState, player: PlayerId, count: number): number {
  const zones = state.players[player].zones;
  const drawn = zones.deck.splice(0, Math.max(0, count));
  for (const uid of drawn) state.cards[uid].faceUp = false;
  zones.hand.push(...drawn);
  if (drawn.length < count && state.settings.assisted && resolveRules(state.settings.rules).deckOut === 'drawFromEmpty') {
    lose(state, player, 'deck vide');
  }
  return drawn.length;
}

/**
 * Mode assisté, partie commencée, RULES.deckOut = `emptyDeck` : le joueur dont le deck est vide perd
 * (le joueur actif d'abord si les deux le sont). Vérifié après chaque action.
 */
export function checkDeckOut(state: GameState): void {
  if (state.gameOver || !state.settings.assisted || !state.turn.firstPlayer) return;
  if (resolveRules(state.settings.rules).deckOut !== 'emptyDeck') return;
  const active = state.turn.activePlayer;
  for (const p of [active, opponentOf(active)]) {
    if (!state.players[p].zones.deck.length) return lose(state, p, 'deck vide');
  }
}

export function setLife(state: GameState, player: PlayerId, value: number): void {
  const p = state.players[player];
  const before = p.life;
  let next = Math.max(0, Math.round(value));
  if (next > before && resolveRules(state.settings.rules).lifeCapAtStart) next = Math.min(next, Math.max(before, p.lifeMax));
  p.life = next;
  if (p.life === before) return;
  log(state, player, `Vie ${before} → ${p.life}`);
  if (p.life === 0 && before > 0) {
    if (state.settings.assisted) lose(state, player, 'Vie du Leader à 0');
    else log(state, null, `la Vie de ${p.name} est à 0`);
  }
}

/** Personnage K.O. : à la défausse de son propriétaire. */
export function knockOut(state: GameState, uid: string): void {
  if (!state.cards[uid]) return;
  const name = cardName(state, uid);
  moveTo(state, uid, 'trash', true);
  log(state, state.cards[uid].owner, `${name} est mis K.O.`);
}

/** Dégâts sur un Personnage ; K.O. quand ils atteignent ses HP. */
export function addDamage(state: GameState, uid: string, amount: number): void {
  const card = state.cards[uid];
  if (!card) return;
  card.damage = Math.max(0, card.damage + Math.round(amount));
  const hp = cardDef(card.cardId)?.hp;
  if (hp !== undefined && card.damage >= hp) knockOut(state, uid);
}

/** Payer `n` Chakra : les retourner face cachée. Renvoie le nombre réellement payé. */
export function payChakra(state: GameState, player: PlayerId, n: number): number {
  const up = state.players[player].zones.chakra.filter((uid) => state.cards[uid].faceUp).slice(0, Math.max(0, n));
  for (const uid of up) state.cards[uid].faceUp = false;
  return up.length;
}

/** Chakra bloqués face cachée (Koto Amatsukami) pendant le tour en cours ? */
export function chakraLocked(state: GameState, player: PlayerId): boolean {
  const until = state.players[player].chakraLockUntil;
  return until !== undefined && state.turn.number <= until;
}
