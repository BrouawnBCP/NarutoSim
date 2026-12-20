// Réglage des poids de l'IA difficile (chantier E) par parties IA contre IA : on modifie quelques
// poids au hasard et on garde le nouveau profil s'il bat l'ancien (mêmes graines, les deux côtés,
// les deux decks). À relancer quand des cartes ou des règles changent, puis recopier le profil
// affiché dans PROFIL_DIFFICILE (src/ai/ia.ts).
//
//   node scripts/regler-ia.mjs [iterations=20] [parties=40]

import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'node_modules', '.cache', 'narutosimu-tests');
mkdirSync(out, { recursive: true });
const bundle = join(out, 'regler-ia.mjs');
await build({
  stdin: {
    contents: `
      export * from './src/game/catalog.ts';
      export * from './src/game/reducer.ts';
      export * from './src/ai/ia.ts';
    `,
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
const E = await import(pathToFileURL(bundle).href);
const FILE = JSON.parse(readFileSync(join(root, 'data', 'cards.json'), 'utf8'));
E.setCatalog(FILE.cards, FILE.decks);

const ITER = +(process.argv[2] ?? 20);
const PARTIES = +(process.argv[3] ?? 40);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Une partie difficile contre difficile ; renvoie le gagnant ('p1' / 'p2'). */
function partie(seed, profils, decks) {
  const hasard = rng(seed);
  let s = E.createInitialState({ p1: 'A', p2: 'B' });
  s = E.applyAction(s, { type: 'setSettings', settings: { assisted: true } });
  s = E.applyAction(s, { type: 'lockDeck', player: 'p1', locked: E.demoLockedDeck(decks[0], seed * 7 + 1) });
  s = E.applyAction(s, { type: 'lockDeck', player: 'p2', locked: E.demoLockedDeck(decks[1], seed * 7 + 2) });
  s = E.applyAction(s, { type: 'rollDice', p1: seed % 2 ? 6 : 1, p2: seed % 2 ? 1 : 6 });
  for (let i = 0; i < 3000 && !s.gameOver; i++) {
    const a = E.choisirAction(s, 'p1', 'difficile', hasard, { profil: profils.p1 }) ?? E.choisirAction(s, 'p2', 'difficile', hasard, { profil: profils.p2 });
    if (!a) break;
    s = E.applyAction(s, a);
  }
  return s.gameOver?.winner ?? null;
}

/** Score du candidat contre le tenant (part des parties gagnées), graines partagées. */
function duel(candidat, tenant, graine) {
  let gagnees = 0;
  let jouees = 0;
  for (let k = 0; k < PARTIES; k++) {
    const seed = graine + Math.floor(k / 4);
    const decks = k % 4 < 2 ? ['demo-naruto', 'demo-sasuke'] : ['demo-sasuke', 'demo-naruto'];
    const candidatEnP1 = k % 2 === 0;
    const profils = candidatEnP1 ? { p1: candidat, p2: tenant } : { p1: tenant, p2: candidat };
    const w = partie(seed, profils, decks);
    if (!w) continue;
    jouees++;
    if ((w === 'p1') === candidatEnP1) gagnees++;
  }
  return jouees ? gagnees / jouees : 0;
}

// risqueIncline ne sert qu'aux niveaux simples.
const CLES = Object.keys(E.PROFIL_DIFFICILE).filter((k) => k !== 'risqueIncline');
let tenant = { ...E.PROFIL_DIFFICILE };
const tirage = rng(2026);
for (let it = 1; it <= ITER; it++) {
  const candidat = { ...tenant };
  const n = 1 + Math.floor(tirage() * 3);
  const changes = [];
  for (let i = 0; i < n; i++) {
    const cle = CLES[Math.floor(tirage() * CLES.length)];
    const f = Math.exp((tirage() - 0.5) * 1.2);
    candidat[cle] = Math.round(candidat[cle] * f * 1000) / 1000;
    changes.push(`${cle} ${tenant[cle]} → ${candidat[cle]}`);
  }
  const score = duel(candidat, tenant, 1000 * it);
  const garde = score >= 0.58;
  if (garde) tenant = candidat;
  console.log(`#${it} ${(score * 100).toFixed(0)} % ${garde ? 'GARDÉ' : 'rejeté'} : ${changes.join(', ')}`);
}
const final = duel(tenant, { ...E.PROFIL_BASE }, 99000);
console.log(`\nProfil final contre le profil de départ : ${(final * 100).toFixed(0)} % de victoires`);
console.log(JSON.stringify(tenant, null, 2));
writeFileSync(join(out, 'profil-difficile.json'), JSON.stringify(tenant, null, 2));
