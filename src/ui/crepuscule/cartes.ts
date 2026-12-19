// Rendu des cartes dans la direction « Crépuscule » (docs/maquettes/crepuscule-table.dc.html) :
// couleurs et monogrammes. Les noms, types et textes des cartes sont affichés tels que dans
// data/cards.json (en anglais) : aucune traduction maison tant qu'il n'existe pas de texte officiel.

import cardsFile from '../../../data/cards.json';
import { cardDef, CHAKRA_CARD_ID, SUMMON_CARD_ID, type CardDef, type SupportTiming } from '../../game/catalog';

/** Palette de la maquette. */
export const INK = '#140e16';
export const CREAM = '#fff4de';
export const ROUGE = '#d8452a';
export const BLEU = '#2f6fc0';
export const DOS = '#2a1d2e';
export const FOND_CARTE = '#241a28';
export const JAUNE = '#f7c21b';
export const VERT = '#8fd18a';
export const ORANGE = '#f28a1d';

/** Couleur du bandeau d'une carte selon sa couleur imprimée. */
export function couleurCarte(def: CardDef | undefined): string {
  if (!def) return '#7a5a78';
  if (def.id === CHAKRA_CARD_ID) return ORANGE;
  if (def.id === SUMMON_CARD_ID) return '#f6c23a';
  if (def.color === 'red') return ROUGE;
  if (def.color === 'blue') return BLEU;
  return '#7a5a78';
}

/** Moitié du compteur de Vie, selon la couleur du Leader. */
export function fondVie(color: string | undefined): string {
  if (color === 'blue') return BLEU;
  if (color === 'red') return 'linear-gradient(180deg,#e2471c,#f7a21b)';
  return '#7a5a78';
}

/** Étiquette « Sasuke · Vie » : bleu pâle ou orange pâle. */
export function teinteVie(color: string | undefined): string {
  return color === 'blue' ? '#cfe0ff' : '#ffd9a0';
}

/** Symbole des dos de cartes de la main adverse. */
export function teinteDos(color: string | undefined): string {
  return color === 'blue' ? '#4f8fe0' : '#f08a2c';
}

/** Monogramme : deux premières lettres du prénom (« JI » pour Jiraiya). */
export function monogramme(def: CardDef | undefined): string {
  if (!def) return '?';
  if (def.id === CHAKRA_CARD_ID) return '気';
  if (def.id === SUMMON_CARD_ID) return '召';
  return def.name.split(' ')[0].slice(0, 2).toUpperCase();
}

/** Prénom affiché (« Sasuke » pour Sasuke Uchiha). */
export function prenom(def: CardDef | undefined): string {
  return def ? def.name.split(' ')[0] : '?';
}

export function nomAffiche(def: CardDef | undefined): string {
  return def ? def.name : 'Carte cachée';
}

export function defDe(cardId: string | undefined): CardDef | undefined {
  return cardId ? cardDef(cardId) : undefined;
}

/** Ligne sous le nom : type de carte (Leader, EX) et deux premiers types, tels que dans les données. */
export function ligneTypes(def: CardDef | undefined): string {
  if (!def) return '';
  const types = (def.traits ?? []).slice(0, def.type === 'Leader' ? 1 : 2);
  const prefixe = def.type === 'Leader' ? ['Leader'] : def.type === 'EX Character' ? ['EX'] : [];
  return [...prefixe, ...types].join(' · ');
}

/** Libellés des moments de Soutien, lus dans data/cards.json (`supportTimings`). */
export const MOMENTS = (cardsFile as unknown as { supportTimings: Record<SupportTiming, string> }).supportTimings;

export interface SoutienAffiche {
  nom: string;
  texte: string;
}

/** Soutien imprimé sur la carte, tel que dans les données (pas de traduction tant qu'aucune n'est officielle). */
export function soutienDe(def: CardDef | undefined): SoutienAffiche | undefined {
  return def?.support ? { nom: def.support.name, texte: def.support.text } : undefined;
}

export function textesDe(def: CardDef | undefined): string[] {
  return def?.text ?? [];
}

export function conditionDe(def: CardDef | undefined): string | undefined {
  return def?.summonRequirements;
}

/** Noms de toutes les cartes : dans un texte d'effet, « [Shikamaru Nara] » désigne une carte, pas un mot-clé. */
const NOMS = new Set((cardsFile as unknown as { cards: { name: string }[] }).cards.map((c) => c.name.toLowerCase()));
export function estNomDeCarte(t: string): boolean {
  return NOMS.has(t.toLowerCase());
}
