// Page « Tournois » : liste, création, inscription (par code ou liste publique), puis suivi des
// rondes et lancement de son match. La page est relue toutes les quelques secondes.

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { cardImageUrl, getCard } from '../cards/cardData';
import { deckWarnings } from '../cards/deckList';
import { deckSize, getDeckStore, type SavedDeck } from '../cards/deckStore';
import { bracketRoundName, standings } from '../legacy-op/game/standings';
import type { Account } from '../net/account';
import {
  cancelTournament,
  createTournament,
  decideTournamentMatch,
  FORMAT_NAMES,
  joinTournament,
  leaveTournament,
  listTournaments,
  startTournament,
  viewTournament,
  type Tournament,
  type TournamentDeck,
  type TournamentFormat,
  type TournamentGame,
  type TournamentMatch,
  type TournamentStatus,
  type TournamentSummary,
} from '../net/tournaments';
import { copyText } from './clipboard';
import { ConfirmDialog } from './ConfirmDialog';
import { sfxMatchFound } from './sfx';

const LIST_MS = 10000;
const VIEW_MS = 2500;

const STATUS_NAMES: Record<TournamentStatus, string> = {
  open: 'Inscriptions ouvertes',
  running: 'En cours',
  done: 'Terminé',
  cancelled: 'Annulé',
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** D'où viennent les tournois et les decks (le tutoriel fournit des exemples). */
export interface TournamentSource {
  list: () => Promise<TournamentSummary[]>;
  view: (id: number, ready: number | null) => Promise<Tournament>;
  decks: () => Promise<SavedDeck[]>;
}

const ONLINE: TournamentSource = { list: listTournaments, view: viewTournament, decks: () => getDeckStore().list() };

interface TournamentsProps {
  source?: TournamentSource;
  account: Account | null;
  nav: ReactNode;
  /** Tournoi affiché (null : la liste), gardé par App pour y revenir après un match. */
  openId: number | null;
  onOpen: (id: number | null) => void;
  /** Les deux joueurs sont prêts : direction la table. */
  onPlay: (game: TournamentGame) => void;
  /** Connexion à la salle en cours. */
  connecting: boolean;
  /** Échec de connexion, ou fin de partie anormale. */
  error: string | null;
  /** Ouvre la fenêtre de connexion (absent : site sans comptes). */
  onSignIn?: () => void;
}

export function Tournaments(props: TournamentsProps) {
  const { account, nav, openId, onOpen, source = ONLINE } = props;
  return (
    <div className="app replays-page tournaments-page">
      {nav}
      <h1 className="page-title">Tournois</h1>
      {props.error && <p className="error">{props.error}</p>}
      {!account ? (
        <div className="tour-signin">
          <p className="status">Connecte-toi pour participer à un tournoi.</p>
          {props.onSignIn && <button className="page-signin" onClick={props.onSignIn}>Se connecter</button>}
        </div>
      ) : openId === null ? (
        <TournamentList source={source} onOpen={onOpen} />
      ) : (
        <TournamentView key={openId} {...props} source={source} id={openId} />
      )}
    </div>
  );
}

// ---------- Choix du deck ----------

/** Decks enregistrés jouables, et celui choisi, prêt à être inscrit. */
function useDeckChoice(source: TournamentSource) {
  const [decks, setDecks] = useState<SavedDeck[] | null>(null);
  const [id, setId] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    source
      .decks()
      .then((list) => {
        const playable = list.filter((d) => d.leader && deckSize(d) > 0);
        setDecks(playable);
        setId(playable[0]?.id ?? '');
      })
      .catch((err: unknown) => {
        setDecks([]);
        setError(message(err));
      });
  }, [source]);
  const chosen = decks?.find((d) => d.id === id);
  const deck: TournamentDeck | null = chosen
    ? { name: chosen.name, leader: chosen.leader, cards: chosen.cards, arts: chosen.arts, sleeve: chosen.sleeve }
    : null;
  return { decks, id, setId, deck, error };
}

function DeckChoice({ choice }: { choice: ReturnType<typeof useDeckChoice> }) {
  const { decks, id, setId, deck, error } = choice;
  if (error) return <p className="error">{error}</p>;
  if (!decks) return <p className="ladder-muted">Chargement de tes decks…</p>;
  if (!decks.length) return <p className="ladder-muted">Aucun deck enregistré : crée-en un dans « Mes decks ».</p>;
  const warnings = deck ? deckWarnings(deck.leader, deck.cards) : [];
  return (
    <label className="tour-deck">
      Deck
      <select value={id} onChange={(e) => setId(e.target.value)}>
        {decks.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name} ({getCard(d.leader)?.name ?? d.leader})
          </option>
        ))}
      </select>
      {warnings.length > 0 && <small title={warnings.join('\n')}>⚠ à vérifier</small>}
    </label>
  );
}

