// « Méta » : trois onglets (rangs des Leaders, évolution, listes) sur les tournois récents, decks
// importables en un clic ou affrontables contre l'IA, et une page par tournoi (résumé, camemberts, listes). Les données viennent d'un
// instantané d'Egman Events (public/meta.json, généré par `npm run meta`, rafraîchi chaque jour par
// .github/workflows/meta.yml).

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { locale } from '../i18n';
import { cardImageUrl, getCard } from '../cards/cardData';
import { compareCards, deckToText } from '../cards/deckList';
import { CardPreview } from './CardPreview';
import { getDeckStore, newDeckId } from '../cards/deckStore';
import { copyText } from './clipboard';
import { LeaderIcon } from './DeckSelect';
import { leaderLabel } from './Stats';
import { MetaPodiums, MetaRace, MetaTiers, rankLeaders, shortName, type MetaDeck, type MetaTournament } from './MetaViews';
import type { AiDeck } from '../ai/decks';

interface MetaFile {
  updated: string;
  source: string;
  decks: MetaDeck[];
  tournaments?: MetaTournament[];
}

/** Dans la liste générale, seules les places du haut sont montrées (le reste est dans la page du tournoi). */
const TOP_PLACES = 8;

/** Catégories de tournoi, reconnues au nom (la première qui correspond). */
const CATEGORIES: { id: string; label: string; test: RegExp }[] = [
  { id: 'chinoize', label: 'ChinoizeCup', test: /chinoize/i },
  { id: 'regional', label: 'Regionals', test: /regional/i },
  { id: 'treasure', label: 'Treasure Cup', test: /treasure cup/i },
  { id: 'champ', label: 'Championships', test: /championship|\bCS\b|season/i },
];
const categoryOf = (name: string) => CATEGORIES.find((c) => c.test.test(name))?.id ?? 'other';

const TROPHY: Record<number, { color: string; label: string }> = {
  1: { color: '#f5c542', label: 'Or' },
  2: { color: '#c9d1da', label: 'Argent' },
  3: { color: '#cd7f32', label: 'Bronze' },
};

function Trophy({ place }: { place: number }) {
  const t = TROPHY[place];
  if (!t) return null;
  return (
    <svg className="meta-trophy" viewBox="0 0 24 24" width="18" height="18" aria-label={`Trophée ${t.label}`} role="img">
      <path fill={t.color} stroke="rgba(0,0,0,0.45)" strokeWidth="0.8" d="M6 3h12v3h3v2.5a4 4 0 0 1-4 4h-.4A5.5 5.5 0 0 1 13 15.4V18h3v3H8v-3h3v-2.6a5.5 5.5 0 0 1-3.6-2.9H7a4 4 0 0 1-4-4V6h3V3Zm0 5H5v.5a2 2 0 0 0 1.3 1.9A12 12 0 0 1 6 8Zm12 0c0 .8-.1 1.6-.3 2.4A2 2 0 0 0 19 8.500V8h-1Z" />
    </svg>
  );
}

const PALETTE = ['#e4572e', '#4f9dde', '#59c36a', '#f5c542', '#a463d8', '#ec7fb0', '#2fc4b2', '#ff9f43', '#9ad0f5', '#c7a15a'];
const OTHER_COLOR = '#6b7280';

