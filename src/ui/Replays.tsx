// « Mes replays » : liste des parties en ligne gardées dans le compte, et lecteur pas à pas
// (les actions enregistrées sont rejouées par le moteur, voir game/replay.ts).

import { LangSwitch } from './LangSwitch';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { getCard } from '../cards/cardData';
import { convertOptcgSimLog } from '../legacy-op/game/optcgsim';
import { replayStates, type ReplayData } from '../legacy-op/game/replay';
import type { GameState, PlayerId } from '../legacy-op/game/types';
import {
  deleteReplay,
  listReplays,
  loadReplay,
  loadSharedReplay,
  shareReplay,
  shareUrl,
  unshareReplay,
  type ReplayRow,
} from '../net/replays';
import { Hand, opponentOf, Playmat, type BoardProps } from './Board';
import { CardPreview } from './CardPreview';
import { CardSheet } from './CardSheet';
import { copyText } from './clipboard';
import { locale } from '../i18n';
import { useAsk } from './ConfirmDialog';
import { LeaderIcon } from './DeckSelect';
import { GameLog } from './LogChat';
import { playmatById } from './playmats';
import { SpectatorPending } from './RulesUI';
import { SimLogs } from './SimLogs';
import { PlayerPlate } from './HorizonHud';

const noop = () => undefined;

/** Replay ouvert par un lien partagé (?replay=<code>), visible sans compte. */
export function SharedReplay({ shareId, onBack }: { shareId: string; onBack: () => void }) {
  const [open, setOpen] = useState<{ row: ReplayRow; data: ReplayData } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadSharedReplay(shareId)
      .then(setOpen)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [shareId]);
  if (open) return <ReplayViewer row={open.row} data={open.data} onBack={onBack} backLabel="← Accueil" />;
  return (
    <div className="app replays-page">
      <header className="topbar">
        <h1>Replay partagé</h1>
        <div className="net">
          <LangSwitch />
          <button onClick={onBack}>← Accueil</button>
        </div>
      </header>
      {error ? <p className="error">{error}</p> : <p className="status">Chargement du replay…</p>}
    </div>
  );
}

