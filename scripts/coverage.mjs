// Mesure la couverture des effets : quelles phrases de carte `parseEffect` ne comprend pas ?
//
//   npm run coverage                → rapport sur toute la base (reports/coverage.md)
//   npm run coverage -- OP05        → seulement les cartes dont le numéro commence par OP05
//   npm run coverage -- top=60      → 60 tournures à afficher à l'écran (30 par défaut)
//
// Pour chaque carte, on lit les effets pris en charge par l'assistant (moments de `TIMINGS`, plus
// [Main] des Événements), puis chaque phrase seule : une phrase sans aucune étape reconnue est
// « non lue ». Les tournures sont regroupées (nombres, noms et types remplacés par des
// marqueurs) pour voir d'abord celles qui reviennent le plus.
// Limites : une phrase qui n'a de sens qu'avec la précédente (« Then, … ») peut sortir à tort ;
// les effets passifs ([Your Turn], [DON!! xN]) sont lus ailleurs (passives.ts) et ne sont pas mesurés.
// Aucun fichier du site n'est modifié : le code est empaqueté à la volée avec esbuild.

import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const top = Number(args.find((a) => a.startsWith('top='))?.slice(4) ?? 30);
const prefix = args.find((a) => !a.includes('='))?.toUpperCase() ?? '';

// Le navigateur n'existe pas ici : un faux stockage local suffit à `cardData`.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
};
globalThis.Image = class {
  set src(_) {
    setTimeout(() => this.onload?.(), 0);
  }
};

const out = join(root, 'node_modules', '.cache', 'opsimu-coverage');
mkdirSync(out, { recursive: true });
const bundle = join(out, 'engine.mjs');
await build({
  stdin: {
    contents: `export * from './src/cards/cardData.ts'; export * from './src/legacy-op/rules/cardRules.ts';`,
    resolveDir: root,
    loader: 'ts',
  },
  outfile: bundle,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'error',
  define: { 'import.meta.env': '{}' },
});
const engine = await import(pathToFileURL(bundle).href);

await engine.loadCardDatabase();
const cards = engine.getCardsWhere((c) => c.id.toUpperCase().startsWith(prefix));

/** Phrase ramenée à sa tournure : on ne garde que la forme, pas les noms ni les nombres. */
const shape = (s) =>
  s
    .replace(/\[[^\]]*\]/g, '[X]')
    .replace(/\{[^}]*\}/g, '{T}')
    .replace(/"[^"]*"/g, '"N"')
    .replace(/[+−-]?\d[\d,]*/g, '#')
    .replace(/\s+/g, ' ')
    .trim();

