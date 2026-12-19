// « Statistiques personnelles » : winrate global, classé / classique, et par deck (Leader) contre
// chaque Leader adverse, sur une période de format (rotation + banlist, voir cards/formats.ts).

import { locale } from '../i18n';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { getCard } from '../cards/cardData';
import { formatPeriods, inPeriod } from '../cards/formats';
import { listMatches, type MatchRow } from '../net/history';
import { COLOR_LABELS } from './colorLabels';
import { LeaderIcon } from './DeckSelect';
import { Rivals } from './Rivals';

type Mode = 'all' | 'ranked' | 'casual';
const MODE_LABELS: Record<Mode, string> = { all: 'Toutes les parties', ranked: 'Classées', casual: 'Classiques' };

interface Tally {
  wins: number;
  losses: number;
}

function tally(rows: MatchRow[]): Tally {
  const wins = rows.filter((r) => r.won).length;
  return { wins, losses: rows.length - wins };
}

function pct(t: Tally): number | null {
  const n = t.wins + t.losses;
  return n ? Math.round((100 * t.wins) / n) : null;
}

function rateClass(t: Tally): string {
  const p = pct(t);
  return p === null ? 'stats-rate' : p >= 55 ? 'stats-rate good' : p < 45 ? 'stats-rate bad' : 'stats-rate';
}

/** « Monkey.D.Luffy Vert/Rouge » : nom du Leader suivi de ses couleurs. */
export function leaderLabel(code: string): string {
  const card = getCard(code);
  if (!card) return code || 'Leader inconnu';
  const colors = card.colors.map((c) => COLOR_LABELS[c] ?? c).join('/');
  // Certaines fiches ont le numéro collé au nom (« Trafalgar Law - OP14-001 »).
  const name = card.name.replace(/\s*[-–]\s*[A-Z]+\d*-\d+\s*$/, '');
  return colors ? `${name} ${colors}` : name;
}

function Rate({ t, empty = '—' }: { t: Tally; empty?: string }) {
  const p = pct(t);
  return <span className={rateClass(t)}>{p === null ? empty : `${p} %`}</span>;
}

function Tile({ title, rows }: { title: string; rows: MatchRow[] }) {
  const t = tally(rows);
  return (
    <div className="stats-tile">
      <span className="stats-tile-title">{title}</span>
      <Rate t={t} />
      <span className="ladder-muted">
        {t.wins} V / {t.losses} D
      </span>
    </div>
  );
}

const byMode = (rows: MatchRow[], mode: Mode) =>
  mode === 'all' ? rows : rows.filter((r) => r.ranked === (mode === 'ranked'));

