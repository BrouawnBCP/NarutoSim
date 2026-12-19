// Vue « Rivalités » des statistiques : face-à-face classés contre chaque adversaire déjà rencontré.

import { useEffect, useState } from 'react';
import type { FormatPeriod } from '../cards/formats';
import { locale } from '../i18n';
import { loadRivals, winRate, type Rival } from '../net/ladder';

/** En dessous, un seul résultat ne fait pas encore une rivalité. */
const MIN_GAMES = 2;

const games = (r: Rival) => r.wins + r.losses;
const lead = (r: Rival) => r.wins - r.losses;

const GROUPS: {
  title: string;
  hint: string;
  tone: string;
  keep: (r: Rival) => boolean;
  sort: (a: Rival, b: Rival) => number;
}[] = [
  {
    title: '💀 Tes némésis',
    hint: 'Ils mènent le face-à-face : une revanche s’impose.',
    tone: 'bad',
    keep: (r) => lead(r) < 0,
    sort: (a, b) => lead(a) - lead(b) || games(b) - games(a),
  },
  {
    title: '⚖ À départager',
    hint: 'Égalité parfaite : la prochaine partie fera la différence.',
    tone: '',
    keep: (r) => lead(r) === 0,
    sort: (a, b) => games(b) - games(a),
  },
  {
    title: '🏆 Tes proies',
    hint: 'Tu mènes le face-à-face : ils vont vouloir leur revanche.',
    tone: 'good',
    keep: (r) => lead(r) > 0,
    sort: (a, b) => lead(b) - lead(a) || games(b) - games(a),
  },
];

export function Rivals({ period }: { period: FormatPeriod | null }) {
  const [rivals, setRivals] = useState<Rival[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const from = period?.from ?? null;
  const to = period?.to ?? null;

  useEffect(() => {
    let current = true;
    setRivals(null);
    setError(null);
    loadRivals(from, to)
      .then((list) => current && setRivals(list))
      .catch((err: unknown) => current && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      current = false;
    };
  }, [from, to]);

  if (error) return <p className="error">{error}</p>;
  if (!rivals) return <p className="status">Chargement…</p>;

  const known = rivals.filter((r) => games(r) >= MIN_GAMES);
  if (!known.length) {
    return (
      <p className="status">
        Pas encore de rivalité sur cette période : il faut au moins {MIN_GAMES} parties classées contre un même joueur.
      </p>
    );
  }

  return (
    <>
      {GROUPS.map((group) => {
        const list = known.filter(group.keep).sort(group.sort);
        if (!list.length) return null;
        return (
          <section key={group.title} className="stats-deck">
            <h2 className="stats-h2">{group.title}</h2>
            <p className="ladder-muted">{group.hint}</p>
            <table className="ladder-table stats-matchups">
              <thead>
                <tr>
                  <th>Joueur</th>
                  <th>Elo</th>
                  <th>V</th>
                  <th>D</th>
                  <th>Winrate</th>
                  <th>Dernier duel</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r, i) => (
                  <tr key={i}>
                    <td translate="no">{r.pseudo}</td>
                    <td>{r.elo}</td>
                    <td>{r.wins}</td>
                    <td>{r.losses}</td>
                    <td>
                      <span className={`stats-rate ${group.tone}`}>{winRate(r)}</span>
                    </td>
                    <td>
                      <span>{r.last_won ? 'Victoire' : 'Défaite'}</span>{' '}
                      <span className="ladder-muted">{new Date(r.last_at).toLocaleDateString(locale())}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
    </>
  );
}
