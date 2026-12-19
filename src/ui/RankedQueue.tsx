// Recherche d'une partie classée : la file d'attente est interrogée toutes les 2 secondes
// (voir net/ladder.ts) jusqu'à ce qu'un adversaire d'Elo proche soit trouvé.

import { useEffect, useRef, useState } from 'react';
import { joinQueue, leaveQueue, pollQueue, toRankedMatch, type QueueStatus, type RankedMatch } from '../net/ladder';
import { sfxMatchFound } from './sfx';

const POLL_MS = 2000;
/** Pause pour lire le nom de l'adversaire avant d'aller à la table. */
const FOUND_DELAY_MS = 1500;

export function RankedQueue({ onMatched, onCancel }: { onMatched: (m: RankedMatch) => void; onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<QueueStatus | null>(null);
  const [found, setFound] = useState<RankedMatch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  // Fonctions à jour pour les minuteurs.
  const onMatchedRef = useRef(onMatched);
  onMatchedRef.current = onMatched;
  const matchedRef = useRef(false);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const handle = (s: QueueStatus) => {
      if (stopped) return;
      const match = toRankedMatch(s);
      if (match) {
        matchedRef.current = true;
        setFound(match);
        sfxMatchFound();
        timer = setTimeout(() => onMatchedRef.current(match), FOUND_DELAY_MS);
        return;
      }
      setStatus(s);
      // L'adversaire est parti au même moment, ou on a été retiré de la file : on recommence.
      const next = s.status === 'cancelled' || s.status === 'idle' ? joinQueue : pollQueue;
      timer = setTimeout(() => void next().then(handle, fail), POLL_MS);
    };
    const fail = (err: unknown) => {
      if (stopped) return;
      setError(err instanceof Error ? err.message : String(err));
      timer = setTimeout(() => void pollQueue().then(handle, fail), POLL_MS * 2);
    };
    joinQueue().then(handle, fail);
    const leave = () => {
      if (!matchedRef.current) void leaveQueue().catch(() => undefined);
    };
    window.addEventListener('pagehide', leave);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, []);

  useEffect(() => {
    if (found) return;
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [found]);

  const minutes = Math.floor(elapsed / 60);
  const seconds = String(elapsed % 60).padStart(2, '0');

  return (
    <dialog ref={dialog} className="account-dialog ranked-queue" onCancel={(e) => (e.preventDefault(), !found && onCancel())}>
      <header>
        <h2>Partie classée</h2>
      </header>
      {found ? (
        <div className="ranked-found">
          <p>Adversaire trouvé !</p>
          <p>
            <strong>{found.opponent}</strong> ({found.opponentElo} Elo)
          </p>
          <p className="ranked-muted">{found.role === 'p1' ? 'Création de la salle…' : 'Connexion à la salle…'}</p>
        </div>
      ) : (
        <div className="ranked-search">
          <div className="ranked-spinner" aria-hidden />
          <p>Recherche d'un adversaire… {minutes}:{seconds}</p>
          {status?.my_elo != null && (
            <p className="ranked-muted">
              Ton Elo : {status.my_elo}
              {status.tolerance != null && ` — écart accepté : ±${status.tolerance}`}
            </p>
          )}
          {error && <p className="error">{error}</p>}
          <footer>
            <button type="button" onClick={onCancel}>
              Annuler
            </button>
          </footer>
        </div>
      )}
    </dialog>
  );
}
