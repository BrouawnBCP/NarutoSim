// Lectures de l'état, sans effet de bord : partagées par le moteur, les règles et l'interface.

import { cardDef, cardName as defName } from './catalog';
import { PLAYER_IDS, ZONE_IDS, type GameState, type PlayerId, type ZoneId } from './types';

export const opponentOf = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

export function findCardLocation(state: GameState, uid: string): { player: PlayerId; zone: ZoneId; index: number } | null {
  for (const player of PLAYER_IDS) {
    for (const zone of ZONE_IDS) {
      const index = state.players[player].zones[zone].indexOf(uid);
      if (index !== -1) return { player, zone, index };
    }
  }
  return null;
}

/** Nom imprimé de l'exemplaire `uid`. */
export function cardName(state: GameState, uid: string): string {
  const card = state.cards[uid];
  return card ? defName(card.cardId) : '?';
}

/** POW actuelle d'une carte (imprimée + modificateur). */
export function currentPower(state: GameState, uid: string): number {
  const card = state.cards[uid];
  if (!card) return 0;
  return (cardDef(card.cardId)?.pow ?? 0) + card.powerModifier;
}

/** DMG actuel d'une carte (imprimé + bonus « pendant ce tour »). */
export function currentDmg(state: GameState, uid: string): number {
  const card = state.cards[uid];
  if (!card) return 0;
  return (cardDef(card.cardId)?.dmg ?? 0) + (card.dmgModifier ?? 0);
}

/** HP restants d'un Personnage (HP imprimés − dégâts). */
export function remainingHp(state: GameState, uid: string): number {
  const card = state.cards[uid];
  if (!card) return 0;
  return (cardDef(card.cardId)?.hp ?? 0) - card.damage;
}

/** La carte est-elle un Personnage en jeu (zone des Personnages) ? */
export function isOnField(state: GameState, uid: string): boolean {
  const card = state.cards[uid];
  return !!card && state.players[card.owner].zones.characters.includes(uid);
}

/** Personnages en jeu des deux joueurs. */
export function allCharacters(state: GameState): string[] {
  return PLAYER_IDS.flatMap((p) => state.players[p].zones.characters);
}

/** Leaders et Personnages en jeu des deux joueurs. */
export function allLeadersAndCharacters(state: GameState): string[] {
  return PLAYER_IDS.flatMap((p) => [...state.players[p].zones.leader, ...state.players[p].zones.characters]);
}
