// Fenêtre « Main test » de l'éditeur de deck : tirer une main de départ (mulligan, Vies,
// pioches tour par tour) et lire les chances de voir les cartes voulues.

import { useRef, useState } from 'react';
import { cardImageUrl, getCard, type CardData } from '../cards/cardData';
import { drawOdds, HAND_SIZE, seenAtTurn } from '../cards/deckOdds';
import { leaderEffect, leaderOdds } from '../cards/leaderOdds';
import { hasTiming, keywordsOf } from '../legacy-op/rules/cardRules';
import { CardPreview } from './CardPreview';
import { useDialogOpen } from './inTour';

/** Tours proposés pour les colonnes « Si n Vies ». */
const LATER_TURNS = [3, 4, 5, 6, 7, 8];
/** Vies prises par l'adversaire. */
const LIVES = [0, 1, 2];
const MAX_DON = 10;

interface Props {
  /** Codes du deck (hors Leader), dans l'ordre d'affichage. */
  codes: string[];
  cards: Record<string, number>;
  arts?: Record<string, string>;
  leader: string;
  onClose: () => void;
}

export function DeckTest({ codes, cards, arts, leader, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<'hand' | 'odds'>('hand');
  /** Le joueur commence (pas de pioche au premier tour) : partagé par les deux onglets. */
  const [first, setFirst] = useState(true);
  const [hovered, setHovered] = useState<string | null>(null);
  useDialogOpen(dialog);

  return (
    <dialog ref={dialog} className="import-dialog decktest" onClose={onClose} aria-label="Tester le deck">
      <header>
        <div className="decktest-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'hand'} className={tab === 'hand' ? 'on' : undefined} onClick={() => setTab('hand')}>
            Main test
          </button>
          <button role="tab" aria-selected={tab === 'odds'} className={tab === 'odds' ? 'on' : undefined} onClick={() => setTab('odds')}>
            Probabilités
          </button>
        </div>
        <div className="decktest-tabs" role="group" aria-label="Ordre de jeu">
          <button className={first ? 'on' : undefined} aria-pressed={first} onClick={() => setFirst(true)}>
            Je commence
          </button>
          <button className={first ? undefined : 'on'} aria-pressed={!first} onClick={() => setFirst(false)}>
            Je joue second
          </button>
        </div>
        <button onClick={() => dialog.current?.close()} aria-label="Fermer">
          ✕
        </button>
      </header>
      <div className="decktest-body">
        <CardPreview cardId={hovered} imageId={hovered ? arts?.[hovered] : undefined} />
        {/* Les deux onglets restent montés : on retrouve sa main après un détour par les chances. */}
        <div className="decktest-main" hidden={tab !== 'hand'}>
          {/* Changer d'ordre de jeu change les pioches : nouvelle partie. */}
          <TestHand key={String(first)} codes={codes} cards={cards} arts={arts} leader={leader} first={first} onHover={setHovered} />
        </div>
        <div className="decktest-main" hidden={tab !== 'odds'}>
          <Odds codes={codes} cards={cards} arts={arts} leader={leader} first={first} onHover={setHovered} />
        </div>
      </div>
    </dialog>
  );
}

// ---------- Main test ----------

interface Game {
  /** Deck mélangé : la main de départ est au début. */
  pile: string[];
  mulligan: boolean;
  /** Tour en cours ; 0 tant que la main de départ n'est pas gardée. */
  turn: number;
}

function shuffled(list: string[]): string[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function TestHand({
  codes,
  cards,
  arts,
  leader,
  first,
  onHover,
}: Omit<Props, 'onClose'> & { first: boolean; onHover: (code: string | null) => void }) {
  const deal = (): Game => ({
    pile: shuffled(codes.flatMap((code) => Array<string>(cards[code]).fill(code))),
    mulligan: false,
    turn: 0,
  });
  const [game, setGame] = useState(deal);

  const { pile, turn } = game;
  const life = getCard(leader)?.life ?? 5;
  // Après la main de départ : les cartes de Vie, puis les pioches.
  const drawCount = turn ? seenAtTurn(turn, first) - HAND_SIZE : 0;
  const drawStart = HAND_SIZE + life;
  const opening = pile.slice(0, HAND_SIZE);
  const draws = pile.slice(drawStart, drawStart + drawCount);
  const hand = [...opening, ...draws];
  const don = turn ? Math.min(MAX_DON, 2 * turn - (first ? 1 : 0)) : 0;
  const canDraw = drawStart + drawCount < pile.length;

  return (
    <>
      <p className="decktest-status" role="status">
        {turn === 0
          ? game.mulligan
            ? 'Nouvelle main (mulligan utilisé).'
            : 'Main de départ.'
          : `Tour ${turn} · ${don} DON!! · ${hand.length} cartes vues · ${life} Vies posées`}
      </p>
      <div className="decktest-hand">
        {hand.map((code, i) => {
          const card = getCard(code);
          return (
            <span
              key={`${code}-${i}`}
              className={`decktest-card${draws.length > 0 && i === hand.length - 1 ? ' last' : ''}`}
              tabIndex={0}
              onMouseEnter={() => onHover(code)}
              onFocus={() => onHover(code)}
            >
              {card && <img src={cardImageUrl(card, arts?.[code])} alt={`${card.name} (${code})`} />}
            </span>
          );
        })}
      </div>
      <div className="decktest-actions">
        {turn === 0 ? (
          <>
            <button className="builder-save" onClick={() => setGame({ ...game, turn: 1 })}>
              Garder
            </button>
            <button disabled={game.mulligan} onClick={() => setGame({ ...deal(), mulligan: true })}>
              Mulligan
            </button>
          </>
        ) : (
          <button className="builder-save" disabled={!canDraw} onClick={() => setGame({ ...game, turn: turn + 1 })}>
            Tour suivant
          </button>
        )}
        <button onClick={() => setGame(deal())}>Nouvelle main</button>
      </div>
    </>
  );
}

// ---------- Probabilités ----------

const GROUPS: { label: string; test: (c: CardData) => boolean }[] = [
  { label: 'Contre +2000', test: (c) => c.counter === 2000 },
  { label: 'Carte avec Contre', test: (c) => !!c.counter },
  { label: 'Événement [Counter]', test: (c) => c.category === 'event' && hasTiming(c, 'Counter') },
  { label: 'Blocker', test: (c) => keywordsOf(c).includes('Blocker') },
  { label: 'Trigger', test: (c) => hasTiming(c, 'Trigger') },
  ...[1, 2, 3, 4, 5].map((cost) => ({
    label: `Personnage coût ${cost}`,
    test: (c: CardData) => c.category === 'character' && c.cost === cost,
  })),
];

function percent(p: number): string {
  if (p > 0 && p < 0.005) return '<1 %';
  if (p < 1 && p > 0.995) return '>99 %';
  return `${Math.round(p * 100)} %`;
}

function Odds({
  codes,
  cards,
  arts,
  leader,
  first,
  onHover,
}: Pick<Props, 'codes' | 'cards' | 'arts' | 'leader'> & { first: boolean; onHover: (code: string | null) => void }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [min, setMin] = useState(1);
  const [mulligan, setMulligan] = useState(false);
  const [turn, setTurn] = useState(3);
  const [useLeader, setUseLeader] = useState(true);
  /** Résultats déjà simulés (une simulation par ligne et par nombre de Vies prises). */
  const memo = useRef(new Map<string, number[]>());

  const size = codes.reduce((s, code) => s + cards[code], 0);
  const count = (list: string[]) => list.reduce((s, code) => s + cards[code], 0);

  const leaderCard = getCard(leader);
  const life = leaderCard?.life ?? 5;
  const effect = leaderEffect(leader);
  const ofType = (code: string) => !!effect?.type && !!getCard(code)?.subTypes.includes(effect.type);
  const typed = count(codes.filter(ofType));

  /** Chances d'une ligne : départ, tours 1 et 2, puis le tour choisi selon les Vies prises. */
  const odds = (list: string[]): number[] => {
    const copies = count(list);
    const opening = drawOdds(size, copies, HAND_SIZE, min, mulligan);
    if (!effect || !useLeader) {
      return [
        opening,
        ...[1, 2].map((t) => drawOdds(size, copies, seenAtTurn(t, first), min, mulligan)),
        ...LIVES.map((taken) => drawOdds(size, copies, seenAtTurn(turn, first) + Math.min(taken, life), min, mulligan)),
      ];
    }
    const deck = { size, copies, typed, both: count(list.filter(ofType)), life };
    const run = (taken: number) => {
      const key = JSON.stringify([leader, deck, first, turn, taken, min, mulligan]);
      let result = memo.current.get(key);
      if (!result) {
        result = leaderOdds(effect, deck, { first, turn, taken, min, mulligan });
        memo.current.set(key, result);
      }
      return result;
    };
    const later = LIVES.map((taken) => run(Math.min(taken, life)));
    return [opening, later[0][0], later[0][1], ...later.map((r) => r[turn - 1])];
  };

  const row = (key: string, label: string, list: string[], className?: string) => (
    <tr key={key} className={className}>
      <th scope="row">{label}</th>
      <td className="copies">{count(list)}</td>
      {odds(list).map((p, i) => (
        <td key={i} style={{ '--p': p } as React.CSSProperties}>
          {percent(p)}
        </td>
      ))}
    </tr>
  );

  return (
    <>
      <div className="decktest-options">
        <label>
          Au moins
          <select value={min} onChange={(e) => setMin(Number(e.target.value))}>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n} carte{n > 1 ? 's' : ''}
              </option>
            ))}
          </select>
        </label>
        <label title="Si la main de départ ne contient pas ce que tu cherches, tu la remélanges">
          <input type="checkbox" checked={mulligan} onChange={(e) => setMulligan(e.target.checked)} />
          Mulligan si je ne l'ai pas au départ
        </label>
      </div>
      <p className="decktest-hint">Clique sur des cartes pour calculer les chances d'en voir au moins une partie.</p>
      <div className="decktest-picks">
        {codes.map((code) => {
          const card = getCard(code);
          const on = selected.includes(code);
          return (
            <button
              key={code}
              className={on ? 'picked' : undefined}
              aria-pressed={on}
              title={`${card?.name ?? code} (${code}) ×${cards[code]}`}
              onClick={() => setSelected(on ? selected.filter((c) => c !== code) : [...selected, code])}
              onMouseEnter={() => onHover(code)}
              onFocus={() => onHover(code)}
            >
              {card && <img src={cardImageUrl(card, arts?.[code])} alt={`${card.name} (${code})`} loading="lazy" />}
              <small>×{cards[code]}</small>
            </button>
          );
        })}
      </div>
      {leaderCard && (
        <div className="decktest-leader" onMouseEnter={() => onHover(leader)}>
          <img src={cardImageUrl(leaderCard, arts?.[leader])} alt={`${leaderCard.name} (${leader})`} />
          <div>
            <strong translate="no">{leaderCard.name}</strong>
            {effect ? (
              <>
                <label>
                  <input type="checkbox" checked={useLeader} onChange={(e) => setUseLeader(e.target.checked)} />
                  Compter l'effet du Leader
                </label>
                <p className="decktest-hint">{effect.note}</p>
                {effect.type && (
                  <p className="decktest-hint">
                    Type {effect.type} : {typed} cartes sur {size}.
                  </p>
                )}
              </>
            ) : (
              <p className="decktest-hint">
                Effet du Leader non compté : il ne fait pas piocher ni chercher de façon prévisible.
              </p>
            )}
          </div>
        </div>
      )}
      <table className="decktest-table">
        <thead>
          <tr>
            <th rowSpan={2} />
            <th rowSpan={2} scope="col">Ex.</th>
            <th rowSpan={2} scope="col">Départ</th>
            {[1, 2].map((t) => (
              <th key={t} rowSpan={2} scope="col">
                Tour {t}
              </th>
            ))}
            <th colSpan={LIVES.length} scope="colgroup">
              <select value={turn} onChange={(e) => setTurn(Number(e.target.value))} aria-label="Tour étudié">
                {LATER_TURNS.map((t) => (
                  <option key={t} value={t}>
                    Tour {t}
                  </option>
                ))}
              </select>
            </th>
          </tr>
          <tr>
            <th scope="col">Si 0 Vie</th>
            <th scope="col">Si 1 Vie</th>
            <th scope="col">Si 2 Vies</th>
          </tr>
        </thead>
        <tbody>
          {selected.length > 0 && row('selection', 'Ta sélection', selected.filter((c) => cards[c]), 'selection')}
          {GROUPS.map((g) => {
            const list = codes.filter((code) => { const c = getCard(code); return !!c && g.test(c); });
            return list.length ? row(g.label, g.label, list) : null;
          })}
        </tbody>
      </table>
      <p className="decktest-hint">
        « Si 1 Vie » : l'adversaire t'a pris 1 Vie avant ce tour, et la carte est allée dans ta main. Les effets de
        recherche et de pioche des autres cartes ne sont pas comptés.
      </p>
    </>
  );
}
