// IA Difficile : ce qu'elle regarde d'une position pour l'estimer, au début du tour d'un joueur.
// De l'adversaire, seulement le terrain, la défausse et les NOMBRES de cartes.

import { getCard } from '../cards/cardData';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import { counterValue, currentPower, hasKeyword, hasTiming } from '../legacy-op/rules/cardRules';

const dataOf = (state: GameState, uid: string) => getCard(state.cards[uid]?.cardId ?? '');

/** Un côté de la table, tel que tout le monde le voit. */
function side(state: GameState, p: PlayerId, out: number[]): void {
  const zones = state.players[p].zones;
  const life = zones.life.length;
  // Chaque point de Vie compte différemment : un palier par point.
  for (let i = 0; i < 5; i++) out.push(life > i ? 1 : 0);
  out.push(Math.max(0, life - 5) / 2);
  let cost = 0;
  let power = 0;
  let big = 0;
  let blockers = 0;
  let ready = 0;
  let lasting = 0;
  let attached = 0;
  for (const uid of zones.characters) {
    const card = state.cards[uid];
    const data = getCard(card.cardId);
    const now = currentPower(state, card);
    cost += data?.cost ?? 0;
    power += now / 1000;
    if (now >= 7000) big++;
    if (hasKeyword(state, card, 'Blocker')) {
      blockers++;
      if (!card.rested) ready++;
    }
    if (hasTiming(data, 'Activate: Main') || hasTiming(data, 'When Attacking') || hasTiming(data, "On Your Opponent's Attack")) lasting++;
    attached += card.attachedDon.length;
  }
  const leader = state.cards[zones.leader[0]];
  attached += leader?.attachedDon.length ?? 0;
  out.push(zones.characters.length / 5, cost / 20, power / 20, big / 3, blockers / 2, ready / 2, lasting / 3);
  out.push((zones.cost.length + attached) / 10, zones.donDeck.length / 10);
  out.push(zones.stage.length, zones.stage.reduce((sum, u) => sum + (dataOf(state, u)?.cost ?? 0), 0) / 5);
  out.push(Math.min(zones.hand.length, 12) / 6, Math.min(zones.hand.length, 3) / 3);
  out.push(Math.min(zones.deck.length, 10) / 10, Math.min(zones.trash.length, 20) / 20);
}

/** La position vue par `me`, qui est sur le point de jouer ou vient de recevoir la main. */
export function features(state: GameState, me: PlayerId): number[] {
  const them: PlayerId = me === 'p1' ? 'p2' : 'p1';
  const out: number[] = [];
  side(state, me, out);
  side(state, them, out);
  // Sa propre main, que soi seul connaît : Contres et cartes jouables.
  const hand = state.players[me].zones.hand;
  const don = state.players[me].zones.cost.length;
  let counter = 0;
  let playable = 0;
  let events = 0;
  for (const uid of hand) {
    const data = dataOf(state, uid);
    counter += counterValue(state, state.cards[uid]) / 1000;
    if (data?.category === 'character' && (data.cost ?? 0) <= don) playable++;
    if (data?.category === 'event' && hasTiming(data, 'Counter')) events++;
  }
  out.push(counter / 8, Math.min(playable, 5) / 5, events / 3);
  out.push(Math.min(state.turn.number, 20) / 20, state.turn.activePlayer === me ? 1 : 0);
  return out;
}
