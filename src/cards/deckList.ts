// Listes de deck. Formats acceptés à l'import (ceux des sites de decks compétitifs) :
//   1xOP01-001                      OPTCGSim, « Copy to Sim » de Limitless TCG (et notre export)
//   Leader / 1 Nami (OP01-016)      « Copy as Text » de Limitless TCG (titres de sections ignorés)
//   4 OP01-016 Nami                 Egman Events (deckbuilder utilisé pour les tournois Limitless)
//   ["Exported from …","OP01-016"]  export Tabletop Simulator de One Piece Top Decks
//   …deckgen?dn=…&dg=1nOP01-060a4n… lien d'un deck de One Piece Top Decks
//   OP01-016 ×4 / OP01-016 x4       quantité après le code
// Le Leader est repéré grâce à la base de cartes ; le reste forme le deck.

import { getCard, getCardsWhere, type CardData } from './cardData';
import { formatWarnings, preferredFormat, type GameFormat } from './formats';

export interface ParsedDeck {
  leader: string;
  deck: string[];
  /** Format reconnu, et nom du deck s'il était fourni. */
  format?: DeckFormat;
  name?: string;
  /** Problèmes qui empêchent de charger le deck. */
  errors: string[];
  /** Écarts aux règles de construction : le deck reste chargeable (bac à sable). */
  warnings: string[];
}

export const DECK_SIZE = 50;
export const MAX_COPIES = 4;
const CODE = /([A-Z]{1,4}\d{0,2}-\d{3})/i;
const CODE_ONLY = /^[A-Z]{1,4}\d{0,2}-\d{3}$/i;
const COUNT_BEFORE = /^\s*(\d+)\s*[x×]?\s*/i;
const COUNT_AFTER = /\s*[x×*]\s*(\d+)\s*$/i;

/** Format reconnu, affiché à l'import. */
export type DeckFormat = 'optcgsim' | 'limitless' | 'egman' | 'tts' | 'deckgen' | 'texte';

export const FORMAT_LABELS: Record<DeckFormat, string> = {
  optcgsim: 'OPTCGSim / Limitless « Copy to Sim » (4xOP01-016)',
  limitless: 'Limitless TCG « Copy as Text » (sections + « 4 Nami (OP01-016) »)',
  egman: 'Egman Events (« 4 OP01-016 Nami »)',
  tts: 'One Piece Top Decks — export Tabletop Simulator',
  deckgen: 'One Piece Top Decks — lien du deck',
  texte: 'Liste texte',
};

export interface DeckText {
  counts: Map<string, number>;
  errors: string[];
  format: DeckFormat;
  /** Nom du deck, quand le format le donne (lien One Piece Top Decks). */
  name?: string;
}

function add(counts: Map<string, number>, code: string, n: number): void {
  const key = code.toUpperCase();
  counts.set(key, (counts.get(key) ?? 0) + n);
}

/** Lien (ou paramètre) One Piece Top Decks : dg=1nOP09-042a4nOP09-056a… ; dn = nom du deck. */
function readDeckgen(text: string): DeckText | null {
  const dg = /[?&]?dg=([0-9A-Za-z-]+(?:a[0-9A-Za-z-]+)*)/.exec(text);
  if (!dg) return null;
  const counts = new Map<string, number>();
  for (const m of dg[1].matchAll(/(\d+)n([A-Z]{1,4}\d{0,2}-\d{3})/gi)) add(counts, m[2], Number(m[1]));
  if (counts.size === 0) return null;
  const dn = /[?&]dn=([^&\s]+)/.exec(text);
  let name: string | undefined;
  try {
    name = dn ? decodeURIComponent(dn[1].replace(/\+/g, ' ')) : undefined;
  } catch {
    name = undefined;
  }
  return { counts, errors: [], format: 'deckgen', name };
}

/** Export Tabletop Simulator : tableau JSON avec un code par exemplaire (et un titre à ignorer). */
function readTts(text: string): DeckText | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('[')) return null;
  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  const counts = new Map<string, number>();
  for (const item of data) {
    const code = typeof item === 'string' ? item.trim() : '';
    if (CODE_ONLY.test(code)) add(counts, code, 1);
  }
  return counts.size ? { counts, errors: [], format: 'tts' } : null;
}

/**
 * Lit une liste de deck dans l'un des formats des sites de decks : nombre d'exemplaires par
 * code (Leader compris), lignes illisibles, et format reconnu.
 */
