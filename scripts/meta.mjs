// Instantané des decks de tournois récents (Egman Events) -> public/meta.json.
// L'API publique du deckbuilder d'Egman (CORS ouvert, mais 4 Mo pour tout l'historique) est lue ici
// (`npm run meta`) : le site ne charge que le petit fichier produit. À relancer de temps en temps,
// puis commiter. Options : `npm run meta -- tournaments=16 top=8 all=64 min=64`.

import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split('=')));
const TOURNAMENTS = Number(args.tournaments ?? 16);
const ALL = Number(args.all ?? 64); // listes gardées par tournoi (page du tournoi ; la liste générale montre le haut)
const MIN_PLAYERS = Number(args.min ?? 64);
const SOURCE = 'https://deckbuilder.egmanevents.com';

const res = await fetch(`${SOURCE}/api/tournaments/optcg`, { headers: { 'user-agent': 'opsimu-meta-snapshot' } });
if (!res.ok) throw new Error(`API Egman : HTTP ${res.status}`);
const all = await res.json();

/** « OP18-021:1,OP08-067:4,… » (adresse du deckbuilder) -> cartes hors Leader, ou null. */
function readList(url, leader) {
  const raw = new URL(url).searchParams.get('deck');
  if (!raw) return null;
  const cards = {};
  for (const part of raw.split(',')) {
    const m = part.match(/^([A-Z0-9]+-\d+):(\d+)$/);
    if (!m) return null;
    if (m[1] === leader) continue;
    cards[m[1]] = (cards[m[1]] ?? 0) + Number(m[2]);
  }
  return Object.values(cards).reduce((a, b) => a + b, 0) === 50 ? cards : null;
}

const chosen = all
  .filter((t) => t.player_count >= MIN_PLAYERS && (t.tournament_results ?? []).some((r) => r.deck_list_url?.length))
  .sort((a, b) => b.start_date.localeCompare(a.start_date))
  .slice(0, TOURNAMENTS);
console.log(`${all.length} tournois lus, ${chosen.length} retenus`);

const decks = [];
const tournaments = [];
for (const t of chosen) {
  const results = [...t.tournament_results].filter((r) => r.deck_list_url?.length && r.deck_type).sort((a, b) => a.placement - b.placement);
  let kept = 0;
  for (const r of results) {
    if (kept >= ALL) break;
    let cards = null;
    try {
      cards = readList(r.deck_list_url[0], r.deck_type);
    } catch {
      /* adresse inattendue : ignorée */
    }
    if (!cards) continue;
    kept++;
    decks.push({
      id: r.id,
      leader: r.deck_type,
      name: '',
      player: r.player_name ?? '',
      place: r.placement,
      tournament: t.tournament_name,
      tournamentId: t.id,
      date: t.start_date,
      players: t.player_count,
      format: t.format,
      cards,
    });
  }
  tournaments.push({
    id: t.id,
    name: t.tournament_name,
    date: t.start_date,
    format: t.format,
    players: t.player_count,
    rounds: t.rounds,
    source: t.source ?? '',
    field: (t.leader_breakdown ?? []).map((x) => [x.deck_type, x.count]),
    topCut: (t.top_cut_breakdown ?? []).map((x) => [x.deck_type, x.count]),
  });
  console.log(`${t.start_date} ${t.tournament_name} (${t.format}, ${t.player_count}) : ${kept} listes`);
}

try {
  // Mêmes données qu'avant : on ne réécrit pas (évite un commit par jour pour la seule date).
  const old = JSON.parse(readFileSync('public/meta.json', 'utf8'));
  if (JSON.stringify(old.decks) === JSON.stringify(decks) && JSON.stringify(old.tournaments) === JSON.stringify(tournaments)) {
    console.log('Aucun changement.');
    process.exit(0);
  }
} catch {
  /* pas de fichier précédent */
}
mkdirSync('public', { recursive: true });
writeFileSync('public/meta.json', JSON.stringify({ updated: new Date().toISOString().slice(0, 10), source: SOURCE, decks, tournaments }));
console.log(`${decks.length} decks écrits dans public/meta.json`);