// ---------- Liste ----------

function TournamentList({ source, onOpen }: { source: TournamentSource; onOpen: (id: number) => void }) {
  const [rows, setRows] = useState<TournamentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [format, setFormat] = useState<TournamentFormat>('swiss');
  const [isPublic, setPublic] = useState(false);
  const [max, setMax] = useState(8);
  const choice = useDeckChoice(source);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const list = await source.list();
        if (stopped) return;
        setRows(list);
        setError(null);
      } catch (err) {
        if (!stopped) setError(message(err));
      }
      if (!stopped) timer = setTimeout(poll, LIST_MS);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [source]);

  const run = async (action: () => Promise<number>) => {
    setBusy(true);
    try {
      onOpen(await action());
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };
  const join = (e: FormEvent) => {
    e.preventDefault();
    const deck = choice.deck;
    if (deck) void run(() => joinTournament(deck, { code }));
  };
  const create = (e: FormEvent) => {
    e.preventDefault();
    const deck = choice.deck;
    if (deck) void run(() => createTournament(name.trim(), format, isPublic, max, deck));
  };

  return (
    <>
      {error && <p className="error">{error}</p>}
      {/* Conteneurs sans effet sur PC ; sur téléphone : inscription à gauche, liste à droite. */}
      <div className="ph-body tour-body">
      <div className="ph-side">
      <section className="tour-panel">
        <DeckChoice choice={choice} />
        <form className="tour-form" onSubmit={join}>
          <h3>Rejoindre avec un code</h3>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Code du tournoi"
            maxLength={8}
            aria-label="Code du tournoi"
          />
          <button className="lobby-lock" disabled={busy || !choice.deck || code.trim().length < 8}>
            Rejoindre
          </button>
        </form>
        <form className="tour-form" onSubmit={create}>
          <h3>Créer un tournoi</h3>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom du tournoi" maxLength={60} aria-label="Nom du tournoi" />
          <select value={format} onChange={(e) => setFormat(e.target.value as TournamentFormat)} aria-label="Format">
            <option value="swiss">{FORMAT_NAMES.swiss}</option>
            <option value="bracket">{FORMAT_NAMES.bracket}</option>
          </select>
          <select value={isPublic ? '1' : '0'} onChange={(e) => setPublic(e.target.value === '1')} aria-label="Visibilité">
            <option value="0">Privé (sur code)</option>
            <option value="1">Public (visible de tous)</option>
          </select>
          <select value={max} onChange={(e) => setMax(Number(e.target.value))} aria-label="Nombre maximum de joueurs">
            {[4, 8, 16, 32].map((n) => (
              <option key={n} value={n}>
                {n} joueurs max
              </option>
            ))}
          </select>
          <button className="lobby-lock" disabled={busy || !choice.deck || !name.trim()}>
            Créer
          </button>
        </form>
      </section>
      </div>
      <div className="ph-main">
      {!rows && !error && <p className="status">Chargement…</p>}
      {rows && rows.length === 0 && <p className="status">Aucun tournoi pour l'instant.</p>}
      {rows && rows.length > 0 && (
        <ul className="tour-list">
          {rows.map((t) => (
            <li key={t.id}>
              <span className="tour-name">
                <strong>{t.name}</strong>
                <small>
                  {FORMAT_NAMES[t.format]} · {t.players}/{t.max} joueurs · par {t.organizer}
                  {t.joined && ' · inscrit'}
                </small>
              </span>
              <span className={`tour-status ${t.status}`}>{STATUS_NAMES[t.status]}</span>
              <button className="vs-second" onClick={() => onOpen(t.id)}>
                Voir
              </button>
            </li>
          ))}
        </ul>
      )}
      </div>
      </div>
    </>
  );
}

// ---------- Un tournoi ----------

function TournamentView({ id, onOpen, onPlay, connecting, account, source }: TournamentsProps & { id: number; source: TournamentSource }) {
  const [data, setData] = useState<Tournament | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Match pour lequel je me suis déclaré prêt. */
  const [ready, setReady] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<'leave' | 'cancel' | null>(null);
  const [copied, setCopied] = useState(false);
  const [nudge, setNudge] = useState(0);
  const refresh = useCallback(() => setNudge((n) => n + 1), []);
  const choice = useDeckChoice(source);
  const onPlayRef = useRef(onPlay);
  onPlayRef.current = onPlay;

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const t = await source.view(id, ready);
        if (stopped) return;
        setData(t);
        setError(null);
        // Les deux joueurs sont prêts : chacun le voit à sa prochaine lecture et part à la table.
        if (ready !== null && t.mine?.id === ready && t.mine.opponentReady && t.deck) {
          setReady(null);
          sfxMatchFound();
          onPlayRef.current({
            matchId: t.mine.id,
            tournamentId: t.id,
            tournament: t.name,
            role: t.mine.role,
            room: t.mine.room,
            opponent: t.mine.opponent,
            deck: t.deck,
          });
          return;
        }
      } catch (err) {
        if (!stopped) setError(message(err));
      }
      if (!stopped) timer = setTimeout(poll, VIEW_MS);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id, ready, nudge, source]);

  const act = (action: () => Promise<unknown>) => {
    action()
      .then(() => {
        setError(null);
        refresh();
      })
      .catch((err: unknown) => setError(message(err)));
  };

  const back = (
    <button className="vs-second" onClick={() => onOpen(null)}>
      ← Tous les tournois
    </button>
  );
  if (!data) {
    return (
      <>
        <div className="tour-head">{back}</div>
        <p className={error ? 'error' : 'status'}>{error ?? 'Chargement…'}</p>
      </>
    );
  }

  const player = (uid: string | null) => data.players.find((p) => p.id === uid);
  const nameOf = (uid: string | null) => player(uid)?.pseudo ?? 'Joueur parti';
  const table = standings(data.players, data.matches);
  const final = data.matches.find((m) => m.round === data.rounds);
  const champion =
    data.status !== 'done'
      ? null
      : data.format === 'swiss'
        ? (table.find((s) => !player(s.id)?.dropped)?.id ?? null)
        : (final?.winner && final[final.winner]) || null;
  const dropped = !!player(data.me)?.dropped;
  const rounds = Array.from({ length: data.round }, (_, i) => i + 1);

  const side = (m: TournamentMatch, s: 'p1' | 'p2') => (
    <span className={`tour-side${m.winner === s ? ' won' : ''}${m[s] === data.me ? ' me' : ''}`}>
      <LeaderThumb leader={player(m[s])?.leader} />
      {nameOf(m[s])}
    </span>
  );
  const matchRow = (m: TournamentMatch) => (
    <li key={m.id} className={m.status}>
      {m.p2 === null && m.status === 'done' ? (
        <>
          {side(m, 'p1')}
          <em>exempt</em>
        </>
      ) : (
        <>
          {side(m, 'p1')}
          <em>vs</em>
          {side(m, 'p2')}
          {m.status === 'disputed' && <small className="tour-dispute">Résultats contradictoires</small>}
          {data.organizer && data.status === 'running' && m.round === data.round && m.status !== 'done' && (
            <select
              value=""
              onChange={(e) => {
                const winner = e.target.value as 'p1' | 'p2';
                act(() => decideTournamentMatch(m.id, winner));
              }}
              aria-label="Désigner le gagnant (organisateur)"
              title="Litige ou joueur absent : l'organisateur désigne le gagnant (définitif)"
            >
              <option value="" disabled>
                Trancher…
              </option>
              <option value="p1">{nameOf(m.p1)} gagne</option>
              <option value="p2">{nameOf(m.p2)} gagne</option>
            </select>
          )}
        </>
      )}
    </li>
  );

  return (
    <>
      <div className="tour-head">
        {back}
        <h2>{data.name}</h2>
        <span className={`tour-status ${data.status}`}>{STATUS_NAMES[data.status]}</span>
        <span className="ladder-muted">
          {FORMAT_NAMES[data.format]} · {data.public ? 'public' : 'privé'}
          {data.round > 0 && ` · ronde ${data.round}/${data.rounds}`}
        </span>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="ph-body tour-body">
      <div className="ph-side">
      {champion && <p className="tour-champion">🏆 {nameOf(champion)} remporte le tournoi !</p>}

      {data.status === 'open' && (
        <section className="tour-panel">
          {data.code && (
            <p className="tour-code">
              Code : <strong>{data.code}</strong>
              <button className="link" onClick={() => void copyText(data.code!).then(() => setCopied(true))}>
                {copied ? 'Copié' : 'Copier'}
              </button>
            </p>
          )}
          {/* Un tournoi privé affiché est forcément un tournoi où je suis inscrit. */}
          <DeckChoice choice={choice} />
          <button
            className={data.joined ? 'vs-second' : 'lobby-lock'}
            disabled={!choice.deck || (!data.joined && data.players.length >= data.max)}
            onClick={() => {
              const deck = choice.deck!;
              act(() => joinTournament(deck, data.joined && data.code ? { code: data.code } : { id: data.id }));
            }}
          >
            {data.joined ? 'Changer pour ce deck' : data.players.length >= data.max ? 'Complet' : 'S’inscrire'}
          </button>
          {data.joined && data.deck && <p className="ladder-muted">Deck inscrit : {data.deck.name}. Il sera verrouillé au lancement.</p>}
          {data.organizer && (
            <button className="lobby-lock" disabled={data.players.length < 2} onClick={() => act(() => startTournament(data.id))}>
              Lancer le tournoi ({data.players.length}/{data.max})
            </button>
          )}
        </section>
      )}

      {data.status === 'running' && data.joined && (
        <section className="tour-panel tour-mine">
          {data.mine ? (
            <>
              <p>
                Ton match : contre <strong>{data.mine.opponent}</strong>
              </p>
              {data.mine.reported ? (
                <p className="ladder-muted">Résultat envoyé : en attente de la confirmation de l'adversaire (validé d'office après 10 minutes).</p>
              ) : connecting ? (
                <p className="ladder-muted">Connexion à la salle…</p>
              ) : ready === data.mine.id ? (
                <>
                  <p className="ladder-muted">En attente de {data.mine.opponent}…</p>
                  <button className="vs-second" onClick={() => setReady(null)}>
                    Annuler
                  </button>
                </>
              ) : (
                <>
                  <button className="lobby-lock" onClick={() => setReady(data.mine!.id)}>
                    Je suis prêt
                  </button>
                  {data.mine.opponentReady && <p className="tour-ready">{data.mine.opponent} t'attend !</p>}
                </>
              )}
            </>
          ) : (
            <p className="ladder-muted">
              {dropped ? 'Tu as abandonné ce tournoi.' : 'Pas de match à jouer pour toi : attends la fin de la ronde.'}
            </p>
          )}
        </section>
      )}

      </div>
      <div className="ph-main">
      {data.status !== 'open' && (
        <div className={`tour-rounds ${data.format}`}>
          {(data.format === 'swiss' ? [...rounds].reverse() : rounds).map((r) => (
            <section key={r}>
              <h3>{data.format === 'bracket' ? bracketRoundName(r, data.rounds) : `Ronde ${r}`}</h3>
              <ul>{data.matches.filter((m) => m.round === r).map(matchRow)}</ul>
            </section>
          ))}
        </div>
      )}

      {data.status !== 'open' && data.format === 'swiss' ? (
        <table className="ladder-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Joueur</th>
              <th>V</th>
              <th>D</th>
              <th title="Départage : taux de victoire moyen des adversaires">Adv.</th>
            </tr>
          </thead>
          <tbody>
            {table.map((s, i) => (
              <tr key={s.id} className={s.id === account?.id ? 'ladder-mine' : undefined}>
                <td>{i + 1}</td>
                <td>
                  <LeaderThumb leader={player(s.id)?.leader} />
                  {nameOf(s.id)}
                  {player(s.id)?.dropped && ' (abandon)'}
                </td>
                <td>{s.wins}</td>
                <td>{s.losses}</td>
                <td>{Math.round(100 * s.omw)} %</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        data.status === 'open' && (
          <ul className="tour-list">
            {data.players.map((p) => (
              <li key={p.id}>
                <span className="tour-name">
                  <strong>{p.pseudo}</strong>
                </span>
              </li>
            ))}
          </ul>
        )
      )}

      <div className="tour-actions">
        {data.joined && !dropped && (data.status === 'running' || (data.status === 'open' && !data.organizer)) && (
          <button className="link" onClick={() => setConfirm('leave')}>
            {data.status === 'open' ? 'Me désinscrire' : 'Abandonner le tournoi'}
          </button>
        )}
        {data.organizer && (data.status === 'open' || data.status === 'running') && (
          <button className="link" onClick={() => setConfirm('cancel')}>
            Annuler le tournoi
          </button>
        )}
      </div>
      </div>
      </div>
      {confirm && (
        <ConfirmDialog
          title={confirm === 'cancel' ? 'Annuler le tournoi ?' : data.status === 'open' ? 'Te désinscrire ?' : 'Abandonner le tournoi ?'}
          message={
            confirm === 'cancel'
              ? 'Le tournoi sera arrêté pour tous les joueurs.'
              : data.status === 'open'
                ? 'Tu pourras te réinscrire tant que le tournoi n’est pas lancé.'
                : 'Ton match en cours sera perdu et tu ne joueras plus les rondes suivantes.'
          }
          confirmLabel={confirm === 'cancel' ? 'Annuler le tournoi' : data.status === 'open' ? 'Me désinscrire' : 'Abandonner'}
          onConfirm={() => {
            setReady(null);
            act(() => (confirm === 'cancel' ? cancelTournament(data.id) : leaveTournament(data.id)));
          }}
          onClose={() => setConfirm(null)}
        />
      )}
    </>
  );
}

function LeaderThumb({ leader }: { leader?: string | null }) {
  const card = leader ? getCard(leader) : undefined;
  return card ? <img className="leader-icon" src={cardImageUrl(card)} alt={card.name} title={card.name} /> : null;
}