export function readDeckText(text: string): DeckText {
  const special = readDeckgen(text) ?? readTts(text);
  if (special) return special;

  const errors: string[] = [];
  const counts = new Map<string, number>();
  const styles = { sim: 0, limitless: 0, egman: 0, headers: 0 };
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) return;
    // La quantité est retirée avant de chercher le code : sinon « 4xST01-001 » donnerait « XST01-001 ».
    const before = COUNT_BEFORE.exec(line);
    const rest = before ? line.slice(before[0].length) : line;
    const code = CODE.exec(rest)?.[1].toUpperCase();
    if (!code) {
      // Titres de sections (« Leader », « Character (34) », « Event (12) », « Total: 50 »…) : ignorés.
      // Une ligne qui commence par une quantité sans code de carte est, elle, une erreur.
      if (before && /^\d+\s*[x×]?\s*[A-Za-z]/i.test(line)) errors.push(`Ligne ${i + 1} : aucun code de carte trouvé dans « ${line} ».`);
      else styles.headers++;
      return;
    }
    if (/^\d+x[A-Z]/i.test(line)) styles.sim++;
    else if (/\([A-Z]{1,4}\d{0,2}-\d{3}\)\s*$/i.test(line)) styles.limitless++;
    else if (/^\d+\s+[A-Z]{1,4}\d{0,2}-\d{3}\s+\S/i.test(line)) styles.egman++;
    const count = Number(before?.[1] ?? COUNT_AFTER.exec(rest)?.[1] ?? 1);
    add(counts, code, count);
  });

  const lines = styles.sim + styles.limitless + styles.egman;
  const format: DeckFormat =
    lines === 0
      ? 'texte'
      : styles.sim === lines
        ? 'optcgsim'
        : styles.limitless >= lines / 2
          ? 'limitless'
          : styles.egman >= lines / 2
            ? 'egman'
            : 'texte';
  return { counts, errors, format };
}

/** Exemplaires autorisés : 4, ou autant qu'on veut pour « you may have any number of this card in your deck ». */
export function maxCopies(code: string): number {
  return /you may have any number of this card in your deck/i.test(getCard(code)?.text ?? '') ? DECK_SIZE : MAX_COPIES;
}

/**
 * Restrictions de construction écrites sur le Leader (« Under the rules of this game, you cannot
 * include cards with a cost of 5 or more in your deck », « you can only include {East Blue} type cards »…).
 */
function leaderRules(leaderData: CardData): { message: string; ok: (c: CardData) => boolean }[] {
  const text = leaderData.text;
  const rules: { message: string; ok: (c: CardData) => boolean }[] = [];
  const anyCost = /cannot include cards with a cost of (\d+) or more/i.exec(text);
  if (anyCost) rules.push({ message: `pas de carte de coût ${anyCost[1]} ou plus`, ok: (c) => (c.cost ?? 0) < Number(anyCost[1]) });
  const eventCost = /cannot include Events with a cost of (\d+) or more/i.exec(text);
  if (eventCost) {
    rules.push({ message: `pas d'Événement de coût ${eventCost[1]} ou plus`, ok: (c) => c.category !== 'event' || (c.cost ?? 0) < Number(eventCost[1]) });
  }
  const onlyType = /can only include (?:\{([^}]+)\}|"([^"]+)"|\[([^\]]+)\]) type cards/i.exec(text);
  if (onlyType) {
    const type = (onlyType[1] ?? onlyType[2] ?? onlyType[3]).toLowerCase();
    // Types séparés par « / » : « Alabasta » ne doit pas valider un type qui le contiendrait seulement.
    rules.push({ message: `uniquement des cartes de type ${type}`, ok: (c) => c.subTypes.toLowerCase().split('/').some((t) => t.trim() === type) });
  }
  return rules;
}

/** La carte respecte-t-elle les règles de construction écrites sur ce Leader ? (filtre de l'éditeur) */
export function fitsLeaderRules(leaderData: CardData, card: CardData): boolean {
  return leaderRules(leaderData).every((r) => r.ok(card));
}

function leaderRestrictions(leaderData: CardData, cards: CardData[]): string[] {
  return leaderRules(leaderData).flatMap((r) => {
    const bad = cards.filter((c) => !r.ok(c));
    return bad.length ? [`Règle du Leader : ${r.message} (${bad.map((c) => c.id).join(', ')}).`] : [];
  });
}

/**
 * Règles de construction : un Leader, 50 cartes, 4 exemplaires maximum par code (sauf cartes
 * « any number »), couleurs partagées avec le Leader, restrictions du Leader.
 * Renvoie des avertissements (non bloquants).
 */
