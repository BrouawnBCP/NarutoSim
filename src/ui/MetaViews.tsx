// Page « Méta », vues « Rangs » (Leaders classés S/A/B/C et fiche du Leader choisi) et
// « Évolution » (le classement rejoué tournoi après tournoi). Le barème des points est le nôtre :
// la place obtenue, pondérée par la taille du tournoi (Egman Events ne donne pas de taux de victoire).

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { cardImageUrl, getCard } from '../cards/cardData';
import { compareCards } from '../cards/deckList';
import { CardPreview } from './CardPreview';

export interface MetaDeck {
  id: string;
  leader: string;
  name: string;
  player: string;
  place: number;
  tournament: string;
  tournamentId: string;
  date: string;
  players: number;
  format: string;
  cards: Record<string, number>;
}

export interface MetaTournament {
  id: string;
  name: string;
  date: string;
  format: string;
  players: number;
  rounds: number | null;
  source: string;
  /** Leaders de tout le tournoi : [code, nombre] ('Other' = le reste). */
  field: [string, number][];
  /** Leaders du top cut. */
  topCut: [string, number][];
}

export const shortName = (code: string) => getCard(code)?.name.replace(/\s*[-–]\s*[A-Z]+\d*-\d+\s*$/, '') ?? code;

const points = (d: MetaDeck) => (d.place === 1 ? 10 : d.place === 2 ? 7 : d.place <= 4 ? 5 : 3) * Math.max(1, Math.log2(d.players / 16));

export interface LeaderRank {
  id: string;
  /** Listes du top, la meilleure en premier. */
  decks: MetaDeck[];
  score: number;
  wins: number;
}

export function rankLeaders(top: MetaDeck[]): LeaderRank[] {
  const by = new Map<string, MetaDeck[]>();
  for (const d of top) by.set(d.leader, [...(by.get(d.leader) ?? []), d]);
  return [...by.entries()]
    .map(([id, decks]) => ({
      id,
      decks: [...decks].sort((a, b) => points(b) - points(a) || b.date.localeCompare(a.date)),
      score: decks.reduce((a, d) => a + points(d), 0),
      wins: decks.filter((d) => d.place === 1).length,
    }))
    .sort((a, b) => b.score - a.score);
}

/** Part minimale du score du premier pour entrer dans un rang. */
const TIERS = [
  { id: 'S', min: 0.55 },
  { id: 'A', min: 0.28 },
  { id: 'B', min: 0.12 },
  { id: 'C', min: 0 },
];

const CORE_SHARE = 0.8;
const FLEX_SHARE = 0.3;
const FLEX_MAX = 12;

const image = (id: string) => {
  const c = getCard(id);
  return c ? cardImageUrl(c) : undefined;
};

