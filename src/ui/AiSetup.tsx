// Avant une partie contre l'IA : son deck, son niveau et son rythme.

import { useState } from 'react';
import { AI_DECKS, type AiDeck } from '../ai/decks';
import type { AiLevel } from '../ai/player';
import { AI_LEVELS, AI_SPEEDS, type AiSpeed } from '../ai/useAiOpponent';
import { cardImageUrl, getCard } from '../cards/cardData';

export function AiSetup({
  ready,
  fixed,
  level,
  onLevel,
  speed,
  onSpeed,
  onStart,
  onClose,
}: {
  /** Base de cartes chargée. */
  ready: boolean;
  /** Deck imposé (page « Méta ») : pas de choix de deck. */
  fixed?: AiDeck;
  level: AiLevel;
  onLevel: (level: AiLevel) => void;
  speed: AiSpeed;
  onSpeed: (speed: AiSpeed) => void;
  onStart: (deck: AiDeck) => void;
  onClose: () => void;
}) {
  /** Identifiant du deck choisi, ou null pour un tirage au sort. */
  const [chosen, setChosen] = useState<string | null>(null);
  const decks = fixed ? [fixed] : AI_DECKS;
  const start = () => onStart(fixed ?? AI_DECKS.find((d) => d.id === chosen) ?? AI_DECKS[Math.floor(Math.random() * AI_DECKS.length)]);

  return (
    <div className="lobby-backdrop">
      <section className="lobby ai-setup" role="dialog" aria-label="Partie contre l'IA">
        <h2>Contre l'IA</h2>
        <div className="ai-options" role="group" aria-label="Niveau de l'IA">
          {AI_LEVELS.map((l) => (
            <button key={l.id} className={level === l.id ? 'selected' : undefined} aria-pressed={level === l.id} onClick={() => onLevel(l.id)}>
              {l.label}
            </button>
          ))}
        </div>
        <p className="lobby-wait ai-hint">{AI_LEVELS.find((l) => l.id === level)!.hint}</p>
        {!ready ? (
          <p className="lobby-wait">Chargement de la base de cartes…</p>
        ) : (
          <ul className="lobby-decks" role="listbox" aria-label="Deck de l'IA">
            {decks.map((d) => {
              const leader = getCard(d.id);
              return (
                <li key={d.id}>
                  <button role="option" aria-selected={!!fixed || chosen === d.id} className={fixed || chosen === d.id ? 'selected' : undefined} onClick={() => setChosen(d.id)}>
                    <span className="deck-art">{leader ? <img src={cardImageUrl(leader)} alt="" draggable={false} /> : <b>?</b>}</span>
                    <span className="lobby-deck-name">
                      <strong translate="no">{leader?.name ?? d.id}</strong>
                      <small translate="no">{d.id}</small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="ai-options">
          {!fixed && (
            <button className={chosen === null ? 'selected' : undefined} aria-pressed={chosen === null} onClick={() => setChosen(null)}>
              Deck au hasard
            </button>
          )}
          <select value={speed} onChange={(e) => onSpeed(e.target.value as AiSpeed)} aria-label="Rythme de l'IA">
            {AI_SPEEDS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="lobby-actions">
          <button className="lobby-lock" disabled={!ready} onClick={start}>
            Commencer
          </button>
          <button className="link" onClick={onClose}>
            Annuler
          </button>
        </div>
      </section>
    </div>
  );
}