/** Phrases d'un effet, sans les textes de rappel entre parenthèses. */
const sentences = (text) => {
  const raw = text
    .replace(/\([^)]*\)/g, ' ')
    .replace(/K\.O\./g, 'K§O§') // « K.O. » n'est pas une fin de phrase.
    .replace(/\bDr\./g, 'Dr§') // ni le point de « Dr. Hogback ».
    .split(/(?<=\.)\s+(?=[A-Z\[])/)
    .map((s) => s.replace(/K§O§/g, 'K.O.').replace(/Dr§/g, 'Dr.').trim())
    .filter((s) => /[a-z]{3}/i.test(s));
  // « Then, … » complète la phrase d'avant (elle n'a de sens qu'avec elle) ; « Choose one: » est lu par parseChoice.
  const out = [];
  for (const s of raw) {
    if (/^Then,/i.test(s) && out.length) out[out.length - 1] += ' ' + s;
    else out.push(s);
  }
  // Hors mesure : « Activate this card's [Main] effect » (Contre/Trigger d'Événement, lu à part), les
  // phrases qui n'ont de sens qu'avec la précédente (« selected », « chosen », « revealed », « Select … »
  // suivie de son effet) et les fragments coupés par un nom de carte à point (« [Dr. Hogback] »).
  return out.filter(
    (s) =>
      !/^(Choose one|Your opponent chooses one)\b|reprinted from|^Activate (?:this card's|the) \[[^\]]+\] effect|\b(selected|chosen|revealed|the other card)\b|^(?:If [^,]+, )?(?:Select|Choose) (?:up to )?\d+ [^.]*\.$/i.test(s) &&
      !/^[A-Za-z' ]+\] /.test(s),
  );
};

// Cartes dont une phrase sort « non lue » à tort : lue par une règle qui consomme plusieurs phrases à la
// fois (vérifié à la main le 2026-12-02 : étapes obtenues conformes au texte). À retirer si le texte change.
const CHECKED = new Set([
  'OP08-043', // « select all … none of the selected Characters can attack unless … » (attackTax)
  'OP11-043', // « This effect can be activated when … » (condition portée par les étapes)
  'OP11-006', // « (Special) attribute » : l'attribut entre parenthèses (powerOpponent)
  'OP12-096', // « you may select … instead » (upgrade du K.O.)
]);
const unread = new Map(); // tournure → { count, cards: Set, example }
let effects = 0;
let fullyRead = 0;
let withGap = 0;
let skipped = 0; // effets où tout est hors mesure
let silent = 0; // effets sans aucune étape
const gapCards = new Set();
const silentCards = new Set();

for (const card of cards) {
  const texts = [];
  for (const t of engine.TIMINGS) {
    const e = engine.effectText(card, t);
    if (e) texts.push([t, e]);
  }
  const main = card.category === 'event' ? engine.mainText(card) : null; // « activate the [Main] effect » d'un Personnage n'est pas un [Main]
  if (main) texts.push(['Main', main]);
  for (const [timing, text] of texts) {
    const sents = sentences(text);
    if (!sents.length) {
      skipped++; // rien de mesurable (voir `sentences`)
      continue;
    }
    effects++;
    const whole = engine.parseEffect(text);
    // Une phrase est « non lue » si, seule, elle ne donne aucune étape, ET si l'effet entier n'en perd aucune
    // quand on l'en retire (« Select … Swap the base power of the selected… » ne se lit qu'ensemble).
    const base = text.replace(/\([^)]*\)/g, ' ');
    const baseCount = engine.parseEffect(base).length;
    const gaps = CHECKED.has(card.id)
      ? []
      : sents.filter((s) => engine.parseEffect(s).length === 0 && engine.parseEffect(base.replace(s, ' ')).length >= baseCount);
    if (whole.length === 0) {
      silent++;
      silentCards.add(card.id);
    } else if (gaps.length) {
      withGap++;
      gapCards.add(card.id);
    } else fullyRead++;
    for (const g of whole.length === 0 && !gaps.length ? [text] : gaps) {
      const key = shape(g);
      const row = unread.get(key) ?? { count: 0, cards: new Set(), example: g, timing };
      row.count++;
      row.cards.add(card.id);
      unread.set(key, row);
    }
  }
}

const rows = [...unread.entries()].sort((a, b) => b[1].cards.size - a[1].cards.size);
const pct = (n) => (effects ? ((100 * n) / effects).toFixed(1) : '0') + ' %';
const summary = [
  `Cartes examinées : ${cards.length}${prefix ? ` (numéro commençant par ${prefix})` : ''}`,
  `Effets pris en charge par l'assistant : ${effects} mesurés (+ ${skipped} hors mesure)`,
  `  entièrement lus : ${fullyRead} (${pct(fullyRead)})`,
  `  avec au moins une phrase non lue : ${withGap} (${pct(withGap)}), ${gapCards.size} cartes`,
  `  sans aucune étape reconnue : ${silent} (${pct(silent)}), ${silentCards.size} cartes`,
  `Tournures non lues distinctes : ${rows.length}`,
];

const md = [
  '# Couverture des effets',
  '',
  ...summary.map((l) => (l.startsWith(' ') ? `- ${l.trim()}` : l + '  ')),
  '',
  '| Cartes | Tournure | Exemple (carte) |',
  '|---:|---|---|',
  ...rows.map(([key, r]) => `| ${r.cards.size} | ${key.replace(/\|/g, '\\|')} | ${r.example.replace(/\|/g, '\\|')} (${[...r.cards][0]}) |`),
  '',
].join('\n');

mkdirSync(join(root, 'reports'), { recursive: true });
writeFileSync(join(root, 'reports', 'coverage.md'), md);

console.log(summary.join('\n'));
console.log(`\nLes ${Math.min(top, rows.length)} tournures les plus répandues (nombre de cartes) :`);
for (const [key, r] of rows.slice(0, top)) console.log(`${String(r.cards.size).padStart(4)}  ${key}   [${[...r.cards][0]}]`);
console.log('\nRapport complet : reports/coverage.md');
process.exit(0);