/** Camembert (anneau SVG) et sa légende : Leaders et part de chacun. */
function Donut({ title, data }: { title: string; data: [string, number][] }) {
  const total = data.reduce((a, [, n]) => a + n, 0);
  if (!total) return null;
  let start = 0;
  const parts = data.map(([code, n], i) => {
    const pct = (100 * n) / total;
    const part = { code, n, pct, from: start, color: code === 'Other' ? OTHER_COLOR : PALETTE[i % PALETTE.length] };
    start += pct;
    return part;
  });
  return (
    <section className="meta-donut">
      <h3>{title}</h3>
      <div className="meta-donut-body">
        <svg viewBox="0 0 42 42" width="150" height="150" role="img" aria-label={title}>
          {parts.map((p) => (
            <circle key={p.code} cx="21" cy="21" r="15.9155" fill="none" stroke={p.color} strokeWidth="7" strokeDasharray={`${p.pct} ${100 - p.pct}`} strokeDashoffset={25 - p.from} />
          ))}
          <text x="21" y="22.5" textAnchor="middle" fontSize="6" fill="currentColor">
            {total}
          </text>
        </svg>
        <ul>
          {parts.map((p) => (
            <li key={p.code}>
              <i style={{ background: p.color }} />
              <span translate="no">{p.code === 'Other' ? '' : shortName(p.code)}</span>
              {p.code === 'Other' && <span>Autres</span>}
              <b>
                {p.n} · {Math.round(p.pct)} %
              </b>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Aperçu en image d'une liste : Leader puis cartes triées, avec leur nombre d'exemplaires. */
function DeckPreview({ deck, state, onSave, onCopy, onFight, onEdit, onClose }: { deck: MetaDeck; state?: 'saving' | 'saved'; onSave: () => void; onCopy: () => void; onFight: () => void; onEdit: () => void; onClose: () => void }) {
  const [hovered, setHovered] = useState<string | null>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const codes = Object.keys(deck.cards).sort(compareCards);
  const thumb = (id: string, count?: number) => {
    const c = getCard(id);
    return (
      <span key={id} className="meta-thumb" onMouseEnter={() => setHovered(id)} onMouseLeave={() => setHovered(null)} title={`${c?.name ?? id} (${id})`}>
        {c && <img src={cardImageUrl(c)} alt={`${c.name} (${id})`} draggable={false} loading="lazy" />}
        {count !== undefined && <b>×{count}</b>}
      </span>
    );
  };
  return (
    <div className="meta-modal" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="meta-modal-box" onClick={(e) => e.stopPropagation()}>
        <header>
          <div>
            <strong translate="no">{leaderLabel(deck.leader)}</strong>
            <span className="ladder-muted">
              {' '}
              · <span translate="no">{deck.player}</span> · #{deck.place} · <span translate="no">{deck.tournament}</span>
            </span>
          </div>
          <button className="ed-ghost" onClick={onClose}>
            Fermer
          </button>
        </header>
        <div className="meta-modal-body">
          <div className="meta-modal-big">
            <CardPreview cardId={hovered ?? deck.leader} />
          </div>
          <div className="meta-modal-grid">
            {thumb(deck.leader)}
            {codes.map((id) => thumb(id, deck.cards[id]))}
          </div>
        </div>
        <footer>
          {state === 'saved' ? (
            <button className="ed-gold" onClick={onEdit}>
              Ouvrir mes decks
            </button>
          ) : (
            <button className="ed-gold" onClick={onSave} disabled={state === 'saving'}>
              {state === 'saving' ? 'Enregistrement…' : 'Importer'}
            </button>
          )}
          <button onClick={onFight}>Affronter avec l'IA</button>
          <button onClick={onCopy}>Copier la liste</button>
        </footer>
      </div>
    </div>
  );
}

const PLACES = [
  { max: 1, label: 'Vainqueurs' },
  { max: 4, label: 'Top 4' },
  { max: TOP_PLACES, label: 'Top 8' },
];

type Tab = 'tiers' | 'race' | 'lists';
const TABS: { id: Tab; label: string; en?: string }[] = [
  { id: 'tiers', label: 'Rangs', en: 'Tiers' },
  { id: 'race', label: 'Évolution' },
  { id: 'lists', label: 'Listes' },
];

export function Meta({ nav, storage, onEdit, onFight }: { nav: ReactNode; storage: string; onEdit: () => void; onFight: (deck: AiDeck) => void }) {
  const [data, setData] = useState<MetaFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leader, setLeader] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [maxPlace, setMaxPlace] = useState(TOP_PLACES);
  /** Tournoi ouvert (id), ou null pour la liste générale. */
  const [open, setOpen] = useState<string | null>(null);
  /** Decks déjà enregistrés pendant cette visite (id de liste) ou en cours. */
  const [saved, setSaved] = useState<Record<string, 'saving' | 'saved'>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<MetaDeck | null>(null);
  const [tab, setTab] = useState<Tab>('tiers');
  /** Leader montré dans la fiche (le premier du classement par défaut). */
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/meta.json')
      .then((r) => (r.ok ? (r.json() as Promise<MetaFile>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, []);

  const topDecks = useMemo(() => (data?.decks ?? []).filter((d) => d.place <= TOP_PLACES), [data]);

  const ranks = useMemo(() => rankLeaders(topDecks), [topDecks]);

  /** Catégories présentes dans les données, avec leur nombre de decks. */
  const categories = useMemo(() => {
    const n = new Map<string, number>();
    for (const d of topDecks) n.set(categoryOf(d.tournament), (n.get(categoryOf(d.tournament)) ?? 0) + 1);
    return [...CATEGORIES.map((c) => ({ id: c.id, label: c.label })), { id: 'other', label: 'Autres' }].filter((c) => n.has(c.id)).map((c) => ({ ...c, n: n.get(c.id) ?? 0 }));
  }, [topDecks]);

  /** Listes de l'onglet « Listes », filtres et recherche (joueur, tournoi, Leader ou carte jouée) appliqués. */
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const found = (d: MetaDeck) =>
      [d.player, d.tournament, ...[d.leader, ...Object.keys(d.cards)].map((id) => getCard(id)?.name ?? id)].some((text) => text.toLowerCase().includes(q));
    return topDecks.filter((d) => d.place <= maxPlace && (!leader || d.leader === leader) && (!category || categoryOf(d.tournament) === category) && (!q || found(d)));
  }, [topDecks, leader, category, query, maxPlace]);

  const save = async (d: MetaDeck) => {
    setSaved((s) => ({ ...s, [d.id]: 'saving' }));
    setNotice(null);
    try {
      await getDeckStore().save({
        id: newDeckId(),
        name: `${leaderLabel(d.leader)} — ${d.player}`.slice(0, 60),
        leader: d.leader,
        cards: d.cards,
        updatedAt: Date.now(),
      });
      setSaved((s) => ({ ...s, [d.id]: 'saved' }));
      setNotice(`Deck enregistré ${storage}.`);
    } catch (err) {
      setSaved((s) => {
        const { [d.id]: _gone, ...rest } = s;
        return rest;
      });
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const copy = async (d: MetaDeck) => {
    if (await copyText(deckToText(d.leader, d.cards), 'Copie cette liste :')) setNotice('Liste copiée dans le presse-papiers.');
  };

  const fight = (d: MetaDeck) => onFight({ id: d.leader, list: deckToText(d.leader, d.cards) });

  const importButton = (d: MetaDeck) =>
    saved[d.id] === 'saved' ? (
      <button className="ed-gold" onClick={onEdit}>
        Ouvrir mes decks
      </button>
    ) : (
      <button className="ed-gold" onClick={() => void save(d)} disabled={saved[d.id] === 'saving'}>
        {saved[d.id] === 'saving' ? 'Enregistrement…' : 'Importer'}
      </button>
    );

  const showLeader = (id: string) => {
    setPicked(id);
    setTab('tiers');
  };

  const dateText = (iso: string) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });

  const row = (d: MetaDeck) => (
    <li key={d.id} className="meta-deck">
      <span className={`meta-place${d.place <= 3 ? ` p${d.place}` : ''}`}>
        <Trophy place={d.place} />
        <b>{d.place}</b>
      </span>
      <LeaderIcon leader={d.leader} size={48} />
      <div className="meta-info">
        <strong translate="no">{leaderLabel(d.leader)}</strong>
        <span className="ladder-muted" translate="no">
          {d.player}
        </span>
      </div>
      <div className="meta-actions">
        {importButton(d)}
        <button onClick={() => setPreview(d)}>Aperçu</button>
        <button onClick={() => void copy(d)}>Copier la liste</button>
      </div>
    </li>
  );

  const previewModal = preview && (
    <DeckPreview
      deck={preview}
      state={saved[preview.id]}
      onSave={() => void save(preview)}
      onCopy={() => void copy(preview)}
      onFight={() => fight(preview)}
      onEdit={onEdit}
      onClose={() => setPreview(null)}
    />
  );

  const header = (
    <div className="meta-head">
      <h1>Méta</h1>
      <p className="ladder-muted">
        Les meilleurs decks des tournois récents (Egman Events).
        {data && <> Mise à jour : {dateText(data.updated)}.</>}
      </p>
    </div>
  );

  const tournament = open ? data?.tournaments?.find((t) => t.id === open) : undefined;
  if (data && tournament) {
    const decks = data.decks.filter((d) => d.tournamentId === tournament.id).sort((a, b) => a.place - b.place);
    const winner = decks.find((d) => d.place === 1);
    return (
      <div className="app replays-page meta-page">
        {nav}
        <div className="meta-head">
          <button className="ed-ghost" onClick={() => setOpen(null)}>
            ← Retour à la méta
          </button>
          <h1 translate="no">{tournament.name}</h1>
          <p className="ladder-muted">
            {dateText(tournament.date)} · <span translate="no">{tournament.format}</span> · {tournament.players} joueurs
            {tournament.rounds ? <> · {tournament.rounds} rondes</> : null}
            {winner && (
              <>
                {' · '}Vainqueur : <span translate="no">{winner.player}</span> (<span translate="no">{shortName(winner.leader)}</span>)
              </>
            )}
            {tournament.source && (
              <>
                {' · '}
                <a href={tournament.source} target="_blank" rel="noopener noreferrer">
                  Source
                </a>
              </>
            )}
          </p>
        </div>
        <div className="meta-donuts">
          <Donut title="Leaders du tournoi" data={tournament.field} />
          <Donut title="Leaders du top cut" data={tournament.topCut} />
        </div>
        {notice && (
          <p className="ed-notice" role="status">
            {notice}
          </p>
        )}
        <h2 className="meta-sub">Listes ({decks.length})</h2>
        <ul className="meta-list">{decks.map(row)}</ul>
        {previewModal}
      </div>
    );
  }

  return (
    <div className="app replays-page meta-page">
      {nav}
      {header}
      {error && <p className="error">Impossible de charger les decks : {error}</p>}
      {!data && !error && <p className="status">Chargement…</p>}
      {data && (
        <>
          <div className="meta-tabs" role="group" aria-label="Vue de la méta">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? 'on' : undefined} aria-pressed={tab === t.id} onClick={() => setTab(t.id)} data-en={t.en}>
                {t.label}
              </button>
            ))}
            {tab === 'tiers' && ranks.length > 1 && (
              <button
                className="meta-dice"
                onClick={() => {
                  const others = ranks.filter((l) => l.id !== (picked ?? ranks[0].id));
                  setPicked(others[Math.floor(Math.random() * others.length)].id);
                }}
              >
                🎲 Surprends-moi
              </button>
            )}
          </div>
          {notice && (
            <p className="ed-notice" role="status">
              {notice}
            </p>
          )}
          {tab === 'tiers' && ranks.length > 0 && (
            <MetaTiers
              leaders={ranks}
              selected={picked ?? ranks[0].id}
              onSelect={setPicked}
              actions={(l) => {
                const d = l.decks[0];
                return (
                  <div className="meta-best">
                    <p>
                      <span>Meilleure liste</span> : <span translate="no">{d.player}</span> · #{d.place} ·{' '}
                      <button className="meta-link" translate="no" onClick={() => setOpen(d.tournamentId)}>
                        {d.tournament}
                      </button>
                    </p>
                    <div className="meta-actions">
                      {importButton(d)}
                      <button onClick={() => fight(d)}>Affronter avec l'IA</button>
                      <button onClick={() => setPreview(d)}>Aperçu</button>
                      <button
                        onClick={() => {
                          setLeader(l.id);
                          setCategory(null);
                          setQuery('');
                          setMaxPlace(TOP_PLACES);
                          setTab('lists');
                        }}
                      >
                        {`Toutes les listes (${l.decks.length})`}
                      </button>
                    </div>
                  </div>
                );
              }}
            />
          )}
          {tab === 'race' && <MetaRace leaders={ranks} decks={topDecks} tournaments={data.tournaments ?? []} dateText={dateText} onTournament={setOpen} onLeader={showLeader} />}
          {tab === 'lists' && (
            <>
              <div className="meta-filters">
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher joueur, tournoi ou carte…" aria-label="Chercher joueur, tournoi ou carte…" />
                <select value={leader ?? ''} onChange={(e) => setLeader(e.target.value || null)} aria-label="Filtrer par Leader">
                  <option value="">Tous les Leaders</option>
                  {ranks.map((l) => (
                    <option key={l.id} value={l.id} translate="no">
                      {`${shortName(l.id)} (${l.decks.length}) · ${l.id}`}
                    </option>
                  ))}
                </select>
                <div className="meta-leaders" role="group" aria-label="Filtrer par place">
                  {PLACES.map((p) => (
                    <button key={p.max} className={maxPlace === p.max ? 'on' : undefined} aria-pressed={maxPlace === p.max} onClick={() => setMaxPlace(p.max)}>
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="meta-leaders meta-cats" role="group" aria-label="Filtrer par type de tournoi">
                <button className={category === null ? 'on' : undefined} onClick={() => setCategory(null)}>
                  Tous les tournois
                </button>
                {categories.map((c) => (
                  <button key={c.id} className={category === c.id ? 'on' : undefined} onClick={() => setCategory(category === c.id ? null : c.id)}>
                    <span translate={c.id === 'other' ? undefined : 'no'}>{c.label}</span> <b>{c.n}</b>
                  </button>
                ))}
              </div>
              <MetaPodiums decks={shown} tournaments={data.tournaments ?? []} dateText={dateText} onDeck={setPreview} onTournament={setOpen} />
            </>
          )}
          {previewModal}
        </>
      )}
    </div>
  );
}