export function MetaTiers({
  leaders,
  selected,
  onSelect,
  actions,
}: {
  leaders: LeaderRank[];
  selected: string;
  onSelect: (id: string) => void;
  /** Boutons de la meilleure liste du Leader choisi. */
  actions: (leader: LeaderRank) => ReactNode;
}) {
  /** Carte survolée (ou touchée), montrée en grand. */
  const [peek, setPeek] = useState<string | null>(null);
  const leader = leaders.find((l) => l.id === selected) ?? leaders[0];

  /** Part des listes qui jouent chaque carte, et nombre d'exemplaires moyen. */
  const usage = useMemo(() => {
    const by = new Map<string, { lists: number; copies: number }>();
    for (const d of leader.decks)
      for (const [id, n] of Object.entries(d.cards)) {
        const u = by.get(id) ?? { lists: 0, copies: 0 };
        by.set(id, { lists: u.lists + 1, copies: u.copies + n });
      }
    return [...by.entries()]
      .map(([id, u]) => ({ id, share: u.lists / leader.decks.length, copies: Math.round((10 * u.copies) / u.lists) / 10 }))
      .sort((a, b) => b.share - a.share || compareCards(a.id, b.id));
  }, [leader]);
  const core = usage.filter((c) => c.share >= CORE_SHARE);
  const flex = usage.filter((c) => c.share >= FLEX_SHARE && c.share < CORE_SHARE).slice(0, FLEX_MAX);

  const grid = (list: typeof usage) => (
    <div className="meta-usage">
      {list.map((c) => (
        <button key={c.id} onMouseEnter={() => setPeek(c.id)} onMouseLeave={() => setPeek(null)} onClick={() => setPeek(c.id)} title={`${getCard(c.id)?.name ?? c.id} (${c.id})`} translate="no">
          <img src={image(c.id)} alt={getCard(c.id)?.name ?? c.id} draggable={false} loading="lazy" />
          <b>
            {Math.round(c.share * 100)} % · ×{c.copies}
          </b>
        </button>
      ))}
    </div>
  );

  let above = Infinity;
  const best = leaders[0].score;

  return (
    <div className="meta-split">
      <div className="meta-tiers">
        {TIERS.map((t) => {
          const max = above;
          above = t.min;
          const inTier = leaders.filter((l) => l.score / best >= t.min && l.score / best < max);
          if (!inTier.length) return null;
          return (
            <div key={t.id} className={`meta-tier tier-${t.id.toLowerCase()}`}>
              <b translate="no">{t.id}</b>
              <div>
                {inTier.map((l) => (
                  <button key={l.id} className={l.id === leader.id ? 'on' : undefined} aria-pressed={l.id === leader.id} onClick={() => onSelect(l.id)} title={`${shortName(l.id)} (${l.id})`} translate="no">
                    <img src={image(l.id)} alt={shortName(l.id)} draggable={false} />
                    <i>{l.decks.length}</i>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        <p className="ladder-muted">Rang selon la place obtenue et la taille du tournoi. La pastille compte les listes en top 8.</p>
      </div>
      <aside className="meta-sheet">
        <h2 translate="no">{shortName(leader.id)}</h2>
        <p className="ladder-muted">
          <span>{`${leader.decks.length} en top 8`}</span> · <span>{leader.wins === 1 ? '1 victoire' : `${leader.wins} victoires`}</span> · <span translate="no">{leader.id}</span>
        </p>
        {actions(leader)}
        {core.length > 0 && (
          <>
            <h3>Le cœur du deck</h3>
            <p className="ladder-muted">Dans au moins 80 % des listes</p>
            {grid(core)}
          </>
        )}
        {flex.length > 0 && (
          <>
            <h3>Les choix libres</h3>
            <p className="ladder-muted">De 30 à 80 % des listes</p>
            {grid(flex)}
          </>
        )}
      </aside>
      {peek && (
        <div className="meta-peek">
          <CardPreview cardId={peek} />
        </div>
      )}
    </div>
  );
}

const RACE_ROWS = 10;
const RACE_STEP_MS = 900;
const COLORS: Record<string, { fill: string; label: string }> = {
  Red: { fill: '#e4572e', label: 'Rouge' },
  Green: { fill: '#3fae5a', label: 'Vert' },
  Blue: { fill: '#3f8fde', label: 'Bleu' },
  Purple: { fill: '#9b59d0', label: 'Violet' },
  Black: { fill: '#6b7391', label: 'Noir' },
  Yellow: { fill: '#f2c53d', label: 'Jaune' },
};

const paint = (id: string) => {
  const fills = (getCard(id)?.colors ?? []).map((c) => COLORS[c]?.fill ?? '#888');
  return fills.length > 1 ? `linear-gradient(90deg, ${fills.join(', ')})` : (fills[0] ?? '#888');
};

export function MetaRace({
  leaders,
  decks,
  tournaments,
  dateText,
  onTournament,
  onLeader,
}: {
  leaders: LeaderRank[];
  decks: MetaDeck[];
  tournaments: MetaTournament[];
  dateText: (iso: string) => string;
  onTournament: (id: string) => void;
  onLeader: (id: string) => void;
}) {
  const timeline = useMemo(() => [...tournaments].sort((a, b) => a.date.localeCompare(b.date)), [tournaments]);
  const [step, setStep] = useState(timeline.length - 1);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    if (step >= timeline.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setStep(step + 1), RACE_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, step, timeline.length]);

  /** Classement cumulé jusqu'au tournoi `last` compris. */
  const standing = (last: number) => {
    const ids = new Set(timeline.slice(0, last + 1).map((t) => t.id));
    const by = new Map<string, number>();
    for (const d of decks) if (ids.has(d.tournamentId)) by.set(d.leader, (by.get(d.leader) ?? 0) + points(d));
    return [...by.entries()].sort((a, b) => b[1] - a[1]);
  };
  const now = standing(step);
  const before = standing(step - 1).map(([id]) => id);
  const max = now[0]?.[1] ?? 1;
  const tournament = timeline[step];
  if (!tournament) return null;
  const winner = decks.find((d) => d.tournamentId === tournament.id && d.place === 1);

  return (
    <div className="meta-race">
      <div className="meta-timeline">
        <button
          className="ed-gold"
          onClick={() => {
            if (!playing && step >= timeline.length - 1) setStep(0);
            setPlaying(!playing);
          }}
        >
          {playing ? '⏸ Pause' : '▶ Rejouer'}
        </button>
        <input
          type="range"
          min={0}
          max={timeline.length - 1}
          value={step}
          aria-label="Tournoi"
          onChange={(e) => {
            setPlaying(false);
            setStep(Number(e.target.value));
          }}
        />
      </div>
      <h2>
        <span>{dateText(tournament.date)}</span> —{' '}
        <button className="meta-link" translate="no" onClick={() => onTournament(tournament.id)}>
          {tournament.name}
        </button>
      </h2>
      <p className="ladder-muted">
        <span>{`${tournament.players} joueurs`}</span>
        {winner && (
          <>
            {' · 🏆 '}
            <span translate="no">
              {winner.player} ({shortName(winner.leader)})
            </span>
          </>
        )}
      </p>
      <div className="meta-bars" style={{ '--rows': Math.min(RACE_ROWS, leaders.length) } as CSSProperties}>
        {leaders.map((l) => {
          const at = now.findIndex(([id]) => id === l.id);
          const shown = at >= 0 && at < RACE_ROWS;
          const was = before.indexOf(l.id);
          const moved = was < 0 ? null : was - at;
          // Deux Leaders du même nom : la couleur les distingue.
          const twin = leaders.some((o) => o.id !== l.id && shortName(o.id) === shortName(l.id));
          return (
            <button key={l.id} className={shown ? 'meta-bar' : 'meta-bar out'} style={{ '--at': shown ? at : RACE_ROWS - 1 } as CSSProperties} tabIndex={shown ? 0 : -1} aria-hidden={!shown} onClick={() => onLeader(l.id)}>
              <span className={`meta-move${moved === null ? ' new' : moved > 0 ? ' up' : moved < 0 ? ' down' : ''}`}>{moved === null ? '★' : moved > 0 ? `▲${moved}` : moved < 0 ? `▼${-moved}` : '–'}</span>
              <img src={image(l.id)} alt="" draggable={false} />
              <span className="meta-bar-name">
                <span translate="no">{shortName(l.id)}</span>
                {twin && <small>{(getCard(l.id)?.colors ?? []).map((c) => COLORS[c]?.label ?? c).join('/')}</small>}
              </span>
              <span className="meta-track">
                <span style={{ width: `${shown ? (100 * now[at][1]) / max : 0}%`, background: paint(l.id) }} />
              </span>
              <em>{shown ? `${Math.round(now[at][1])} pts` : ''}</em>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Onglet « Listes » : un bloc par tournoi, les trois premières listes en grand, les autres à côté. */
export function MetaPodiums({
  decks,
  tournaments,
  dateText,
  onDeck,
  onTournament,
}: {
  /** Listes déjà filtrées. */
  decks: MetaDeck[];
  tournaments: MetaTournament[];
  dateText: (iso: string) => string;
  onDeck: (deck: MetaDeck) => void;
  onTournament: (id: string) => void;
}) {
  const events = [...tournaments]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((t) => ({ t, list: decks.filter((d) => d.tournamentId === t.id).sort((a, b) => a.place - b.place) }))
    .filter((e) => e.list.length > 0);
  if (!events.length) return <p className="status">Aucune liste ne correspond.</p>;

  const place = (d: MetaDeck) => <b className={d.place <= 3 ? `meta-rank p${d.place}` : 'meta-rank'}>{d.place}</b>;

  return (
    <>
      {events.map(({ t, list }) => (
        <article key={t.id} className="meta-event">
          <header>
            <h2 translate="no">{t.name}</h2>
            <span className="ladder-muted">
              <span>{dateText(t.date)}</span> · <span>{`${t.players} joueurs`}</span>
            </span>
            <button onClick={() => onTournament(t.id)}>Voir le tournoi →</button>
          </header>
          <div className="meta-podium">
            {list.slice(0, 3).map((d) => (
              <button key={d.id} className="meta-winner" onClick={() => onDeck(d)}>
                <img src={image(d.leader)} alt="" draggable={false} loading="lazy" />
                <span>
                  {place(d)}
                  <span translate="no">
                    <strong>{shortName(d.leader)}</strong>
                    <small>{d.player}</small>
                  </span>
                </span>
              </button>
            ))}
            {list.length > 3 && (
              <div className="meta-others">
                {list.slice(3).map((d) => (
                  <button key={d.id} onClick={() => onDeck(d)}>
                    {place(d)}
                    <img src={image(d.leader)} alt="" draggable={false} loading="lazy" />
                    <span translate="no">
                      {shortName(d.leader)} <small>· {d.player}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </article>
      ))}
    </>
  );
}
