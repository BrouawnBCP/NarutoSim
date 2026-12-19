// Avant-partie d'une salle à deux : choix du deck parmi les decks enregistrés, verrouillage,
// puis lancer de dés pour savoir qui commence.

import { useEffect, useState } from 'react';
import { cardImageUrl, getCard } from '../cards/cardData';
import { deckToText, deckWarnings, parseDeckList, type ParsedDeck } from '../cards/deckList';
import { deckSize, getDeckStore, type SavedDeck } from '../cards/deckStore';
import type { GameState, LockedDeck, PlayerId } from '../legacy-op/game/types';
import { CardPreview } from './CardPreview';
import { DeckImport } from './DeckImport';
import { Die, leaderTint, PirateShip } from './Duel';

/** Dernier usage de chaque deck dans ce navigateur, pour proposer d'abord les derniers joués. */
const USE_KEY = 'opsimu.deckUse';
function deckUse(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(USE_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}
function noteDeckUse(id: string) {
  localStorage.setItem(USE_KEY, JSON.stringify({ ...deckUse(), [id]: Date.now() }));
}
/** Decks affichés d'emblée ; les autres derrière « Afficher plus ». */
const RECENT_DECKS = 4;

/** Petite icône du Leader : le haut de la carte, recadré. */
export function LeaderIcon({ leader, imageId, size = 44 }: { leader: string; imageId?: string; size?: number }) {
  const card = getCard(leader);
  return card ? (
    <img className="leader-icon" src={cardImageUrl(card, imageId)} alt={card.name} style={{ width: size, height: size }} />
  ) : (
    <span className="leader-icon empty" style={{ width: size, height: size }}>
      ?
    </span>
  );
}

interface DeckSelectProps {
  state: GameState;
  me: PlayerId;
  /** Verrouille le deck choisi : il est chargé à la table et annoncé à l'adversaire. */
  onLock: (deck: ParsedDeck, name: string, arts?: Record<string, string>, sleeve?: string) => void;
}

/** Choix et verrouillage du deck pour la partie, avec l'état de l'adversaire. */
export function DeckSelect({ state, me, onLock }: DeckSelectProps) {
  const [saved, setSaved] = useState<SavedDeck[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const opponent: PlayerId = me === 'p1' ? 'p2' : 'p1';
  const mine = state.lobby.decks[me];
  const theirs = state.lobby.decks[opponent];

  useEffect(() => {
    getDeckStore()
      .list()
      .then((list) => {
        const use = deckUse();
        const sorted = [...list].sort((a, b) => (use[b.id] ?? 0) - (use[a.id] ?? 0));
        setSaved(sorted);
        setChosen(sorted.find((d) => d.leader && deckSize(d) > 0)?.id ?? null);
      })
      .catch((err: unknown) => {
        setSaved([]);
        setError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  const lockSaved = (id = chosen) => {
    const d = saved?.find((s) => s.id === id);
    if (!d) return;
    const parsed = parseDeckList(deckToText(d.leader, d.cards));
    if (parsed.errors.length) {
      setError(parsed.errors.join(' '));
      return;
    }
    noteDeckUse(d.id);
    onLock(parsed, d.name, d.arts, d.sleeve);
  };

  return (
    <div className="lobby-backdrop">
      <section className="lobby" aria-label="Choix du deck">
        <h2>Choisis ton deck</h2>

        <div className="lobby-players">
          <PlayerStatus label={`${state.players[me].name} (toi)`} deck={mine} />
          <span className="lobby-vs">VS</span>
          {/* Le deck adverse reste secret jusqu'à ce que les deux joueurs aient verrouillé. */}
          <PlayerStatus label={state.players[opponent].name} deck={theirs} hidden />
        </div>

        {mine ? (
          <p className="lobby-wait">{theirs ? 'Les deux decks sont prêts…' : `En attente du choix de ${state.players[opponent].name}…`}</p>
        ) : (
          <>
            {saved === null && <p className="lobby-wait">Chargement de tes decks…</p>}
            {saved && saved.length === 0 && (
              <p className="lobby-wait">Aucun deck enregistré : crée-en un dans « Mes decks », ou colle une liste ci-dessous.</p>
            )}
            {saved && saved.length > 0 && (
              <>
                <ul className="lobby-decks" role="listbox" aria-label="Mes decks">
                  {saved.slice(0, showAll ? saved.length : RECENT_DECKS).map((d, i) => {
                    const warnings = d.leader ? deckWarnings(d.leader, d.cards) : ['Pas de Leader.'];
                    const playable = !!d.leader && deckSize(d) > 0;
                    const leader = getCard(d.leader);
                    return (
                      <li key={d.id} className={i >= RECENT_DECKS ? 'more' : undefined}>
                        <button
                          role="option"
                          aria-selected={chosen === d.id}
                          className={chosen === d.id ? 'selected' : undefined}
                          disabled={!playable}
                          onClick={() => setChosen(d.id)}
                          onDoubleClick={() => playable && lockSaved(d.id)}
                          title={warnings.join('\n') || 'Deck valide'}
                        >
                          <span className="deck-art">
                            {leader ? <img src={cardImageUrl(leader, d.arts?.[d.leader])} alt={leader.name} draggable={false} /> : <b>?</b>}
                          </span>
                          <span className="lobby-deck-name">
                            <strong>{d.name}</strong>
                            <small>
                              {deckSize(d)} cartes{warnings.length > 0 ? ' · à vérifier' : ' · valide'}
                            </small>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {saved.length > RECENT_DECKS && (
                  <button className="lobby-more" onClick={() => setShowAll((s) => !s)} aria-expanded={showAll}>
                    {showAll ? 'Afficher moins' : `Afficher plus (${saved.length - RECENT_DECKS})`}
                  </button>
                )}
              </>
            )}
            {error && <p className="lobby-error">{error}</p>}

            <div className="lobby-actions">
              <button className="lobby-lock" disabled={!chosen} onClick={() => lockSaved()}>
                Verrouiller ce deck
              </button>
              <button className="link" onClick={() => setPasteOpen((o) => !o)}>
                {pasteOpen ? 'Masquer la liste' : 'Ou coller une liste'}
              </button>
            </div>
            {pasteOpen && (
              <div className="lobby-paste">
                <DeckImport onLoad={(deck, arts) => onLock(deck, `Liste de ${state.players[me].name}`, arts)} />
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function PlayerStatus({ label, deck, hidden }: { label: string; deck?: LockedDeck; hidden?: boolean }) {
  return (
    <div className={`lobby-player${deck ? ' ready' : ''}`}>
      <LeaderIcon leader={deck && !hidden ? deck.leader : ''} imageId={hidden ? undefined : deck?.arts?.[deck.leader]} size={56} />
      <strong>{label}</strong>
      <span>{deck ? (hidden ? '🔒 Deck verrouillé' : `🔒 ${deck.name}`) : 'Choisit son deck…'}</span>
    </div>
  );
}

// ---------- Lancer de dés ----------

// ---------- Mulligan ----------

/**
 * Main de départ : la garder, ou mulligan (une seule fois, tout ou rien : toute la main retourne
 * dans le deck, mélange, 5 nouvelles cartes). Les cartes de Vie sont posées après la décision.
 */
export function MulliganScreen({
  state,
  me,
  onDecide,
  onDone,
}: {
  state: GameState;
  me: PlayerId;
  onDecide: (redraw: boolean) => void;
  onDone: () => void;
}) {
  const opponent: PlayerId = me === 'p1' ? 'p2' : 'p1';
  const mine = state.lobby.mulligan?.[me];
  const theirs = state.lobby.mulligan?.[opponent];
  const starting = state.lobby.startingPlayer;
  const hand = state.players[me].zones.hand.map((uid) => state.cards[uid]);
  const arts = state.players[me].arts;
  /** Carte survolée, affichée en grand sur le côté (comme en pleine partie). */
  const [hovered, setHovered] = useState<string | null>(null);

  return (
    <div className="lobby-backdrop">
      <div className="mulligan-layout">
        <CardPreview cardId={hovered} imageId={hovered ? arts?.[hovered] : undefined} />
      <section className="lobby mulligan" aria-label="Main de départ">
        <h2>Ta main de départ</h2>
        <p className="lobby-wait">
          {starting === me ? 'Tu joues en premier.' : `${state.players[starting ?? opponent].name} joue en premier.`}{' '}
          {mine
            ? mine === 'redrawn'
              ? 'Voici ta nouvelle main.'
              : 'Tu gardes cette main.'
            : 'Tu peux faire un seul mulligan : toute la main retourne dans le deck, puis tu repioches 5 cartes.'}
        </p>

        <div className="mulligan-hand">
          {hand.map((card, i) => {
            const data = getCard(card.cardId);
            return data ? (
              <img
                key={card.uid}
                src={cardImageUrl(data, arts?.[data.id])}
                alt={`${data.name} (${data.id})`}
                style={{ animationDelay: `${i * 70}ms` }}
                draggable={false}
                tabIndex={0}
                onMouseEnter={() => setHovered(data.id)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(data.id)}
                onBlur={() => setHovered(null)}
              />
            ) : null;
          })}
        </div>

        {!mine ? (
          <div className="vs-choice">
            <button className="lobby-lock" onClick={() => onDecide(false)} autoFocus>
              Garder cette main
            </button>
            <button className="vs-second" onClick={() => onDecide(true)}>
              Mulligan (5 nouvelles cartes)
            </button>
          </div>
        ) : theirs ? (
          <button className="lobby-lock" onClick={onDone} autoFocus>
            À la table !
          </button>
        ) : (
          <p className="lobby-wait">En attente de la décision de {state.players[opponent].name}…</p>
        )}
      </section>
      </div>
    </div>
  );
}

/** Durée de l'entrée des Leaders et du « VS » avant le lancer de dés. */
const INTRO_MS = 1300;
/** Durée minimale du roulement des dés. */
const ROLL_MS = 1700;
/** Temps de lecture du résultat avant l'ouverture des panneaux. */
const READ_MS = 1500;
/** Durée de l'ouverture des panneaux (doit correspondre au CSS .vs-screen.opening). */
const OPEN_MS = 750;

/**
 * Écran « VS » façon jeu de combat, juste après le double verrouillage : les deux Leaders entrent
 * de chaque côté, le « VS » s'abat au centre, puis les dés roulent sous chaque Leader et
 * s'arrêtent sur les valeurs tirées par l'hôte.
 */
export function VersusScreen({
  state,
  me,
  onChooseFirst,
  onOpening,
  onDone,
  elo,
}: {
  state: GameState;
  me: PlayerId;
  /** Partie classée : Elo de chaque joueur au moment de l'appariement (sinon absent). */
  elo?: Record<PlayerId, number> | null;
  /** Le gagnant des dés choisit qui commence. */
  onChooseFirst: (first: PlayerId) => void;
  /** Début de l'ouverture des panneaux : l'écran suivant (mulligan) se place derrière. */
  onOpening: () => void;
  /** Ouverture terminée : l'écran VS disparaît. */
  onDone: () => void;
}) {
  const opponent: PlayerId = me === 'p1' ? 'p2' : 'p1';
  const dice = state.lobby.dice;
  const starting = state.lobby.startingPlayer;
  const [opening, setOpening] = useState(false);

  /** Les deux panneaux s'écartent le long de la diagonale, révélant l'écran de mulligan. */
  const open = () => {
    if (opening) return;
    setOpening(true);
    onOpening();
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    setTimeout(onDone, reduced ? 0 : OPEN_MS);
  };

  // Une fois le premier joueur choisi, on laisse le temps de lire le résultat, puis on ouvre.
  useEffect(() => {
    if (!starting || opening) return;
    const t = setTimeout(open, READ_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [starting, opening]);
  const [stage, setStage] = useState<'intro' | 'rolling' | 'done'>('intro');
  const [rollStart, setRollStart] = useState(0);

  // Entrée des Leaders, puis début du roulement.
  useEffect(() => {
    const t = setTimeout(() => {
      setStage('rolling');
      setRollStart(Date.now());
    }, INTRO_MS);
    return () => clearTimeout(t);
  }, []);

  // Les dés roulent au moins ROLL_MS, et jusqu'à ce que le résultat de l'hôte soit arrivé.
  useEffect(() => {
    if (stage !== 'rolling') return;
    const spin = setInterval(() => {
      if (dice && Date.now() - rollStart >= ROLL_MS) setStage('done');
    }, 90);
    return () => clearInterval(spin);
  }, [stage, dice, rollStart]);

  const shown = stage === 'done' && dice ? { p1: dice.p1, p2: dice.p2 } : { p1: 1, p2: 1 };

  const side = (p: PlayerId, position: 'left' | 'right') => {
    const locked = state.lobby.decks[p];
    const card = getCard(locked?.leader ?? '');
    const winner = stage === 'done' && dice?.first === p;
    return (
      <div className={`duel-side ${position}${winner ? ' winner' : ''}${stage === 'done' && !winner ? ' loser' : ''}`} style={leaderTint(locked?.leader)}>
        <div className="duel-player">
          {card && <img className="duel-art" src={cardImageUrl(card, locked?.arts?.[card.id])} alt={card.name} draggable={false} />}
          <strong className="duel-name">{state.players[p].name}</strong>
          <span className="duel-leader">
            {card?.name ?? '?'}
            {locked?.name ? ` · ${locked.name}` : ''}
          </span>
          {elo && (
            <span className="elo">
              <b>{elo[p]}</b>
              <small>Elo</small>
            </span>
          )}
        </div>
      </div>
    );
  };

  const dieOf = (p: PlayerId, position: 'left' | 'right') => (
    <div className={stage === 'done' && dice?.first === p ? 'duel-die won' : 'duel-die'}>
      <Die value={shown[p]} rolling={stage === 'rolling'} side={position} />
    </div>
  );

  return (
    <div className={`duel${opening ? ' opening' : ''}`} role="dialog" aria-label="Face-à-face et lancer de dés" aria-live="polite">
      {side(me, 'left')}
      {side(opponent, 'right')}
      {elo && <div className="duel-ranked">Partie classée — l'Elo est en jeu</div>}
      <div className="duel-center">
        <div className="duel-vs" aria-hidden="true">
          VS
        </div>
        {stage !== 'intro' && (
          <div className="duel-dice">
            {dieOf(me, 'left')}
            {dieOf(opponent, 'right')}
          </div>
        )}
      </div>
      <div className="duel-horizon" />
      <PirateShip toward={stage === 'done' && dice ? (dice.first === me ? 'left' : 'right') : null} />
      <div className="duel-footer">        {stage === 'intro' && <p className="vs-status">Les decks sont verrouillés !</p>}
        {stage === 'rolling' && <p className="vs-status">Les dés roulent…</p>}
        {stage === 'done' && dice && !starting && dice.first === me && (
          <>
            <p className="vs-status result">Tu gagnes le lancer ! Qui commence ?</p>
            <div className="vs-choice">
              <button className="lobby-lock" onClick={() => onChooseFirst(me)} autoFocus>
                Je commence
              </button>
              <button className="vs-second" onClick={() => onChooseFirst(opponent)}>
                Laisser commencer {state.players[opponent].name}
              </button>
            </div>
          </>
        )}
        {stage === 'done' && dice && !starting && dice.first !== me && (
          <p className="vs-status result">
            {state.players[dice.first].name} gagne le lancer et choisit qui commence…
          </p>
        )}
        {stage === 'done' && starting && (
          <>
            <p className="vs-status result">
              {starting === me ? 'Tu commences la partie !' : `${state.players[starting].name} commence la partie !`}
            </p>
            <button className="lobby-lock" onClick={open} autoFocus disabled={opening}>
              Voir ma main
            </button>
          </>
        )}
      </div>
    </div>
  );
}
