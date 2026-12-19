// Catalogue des cartes vu par le moteur : seulement ce dont les règles ont besoin (type, Vie du
// Leader, DMG / POW / HP, Soutien). La source est `data/cards.json` (chantier C) ; les tests et,
// plus tard, le chargeur de cartes du chantier C peuvent le remplacer avec `setCatalog`.

import cardsFile from '../../data/cards.json';
import type { LockedDeck } from './types';

/** Moment d'activation d'un Soutien (voir docs/REGLES.md, section 6). */
export type SupportTiming = 'yourMain' | 'opponentAttack' | 'supportActivated' | 'quick';

export type CardKind = 'Leader' | 'Character' | 'EX Character' | 'Chakra' | 'Summon';

export interface SupportDef {
  name: string;
  timing: SupportTiming;
  text: string;
}

export interface CardDef {
  id: string;
  name: string;
  type: CardKind;
  color?: string;
  rarity?: string;
  /** Dégâts infligés au Leader adverse. */
  dmg?: number;
  /** Puissance : dégâts infligés à un Personnage. */
  pow?: number;
  /** Points de vie d'un Personnage. */
  hp?: number;
  /** Vie de départ d'un Leader. */
  life?: number;
  /** Coût en Chakra du Soutien imprimé sur la carte. */
  supportCost?: number;
  support?: SupportDef;
  summonRequirements?: string;
  traits?: string[];
  text?: string[];
}

export interface DeckDef {
  id: string;
  name: string;
  leader: string;
  /** Code de carte → nombre d'exemplaires. */
  cards: Record<string, number>;
}

/** Cartes posées par le moteur au début de la partie (pas dans le deck). */
export const CHAKRA_CARD_ID = 'C-001';
export const SUMMON_CARD_ID = 'S-001';

interface CardsFile {
  cards: CardDef[];
  decks: DeckDef[];
}

const file = cardsFile as unknown as CardsFile;

let byId = new Map<string, CardDef>();
let decks: DeckDef[] = [];

/** Remplace le catalogue (tests, futur chargeur de cartes du chantier C). */
export function setCatalog(cards: readonly CardDef[], deckList: readonly DeckDef[] = []): void {
  byId = new Map(cards.map((c) => [c.id, c]));
  decks = [...deckList];
}

setCatalog(file.cards, file.decks);

export function cardDef(cardId: string): CardDef | undefined {
  return byId.get(cardId);
}

export function cardName(cardId: string): string {
  return byId.get(cardId)?.name ?? cardId;
}

export function demoDecks(): readonly DeckDef[] {
  return decks;
}

/** Liste à plat d'un deck (doublons inclus), dans l'ordre du fichier. */
export function deckCards(deck: DeckDef): string[] {
  return Object.entries(deck.cards).flatMap(([id, n]) => Array<string>(n).fill(id));
}

export const isCharacter = (def: CardDef | undefined): boolean => def?.type === 'Character' || def?.type === 'EX Character';
export const isEx = (def: CardDef | undefined): boolean => def?.type === 'EX Character';

/** Deck de démo prêt à verrouiller en avant-partie (ou à poser avec `loadDeck`). */
export function demoLockedDeck(deckId: string, seed: number): LockedDeck | undefined {
  const deck = decks.find((d) => d.id === deckId);
  return deck && { name: deck.name, leader: deck.leader, deck: deckCards(deck), seed };
}
