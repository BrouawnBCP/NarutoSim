// Voile affiché sur la table pendant une coupure : compte à rebours et bouton pour renoncer.

import { useEffect, useState } from 'react';

interface ReconnectOverlayProps {
  /** Fin du délai. */
  until: number;
  /** Faux après un rechargement de page : c'est ce joueur qui revient. */
  waitingForOpponent: boolean;
  ranked: boolean;
  onLeave: () => void;
}

export function ReconnectOverlay({ until, waitingForOpponent, ranked, onLeave }: ReconnectOverlayProps) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  return (
    <div className="reconnect-overlay" role="alertdialog" aria-label="Reconnexion en cours">
      <div className="reconnect-box">
        <h2>{waitingForOpponent ? 'Connexion interrompue' : 'Reprise de la partie…'}</h2>
        <p className="reconnect-count" role="timer">
          {left} s
        </p>
        <p>
          {waitingForOpponent
            ? "En attente du retour de l'adversaire (vérifie aussi ta propre connexion)."
            : "Reconnexion à l'adversaire."}
        </p>
        {ranked && <p className="reconnect-note">Partie classée ou de tournoi : quitter maintenant compte comme une défaite.</p>}
        <button onClick={onLeave}>Quitter</button>
      </div>
    </div>
  );
}
