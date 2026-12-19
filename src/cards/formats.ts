// Formats de tournoi officiels : liste des cartes interdites, paires interdites, rotation (Blocks).
// Source : en.onepiece-cardgame.com/rules/restriction/ (avis du 17 novembre 2026) et
// topics/013.php + news/blockicon-card.html (système de numéros de Block).
// À mettre à jour à chaque nouvel avis de Bandai.

export type GameFormat = 'standard' | 'extra' | 'free';

export const FORMAT_NAMES: Record<GameFormat, string> = {
  standard: 'Standard',
  extra: 'Extra (toutes les cartes)',
  free: 'Libre (sans restriction)',
};

/** Cartes interdites (« cannot be included in any deck »), avec la date d'entrée en vigueur. */
export const BANNED: Record<string, string> = {
  'OP03-040': '2025-08-30', // Nami
  'OP06-047': '2026-04-01', // Charlotte Pudding
  'OP06-086': '2025-01-01', // Gecko Moria
  'ST10-001': '2025-01-01', // Trafalgar Law
  'OP06-116': '2025-01-01', // Reject
  'OP14-020': '2026-10-12', // Dracule Mihawk (remplacé par P-163)
};

/** Paires interdites : la carte A ne peut pas être dans le même deck qu'une des cartes B. */
export const BANNED_PAIRS: { a: string; b: string[]; from: string }[] = [
  { a: 'OP11-040', b: ['OP11-067', 'OP08-069'], from: '2025-08-30' },
  { a: 'OP07-115', b: ['EB04-058'], from: '2026-04-10' },
  { a: 'EB05-001', b: ['OP13-001', 'OP01-002'], from: '2026-11-27' },
];

/**
 * Rotation du format Standard : chaque année au 1er avril, le plus ancien Block sort.
 * Avril 2026 – mars 2027 : Blocks 2 à 5 ; avril 2027 – mars 2028 : Blocks 3 à 6…
 */
export function standardMinBlock(date = new Date()): number {
  const year = date.getFullYear() - (date.getMonth() < 3 ? 1 : 0);
  return year - 2024;
}

/**
 * Block d'une extension (numéro imprimé en bas à droite des cartes) : boosters 1 à 4 = Block 1,
 * 5 à 8 = Block 2… Decks de démarrage, Extra Boosters et Premium Boosters : Block des boosters
 * sortis à la même période. Promos (P-) : non soumises à la rotation.
 */
function setBlock(set: string): number | null {
  const m = /^(OP|ST|EB|PRB)(\d+)$/.exec(set);
  if (!m) return null;
  const n = Number(m[2]);
  switch (m[1]) {
    case 'OP':
      return Math.ceil(n / 4);
    case 'ST':
      return n <= 10 ? 1 : n <= 20 ? 2 : n <= 28 ? 3 : 4;
    case 'EB':
      return n <= 1 ? 2 : n <= 2 ? 3 : 4;
    default:
      return n <= 1 ? 3 : 4;
  }
}

/** Cartes réimprimées avec un numéro de Block plus récent (liste officielle « Block Number ④ » et mises à jour). */
const BLOCK_OVERRIDES: Record<string, number> = Object.fromEntries(
  [
    'OP01-016', 'OP01-039', 'OP01-055', 'OP02-005', 'OP02-068', 'OP03-008', 'OP03-044', 'OP03-048',
    'OP03-072', 'OP03-097', 'OP04-016', 'OP04-077', 'OP04-096', 'ST01-011', 'ST02-007', 'ST06-008',
    'EB04-061',
  ].map((code) => [code, 4]),
);

/** Block d'une carte (null : hors rotation). */
export function cardBlock(code: string): number | null {
  return BLOCK_OVERRIDES[code] ?? setBlock(code.split('-')[0]);
}

function today(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Raison pour laquelle une carte est interdite dans ce format, ou null si elle est autorisée. */
export function cardIllegality(code: string, format: GameFormat, date = new Date()): string | null {
  if (format === 'free') return null;
  const ban = BANNED[code];
  if (ban && ban <= today(date)) return 'interdite';
  if (format === 'standard') {
    const block = cardBlock(code);
    if (block !== null && block < standardMinBlock(date)) return `Block ${block}, hors rotation`;
  }
  return null;
}

/** Problèmes de légalité d'un deck (Leader compris) dans ce format. */
export function formatWarnings(codes: string[], format: GameFormat, date = new Date()): string[] {
  if (format === 'free') return [];
  const out: string[] = [];
  const illegal = codes.map((code) => [code, cardIllegality(code, format, date)] as const).filter(([, why]) => why);
  const banned = illegal.filter(([, why]) => why === 'interdite').map(([code]) => code);
  const rotated = illegal.filter(([, why]) => why !== 'interdite').map(([code]) => code);
  const name = FORMAT_NAMES[format].split(' ')[0];
  if (banned.length) out.push(`Cartes interdites (${name}) : ${banned.join(', ')}.`);
  if (rotated.length) out.push(`Hors rotation Standard (Block ${standardMinBlock(date)} minimum) : ${rotated.join(', ')}.`);
  const set = new Set(codes);
  for (const pair of BANNED_PAIRS) {
    if (pair.from > today(date) || !set.has(pair.a)) continue;
    const with_ = pair.b.filter((b) => set.has(b));
    if (with_.length) out.push(`Paire interdite : ${pair.a} avec ${with_.join(', ')}.`);
  }
  return out;
}

/** Période de jeu à règles constantes : même rotation de Blocks et même liste d'interdictions. */
export interface FormatPeriod {
  /** Début (AAAA-MM-JJ, inclus) et fin (exclue, null pour la période en cours). */
  from: string;
  to: string | null;
  label: string;
}

/** Périodes successives (la plus récente en premier), découpées à chaque avis Bandai ou rotation. */
export function formatPeriods(date = new Date()): FormatPeriod[] {
  const now = today(date);
  const changes = new Set<string>([...Object.values(BANNED), ...BANNED_PAIRS.map((p) => p.from)]);
  for (let y = 2025; y <= date.getFullYear(); y++) changes.add(`${y}-04-01`);
  const dates = [...changes].filter((d) => d <= now).sort();
  const fr = (d: string) => d.split('-').reverse().join('/');
  return dates
    .map((from, i) => {
      const to = dates[i + 1] ?? null;
      const block = Math.max(1, standardMinBlock(new Date(`${from}T12:00:00`)));
      const range = to ? `du ${fr(from)} au ${fr(to)}` : `depuis le ${fr(from)}`;
      return { from, to, label: `Blocks ${block}+ · banlist ${range}${to ? '' : ' (actuelle)'}` };
    })
    .reverse();
}

/** Vrai si l'instant ISO `at` tombe dans la période (comparée en date locale). */
export function inPeriod(at: string, period: FormatPeriod): boolean {
  const d = new Date(at);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return day >= period.from && (period.to === null || day < period.to);
}

const FORMAT_KEY = 'opsimu.format';

/** Format choisi dans l'éditeur (préférence du navigateur). */
export function preferredFormat(): GameFormat {
  const v = localStorage.getItem(FORMAT_KEY);
  return v === 'extra' || v === 'free' ? v : 'standard';
}

export function setPreferredFormat(format: GameFormat): void {
  localStorage.setItem(FORMAT_KEY, format);
}
