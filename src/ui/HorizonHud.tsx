// Habillage « Horizon » de l'écran de jeu : logo, plaques de joueur, boussole de tour
// et flèche d'attaque. Affichage seulement : aucune règle ici.

import { useEffect, useState, type ReactNode } from 'react';
import { cardImageUrl, getCard } from '../cards/cardData';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import { bindingOf, useShortcuts } from './shortcuts';
import { KeyName } from './ShortcutsDialog';

/** Boussole inspirée du dos des cartes. */
export function Logo() {
  return (
    <h1 className="logo">
      <svg viewBox="0 0 42 42" aria-hidden="true">
        <circle cx="21" cy="21" r="15" fill="none" stroke="#f2b84b" strokeWidth="2" />
        <circle cx="21" cy="21" r="19.5" fill="none" stroke="#f2b84b" strokeDasharray="1 4" />
        <path d="M36 3L25 23 21 21Z" fill="#ffe3a1" />
        <path d="M36 3L21 21 17 19Z" fill="#f2b84b" />
        <path d="M6 39L17 19 21 21Z" fill="#ff5a36" />
        <path d="M6 39L21 21 25 23Z" fill="#c22a12" />
        <circle cx="21" cy="21" r="3" fill="#080c22" />
      </svg>
      OP<span>Simu</span>
    </h1>
  );
}

/** Plaque d'un joueur : portrait du Leader, nom, main et deck, Vies restantes. */
export function PlayerPlate({ state, player, mine, bubble, children }: { state: GameState; player: PlayerId; mine?: boolean; bubble?: ReactNode; children?: ReactNode }) {
  const { name, zones, arts } = state.players[player];
  const leader = zones.leader[0] ? state.cards[zones.leader[0]] : undefined;
  const data = leader ? getCard(leader.cardId) : undefined;
  const portrait = data ? cardImageUrl(data, arts?.[data.id]) : undefined;
  const life = zones.life.length;
  const max = Math.max(data?.life ?? 0, life);
  const active = state.turn.activePlayer === player;
  return (
    <div className={`player-name ${mine ? 'mine' : 'theirs'}${active ? ' active' : ''}`}>
      <span className="medallion">
        <span style={portrait ? { backgroundImage: `url("${portrait}")` } : undefined} />
      </span>
      <div className="plate-info">
        <strong>{name}</strong>
        <small>
          Main {zones.hand.length} · Deck {zones.deck.length}
        </small>
        {max > 0 && (
          <span className="life-pips" role="img" aria-label={`${life} Vie(s) sur ${max}`}>
            {Array.from({ length: max }, (_, i) => (
              <i key={i} className={i < life ? undefined : 'lost'} />
            ))}
          </span>
        )}
        {children && <span className="plate-extra">{children}</span>}
      </div>
      {bubble}
    </div>
  );
}

const RING: [phase: string, name: string][] = [
  ['refresh', 'Redressement'],
  ['draw', 'Pioche'],
  ['don', 'DON!!'],
  ['main', 'Principale'],
  ['end', 'Fin'],
];

const point = (angle: number) => {
  const rad = (angle * Math.PI) / 180;
  return `${106 + 83 * Math.cos(rad)} ${106 + 83 * Math.sin(rad)}`;
};

/** Boussole : bouton « Fin du tour » entouré des phases (la phase en cours est allumée). */
export function TurnCompass({ phase, phaseName, mine, disabled, onEnd }: { phase: string | null; phaseName: string; mine: boolean; disabled: boolean; onEnd: () => void }) {
  const current = RING.findIndex(([p]) => p === phase);
  const key = bindingOf(useShortcuts(), 'endTurn');
  return (
    <div className={`compass${mine ? ' my-turn' : ''}`}>
      <svg viewBox="0 0 212 212" aria-hidden="true">
        <circle className="compass-face" cx="106" cy="106" r="102" />
        <circle className="compass-ticks" cx="106" cy="106" r="94" />
        {RING.map(([p, name], i) => {
          const start = -90 + i * 72 + 3;
          return (
            <path
              key={p}
              className={`compass-arc${i === current ? ' current' : i < current ? ' done' : ''}`}
              d={`M${point(start)}A83 83 0 0 1 ${point(start + 66)}`}
            >
              <title>{name}</title>
            </path>
          );
        })}
      </svg>
      <button className="end-turn" onClick={onEnd} disabled={disabled} title="Raccourci clavier">
        <span>
          Fin du
          <br />
          tour
        </span>
        <small>{phaseName}</small>
        {key && (
          <kbd className="key-space">
            <KeyName binding={key} />
          </kbd>
        )}
      </button>
    </div>
  );
}

interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Flèche de l'attaquant vers sa cible pendant un combat, recalculée quand les cartes bougent.
 * `preview` : la même, avant la déclaration, pendant la confirmation de la cible.
 */
export function BattleArrow({ state, preview }: { state: GameState; preview?: { attacker: string; target: string } | null }) {
  const attacker = state.battle?.attacker ?? preview?.attacker;
  const target = state.battle?.target ?? preview?.target;
  const [line, setLine] = useState<Line | null>(null);
  useEffect(() => {
    if (!attacker || !target) {
      setLine(null);
      return;
    }
    const measure = () => {
      const from = document.querySelector(`.playmat [data-uid="${attacker}"]`)?.getBoundingClientRect();
      const to = document.querySelector(`.playmat [data-uid="${target}"]`)?.getBoundingClientRect();
      if (!from || !to) return setLine(null);
      const next = {
        x1: from.left + from.width / 2,
        y1: from.top + from.height / 2,
        x2: to.left + to.width / 2,
        y2: to.top + to.height / 2,
      };
      setLine((old) => (old && old.x1 === next.x1 && old.y1 === next.y1 && old.x2 === next.x2 && old.y2 === next.y2 ? old : next));
    };
    measure();
    // Minuteur (et non requestAnimationFrame) : les cartes s'animent aussi dans un onglet en arrière-plan.
    const timer = window.setInterval(measure, 150);
    return () => window.clearInterval(timer);
  }, [attacker, target]);

  if (!line) return null;
  const { x1, y1, x2, y2 } = line;
  // Courbe : point de contrôle décalé sur le côté ; la pointe suit la fin de la courbe.
  const cx = (x1 + x2) / 2 - (y2 - y1) * 0.18;
  const cy = (y1 + y2) / 2 + (x2 - x1) * 0.18;
  const angle = Math.atan2(y2 - cy, x2 - cx);
  const back = (d: number, a = 0) => `${x2 - d * Math.cos(angle + a)} ${y2 - d * Math.sin(angle + a)}`;
  return (
    <svg className="battle-arrow" aria-hidden="true">
      <defs>
        <linearGradient id="battle-arrow-fill" gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
          <stop offset="0" stopColor="#ffb347" stopOpacity="0.1" />
          <stop offset="1" stopColor="#ff3d1f" />
        </linearGradient>
      </defs>
      <path className="battle-arrow-line" d={`M${x1} ${y1}Q${cx} ${cy} ${back(30)}`} />
      <path className="battle-arrow-head" d={`M${back(4)}L${back(44, 0.5)}L${back(44, -0.5)}Z`} />
    </svg>
  );
}
