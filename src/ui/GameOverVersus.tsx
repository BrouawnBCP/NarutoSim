// Écran de fin de partie façon « VS » : les deux panneaux de l'écran de début de partie se
// referment sur le plateau, le gagnant ressort, et en partie classée l'Elo de chacun défile
// jusqu'à sa nouvelle valeur. « Regarder la table » rouvre les panneaux.

import { useEffect, useState } from 'react';
import { cardImageUrl, getCard } from '../cards/cardData';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import { leaderTint, PirateShip } from './Duel';
import { fx } from './useCombatFx';

/** Elo d'un joueur avant le match et sa variation (null tant que le résultat n'est pas validé). */
export interface EloLine {
  before: number;
  delta: number | null;
}

/** Fermeture des panneaux et chute du « VS » avant d'afficher le résultat. */
const CLOSE_MS = 1300;
/** Ouverture des panneaux (doit correspondre au CSS .vs-screen.opening). */
const OPEN_MS = 750;
/** Durée du défilement de l'Elo. */
const COUNT_MS = 1200;

function EloCount({ line }: { line: EloLine }) {
  const [shown, setShown] = useState(line.before);
  useEffect(() => {
    if (line.delta === null) {
      setShown(line.before);
      return;
    }
    const delta = line.delta;
    const start = Date.now();
    // Minuteur plutôt que requestAnimationFrame (suspendu dans un onglet en arrière-plan).
    const t = setInterval(() => {
      const k = Math.min(1, (Date.now() - start) / COUNT_MS);
      const eased = 1 - (1 - k) ** 3;
      setShown(Math.round(line.before + delta * eased));
      if (k >= 1) clearInterval(t);
    }, 30);
    return () => clearInterval(t);
  }, [line.before, line.delta]);

  return (
    <div className="elo">
      <span className="elo-line">
        <b>{shown}</b>
        {line.delta === null ? (
          <em>…</em>
        ) : (
          <em className={line.delta >= 0 ? 'up' : 'down'}>
            {line.delta >= 0 ? '▲ +' : '▼ −'}
            {Math.abs(line.delta)}
          </em>
        )}
      </span>
      <small>Elo</small>
    </div>
  );
}
export function GameOverVersus({
  state,
  me,
  elo,
  rankedNote,
  onLeave,
  leaveLabel = "Retour à l'accueil",
  onClose,
}: {
  /** Texte du bouton de sortie (match de tournoi : retour au tournoi). */
  leaveLabel?: string;
  state: GameState;
  me: PlayerId;
  /** Partie classée : Elo de chaque joueur (null hors classé). */
  elo?: Record<PlayerId, EloLine> | null;
  /** Information sur la validation du résultat classé (en attente, contesté…). */
  rankedNote?: string | null;
  onLeave: () => void;
  onClose: () => void;
}) {
  const over = state.gameOver;
  const opponent: PlayerId = me === 'p1' ? 'p2' : 'p1';
  const [stage, setStage] = useState<'closing' | 'result'>('closing');
  const [opening, setOpening] = useState(false);
  // Le ralenti du dernier coup (voir useCombatFx) se joue avant l'écran de fin.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setReady(true), Math.max(0, fx.outroUntil - performance.now()));
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const t = setTimeout(() => setStage('result'), reduced ? 0 : CLOSE_MS);
    return () => clearTimeout(t);
  }, [ready]);

  if (!over || !ready) return null;
  const won = over.winner === me;

  const watchTable = () => {
    if (opening) return;
    setOpening(true);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setTimeout(onClose, reduced ? 0 : OPEN_MS);
  };

  const side = (p: PlayerId, position: 'left' | 'right') => {
    const player = state.players[p];
    const leaderUid = player.zones.leader[0];
    const card = getCard(state.cards[leaderUid]?.cardId ?? state.lobby.decks[p]?.leader ?? '');
    const arts = player.arts ?? state.lobby.decks[p]?.arts;
    const winner = stage === 'result' && over.winner === p;
    const loser = stage === 'result' && over.winner !== p;
    return (
      <div className={`duel-side ${position}${winner ? ' winner' : ''}${loser ? ' loser' : ''}`} style={leaderTint(card?.id)}>
        <div className="duel-player">
          {card && <img className="duel-art" src={cardImageUrl(card, arts?.[card.id])} alt={card.name} draggable={false} />}
          <strong className="duel-name">{player.name}</strong>
          <span className="duel-leader">{card?.name ?? '?'}</span>
          {stage === 'result' && elo && <EloCount line={elo[p]} />}
        </div>
      </div>
    );
  };

  return (
    <div className={`duel duel-end${opening ? ' opening' : ''}`} role="dialog" aria-label="Fin de partie" aria-live="polite">
      {side(me, 'left')}
      {side(opponent, 'right')}
      <div className="duel-horizon" />
      <PirateShip toward={stage === 'result' ? (won ? 'left' : 'right') : null} />
      <div className="duel-footer">
        {stage === 'result' && (
          <>
            <p className={`duel-outcome ${won ? 'won' : 'lost'}`}>{won ? 'Victoire !' : 'Défaite'}</p>            <p className="vs-status">
              {state.players[over.winner].name} gagne la partie — {over.reason}.
            </p>
            {rankedNote && <p className="vs-status vs-note">{rankedNote}</p>}
            <div className="vs-choice">
              <button className="lobby-lock" onClick={onLeave} autoFocus disabled={opening}>
                {leaveLabel}
              </button>
              <button className="vs-second" onClick={watchTable} disabled={opening}>
                Regarder la table
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
