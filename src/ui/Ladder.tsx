// « Classement » : Elo des joueurs en parties classées (lecture publique, voir net/ladder.ts).

import { useEffect, useState, type ReactNode } from 'react';
import type { Account } from '../net/account';
import { loadLeaderboard, loadMyRating, START_ELO, winRate, type Rating } from '../net/ladder';

export function Ladder({ account, nav, onSignIn }: { account: Account | null; nav: ReactNode; onSignIn?: () => void }) {
  const [rows, setRows] = useState<Rating[] | null>(null);
  const [mine, setMine] = useState<{ rating: Rating; rank: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fail = (err: unknown) => setError(err instanceof Error ? err.message : String(err));
    loadLeaderboard().then(setRows).catch(fail);
    if (account) loadMyRating().then(setMine).catch(fail);
  }, [account]);

  return (
    <div className="app replays-page">
      {nav}
      <h1 className="page-title">Classement</h1>
      {error && <p className="error">{error}</p>}

      {/* Conteneurs sans effet sur PC ; sur téléphone : ma place à gauche, le tableau à droite. */}
      <div className="ph-body ladder-body">
      <div className="ph-side">
      {mine && (
        <div className="ladder-me">
          <strong>{mine.rating.pseudo}</strong>
          <span className="ladder-elo">{mine.rating.elo} Elo</span>
          <span>{mine.rank ? `Rang ${mine.rank}` : 'Pas encore classé'}</span>
          <span>
            {mine.rating.wins} V / {mine.rating.losses} D ({winRate(mine.rating)})
          </span>
          <span className="ladder-muted">Meilleur : {mine.rating.peak}</span>
        </div>
      )}
      {!account && <p className="status">Connecte-toi pour avoir un classement (tout le monde commence à {START_ELO} Elo).</p>}
      {!account && onSignIn && <button className="page-signin" onClick={onSignIn}>Se connecter</button>}

      {!rows && !error && <p className="status">Chargement…</p>}
      {rows && rows.length === 0 && <p className="status">Personne n'a encore joué de partie classée.</p>}
      {rows && rows.length >= 3 && (
        // Podium : deuxième, premier, troisième.
        <ol className="ladder-podium" aria-label="Podium">
          {[1, 0, 2].map((i) => (
            <li key={rows[i].user_id} className={`rank-${i + 1}`}>
              <span>
                {i + 1}. {rows[i].pseudo || '—'}
              </span>
              <b>{rows[i].elo} Elo</b>
            </li>
          ))}
        </ol>
      )}
      </div>
      <div className="ph-main">
      {rows && rows.length > 0 && (
        <table className="ladder-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Joueur</th>
              <th>Elo</th>
              <th>V</th>
              <th>D</th>
              <th>Victoires</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.user_id} className={r.user_id === account?.id ? 'ladder-mine' : undefined}>
                <td>{i + 1}</td>
                <td>{r.pseudo || '—'}</td>
                <td className="ladder-elo">{r.elo}</td>
                <td>{r.wins}</td>
                <td>{r.losses}</td>
                <td>{winRate(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      </div>
      </div>
    </div>
  );
}
