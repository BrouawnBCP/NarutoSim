// Traduction d'affichage : le code, l'état de la partie et le réseau restent en français (et les textes
// de cartes en anglais) ; seul ce qui est montré à l'écran est traduit. Les règles ne lisent jamais
// le résultat. Dictionnaires : en.json (textes de l'application) et en-extra.json (compléments) ;
// la clé est le texte français, avec {0}, {1}… pour les parties variables. `npm run i18n` liste
// les textes encore sans traduction.

import en from './en.json';
import extra from './en-extra.json';

/** Espaces réduits (les espaces insécables comptent) et apostrophes unifiées. */
const normalize = (text: string) => text.replace(/\s+/g, ' ').replace(/’/g, "'").trim();

interface Template {
  regex: RegExp;
  /** Plus long morceau fixe : écarte vite les textes qui ne peuvent pas correspondre. */
  anchor: string;
  /** Nombre de caractères fixes : le modèle le plus précis est essayé en premier. */
  weight: number;
  order: number[];
  /** Positions des variables collées à un mot (« carte{1} ») dans un modèle court. */
  suffixes: number[];
  value: string;
}

const exact = new Map<string, string>();
const templates: Template[] = [];

for (const [key, value] of Object.entries({ ...en, ...extra } as Record<string, string>)) {
  const clean = normalize(key);
  if (!/\{\d+\}/.test(clean)) {
    exact.set(clean, value);
    continue;
  }
  const pieces = clean.split(/\{(\d+)\}/);
  const fixed = pieces.filter((_, i) => i % 2 === 0);
  const weight = fixed.join('').replace(/\s/g, '').length;
  // Un modèle sans rien de fixe à reconnaître attraperait n'importe quel texte.
  if (!/[A-Za-zÀ-ÿ]/.test(fixed.join(''))) continue;
  const order: number[] = [];
  const suffixes: number[] = [];
  let source = '';
  pieces.forEach((piece, i) => {
    if (i % 2 === 0) source += piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    else {
      if (weight < 12 && /[a-zé]$/.test(pieces[i - 1])) suffixes.push(order.length);
      order.push(Number(piece));
      // De deux variables collées, la première prend le nombre éventuel (« jusqu'à {0}{1} »).
      source += pieces[i + 1] === '' && i + 2 < pieces.length - 1 ? '(\\d+|.*?)' : '(.*?)';
    }
  });
  templates.push({
    regex: new RegExp(`^${source}$`),
    anchor: fixed.reduce((a, b) => (b.length > a.length ? b : a), ''),
    weight,
    order,
    suffixes,
    value,
  });
}
templates.sort((a, b) => b.weight - a.weight);

const cache = new Map<string, string | null>();
/** Icône de tête (journal, emotes, boutons) : traduite à part. */
const LEADING_ICON = /^([^\p{L}\p{N}\s[({«“"'+−-]+\s*)(.+)$/u;

function lookup(text: string, depth: number): string | null {
  const known = exact.get(text);
  if (known !== undefined) return known;
  for (const t of templates) {
    if (!text.includes(t.anchor)) continue;
    const match = t.regex.exec(text);
    if (!match || t.suffixes.some((i) => match[i + 1].length > 2)) continue;
    const parts: Record<number, string> = {};
    t.order.forEach((index, i) => {
      parts[index] = depth < 4 ? translateSpaced(match[i + 1], depth + 1) : match[i + 1];
    });
    return t.value.replace(/\{(\d+)\}/g, (_, n) => parts[Number(n)] ?? '');
  }
  const icon = LEADING_ICON.exec(text);
  if (icon) {
    const rest = lookup(icon[2], depth);
    if (rest !== null) return icon[1] + rest;
  }
  // Un compteur à la suite d'un libellé (« Zone de coût 3 »).
  const count = /^(.*\p{L}.*?)( [\d/]+| \(\d+\))$/u.exec(text);
  if (count) {
    const label = cached(count[1], depth + 1);
    if (label !== null) return label + count[2];
  }
  // Plusieurs phrases ou éléments assemblés : chacun a sa propre traduction.
  for (const separator of [/( · )/, /((?<=[.!?…]) )/, /(, )/]) {
    const pieces = text.split(separator);
    if (pieces.length < 3) continue;
    const done = pieces.map((p, i) => (i % 2 ? p : cached(p, depth + 1)));
    if (done.some((p, i) => i % 2 === 0 && p !== null)) return done.map((p, i) => p ?? pieces[i]).join('');
  }
  return null;
}

function cached(text: string, depth: number): string | null {
  let result = cache.get(text);
  if (result === undefined) {
    result = depth < 6 ? lookup(text, depth) : null;
    if (cache.size > 5000) cache.clear();
    cache.set(text, result);
  }
  return result;
}

/** Traduit en gardant les espaces autour (les morceaux de texte voisins en dépendent). */
function translateSpaced(text: string, depth: number): string {
  const clean = normalize(text);
  if (!clean) return text;
  const result = cached(clean, depth);
  if (result === null) return text;
  return /^\s*/.exec(text)![0] + result + /\s*$/.exec(text)![0];
}

/** Traduction anglaise d'un texte de l'interface (le texte d'origine s'il est inconnu). */
export const toEnglish = (text: string) => translateSpaced(text, 0);