/** Regroupe par clé, groupes triés du plus joué au moins joué. */
function groupBy(rows: MatchRow[], key: (r: MatchRow) => string): [string, MatchRow[]][] {
  const map = new Map<string, MatchRow[]>();
  for (const r of rows) map.set(key(r), [...(map.get(key(r)) ?? []), r]);
  return [...map.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
}

export function Stats({ nav, signedIn, onSignIn }: { nav: ReactNode; signedIn: boolean; onSignIn?: () => void }) {
  const periods = useMemo(() => formatPeriods(), []);
  const [rows, setRows] = useState<MatchRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [periodIdx, setPeriodIdx] = useState(0); // -1 : toutes les périodes
  const [mode, setMode] = useState<Mode>('all');
  const [view, setView] = useState<'decks' | 'rivals'>('decks');

  useEffect(() => {
    if (!signedIn) return;
    listMatches()
      .then(setRows)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [signedIn]);

  const period = periodIdx >= 0 ? periods[periodIdx] : null;
  const inRange = useMemo(
    () => (rows ?? []).filter((r) => !period || inPeriod(r.created_at, period)),
    [rows, period],
  );
  const shown = byMode(inRange, mode);
  const decks = groupBy(shown, (r) => r.my_leader);

  if (!signedIn) {
    return (
      <div className="app replays-page">
        {nav}
        <h1 className="page-title">Statistiques personnelles</h1>
        <p className="status">Connecte-toi pour voir tes statistiques.</p>
        {onSignIn && <button className="page-signin" onClick={onSignIn}>Se connecter</button>}
      </div>
    );
  }

  return (
    <div className="app replays-page">
      {nav}
      <h1 className="page-title">Statistiques personnelles</h1>
      {error && <p className="error">{error}</p>}

      {/* Conteneurs sans effet sur PC ; sur téléphone : totaux à gauche, détail à droite. */}
      <div className="ph-body stats-body">
      <div className="ph-side">
      <div className="stats-filters">
        <div className="stats-views">
          <button aria-pressed={view === 'decks'} onClick={() => setView('decks')}>
            Par deck
          </button>
          <button aria-pressed={view === 'rivals'} onClick={() => setView('rivals')}>
            ⚔ Rivalités
          </button>
        </div>
        <label>
          Période{' '}
          <select value={periodIdx} onChange={(e) => setPeriodIdx(Number(e.target.value))}>
            {periods.map((p, i) => (
              <option key={p.from} value={i}>
                {p.label}
              </option>
            ))}
            <option value={-1}>Toutes les périodes</option>
          </select>
        </label>
        {view === 'decks' && (
          <label>
            Parties{' '}
            <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
              {(Object.keys(MODE_LABELS) as Mode[]).map((m) => (
                <option key={m} value={m}>
                  {MODE_LABELS[m]}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {!rows && !error && <p className="status">Chargement…</p>}
      {rows && (
        <div className="stats-tiles">
          <Tile title="Global" rows={inRange} />
          <Tile title="Classées" rows={byMode(inRange, 'ranked')} />
          <Tile title="Classiques" rows={byMode(inRange, 'casual')} />
        </div>
      )}
      </div>
      <div className="ph-main">
      {view === 'rivals' ? <Rivals period={period} /> : <>
      {rows && shown.length === 0 && (
        <p className="status">Aucune partie en ligne terminée sur cette période{mode === 'all' ? '' : ' dans ce mode'}.</p>
      )}

      {decks.map(([leader, games]) => {
        const t = tally(games);
        return (
          <section key={leader} className="stats-deck">
            <header className="stats-deck-head">
              <LeaderIcon leader={leader} size={48} />
              <div className="stats-deck-title">
                <strong>{leaderLabel(leader)}</strong>
                <span className="ladder-muted">
                  {leader} · {games.length} partie{games.length > 1 ? 's' : ''}
                  {mode === 'all' &&
                    ` · classées ${tally(byMode(games, 'ranked')).wins}-${tally(byMode(games, 'ranked')).losses}` +
                      ` · classiques ${tally(byMode(games, 'casual')).wins}-${tally(byMode(games, 'casual')).losses}`}
                </span>
              </div>
              <span className="stats-deck-rate">
                <Rate t={t} /> <span className="ladder-muted">({t.wins} V / {t.losses} D)</span>
              </span>
            </header>
            <table className="ladder-table stats-matchups">
              <thead>
                <tr>
                  <th>Contre</th>
                  <th>Parties</th>
                  <th>V</th>
                  <th>D</th>
                  <th>Winrate</th>
                </tr>
              </thead>
              <tbody>
                {groupBy(games, (r) => r.opp_leader).map(([opp, vs]) => {
                  const m = tally(vs);
                  return (
                    <tr key={opp}>
                      <td className="stats-opp">
                        <LeaderIcon leader={opp} size={28} />
                        {leaderLabel(opp)}
                      </td>
                      <td>{vs.length}</td>
                      <td>{m.wins}</td>
                      <td>{m.losses}</td>
                      <td>
                        <Rate t={m} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        );
      })}

      {shown.length > 0 && (
        <section className="stats-deck">
          <h2 className="stats-h2">Dernières parties</h2>
          <ul className="stats-history">
            {shown.slice(0, 50).map((r) => (
              <li key={r.id} className={r.won ? 'result-win' : 'result-loss'}>
                <span className="ladder-muted">{new Date(r.created_at).toLocaleDateString(locale())}</span>
                <span>{leaderLabel(r.my_leader)}</span>
                <span className="ladder-muted">vs</span>
                <span>
                  {leaderLabel(r.opp_leader)}
                  {r.opp_name && <span className="ladder-muted"> ({r.opp_name})</span>}
                </span>
                <span className="ladder-muted">{r.ranked ? 'Classée' : 'Classique'}</span>
                <strong>{r.won ? 'Victoire' : 'Défaite'}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}
      </>}
      </div>
      </div>
    </div>
  );
}