export function Replays({ nav, signedIn, onSignIn }: { nav: ReactNode; signedIn: boolean; onSignIn?: () => void }) {
  /** Filtres de la liste : mon Leader, Leader adverse, pseudo affronté. */
  const [myDeck, setMyDeck] = useState('');
  const [oppDeck, setOppDeck] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<ReplayRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<{ row: ReplayRow; data: ReplayData } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { ask, dialog: question } = useAsk();

  useEffect(() => {
    if (!signedIn) return;
    listReplays()
      .then(setRows)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [signedIn]);

  const setShare = (id: string, share_id: string | null) =>
    setRows((r) => r?.map((x) => (x.id === id ? { ...x, share_id } : x)) ?? null);

  const share = async (row: ReplayRow) => {
    setError(null);
    try {
      const code = await shareReplay(row);
      setShare(row.id, code);
      const copied = await copyText(shareUrl(code));
      setNotice(copied ? 'Lien copié : colle-le à qui tu veux, il pourra regarder le replay sans compte.' : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const unshare = async (row: ReplayRow) => {
    const answer = await ask({ title: 'Arrêter le partage', message: "Ne plus partager ce replay ? L'ancien lien ne fonctionnera plus.", confirmLabel: 'Ne plus partager' });
    if (answer === null) return;
    try {
      await unshareReplay(row);
      setShare(row.id, null);
      setNotice('Le replay n’est plus partagé.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const watch = async (row: ReplayRow) => {
    setBusy(row.id);
    setError(null);
    try {
      setOpen({ row, data: await loadReplay(row.id) });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (row: ReplayRow) => {
    const answer = await ask({ title: 'Supprimer le replay', message: 'Supprimer définitivement ce replay ?', confirmLabel: 'Supprimer' });
    if (answer === null) return;
    try {
      await deleteReplay(row.id);
      setRows((r) => r?.filter((x) => x.id !== row.id) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  /** Journal de combat OPTCGSim : converti et lu ici même, sans être enregistré dans le compte. */
  const importLog = async (file: File) => {
    setError(null);
    setNotice(null);
    try {
      const imported = convertOptcgSimLog(await file.text(), file.name);
      setOpen({
        row: {
          ...imported.summary,
          id: 'import',
          created_at: imported.date ?? new Date(file.lastModified).toISOString(),
          me: 'p1',
        },
        data: imported.data,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (open) return <ReplayViewer row={open.row} data={open.data} onBack={() => setOpen(null)} />;

  const mineOf = (row: ReplayRow) => row[`${row.me}_leader`];
  const theirsOf = (row: ReplayRow) => row[`${opponentOf(row.me)}_leader`];
  const wanted = search.trim().toLowerCase();
  const shown = (rows ?? []).filter(
    (r) =>
      (!myDeck || mineOf(r) === myDeck) &&
      (!oppDeck || theirsOf(r) === oppDeck) &&
      (!wanted || r[`${opponentOf(r.me)}_name`].toLowerCase().includes(wanted)),
  );
  const deckOptions = (leaderOf: (r: ReplayRow) => string) =>
    [...new Set((rows ?? []).map(leaderOf))].map((id) => (
      <option key={id} value={id}>
        {getCard(id)?.name ?? id} ({id})
      </option>
    ));

  return (
    <div className="app replays-page">
      {nav}
      {question}
      <h1 className="page-title">Mes replays</h1>
      <SimLogs onOpen={(file) => void importLog(file)} />
      {rows && rows.length > 0 && (
        <div className="replay-filters">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Rechercher un pseudo affronté…" aria-label="Pseudo affronté" />
          <select value={myDeck} onChange={(e) => setMyDeck(e.target.value)} aria-label="Deck joué">
            <option value="">Deck joué : tous</option>
            {deckOptions(mineOf)}
          </select>
          <select value={oppDeck} onChange={(e) => setOppDeck(e.target.value)} aria-label="Deck affronté">
            <option value="">Deck affronté : tous</option>
            {deckOptions(theirsOf)}
          </select>
          <button
            onClick={() => {
              setMyDeck('');
              setOppDeck('');
              setSearch('');
            }}
            disabled={!search && !myDeck && !oppDeck}
          >
            Effacer
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {notice && <p className="status replay-notice">{notice}</p>}
      {!signedIn && <p className="status">Connecte-toi pour retrouver tes replays.</p>}
      {!signedIn && onSignIn && <button className="page-signin" onClick={onSignIn}>Se connecter</button>}
      {signedIn && !rows && !error && <p className="status">Chargement…</p>}
      {rows && rows.length === 0 && (
        <p className="status">Aucun replay pour l'instant. Les parties en salle à deux sont gardées automatiquement quand tu es connecté.</p>
      )}
      {rows && rows.length > 0 && shown.length === 0 && <p className="status">Aucun replay ne correspond à ces filtres.</p>}
      {shown.length > 0 && (
        <ul className="replay-list">
          {shown.map((row) => {
            const opp = opponentOf(row.me);
            const result = row.winner === null ? 'Inachevée' : row.winner === row.me ? 'Victoire' : 'Défaite';
            return (
              <li key={row.id} className={`replay-row result-${row.winner === null ? 'none' : row.winner === row.me ? 'win' : 'loss'}`}>
                <span className="replay-date">{new Date(row.created_at).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })}</span>
                <span className="replay-side">
                  <LeaderIcon leader={row[`${row.me}_leader`]} size={36} />
                  <span>
                    <strong>{row[`${row.me}_name`]}</strong>
                    <small>{getCard(row[`${row.me}_leader`])?.name ?? ''}</small>
                  </span>
                </span>
                <span className="replay-vs">vs</span>
                <span className="replay-side">
                  <LeaderIcon leader={row[`${opp}_leader`]} size={36} />
                  <span>
                    <strong>{row[`${opp}_name`]}</strong>
                    <small>{getCard(row[`${opp}_leader`])?.name ?? ''}</small>
                  </span>
                </span>
                <span className="replay-result">
                  {result}
                  <small>{row.turns} tour(s)</small>
                </span>
                <button className="replay-watch" onClick={() => void watch(row)} disabled={busy === row.id}>
                  {busy === row.id ? 'Chargement…' : '▶ Revoir'}
                </button>
                <span className="replay-share">
                  <button onClick={() => void share(row)} title="Copier un lien public vers ce replay">
                    🔗 {row.share_id ? 'Copier le lien' : 'Partager'}
                  </button>
                  {row.share_id && (
                    <button className="link" onClick={() => void unshare(row)} title="Désactiver le lien public">
                      Ne plus partager
                    </button>
                  )}
                </span>
                <button className="link" onClick={() => void remove(row)} title="Supprimer ce replay">
                  🗑
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const SPEEDS = [
  { ms: 1500, label: 'Lent' },
  { ms: 700, label: 'Normal' },
  { ms: 250, label: 'Rapide' },
];

/** Toutes les cartes en main face visible (option « mains visibles »). */
function revealHands(state: GameState): GameState {
  const cards = { ...state.cards };
  for (const p of ['p1', 'p2'] as const) {
    for (const uid of state.players[p].zones.hand) if (cards[uid]) cards[uid] = { ...cards[uid], faceUp: true };
  }
  return { ...state, cards };
}

export function ReplayViewer({
  row,
  data,
  onBack,
  backLabel = '← Mes replays',
}: {
  row: ReplayRow;
  data: ReplayData;
  onBack: () => void;
  backLabel?: string;
}) {
  const states = useMemo(() => replayStates(data), [data]);
  const last = states.length - 1;
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(SPEEDS[1].ms);
  const [me, setMe] = useState<PlayerId>(row.me);
  const [showHands, setShowHands] = useState(true);
  const [hovered, setHovered] = useState<string | null>(null);
  /** Écran tactile : carte regardée après un appui long. */
  const [peek, setPeek] = useState<string | null>(null);
  /** Téléphone : volet ouvert (barre du haut ou journal). */
  const [panel, setPanel] = useState<'menu' | 'log' | null>(null);

  // Lecture automatique (minuteur : requestAnimationFrame s'arrête dans un onglet caché).
  useEffect(() => {
    if (!playing) return;
    if (index >= last) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setIndex((i) => Math.min(last, i + 1)), speed);
    return () => clearTimeout(t);
  }, [playing, index, last, speed]);

  const turnOf = (i: number) => states[i].turn.number;
  /** Début du tour suivant (dir = 1) ou du tour courant / précédent (dir = -1). */
  const jumpTurn = (dir: 1 | -1) => {
    setPlaying(false);
    setIndex((i) => {
      if (dir === 1) {
        let j = i;
        while (j < last && turnOf(j) === turnOf(i)) j++;
        return j;
      }
      let j = i;
      while (j > 0 && turnOf(j - 1) === turnOf(i)) j--;
      if (j === i && j > 0) {
        j--;
        while (j > 0 && turnOf(j - 1) === turnOf(i - 1)) j--;
      }
      return j;
    });
  };
  const step = (d: number) => {
    setPlaying(false);
    setIndex((i) => Math.max(0, Math.min(last, i + d)));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowUp') jumpTurn(1);
      else if (e.key === 'ArrowDown') jumpTurn(-1);
      else if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else return;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last]);

  const raw = states[index];
  const state = showHands ? revealHands(raw) : raw;
  const opponent = opponentOf(me);
  const highlights: Record<string, string> = {};
  if (state.battle) {
    highlights[state.battle.attacker] = 'battle-attacker';
    highlights[state.battle.target] = 'battle-target';
  }
  const boardProps: BoardProps = {
    state,
    me,
    matBackgrounds: {
      p1: playmatById(state.players.p1.mat)?.background,
      p2: playmatById(state.players.p2.mat)?.background,
    },
    highlights,
    selectedUid: null,
    onCardClick: noop,
    onCardMenu: noop,
    onPileClick: noop,
    onPileMenu: noop,
    onCardHover: (id) => id && setHovered(id),
    onCardPeek: setPeek,
    dragging: null,
    dropZone: null,
    onDragCard: noop,
    onDragOverZone: noop,
    canDrop: () => false,
    onCardDrop: noop,
  };
  const over = state.gameOver;

  return (
    <div className={`app replay-viewer${panel ? ` show-${panel}` : ''}`}>
      {panel && <button className="phone-backdrop" aria-label="Fermer" onClick={() => setPanel(null)} />}
      {peek && <CardSheet state={state} cardId={peek} menu={null} onClose={() => setPeek(null)} />}
      <header className="topbar">
        <h1>Replay</h1>
        <div className="net">
          <LangSwitch />
          <span>
            {row.p1_name} vs {row.p2_name} — {new Date(row.created_at).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })}
          </span>
          {row.share_id && (
            <button onClick={() => void copyText(shareUrl(row.share_id ?? ''))} title="Copier le lien public de ce replay">
              🔗 Copier le lien
            </button>
          )}
          <button onClick={onBack}>{backLabel}</button>
        </div>
      </header>

      <SpectatorPending state={state} onHover={(id) => id && setHovered(id)} />

      <div className="table">
        <div className="side side-left">
          <PlayerPlate state={state} player={opponent} />
          <Hand {...boardProps} player={opponent} />
          <CardPreview cardId={hovered} />
          <div className="phone-tools">
            <button onClick={() => setPanel('menu')}>☰ Menu</button>
            <button onClick={() => setPanel('log')}>Journal</button>
          </div>
          <PlayerPlate state={state} player={me} mine />
        </div>

        {/* Comme en partie : la main du joueur regardé chevauche le bas du tapis. */}
        <div className="board-col">
          <Playmat {...boardProps} />
          <Hand {...boardProps} player={me} />
        </div>

        <div className="side side-right">
          <div className="replay-controls">
            <div className="replay-buttons">
              <button onClick={() => (setPlaying(false), setIndex(0))} title="Début">⏮</button>
              <button onClick={() => jumpTurn(-1)} title="Tour précédent (↓)">⏪</button>
              <button onClick={() => step(-1)} title="Action précédente (←)">◀</button>
              <button className="replay-play" onClick={() => setPlaying((p) => !p)} title="Lecture / pause (espace)">
                {playing ? '⏸' : '▶'}
              </button>
              <button onClick={() => step(1)} title="Action suivante (→)">▶|</button>
              <button onClick={() => jumpTurn(1)} title="Tour suivant (↑)">⏩</button>
              <button onClick={() => (setPlaying(false), setIndex(last))} title="Fin">⏭</button>
            </div>
            <input
              type="range"
              min={0}
              max={last}
              value={index}
              onChange={(e) => {
                setPlaying(false);
                setIndex(Number(e.target.value));
              }}
              aria-label="Position dans la partie"
            />
            <span className="replay-pos">
              Action {index} / {last}
            </span>
            <div className="replay-options">
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Vitesse">
                {SPEEDS.map((s) => (
                  <option key={s.ms} value={s.ms}>
                    {s.label}
                  </option>
                ))}
              </select>
              <button onClick={() => setMe(opponentOf(me))} title="Changer de côté">
                ⇅ Côté de {state.players[opponent].name}
              </button>
              <label className="builder-check">
                <input type="checkbox" checked={showHands} onChange={(e) => setShowHands(e.target.checked)} />
                Mains visibles
              </label>
            </div>
          </div>

          <div className="turn">
            <span className="turn-number">Tour {state.turn.number}</span>
            <span className="turn-player">Tour de {state.players[state.turn.activePlayer].name}</span>
            {over && (
              <span className="turn-phase">
                Victoire de {state.players[over.winner].name}
              </span>
            )}
          </div>

          <div className="log-chat">
            <GameLog state={state} me={me} />
          </div>
        </div>
      </div>
    </div>
  );
}