export function deckWarnings(
  leader: string,
  cards: ReadonlyMap<string, number> | Record<string, number>,
  format: GameFormat = preferredFormat(),
): string[] {
  const entries = cards instanceof Map ? [...cards] : Object.entries(cards);
  const warnings: string[] = [];
  warnings.push(...formatWarnings([leader, ...entries.filter(([, n]) => n > 0).map(([code]) => code)].filter(Boolean), format));
  let total = 0;
  for (const [code, count] of entries) {
    total += count;
    const max = maxCopies(code);
    if (count > max) warnings.push(`${code} : ${count} exemplaires (maximum ${max}).`);
  }
  if (total !== DECK_SIZE) warnings.push(`Le deck contient ${total} cartes au lieu de ${DECK_SIZE}.`);

  const leaderData = getCard(leader);
  if (leaderData) {
    warnings.push(
      ...leaderRestrictions(
        leaderData,
        entries.map(([code]) => getCard(code)).filter((c): c is CardData => !!c),
      ),
    );
    const offColor = entries
      .map(([code]) => getCard(code))
      .filter((c): c is CardData => !!c && !c.colors.some((col) => leaderData.colors.includes(col)));
    if (offColor.length) {
      warnings.push(
        `Cartes d'une couleur absente du Leader (${leaderData.colors.join('/')}) : ${offColor.map((c) => c.id).join(', ')}.`,
      );
    }
  }
  return warnings;
}

export function parseDeckList(text: string): ParsedDeck {
  const { counts, errors, format, name } = readDeckText(text);
  const warnings: string[] = [];

  const unknown = [...counts.keys()].filter((code) => !getCard(code));
  if (unknown.length) errors.push(`Cartes inconnues : ${unknown.join(', ')}.`);

  const leaders = [...counts.keys()].filter((code) => getCard(code)?.category === 'leader');
  if (leaders.length === 0) errors.push('Aucun Leader dans la liste.');
  if (leaders.length > 1) errors.push(`Plusieurs Leaders dans la liste : ${leaders.join(', ')}.`);
  const leader = leaders[0] ?? '';
  if (leader && counts.get(leader) !== 1) warnings.push(`Le Leader ${leader} est indiqué en ${counts.get(leader)} exemplaires (1 utilisé).`);

  const others = new Map([...counts].filter(([code]) => !leaders.includes(code)));
  const deck: string[] = [];
  for (const [code, count] of others) for (let n = 0; n < count; n++) deck.push(code);
  warnings.push(...deckWarnings(leader, others));

  return { leader, deck, errors, warnings, format, name };
}

/** Ordre d'affichage et d'export : catégorie (Personnage, Événement, Terrain), coût, code. */
const CATEGORY_ORDER = { leader: 0, character: 1, event: 2, stage: 3 } as const;

export function compareCards(a: string, b: string): number {
  const ca = getCard(a);
  const cb = getCard(b);
  return (
    (ca ? CATEGORY_ORDER[ca.category] : 9) - (cb ? CATEGORY_ORDER[cb.category] : 9) ||
    (ca?.cost ?? 99) - (cb?.cost ?? 99) ||
    a.localeCompare(b)
  );
}

/** Liste texte au format « 4xOP01-016 », Leader en premier : lisible par OPSimu et les autres simulateurs. */
export function deckToText(leader: string, cards: Record<string, number>): string {
  const lines = leader ? [`1x${leader}`] : [];
  for (const code of Object.keys(cards).sort(compareCards)) {
    if (cards[code] > 0) lines.push(`${cards[code]}x${code}`);
  }
  return lines.join('\n');
}

/** Convertit un deck chargé (liste de codes) en comptes par code. */
export function countCards(deck: readonly string[]): Record<string, number> {
  const cards: Record<string, number> = {};
  for (const code of deck) cards[code] = (cards[code] ?? 0) + 1;
  return cards;
}

/** Développe des comptes par code en liste de cartes (pour charger le deck à la table). */
export function expandCards(cards: Record<string, number>): string[] {
  return Object.entries(cards).flatMap(([code, n]) => Array<string>(n).fill(code));
}

/**
 * Deck de démonstration construit à partir d'un deck de démarrage (ST01 par défaut) :
 * son Leader et 4 exemplaires de chaque carte, jusqu'à 50.
 */
export function demoDeckList(prefix = 'ST01'): string {
  const set = getCardsWhere((c) => c.id.startsWith(`${prefix}-`)).sort((a, b) => a.id.localeCompare(b.id));
  const leader = set.find((c) => c.category === 'leader');
  if (!leader) return '';
  const lines = [`1x${leader.id}`];
  let total = 0;
  for (const c of set) {
    if (c.category === 'leader' || total >= DECK_SIZE) continue;
    const n = Math.min(MAX_COPIES, DECK_SIZE - total);
    lines.push(`${n}x${c.id}`);
    total += n;
  }
  return lines.join('\n');
}
