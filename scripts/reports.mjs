// Récupère les rapports de bug envoyés depuis le simulateur (table Supabase `bug_reports`).
//
//   npm run reports          → les 10 derniers rapports
//   npm run reports -- 3     → les 3 derniers
//   npm run reports -- id=42 → le rapport n° 42
//
// Chaque rapport est écrit dans reports/ (ignoré par git) : <id>.md (description, journal),
// <id>.json (état complet de la partie) et <id>.jpg (capture d'écran, s'il y en a une).
// Utilise la clé publique du site et le jeton secret BUG_REPORTS_TOKEN, lus dans .env.local
// (jamais la clé service_role). Le jeton se trouve dans la table `app_secrets` (voir schema.sql).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

function env(name) {
  if (process.env[name]) return process.env[name];
  if (!existsSync('.env.local')) return undefined;
  const line = readFileSync('.env.local', 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, '');
}

const url = env('VITE_SUPABASE_URL')?.replace(/\/(rest|auth)\/v1\/?$/, '').replace(/\/+$/, '');
const key = env('VITE_SUPABASE_ANON_KEY');
if (!url || !key) {
  console.error('VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY sont introuvables (.env.local).');
  process.exit(1);
}

const token = env('BUG_REPORTS_TOKEN');
if (!token) {
  console.error(
    'BUG_REPORTS_TOKEN est introuvable (.env.local). Dans Supabase → SQL Editor :\n' +
      "  select value from public.app_secrets where name = 'bug_reports';",
  );
  process.exit(1);
}

const arg = process.argv[2] ?? '10';
const byId = /^id=(\d+)$/i.exec(arg);
const params = byId
  ? { token, report_id: Number(byId[1]) }
  : { token, max_rows: Math.max(1, Math.min(50, Math.trunc(Number(arg)) || 10)) };

const res = await fetch(`${url}/rest/v1/rpc/get_bug_reports`, {
  method: 'POST',
  headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(params),
});
if (!res.ok) {
  console.error(`Erreur ${res.status} : ${await res.text()}`);
  process.exit(1);
}
const reports = await res.json();
if (!reports.length) {
  console.log('Aucun rapport.');
  process.exit(0);
}

mkdirSync('reports', { recursive: true });
for (const r of reports.reverse()) {
  const c = r.context ?? {};
  const lines = [
    `# Rapport n° ${r.id} — ${new Date(r.created_at).toLocaleString('fr-FR')}`,
    '',
    `- Auteur : ${r.author || '(anonyme)'}`,
    `- Partie : ${c.mode ?? '?'}, joueur ${c.me ?? '?'}, mode ${c.assisted ? 'assisté' : 'bac à sable'}, tour ${c.turn?.number ?? '?'} (${c.turn?.activePlayer ?? '?'}, phase ${c.turn?.phase ?? '?'})`,
    `- Capture : ${r.screenshot ? `reports/${r.id}.jpg` : 'aucune'}`,
    `- État complet : reports/${r.id}.json`,
    '',
    '## Description',
    '',
    r.description,
    '',
    '## Derniers messages du journal',
    '',
    ...(c.recentLog ?? []).map((l) => `- ${l}`),
    '',
  ];
  writeFileSync(`reports/${r.id}.md`, lines.join('\n'));
  writeFileSync(`reports/${r.id}.json`, JSON.stringify(c, null, 2));
  if (r.screenshot?.startsWith('data:image/')) {
    writeFileSync(`reports/${r.id}.jpg`, Buffer.from(r.screenshot.split(',')[1], 'base64'));
  }
  console.log(lines.slice(0, 13).join('\n'));
  console.log('-'.repeat(60));
}
console.log(`${reports.length} rapport(s) écrit(s) dans reports/.`);
