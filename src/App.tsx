import { LangSwitch } from './ui/LangSwitch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { cardImageUrl, getCard, loadCardDatabase, loadDonArts, preferredDonArt, setPreferredDonArt } from './cards/cardData';
import type { ParsedDeck } from './cards/deckList';
import { newSeed, type GameAction } from './legacy-op/game/actions';
import { applyAction, createInitialState } from './legacy-op/game/reducer';
import { DON_CARD_ID, type GameState, type PlayerId, type ZoneId } from './legacy-op/game/types';
import { Room, roomFromUrl, roomUrl, type RoomMessage } from './net/room';
import { DragGhost, Hand, opponentOf, Playmat, type BoardProps, type DragInfo } from './ui/Board';
import { CardPreview } from './ui/CardPreview';
import { ConfirmPlay } from './ui/ConfirmPlay';
import { ConfirmAttack } from './ui/ConfirmAttack';
import { ContextMenu, type MenuItem, type MenuRequest } from './ui/ContextMenu';
import { DeckImport } from './ui/DeckImport';
import { DonArtPicker } from './ui/DonArtPicker';
import { DEFAULT_NAME, Home } from './ui/Home';
import { DeckSelect, MulliganScreen, VersusScreen } from './ui/DeckSelect';
import { BattlePanel, battleChoices, PendingPrompt, UndoPrompt } from './ui/RulesUI';
import { sfxChoice, sfxMatchFound, sfxPing } from './ui/sfx';
import { playStateSounds } from './ui/gameSounds';
import { useLeaveWarning, useYourMoveAlert } from './ui/attention';
import { PileBrowser, type PileMode } from './ui/PileBrowser';
import { PlaymatPicker } from './ui/PlaymatPicker';
import { CUSTOM_MAT_ID, customBackground, playmatById, savedCustomImage, savedPlaymatId, savePlaymatId } from './ui/playmats';
import { ChatBox, GameLog } from './ui/LogChat';
import { EmoteBar, EmoteBubble, useEmoteMute } from './ui/Emotes';
import { canAttack, canBeAttacked, notStarted, STATUS_NAMES } from './legacy-op/game/reducer';
import { counterValue, hasTiming, missingDon, usedThisTurn } from './legacy-op/rules/cardRules';
import { AccountDialog, type AccountMode } from './ui/AccountDialog';
import { BugReport } from './ui/BugReport';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { preferredSleeve } from './ui/sleeves';
import { deleteAccount, signOut, useAccount } from './net/account';
import { accountsEnabled } from './net/supabase';
import { localDecks, moveLocalDecksToAccount, selectDeckStore } from './cards/deckStore';
import { summarize, UNRECORDED, type ReplayData } from './legacy-op/game/replay';
import { newReplayId, saveReplay, sharedIdFromUrl } from './net/replays';
import { Replays, SharedReplay } from './ui/Replays';
import { SharedDeck } from './ui/SharedDeck';
import { sharedDeckFromUrl } from './cards/deckLink';
import { Ladder } from './ui/Ladder';
import { Stats } from './ui/Stats';
import { recordMatch } from './net/history';
import { RankedQueue } from './ui/RankedQueue';
import {
  describeResult,
  loadMatchResult,
  MATCH_ALIVE_MS,
  reportMatchResult,
  sendMatchAlive,
  type MatchResult,
  type RankedMatch,
} from './net/ladder';
import { GameOverVersus, type EloLine } from './ui/GameOverVersus';
import { MusicPlayer } from './ui/MusicPlayer';
import { ShortcutsDialog } from './ui/ShortcutsDialog';
import { syncShortcuts, useShortcuts } from './ui/shortcuts';
import { clickShortcut, useGameShortcuts } from './ui/useGameShortcuts';
import { GameSettings } from './ui/GameSettings';
import { BattleArrow, Logo, PlayerPlate, TurnCompass } from './ui/HorizonHud';
import { ReconnectOverlay } from './ui/ReconnectOverlay';
import { NETWORK_ERRORS, type RoomHandlers } from './net/room';
import { useReconnect, type Reconnecting } from './net/reconnect';
import { clearSession, loadSession, NOT_UNDOABLE, rebuildHistory, RECONNECT_MS, saveSession } from './net/session';
import type { AiDeck } from './ai/decks';
import { hasChoice } from './ai/player';
import { AI_LEVELS, AI_SPEEDS, useAiLevel, useAiOpponent, useAiSpeed, type AiSpeed } from './ai/useAiOpponent';
import { AiSetup } from './ui/AiSetup';
import { isTouchDevice, useWakeLock } from './ui/device';
import { CardSheet } from './ui/CardSheet';
import { NavSpace, SiteNav, type SiteMenu, type SitePage } from './ui/SiteNav';
import { pageFromUrl, usePageHistory, type Screen } from './ui/pageHistory';
import { copyText } from './ui/clipboard';
import { answerInvite, cancelInvites, sendInvite, useFriends, type Friend, type Invite } from './net/friends';
import { FriendsDialog, InviteCard } from './ui/Friends';
import { deliver, useTournamentWatch } from './net/notifications';
import { reportTournamentMatch, type TournamentGame } from './net/tournaments';
import { deckToText, parseDeckList } from './cards/deckList';
import { lazyPage } from './ui/lazyPage';

const DeckBuilder = lazyPage(() => import('./ui/DeckBuilder').then((m) => m.DeckBuilder));
const Meta = lazyPage(() => import('./ui/Meta').then((m) => m.Meta));
const Tutorial = lazyPage(() => import('./ui/Tutorial').then((m) => m.Tutorial));
const Tournaments = lazyPage(() => import('./ui/Tournaments').then((m) => m.Tournaments));

/** Pseudo retenu d'une visite à l'autre. */
const NAME_KEY = 'opsimu.name';
/** Partie classée, invité : nouvelles tentatives tant que la salle de l'hôte n'existe pas. */
const RANKED_JOIN_TRIES = 10;
const RANKED_JOIN_RETRY_MS = 1500;
/** Partie classée, invité : durée maximale d'une tentative de connexion. */
const RANKED_ATTEMPT_MS = 10000;

function savedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}


type Connection =
  | { status: 'offline' }
  | { status: 'connecting'; room: Room; code?: string }
  | { status: 'waiting'; room: Room; code: string }
  | { status: 'connected'; room: Room; code: string }
  /** Coupure ou rechargement : on attend de retrouver l'adversaire (reconnect.ts). */
  | ({ status: 'reconnecting' } & Reconnecting);

/** Place du joueur (p1 : hôte ou solo). */
const roleOf = (c: Connection): PlayerId =>
  c.status === 'offline' ? 'p1' : c.status === 'reconnecting' ? c.me : c.room.me;

type CardDb = { status: 'loading' } | { status: 'ready'; count: number } | { status: 'error'; message: string };

const DEFAULT_LIFE = 5;
const OPENING_HAND = 5;


/** Grand aperçu de la carte survolée, affiché au-dessus des fenêtres d'effet et de deck. */
function ZoomPreview({ cardId, state }: { cardId: string; state: GameState }) {
  const data = getCard(cardId);
  if (!data) return null;
  // Illustration choisie par l'un des joueurs pour cette carte, sinon celle de base.
  const art = state.players.p1.arts?.[cardId] ?? state.players.p2.arts?.[cardId];
  return (
    <div className="zoom-preview" aria-hidden="true">
      <img src={cardImageUrl(data, art)} alt="" />
    </div>
  );
}

/** Nombre de cartes en main, à côté du nom du joueur. */
/** Contre disponible en main : cartes avec une valeur de Contre et leur total, Événements [Counter] à part. */
function CounterCount({ state, player }: { state: GameState; player: PlayerId }) {
  const uids = state.players[player].zones.hand;
  const hand = uids.map((uid) => getCard(state.cards[uid]?.cardId ?? ''));
  const values = uids.map((uid) => (state.cards[uid] ? counterValue(state, state.cards[uid]) : 0)).filter((v) => v > 0);
  const total = values.reduce((a, b) => a + b, 0);
  const events = hand.filter((d) => d?.category === 'event' && hasTiming(d, 'Counter')).length;
  const title =
    `${values.length} carte(s) de Contre en main : +${total} de puissance au total` +
    (events ? `, et ${events} Événement(s) [Counter] (effet en plus)` : '');
  return (
    <span className="hand-count counter-count" title={title}>
      🛡 {values.length} · +{total}
      {events > 0 && <small> + {events} Év.</small>}
    </span>
  );
}

export default function App() {
  /** Partie en ligne interrompue par un rechargement de la page, à reprendre. */
  const [restored] = useState(() => (sharedIdFromUrl() || sharedDeckFromUrl() ? null : loadSession()));
  const [cardDb, setCardDb] = useState<CardDb>({ status: 'loading' });
  const [hovered, setHovered] = useState<string | null>(null);
  /** DON!! sélectionnée dans la zone de coût, en attente d'être attachée. */
  // DON!! sélectionnées (un clic ajoute ou retire) : toutes s'attachent d'un coup au clic sur un Personnage.
  const [donSel, setDonSel] = useState<string[]>([]);
  const selectedDon = donSel.length ? donSel[donSel.length - 1] : null;
  const setSelectedDon = (v: null | string | ((s: string | null) => string | null)) => {
    if (v === null) return setDonSel([]);
    if (typeof v === 'string') return setDonSel([v]);
    const next = v(selectedDon);
    setDonSel(next ? [next] : []);
  };
  /** Mode assisté : attaquant choisi, en attente de la cible. */
  const [attackFrom, setAttackFrom] = useState<string | null>(null);
  /** Cible choisie, en attente de confirmation. */
  const [attackTo, setAttackTo] = useState<string | null>(null);
  /** Fenêtre ouverte : dessus du deck, recherche dans le deck ou défausse. */
  const [pileView, setPileView] = useState<{ mode: PileMode; owner: PlayerId; count?: number } | null>(null);
  const openPile = (mode: PileMode, count?: number) => setPileView({ mode, owner: me, count });
  /**
   * Survol d'une carte : l'aperçu de gauche garde la dernière carte survolée (il ne se vide pas en
   * quittant la carte) ; `zoomed` sert au grand aperçu affiché par-dessus les fenêtres d'effet.
   */
  const [zoomed, setZoomed] = useState<string | null>(null);
  /** Carte montrée (clic sur une carte adverse) : lueur pendant 2,5 s chez les deux joueurs + bip. */
  // `n` alterne la classe CSS pour relancer l'animation quand la même carte est montrée deux fois.
  const [pinged, setPinged] = useState<{ uid: string; n: number } | null>(null);
  const hoverCard = (cardId: string | null) => {
    if (cardId) setHovered(cardId);
    setZoomed(cardId);
  };
  /** L'écran de fin de partie a été fermé (pour regarder la table). */
  const [gameOverSeen, setGameOverSeen] = useState(false);
  /** Message bref (action refusée, consigne). */
  const [toast, setToast] = useState<string | null>(null);
  const showToast = useCallback((text: string) => setToast(text), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  /** Menu du clic droit ouvert, ou null. */
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  /** Confirmation affichée dans le simulateur : abandon, ou quitter une partie classée. */
  const [confirmDialog, setConfirmDialog] = useState<'concede' | 'leave' | 'back' | null>(null);
  const [fullscreen, setFullscreen] = useState(() => !!document.fullscreenElement);
  useEffect(() => {
    const sync = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };
  /** Écran tactile : carte montrée en grand après un appui long. */
  const [peek, setPeek] = useState<string | null>(null);
  const closeMenu = useCallback(() => {
    setMenu(null);
    setPeek(null);
  }, []);
  /** Téléphone : volet ouvert par-dessus la table (barre du haut, ou journal et chat). */
  const [phonePanel, setPhonePanel] = useState<'menu' | 'log' | null>(null);
  /** Téléphone : nombre de messages du chat à la dernière ouverture du volet. */
  const [chatSeen, setChatSeen] = useState(0);

  /** Nombre d'illustrations DON!! chargées (0 = pas encore, les DON!! restent jaunes). */
  const [donArtCount, setDonArtCount] = useState(0);
  const [donPickerOpen, setDonPickerOpen] = useState(false);
  /** Tapis de jeu : choix enregistré (prédéfini ou « custom ») et image importée. */
  const [matChoice, setMatChoice] = useState(savedPlaymatId);
  const [customMat, setCustomMat] = useState(savedCustomImage);
  const [matPickerOpen, setMatPickerOpen] = useState(false);
  const [emotesMuted, setEmotesMuted] = useEmoteMute();
  /** Solo : panneau de chargement de deck rouvert depuis le menu Réglages. */
  const [deckPanelOpen, setDeckPanelOpen] = useState(false);

  useEffect(() => {
    loadCardDatabase()
      .then((count) => setCardDb({ status: 'ready', count }))
      .catch((err: unknown) => setCardDb({ status: 'error', message: String(err) }));
    // Les illustrations DON!! sont un bonus : un échec n'empêche pas de jouer.
    loadDonArts()
      .then(setDonArtCount)
      .catch(() => setDonArtCount(0));
  }, []);

  const [state, setState] = useState<GameState>(
    () => restored?.state ?? createInitialState({ p1: 'Joueur 1', p2: 'Joueur 2' }),
  );
  const [conn, setConn] = useState<Connection>(() =>
    restored
      ? { status: 'reconnecting', me: restored.me, code: restored.code, token: restored.token, until: restored.deadline, claim: false }
      : { status: 'offline' },
  );
  const [error, setError] = useState<string | null>(null);
  /** Page d'accueil (connexion) ou table de jeu. */
  const [screen, setScreen] = useState<Screen>(() => (restored ? 'game' : pageFromUrl()));
  /** Tournoi affiché sur la page « Tournois » (gardé pour y revenir après un match). */
  const [tournamentOpen, setTournamentOpen] = useState<number | null>(restored?.tour?.tournamentId ?? null);

  /**
   * Changement d'écran animé : fondu enchaîné du navigateur (View Transitions), quasi gratuit
   * car le navigateur anime deux captures de l'écran. Sans cette API (ou si le système demande
   * moins d'animations), le changement est immédiat ; un léger fondu d'entrée CSS prend le relais.
   */
  const showScreen = useCallback((next: Screen) => {
    const doc = document as Document & { startViewTransition?: (update: () => void) => unknown };
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    // Fenêtres propres à la page quittée (bouton Retour du navigateur compris).
    setAiSetup(null);
    setMetaFight(null);
    setRankedSearch(null);
    // Onglet caché : le navigateur reporterait la transition jusqu'au retour sur l'onglet.
    if (!doc.startViewTransition || reduced || document.hidden) {
      setScreen(next);
      return;
    }
    let done = false;
    doc.startViewTransition(() => {
      done = true;
      flushSync(() => setScreen(next));
    });
    // Filet de sécurité : si la transition ne démarre pas, on change d'écran quand même.
    setTimeout(() => {
      if (!done) setScreen(next);
    }, 400);
  }, []);
  /** « Retour » du navigateur à la table (défini plus bas, avec `leave`). */
  const backAtTableRef = useRef(() => {});
  const goTo = usePageHistory(screen, showScreen, () => backAtTableRef.current());
  /** Salle d'un lien d'invitation (?salle=CODE), à rejoindre depuis l'accueil. */
  const [invitedRoom, setInvitedRoom] = useState(roomFromUrl);
  /** Code du replay partagé ouvert par un lien (?replay=…), ou null. */
  const [sharedReplay, setSharedReplay] = useState(sharedIdFromUrl);
  /** Deck partagé ouvert par un lien (?deck=…), ou null. */
  const [sharedDeck, setSharedDeck] = useState(sharedDeckFromUrl);
  /** Pseudo choisi sur la page d'accueil, envoyé à l'hôte une fois connecté. */
  const nameRef = useRef(savedName());

  // ---------- Compte ----------

  const { account, ready: accountReady, recovering, endRecovery } = useAccount();
  // Decks : dans le compte si connecté, sinon dans le navigateur.
  selectDeckStore(account !== null);
  const [accountDialog, setAccountDialog] = useState<AccountMode | null>(null);
  const [localDeckCount, setLocalDeckCount] = useState(0);
  const [accountNotice, setAccountNotice] = useState<string | null>(null);

  useEffect(() => {
    if (recovering) setAccountDialog('newPassword');
  }, [recovering]);

  // Raccourcis : ceux du compte, repris à la connexion.
  useEffect(() => syncShortcuts(account?.id ?? null), [account?.id]);

  // Le pseudo du compte remplace celui tapé à la main.
  useEffect(() => {
    if (account) nameRef.current = account.pseudo;
  }, [account]);

  // Decks restés dans le navigateur : proposés au transfert une fois connecté.
  useEffect(() => {
    if (!account) return;
    localDecks()
      .then((list) => setLocalDeckCount(list.length))
      .catch(() => setLocalDeckCount(0));
  }, [account, screen]);

  const moveDecks = async () => {
    try {
      const n = await moveLocalDecksToAccount();
      setLocalDeckCount(0);
      setAccountNotice(`${n} deck(s) transféré(s) dans ton compte.`);
    } catch (err) {
      setAccountNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const logOut = async () => {
    try {
      await signOut();
      setAccountNotice('Tu es déconnecté.');
    } catch (err) {
      setAccountNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const removeAccount = async () => {
    try {
      await deleteAccount();
      setAccountNotice('Ton compte a été supprimé.');
    } catch (err) {
      setAccountNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const stateRef = useRef(state);
  stateRef.current = state;
  const connRef = useRef(conn);
  connRef.current = conn;
  /** Partie contre l'IA : le deck qu'elle joue (p2), ou null. */
  const [aiDeck, setAiDeck] = useState<AiDeck | null>(null);
  const aiRef = useRef(aiDeck);
  aiRef.current = aiDeck;
  const [aiSpeed, setAiSpeed] = useAiSpeed();
  const [aiLevel, setAiLevel] = useAiLevel();
  const aiLevelRef = useRef(aiLevel);
  aiLevelRef.current = aiLevel;
  /** Fenêtre de préparation d'une partie contre l'IA : mon pseudo, ou null. */
  const [aiSetup, setAiSetup] = useState<string | null>(null);
  /** Deck de la page « Méta » à affronter (réglage de l'IA ouvert par-dessus). */
  const [metaFight, setMetaFight] = useState<AiDeck | null>(null);
  /** Partie classée en cours (null en salle libre ou en solo). */
  const rankedRef = useRef<(RankedMatch & { joinTries: number; reported: boolean }) | null>(restored?.ranked ?? null);
  /** Match de tournoi en cours (null sinon). */
  const tourRef = useRef<(TournamentGame & { joinTries: number; reported: boolean }) | null>(restored?.tour ?? null);
  /** L'adversaire a quitté volontairement : plus rien à reprendre. */
  const peerGoneRef = useRef(false);
  /** Bilan du dernier match classé (Elo gagné ou perdu), affiché en partie et à l'accueil. */
  const [rankedResult, setRankedResult] = useState<string | null>(null);
  /** État du dernier match classé dans la base (Elo avant / variation), pour l'écran de fin. */
  const [rankedOutcome, setRankedOutcome] = useState<MatchResult | null>(null);
  /** Recherche classée ouverte (pseudo du joueur), ou null. */
  const [rankedSearch, setRankedSearch] = useState<string | null>(null);
  const rankedNameRef = useRef('');
  rankedNameRef.current = rankedSearch ?? rankedNameRef.current;

  const me: PlayerId = roleOf(conn);
  /** Partie à deux en cours, y compris pendant une coupure. */
  const online = conn.status === 'connected' || conn.status === 'reconnecting';
  /** Partie avec un adversaire, humain ou IA : avant-partie (decks, dés, mulligan). */
  const duel = online || !!aiDeck;

  // Nouvelle carte montrée : lueur et bip, chez les deux joueurs. Allumée et éteinte par de simples
  // minuteurs (requestAnimationFrame est suspendu quand l'onglet est en arrière-plan : la lueur
  // pouvait s'allumer après son extinction et rester pour toujours). Pas de test d'horloge : les
  // horloges des deux ordinateurs peuvent différer.
  const pingAt = state.ping?.at;
  const firstPing = useRef(pingAt);
  useEffect(() => {
    if (!pingAt || !state.ping || pingAt === firstPing.current) return; // Ping déjà là à l'arrivée : pas de bip.
    const uid = state.ping.uid;
    setPinged((p) => (p?.uid === uid ? { uid, n: p.n + 1 } : { uid, n: 0 }));
    sfxPing();
    const hide = setTimeout(() => setPinged(null), 2500);
    return () => clearTimeout(hide);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pingAt]);

  // Effets sonores et animation de fin de combat, déduits du changement d'état (donc chez les deux
  // joueurs, l'invité ne recevant que les états). Rien sur une annulation (numéro d'action en baisse)
  // ni sur un état remplacé d'un bloc (nouvelle partie, arrivée dans la salle).
  const sfxPrev = useRef(state);
  useEffect(() => {
    const prev = sfxPrev.current;
    sfxPrev.current = state;
    if (state.seq <= prev.seq || state.seq - prev.seq > 5) return;
    playStateSounds(prev, state, me);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // « C'est à toi » (partie à deux) et confirmation avant de fermer la page pendant une partie.
  const inGame = screen === 'game' && !state.gameOver;
  useWakeLock(inGame);
  useYourMoveAlert(state, me, inGame && (conn.status === 'connected' || !!aiDeck));
  useLeaveWarning(inGame && (online || (conn.status === 'offline' && state.players[me].zones.leader.length > 0)));

  /** États précédents (hôte ou hors ligne), pour « Annuler la dernière action ». */
  const [restoredHistory] = useState(() => (restored?.replay ? rebuildHistory(restored.replay.data) : null));
  const historyRef = useRef<GameState[]>(restoredHistory?.states ?? []);
  /** Pour chaque état de `historyRef`, son numéro dans le replay (pour rejouer une annulation). */
  const historyFramesRef = useRef<number[]>(restoredHistory?.frames ?? []);
  /** États de `historyRef` d'où un geste automatique est parti : « Annuler » ne s'y arrête pas. */
  const [autoStates] = useState(() => new WeakSet<GameState>(restoredHistory?.auto ?? []));
  /** Replay en cours d'enregistrement (hôte ou hors ligne) : état de départ + étapes. */
  const replayRef = useRef<{ id: string; data: ReplayData }>(
    restored?.replay ?? { id: newReplayId(), data: { v: 1, start: state, frames: [] } },
  );
  /** Le replay a déjà été envoyé au compte (on le met à jour ensuite, sans message). */
  const replaySavedRef = useRef(false);

  /** Applique localement (hôte ou hors ligne) puis diffuse l'état à l'invité. */
  const applyAsHost = useCallback((action: GameAction) => {
    const current = stateRef.current;
    let next: GameState;
    const undoAccepted =
      action.type === 'answerUndo' && action.accept && current.undoRequest && current.undoRequest.by !== action.player;
    if (undoAccepted || (action.type === 'requestUndo' && connRef.current.status === 'offline')) {
      // Annulation : retour à l'état d'avant la dernière action (sans la demande d'annulation),
      // ou, pour un effet, à l'état d'avant l'action qui l'a déclenché (la carte jouée revient en main).
      const scope = action.type === 'requestUndo' ? action.scope ?? 'last' : current.undoRequest?.scope ?? 'last';
      const effect = current.pending?.[0];
      let previous = historyRef.current.pop();
      let previousFrame = historyFramesRef.current.pop();
      const holds = (s: GameState, e: { uid: string; timing: string }) =>
        s.pending?.some((p) => p.kind === 'effect' && p.uid === e.uid && p.timing === e.timing);
      const stepBack = () => {
        previous = historyRef.current.pop();
        previousFrame = historyFramesRef.current.pop();
      };
      if (scope === 'effect' && effect?.kind === 'effect') {
        while (previous && holds(previous, effect) && historyRef.current.length) stepBack();
      }
      // Effet appliqué automatiquement : retour avant la carte, sinon l'automatisme le rejouerait.
      // Contre l'IA : retour à mon dernier choix (sinon elle rejouerait aussitôt son coup).
      let leaving: { uid: string; timing: string } | undefined;
      while (previous && historyRef.current.length) {
        const first = previous.pending?.[0];
        const automatic = autoStates.has(previous);
        if (automatic && first?.kind === 'effect') leaving = first;
        if (!automatic && !(leaving && holds(previous, leaving)) && !(aiRef.current && hasChoice(previous, 'p2', aiLevelRef.current))) break;
        stepBack();
      }
      if (aiRef.current) {
        // L'avant-partie (dés, mulligan) ne s'annule pas.
        if (previous && !previous.turn.firstPlayer) {
          historyRef.current.push(previous);
          historyFramesRef.current.push(previousFrame ?? 0);
          previous = undefined;
        }
      }
      if (!previous) {
        next = applyAction(current, { type: 'answerUndo', player: action.player, accept: false });
        replayRef.current.data.frames.push({ a: { type: 'answerUndo', player: action.player, accept: false } });
      } else {
        replayRef.current.data.frames.push({ back: previousFrame ?? 0 });
        // Le chat n'est pas annulé : on garde les messages actuels.
        next = { ...previous, chat: current.chat, undoRequest: undefined, seq: current.seq + 1 };
        const text = scope === 'effect' ? '↶ carte et effet annulés' : '↶ dernière action annulée';
        next = { ...next, log: [...next.log, { seq: next.seq, player: null, text }] };
      }
    } else {
      next = applyAction(current, action);
      const frames = replayRef.current.data.frames;
      // Chat et carte montrée (ping) ne sont pas des actions de jeu : on ne les annule pas.
      if (!NOT_UNDOABLE.has(action.type)) {
        historyRef.current.push(current);
        historyFramesRef.current.push(frames.length);
        if ('auto' in action && action.auto) autoStates.add(current);
        if (historyRef.current.length > 60) {
          historyRef.current.shift();
          historyFramesRef.current.shift();
        }
      }
      if (!UNRECORDED.has(action.type)) frames.push({ a: action });
    }
    stateRef.current = next;
    setState(next);
    const c = connRef.current;
    if (c.status === 'connected') c.room.send({ kind: 'state', state: next });
  }, []);

  const dispatch = useCallback(
    (action: GameAction) => {
      const c = connRef.current;
      if (roleOf(c) === 'p2') {
        // Pendant une coupure, l'action est perdue : la table est de toute façon voilée.
        if (c.status !== 'offline' && c.status !== 'reconnecting') c.room.send({ kind: 'action', envelope: { actor: 'p2', action } });
      } else {
        applyAsHost(action);
      }
    },
    [applyAsHost],
  );

  // Serveur de dev seulement : accès direct au moteur pour les tests
  // (`__opsimu.state`, `__opsimu.dispatch({...})`), sans clics ni captures d'écran.
  // `__opsimu.fakeRanked(match, outcome)` simule une partie classée (écran de fin avec Elo).
  if (import.meta.env.DEV) {
    (window as unknown as { __opsimu: unknown }).__opsimu = {
      get state() {
        return stateRef.current;
      },
      dispatch,
      fakeRanked: (match: RankedMatch, outcome: MatchResult | null) => {
        rankedRef.current = { ...match, joinTries: 0, reported: true };
        setRankedOutcome(outcome);
      },
    };
  }

  /**
   * Hôte d'une salle : enregistre le replay dans son compte et l'envoie à l'invité (qui le garde
   * dans le sien). Appelé en fin de partie, au départ d'un joueur et en quittant la table.
   */
  const saveCurrentReplay = useCallback(() => {
    const c = connRef.current;
    if (c.status === 'offline' || roleOf(c) !== 'p1' || notStarted(stateRef.current)) return;
    const { id, data } = replayRef.current;
    const snapshot: ReplayData = { v: 1, start: data.start, frames: [...data.frames] };
    const summary = summarize(stateRef.current);
    const first = !replaySavedRef.current;
    replaySavedRef.current = true;
    saveReplay(id, 'p1', summary, snapshot).catch((err: unknown) =>
      showToast(`Replay non enregistré : ${err instanceof Error ? err.message : String(err)}`),
    );
    try {
      if (c.status === 'connected') c.room.send({ kind: 'replay', id, summary, data: snapshot });
    } catch {
      // Adversaire déjà parti : seul l'hôte garde le replay.
    }
    if (first && account) showToast('Replay enregistré dans ton compte.');
  }, [showToast, account]);

  /**
   * Partie classée : déclare le gagnant à la base (une seule fois), puis affiche le bilan Elo
   * dès que l'adversaire a confirmé.
   */
  const reportRanked = useCallback(
    (winner: PlayerId) => {
      const r = rankedRef.current;
      if (!r || r.reported) return;
      r.reported = true;
      const show = (text: string) => {
        setRankedResult(text);
        showToast(text);
      };
      void (async () => {
        try {
          let res = await reportMatchResult(r.matchId, winner);
          setRankedOutcome(res);
          let text = describeResult(res, r.role);
          for (let i = 0; !text && i < 30; i++) {
            if (i === 0) setRankedResult("Résultat envoyé : en attente de la confirmation de l'adversaire…");
            await new Promise((ok) => setTimeout(ok, 2000));
            res = await loadMatchResult(r.matchId);
            setRankedOutcome(res);
            text = describeResult(res, r.role);
          }
          show(text ?? "Résultat envoyé. Si l'adversaire a quitté la partie sans le confirmer, il sera validé dans 10 minutes.");
        } catch (err) {
          show(`Résultat classé non envoyé : ${err instanceof Error ? err.message : String(err)}`);
        }
      })();
    },
    [showToast],
  );

  // Partie classée : signe de vie tant qu'on est à la table (voir match_alive dans schema.sql).
  const aliveMatchId = conn.status === 'offline' ? null : (rankedRef.current?.matchId ?? null);
  useEffect(() => {
    if (aliveMatchId === null) return;
    sendMatchAlive(aliveMatchId);
    const timer = setInterval(() => sendMatchAlive(aliveMatchId), MATCH_ALIVE_MS);
    return () => clearInterval(timer);
  }, [aliveMatchId]);

  /** Match de tournoi : déclare le gagnant (une seule fois, avec quelques essais). */
  const reportTour = useCallback(
    (winner: PlayerId) => {
      const t = tourRef.current;
      if (!t || t.reported) return;
      t.reported = true;
      void (async () => {
        for (let i = 0; ; i++) {
          try {
            await reportTournamentMatch(t.matchId, winner);
            showToast('Résultat envoyé au tournoi.');
            return;
          } catch (err) {
            if (i >= 4) {
              showToast(`Résultat du tournoi non envoyé : ${err instanceof Error ? err.message : String(err)}`);
              return;
            }
            await new Promise((ok) => setTimeout(ok, 3000));
          }
        }
      })();
    },
    [showToast],
  );

  /** Résultat à enjeu (classé ou tournoi) : sans effet en salle libre. */
  const reportStakes = (winner: PlayerId) => {
    reportRanked(winner);
    reportTour(winner);
  };
  /** Partie à enjeu dont le résultat n'est pas encore déclaré. */
  const pendingStakes = () => {
    const match = rankedRef.current ?? tourRef.current;
    return match && !match.reported ? match : null;
  };

  /**
   * Elo de chaque joueur pour l'écran de fin (partie classée seulement). Les places p1 / p2 du
   * match sont celles de la partie (p1 = l'hôte). Avant validation : Elo connu à l'appariement.
   */
  const rankedElo = (): Record<PlayerId, EloLine> | null => {
    const r = rankedRef.current;
    if (!r) return null;
    const res = rankedOutcome;
    const line = (p: PlayerId): EloLine => ({
      before: res?.[`${p}_elo_before`] ?? (p === r.role ? r.myElo : r.opponentElo),
      delta: res?.status === 'done' ? (res[`${p}_delta`] ?? 0) : null,
    });
    return { p1: line('p1'), p2: line('p2') };
  };

  const gameOverKey = state.gameOver ? `${state.gameOver.winner}-${state.gameOver.reason}` : null;
  useEffect(() => {
    if (gameOverKey && stateRef.current.gameOver) reportStakes(stateRef.current.gameOver.winner);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameOverKey, reportRanked, reportTour]);
  useEffect(() => {
    if (gameOverKey) saveCurrentReplay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameOverKey]);

  /**
   * Statistiques personnelles : chaque joueur connecté ajoute la partie en ligne terminée à son
   * propre historique (une fois par partie ; victoire par abandon comprise en classé).
   */
  const matchRecordedRef = useRef(false);
  const recordResult = (winner: PlayerId) => {
    const c = connRef.current;
    const s = stateRef.current;
    if (matchRecordedRef.current || c.status === 'offline' || notStarted(s)) return;
    matchRecordedRef.current = true;
    const me = roleOf(c);
    const ranked = rankedRef.current;
    const summary = summarize(s);
    const opp = opponentOf(me);
    recordMatch({
      id: ranked
        ? `ranked-${ranked.matchId}`
        : tourRef.current
          ? `tour-${tourRef.current.matchId}`
          : me === 'p1' ? replayRef.current.id : newReplayId(),
      ranked: !!ranked,
      won: winner === me,
      my_leader: summary[`${me}_leader`],
      opp_leader: summary[`${opp}_leader`],
      opp_name: summary[`${opp}_name`],
      turns: summary.turns,
    }).catch(() => undefined);
  };
  useEffect(() => {
    if (!gameOverKey) matchRecordedRef.current = false; // Nouvelle partie (revanche comprise).
    else if (stateRef.current.gameOver) recordResult(stateRef.current.gameOver.winner);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameOverKey]);

  const handlers: RoomHandlers = {
    onOpen: (code: string, who: PlayerId) => {
      setConn((c) =>
        c.status === 'offline' || c.status === 'reconnecting'
          ? c
          : who === 'p1' ? { status: 'waiting', room: c.room, code } : { ...c, code },
      );
      // L'hôte arrive à la table dès que la salle existe, et y attend son adversaire.
      if (who === 'p1') goTo('game');
    },
    onPeerConnected: () => {
      setError(null);
      setConn((c) =>
        c.status === 'offline' || c.status === 'reconnecting' ? c : { status: 'connected', room: c.room, code: c.code ?? '' },
      );
      const c = connRef.current;
      if (c.status === 'offline' || c.status === 'reconnecting') return;
      if (c.room.me === 'p1') {
        // Adversaire arrivé dans la salle (en classé, le son a déjà été joué à la mise en relation).
        if (!rankedRef.current && !tourRef.current) sfxMatchFound();
        c.room.send({ kind: 'state', state: stateRef.current });
      } else {
        // L'invité donne son pseudo à l'hôte, puis rejoint la table.
        c.room.send({ kind: 'action', envelope: { actor: 'p2', action: { type: 'setName', player: 'p2', name: nameRef.current } } });
        goTo('game');
      }
    },
    onMessage: (msg: RoomMessage) => {
      if (msg.kind === 'state') setState(msg.state);
      else if (msg.kind === 'replay') {
        // Invité : copie du replay dans son propre compte (s'il est connecté).
        saveReplay(msg.id, 'p2', msg.summary, msg.data).catch(() => undefined);
      }
      // TODO : validation via rules/validateAction avant d'appliquer.
      else if (msg.kind === 'action') applyAsHost(msg.envelope.action);
      else if (msg.kind === 'leave') opponentLeft();
    },
    onClose: () => {
      const c = connRef.current;
      // Coupure en pleine partie : on laisse à l'adversaire le temps de revenir.
      if (c.status === 'connected' && !stateRef.current.gameOver) {
        const next: Connection = {
          status: 'reconnecting',
          me: c.room.me,
          code: c.code,
          token: c.room.token,
          until: Date.now() + RECONNECT_MS,
          claim: true,
        };
        c.room.close();
        connRef.current = next;
        setConn(next);
        setError(null);
        return;
      }
      setError("L'adversaire s'est déconnecté.");
      saveCurrentReplay();
    },
    onError: (m: string, type?: string) => {
      // Échec avant d'arriver à la table (code erroné…) : retour à l'accueil, connexion abandonnée.
      const c = connRef.current;
      // En pleine partie, perdre le serveur de mise en relation ne coupe pas le lien avec l'adversaire.
      if (c.status === 'connected' && type && NETWORK_ERRORS.has(type)) return;
      const unreachable = m.includes('Could not connect to peer');
      const paired = rankedRef.current ?? tourRef.current;
      // Partie classée ou de tournoi : la salle de l'adversaire (p1) n'est peut-être pas encore
      // créée, ou la négociation WebRTC a échoué : nouvelle tentative (toute erreur avant la connexion).
      if (c.status === 'connecting' && paired?.role === 'p2' && paired.joinTries < RANKED_JOIN_TRIES) {
        c.room.close();
        paired.joinTries++;
        setTimeout(() => {
          if ((rankedRef.current ?? tourRef.current) === paired) joinPairedRoom(paired);
        }, RANKED_JOIN_RETRY_MS);
        return;
      }
      const failedPairedJoin = paired?.role === 'p2' && c.status === 'connecting';
      if (c.status === 'connecting') {
        c.room.close();
        setConn({ status: 'offline' });
      }
      if (c.status === 'connecting') {
        rankedRef.current = null;
        tourRef.current = null;
      }
      setError(
        failedPairedJoin
          ? "Impossible de rejoindre la salle de l'adversaire (connexion pair-à-pair bloquée ou adversaire parti)."
          : unreachable
            ? 'Salle introuvable : vérifie le code.'
            : m,
      );
    },
  };

  useEffect(
    () => () => {
      const c = connRef.current;
      if (c.status !== 'offline' && c.status !== 'reconnecting') c.room.close();
    },
    [],
  );

  // ---------- Coupures et reprise ----------

  /** Départ volontaire de l'adversaire : en classé ou en tournoi, avant la fin, la partie est gagnée. */
  function opponentLeft() {
    const c = connRef.current;
    const match = pendingStakes();
    peerGoneRef.current = true;
    clearSession();
    if (match && !stateRef.current.gameOver) {
      reportStakes(match.role);
      recordResult(match.role);
      setError("L'adversaire a quitté la partie : victoire par abandon.");
    } else setError("L'adversaire a quitté la partie.");
    saveCurrentReplay();
    if (c.status === 'connected') c.room.close();
  }

  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  // La base de cartes doit être chargée avant que l'hôte n'applique de nouvelles actions.
  useReconnect(conn.status === 'reconnecting' && cardDb.status === 'ready' ? conn : null, () => handlersRef.current, {
    onBack: (room) => {
      const next: Connection = { status: 'connected', room, code: (connRef.current as Reconnecting).code };
      connRef.current = next;
      setConn(next);
      setError(null);
      showToast('Connexion rétablie.');
      if (room.me === 'p1') room.send({ kind: 'state', state: stateRef.current });
    },
    onGiveUp: (opponentGone) => {
      const match = pendingStakes();
      let message = opponentGone
        ? "L'adversaire n'est pas revenu."
        : "Reconnexion impossible dans le délai.";
      if (match) {
        if (opponentGone) {
          reportStakes(match.role);
          recordResult(match.role);
          message = "L'adversaire n'est pas revenu : victoire par abandon.";
        } else message += " Si ton adversaire est resté, la victoire lui revient.";
      }
      saveCurrentReplay();
      closeTable();
      setError(message);
    },
  });

  // Partie en ligne gardée dans l'onglet tant qu'elle n'est pas finie, pour la retrouver après un F5.
  const persist = () => {
    const c = connRef.current;
    if ((c.status !== 'connected' && c.status !== 'reconnecting') || stateRef.current.gameOver || peerGoneRef.current) return;
    const role = roleOf(c);
    saveSession({
      v: 1,
      at: Date.now(),
      until: c.status === 'reconnecting' ? c.until : null,
      me: role,
      code: c.code,
      token: c.status === 'connected' ? c.room.token : c.token,
      ranked: rankedRef.current,
      tour: tourRef.current,
      state: stateRef.current,
      replay: role === 'p1' ? replayRef.current : undefined,
    });
  };
  const persistRef = useRef(persist);
  persistRef.current = persist;
  useEffect(() => {
    if (state.gameOver) clearSession();
    else persistRef.current();
  }, [state, conn]);
  useEffect(() => {
    const save = () => persistRef.current();
    // Téléphone : une application en arrière-plan peut être fermée sans « pagehide ». La sauvegarde
    // faite en la quittant fait courir le délai de reprise à partir de ce moment-là.
    const saveWhenHidden = () => document.visibilityState === 'hidden' && save();
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', saveWhenHidden);
    return () => {
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', saveWhenHidden);
    };
  }, []);

  // ---------- Avant-partie (salle à deux) : choix du deck puis lancer de dés ----------

  /** Le joueur a quitté l'écran VS (dés et choix du premier joueur). */
  const [vsDone, setVsDone] = useState(() => !!restored?.state.lobby?.startingPlayer);
  /** Les panneaux du VS s'ouvrent : l'écran de mulligan est déjà affiché derrière. */
  const [vsOpening, setVsOpening] = useState(false);
  /** Le joueur a quitté l'écran de mulligan et rejoint la table. */
  const [mulliganDone, setMulliganDone] = useState(() => !!restored?.state.turn.firstPlayer);
  const lobby = state.lobby ?? { decks: {} };
  const bothLocked = !!lobby.decks.p1 && !!lobby.decks.p2;

  // L'hôte tire les dés dès que les deux decks sont verrouillés (relance en cas d'égalité).
  useEffect(() => {
    const c = connRef.current;
    const hosting = (c.status === 'connected' && c.room.me === 'p1') || !!aiRef.current;
    if (!hosting || !bothLocked || stateRef.current.lobby?.dice) return;
    const d6 = () => 1 + Math.floor(Math.random() * 6);
    let p1 = d6();
    let p2 = d6();
    while (p1 === p2) p2 = d6();
    applyAsHost({ type: 'rollDice', p1, p2 });
  }, [bothLocked, applyAsHost]);

  /**
   * Verrouillage du deck : il reste caché à l'adversaire et n'est posé sur la table qu'au
   * lancer de dés, une fois les deux decks verrouillés.
   */
  const lockDeck = (deck: ParsedDeck, name: string, arts?: Record<string, string>, sleeve?: string) => {
    dispatch({
      type: 'lockDeck',
      player: me,
      locked: {
        name,
        leader: deck.leader,
        deck: deck.deck,
        arts,
        seed: newSeed(),
        lifeCount: getCard(deck.leader)?.life ?? DEFAULT_LIFE,
        handSize: OPENING_HAND,
        donArt: preferredDonArt() ?? undefined,
        sleeve: sleeve ?? preferredSleeve(),
      },
    });
  };

  // Match de tournoi : le deck inscrit est verrouillé d'office, sans écran de choix.
  const myDeckLocked = !!lobby.decks[me];
  useEffect(() => {
    const deck = tourRef.current?.deck;
    if (!deck || connRef.current.status !== 'connected' || cardDb.status !== 'ready' || myDeckLocked) return;
    const parsed = parseDeckList(deckToText(deck.leader, deck.cards));
    if (parsed.errors.length) showToast(`Deck du tournoi illisible : ${parsed.errors.join(' ')}`);
    else lockDeck(parsed, deck.name, deck.arts, deck.sleeve);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn.status, cardDb.status, myDeckLocked]);

  // Contre l'IA : elle verrouille son deck dès que la table est prête.
  const aiLocked = !!lobby.decks.p2;
  useEffect(() => {
    if (!aiDeck || aiLocked || cardDb.status !== 'ready') return;
    const parsed = parseDeckList(aiDeck.list);
    if (parsed.errors.length) {
      showToast(`Deck de l'IA illisible : ${parsed.errors.join(' ')}`);
      return;
    }
    applyAsHost({
      type: 'lockDeck',
      player: 'p2',
      locked: {
        name: getCard(parsed.leader)?.name ?? parsed.leader,
        leader: parsed.leader,
        deck: parsed.deck,
        seed: newSeed(),
        lifeCount: getCard(parsed.leader)?.life ?? DEFAULT_LIFE,
        handSize: OPENING_HAND,
      },
    });
  }, [aiDeck, aiLocked, cardDb.status, applyAsHost, showToast]);
  useAiOpponent(!!aiDeck && screen === 'game' && cardDb.status === 'ready', state, aiLevel, aiSpeed, applyAsHost);

  /** Nouvelle table vide, avec son pseudo à sa place (p1 : hôte ou solo). */
  const freshTable = (name: string, assisted = false) => {
    const next = createInitialState({ p1: name, p2: 'Adversaire' });
    // En salle à deux, les règles sont appliquées automatiquement par défaut ; en solo, bac à sable.
    next.settings.assisted = assisted;
    stateRef.current = next;
    clearSession();
    aiRef.current = null;
    setAiDeck(null);
    peerGoneRef.current = false;
    historyRef.current = [];
    historyFramesRef.current = [];
    replayRef.current = { id: newReplayId(), data: { v: 1, start: next, frames: [] } };
    replaySavedRef.current = false;
    setState(next);
    setAttackFrom(null);
    setGameOverSeen(false);
    setSelectedDon(null);
    setHovered(null);
    setVsDone(false);
    setVsOpening(false);
    setMulliganDone(false);
  };

  const rememberName = (name: string) => {
    // Pseudo donné d'office hors ligne : celui du champ reste vide.
    if (name === DEFAULT_NAME) return;
    nameRef.current = name;
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      // Pseudo non retenu : il faudra le retaper à la prochaine visite.
    }
  };

  const hostRoom = (name: string, fixedCode?: string) => {
    if (!fixedCode) {
      rankedRef.current = null;
      tourRef.current = null;
    }
    rememberName(name);
    setError(null);
    freshTable(name, true);
    setConn({ status: 'connecting', room: Room.host(handlers, fixedCode) });
  };
  const joinRoom = (name: string, code: string) => {
    // Invitation consommée : son code ne doit pas revenir avec « Retour » ou un rechargement.
    setInvitedRoom(null);
    if (roomFromUrl()) history.replaceState(history.state, '', location.pathname);
    rankedRef.current = null;
    tourRef.current = null;
    rememberName(name);
    setError(null);
    freshTable('Hôte');
    setConn({ status: 'connecting', room: Room.join(code, handlers) });
  };
  /**
   * Partie classée trouvée : p1 crée la salle avec le code donné par la file d'attente,
   * p2 la rejoint (en réessayant tant que la salle de p1 n'existe pas encore).
   */
  const startRanked = (match: RankedMatch) => {
    setRankedSearch(null);
    tourRef.current = null;
    const name = rankedNameRef.current;
    if (match.role === 'p1') {
      rankedRef.current = { ...match, joinTries: 0, reported: false };
      hostRoom(name, match.room);
      return;
    }
    rememberName(name);
    setError(null);
    freshTable('Hôte');
    const ranked = { ...match, joinTries: 0, reported: false };
    rankedRef.current = ranked;
    joinPairedRoom(ranked);
  };
  /** Match de tournoi lancé : mêmes rôles qu'en classé (p1 crée la salle, p2 la rejoint). */
  const startTournamentGame = (game: TournamentGame) => {
    const name = account?.pseudo ?? nameRef.current;
    rankedRef.current = null;
    setRankedResult(null);
    const tour = { ...game, joinTries: 0, reported: false };
    tourRef.current = tour;
    if (game.role === 'p1') {
      hostRoom(name, game.room);
      return;
    }
    rememberName(name);
    setError(null);
    freshTable('Hôte');
    joinPairedRoom(tour);
  };
  /**
   * Invité (classé ou tournoi) : une tentative de connexion à la salle de p1. Sans réponse au bout
   * de RANKED_ATTEMPT_MS (offre perdue, négociation bloquée), elle est abandonnée et relancée
   * comme une erreur, pour ne jamais rester bloqué sur « Connexion à la salle… ».
   */
  function joinPairedRoom(paired: { room: string }) {
    const room = Room.join(paired.room, handlers);
    setConn({ status: 'connecting', room });
    connRef.current = { status: 'connecting', room };
    setTimeout(() => {
      const c = connRef.current;
      if ((rankedRef.current ?? tourRef.current) === paired && c.status === 'connecting' && c.room === room) {
        handlers.onError('Délai de connexion dépassé.');
      }
    }, RANKED_ATTEMPT_MS);
  }
  const playSolo = (name: string) => {
    rankedRef.current = null;
    tourRef.current = null;
    rememberName(name);
    setError(null);
    freshTable(name);
    goTo('game');
  };
  const playAi = (name: string, deck: AiDeck) => {
    rankedRef.current = null;
    tourRef.current = null;
    rememberName(name);
    setError(null);
    setAiSetup(null);
    setMetaFight(null);
    freshTable(name, true);
    stateRef.current.players.p2.name = AI_LEVELS.find((l) => l.id === aiLevel)!.player;
    aiRef.current = deck;
    setAiDeck(deck);
    goTo('game');
  };
  /** Ferme la table (connexion déjà fermée ou abandonnée) et revient à l'accueil. */
  function closeTable() {
    clearSession();
    matchRecordedRef.current = false;
    connRef.current = { status: 'offline' };
    setConn({ status: 'offline' });
    aiRef.current = null;
    setAiDeck(null);
    rankedRef.current = null;
    // Après un match de tournoi, retour au tournoi.
    const next = tourRef.current ? 'tournaments' : 'home';
    tourRef.current = null;
    setError(null);
    setMenu(null);
    setConfirmDialog(null);
    setDonPickerOpen(false);
    goTo(next);
  }
  /** Quitte la table : ferme la salle et revient à l'accueil. */
  const leave = (confirmed: unknown = false) => {
    const c = connRef.current;
    const match = pendingStakes();
    const playing = c.status === 'connected' || c.status === 'reconnecting';
    if (match && playing && !stateRef.current.gameOver) {
      if (confirmed !== true) {
        setConfirmDialog('leave');
        return;
      }
      reportStakes(opponentOf(match.role));
      recordResult(opponentOf(match.role));
    }
    saveCurrentReplay();
    if (c.status !== 'offline' && c.status !== 'reconnecting') c.room.close(true);
    closeTable();
  };

  /** Partie en cours : confirmation ; en classé ou en tournoi, celle de `leave`. */
  backAtTableRef.current = () => {
    const c = connRef.current;
    const s = stateRef.current;
    const atStake = !s.gameOver && (c.status !== 'offline' || s.players[roleOf(c)].zones.leader.length > 0);
    const playing = c.status === 'connected' || c.status === 'reconnecting';
    if (atStake && !(playing && pendingStakes())) setConfirmDialog('back');
    else leave();
  };

  const copyRoomLink = async (code: string) => {
    const url = roomUrl(code);
    showToast((await copyText(url)) ? 'Lien d’invitation copié : envoie-le à ton adversaire.' : url);
  };

  const loadDeck = ({ leader, deck }: ParsedDeck, arts?: Record<string, string>) => {
    const lifeCount = getCard(leader)?.life ?? DEFAULT_LIFE;
    dispatch({ type: 'loadDeck', player: me, leader, deck, seed: newSeed(), arts });
    dispatch({ type: 'setupGame', player: me, lifeCount, handSize: OPENING_HAND });
    const art = preferredDonArt();
    if (art && art !== state.players[me].donArt) dispatch({ type: 'setDonArt', player: me, artId: art });
    const sleeve = preferredSleeve();
    if (sleeve !== state.players[me].sleeve) dispatch({ type: 'setSleeve', player: me, sleeve });
  };

  const pickDonArt = (artId: string) => {
    dispatch({ type: 'setDonArt', player: me, artId });
    setPreferredDonArt(artId);
  };

  const donArtItem: MenuItem = {
    label: "Changer l'illustration DON!!…",
    separator: true,
    onSelect: () => setDonPickerOpen(true),
  };

  const assisted = !!state.settings?.assisted;
  // Solo sans deck : rien à jouer, ni tour ni actions à proposer.
  const noDeck = conn.status === 'offline' && !aiDeck && state.players[me].zones.leader.length === 0;
  // Mode assisté : carte de la main en attente de confirmation avant d'être jouée.
  const [confirmPlay, setConfirmPlay] = useState<string | null>(null);
  const [bugOpen, setBugOpen] = useState(false);

  const endTurnDisabled =
    assisted && (notStarted(state) || state.turn.activePlayer !== me || !!state.battle || state.pending.length > 0 || !!state.gameOver);
  // Raccourcis clavier et souris de la partie (menu « Raccourcis »).
  const shortcuts = useShortcuts();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  /** Ouvre la défausse d'un joueur, ou la referme si elle est déjà affichée. */
  const toggleTrash = (owner: PlayerId) => {
    setPileView((v) => (v?.mode === 'trash' && v.owner === owner ? null : { mode: 'trash', owner }));
    setZoomed(null);
    return true;
  };
  useGameShortcuts(screen === 'game', {
    endTurn: () => {
      if (!endTurnDisabled && state.turn.activePlayer === me && !state.gameOver) dispatch({ type: 'endTurn', player: me, at: Date.now() });
      return true;
    },
    undo: () => {
      if (!state.undoRequest) dispatch({ type: 'requestUndo', player: me });
      return true;
    },
    // Terminer l'effet ne passe qu'après les boutons de validation de ses étapes.
    confirm: () => clickShortcut('confirm') || clickShortcut('finish'),
    cancel: () => {
      if (clickShortcut('cancel')) return true;
      if (selectedDon) {
        setSelectedDon(null);
        return true;
      }
      return clickShortcut('reduce');
    },
    // « Passer » l'étape en cours avant de refuser tout l'effet.
    decline: () => clickShortcut('skip') || clickShortcut('decline'),
    toggleWindow: () => clickShortcut('expand') || clickShortcut('reduce'),
    myTrash: () => toggleTrash(me),
    theirTrash: () => toggleTrash(opponentOf(me)),
  });

  /** « Sans confirmation » (menu Raccourcis) : jamais au doigt, où un appui part vite par erreur. */
  const requestPlay = (uid: string) => {
    if (shortcuts.skipPlayConfirm && !isTouchDevice()) dispatch({ type: 'playCard', player: me, uid });
    else setConfirmPlay(uid);
  };
  const requestAttack = (attacker: string, target: string) => {
    if (shortcuts.skipAttackConfirm && !isTouchDevice()) {
      dispatch({ type: 'declareAttack', player: me, attacker, target });
      setAttackFrom(null);
    } else setAttackTo(target);
  };

  /** Défense : cartes de Contre choisies, envoyées seulement à la confirmation. */
  const [counterPick, setCounterPick] = useState<string[]>([]);
  useEffect(() => setCounterPick([]), [state.battle?.attacker, state.battle?.step, state.turn.number]);
  const defenseNow = battleChoices(state, me);
  // Une carte qui n'est plus jouable (défaussée par un effet, annulation…) sort de la sélection.
  const pickedCounters = counterPick.filter((uid) => defenseNow.counters.includes(uid) || defenseNow.events.includes(uid));

  const toggleCounter = (uid: string) => {
    if (pickedCounters.includes(uid)) return setCounterPick(pickedCounters.filter((u) => u !== uid));
    const next = [...pickedCounters, uid];
    // Les Événements [Counter] choisis doivent pouvoir être payés ensemble.
    const cost = next
      .filter((u) => defenseNow.events.includes(u))
      .reduce((n, u) => n + (getCard(state.cards[u].cardId)?.cost ?? 0), 0);
    const active = state.players[me].zones.cost.filter((u) => state.cards[u].cardId === DON_CARD_ID && !state.cards[u].rested).length;
    if (defenseNow.events.includes(uid) && cost > active) return showToast(`Pas assez de DON!! actives (coût total ${cost}).`);
    setCounterPick(next);
  };

  const confirmCounters = () => {
    // Les valeurs de Contre d'abord, puis les Événements (dont l'effet s'ouvre ensuite).
    for (const uid of pickedCounters.filter((u) => defenseNow.counters.includes(u))) dispatch({ type: 'counterCard', player: me, uid });
    for (const uid of pickedCounters.filter((u) => defenseNow.events.includes(u))) dispatch({ type: 'playCounterEvent', player: me, uid });
    setCounterPick([]);
  };

  /** Clic gauche : jouer / piocher la Vie / sélectionner une DON!! / l'attacher / épuiser. */
  const onCardClick = (uid: string, zone: ZoneId) => {
    const card = state.cards[uid];
    if (!card) return;

    // Défense en combat : un clic bloque avec ce Personnage, ou choisit / retire cette carte de Contre.
    const defense = defenseNow;
    if (defense.defending && card.owner === me) {
      if (defense.blockers.includes(uid)) return dispatch({ type: 'block', player: me, blocker: uid });
      if (defense.counters.includes(uid) || defense.events.includes(uid)) return toggleCounter(uid);
      // Le reste de la main ne se joue pas pendant la défense (mode assisté).
      if (assisted && zone === 'hand') {
        showToast(state.battle?.step === 'block' ? 'Choisis d’abord : bloquer, ou « Ne pas bloquer ».' : "Cette carte n'a pas de Contre.");
        return;
      }
    }

    // Choix de la cible d'une attaque (assisté : Leader adverse ou Personnage adverse épuisé) ;
    // l'attaque n'est déclarée qu'à la confirmation.
    if (attackFrom && card.owner !== me) {
      if (canBeAttacked(state, me, uid, attackFrom)) {
        requestAttack(attackFrom, uid);
      } else if (canBeAttacked(state, me, uid)) {
        showToast('[Rush: Character] : ce tour-ci, il ne peut attaquer que des Personnages.');
      } else {
        showToast(assisted ? 'Cible invalide : le Leader adverse ou un Personnage adverse épuisé.' : 'Cible invalide : le Leader ou un Personnage adverse.');
      }
      return;
    }
    if (attackFrom && card.owner === me && uid === attackFrom) {
      setAttackFrom(null);
      return;
    }
    // Clic sur une carte adverse visible : elle brille chez les deux joueurs (cible annoncée), avec un bip.
    if (card.owner !== me) {
      if (zone !== 'hand' && zone !== 'deck' && zone !== 'donDeck') dispatch({ type: 'ping', player: me, uid, at: Date.now() });
      return;
    }

    if (assisted && zone === 'life') {
      showToast('Mode assisté : les cartes de Vie se prennent automatiquement (dégâts, effets).');
      return;
    }
    if (assisted && !selectedDon) {
      if (zone === 'hand') {
        requestPlay(uid);
        return;
      }
      if (zone === 'leader' || zone === 'characters') {
        if (attackFrom === uid) {
          setAttackFrom(null);
          return;
        }
        const reason = canAttack(state, me, uid);
        if (reason) showToast(`Impossible d'attaquer : ${reason}.`);
        else {
          setAttackFrom(uid);
          showToast('Choisis la cible : le Leader adverse ou un Personnage adverse épuisé.');
        }
        return;
      }
    }
    if (zone === 'cost' && card.cardId === DON_CARD_ID) {
      if (assisted && card.rested) {
        setSelectedDon(null);
        showToast('Une DON!! épuisée ne peut pas être attachée.');
        return;
      }
      setDonSel((s) => (s.includes(uid) ? s.filter((u) => u !== uid) : [...s, uid]));
      return;
    }
    if (selectedDon && (zone === 'leader' || zone === 'characters')) {
      for (const donUid of donSel) dispatch({ type: 'attachDon', donUid, targetUid: uid });
      setSelectedDon(null);
      return;
    }
    setSelectedDon(null);
    if (zone === 'hand') {
      dispatch({ type: 'moveCard', uid, to: { player: me, zone: 'characters' } });
    } else if (zone === 'life') {
      dispatch({ type: 'moveCard', uid, to: { player: me, zone: 'hand' } });
    } else if (zone === 'characters' || zone === 'leader' || zone === 'stage') {
      dispatch({ type: 'setRested', uid, rested: !card.rested });
    }
  };

  /** Double-clic sur une de ses DON!! (zone de coût) : la préparer ou l'épuiser. */
  const onCardDoubleClick = (uid: string, zone: ZoneId) => {
    const card = state.cards[uid];
    if (!card || card.owner !== me || zone !== 'cost' || card.cardId !== DON_CARD_ID) return;
    setSelectedDon(null);
    dispatch({ type: 'setRested', uid, rested: !card.rested });
  };

  /** Clic droit sur une de ses cartes : menu des déplacements et réglages possibles. */
  const onCardMenu = (uid: string, zone: ZoneId, x: number, y: number, extraItems: MenuItem[] = []) => {
    const card = state.cards[uid];
    if (!card || card.owner !== me) return;
    setSelectedDon(null);
    const isDon = card.cardId === DON_CARD_ID;
    const data = getCard(card.cardId);
    const move = (to: ZoneId, extra: { index?: number; faceUp?: boolean } = {}) => () =>
      dispatch({ type: 'moveCard', uid, to: { player: me, zone: to }, ...extra });
    const items: MenuItem[] = [...extraItems];
    const add = (label: string, onSelect: () => void, show = true) => {
      if (show) items.push({ label, onSelect });
    };
    /** Met un trait au-dessus du groupe d'options qui commence à `from`. */
    const separateFrom = (from: number) => {
      if (from > 0 && items[from]) items[from] = { ...items[from], separator: true };
    };

    /** Range les options ajoutées depuis `from` sous un même intitulé. */
    const groupFrom = (from: number, group: string) => {
      if (items.length - from > 1) for (let i = from; i < items.length; i++) items[i] = { ...items[i], group };
    };

    if (isDon) {
      // Une DON!! ne quitte jamais la zone de coût, sauf pour retourner dans le deck DON!!.
      add(card.rested ? 'Redresser' : 'Épuiser', () => dispatch({ type: 'setRested', uid, rested: !card.rested }));
      add('Remettre dans le deck DON!!', move('donDeck'));
      if (donArtCount > 0) items.push(donArtItem);
    } else {
      const onMat = zone === 'leader' || zone === 'characters' || zone === 'stage';
      if (zone === 'leader' || zone === 'characters') {
        add('Attaquer…', () => {
          const reason = canAttack(state, me, uid);
          if (reason) showToast(`Impossible d'attaquer : ${reason}.`);
          else {
            setAttackFrom(uid);
            showToast(assisted ? 'Choisis la cible : le Leader adverse ou un Personnage adverse épuisé.' : 'Choisis la cible : le Leader ou un Personnage adverse.');
          }
        });
      }
      if (onMat) {
        for (const timing of ['Activate: Main', 'When Attacking', 'On Play', 'End of Your Turn'] as const) {
          if (hasTiming(data, timing)) {
            const needDon = assisted ? missingDon(card, timing) : 0;
            if (assisted && usedThisTurn(state, card, timing)) {
              add(`Effet [${timing}] (déjà utilisé ce tour)`, () => showToast('Effet [Once Per Turn] : déjà utilisé ce tour.'));
            } else if (needDon) {
              add(`Effet [${timing}] (${needDon} DON!! requise${needDon > 1 ? 's' : ''})`, () =>
                showToast(`Effet [DON!! x${needDon}] : attache ${needDon} DON!! à cette carte pour l'activer.`),
              );
            } else {
              add(`Effet [${timing}]…`, () => dispatch({ type: 'activateEffect', player: me, uid, timing }));
            }
          }
        }
      }
      add(card.rested ? 'Redresser' : 'Épuiser', () => dispatch({ type: 'setRested', uid, rested: !card.rested }), onMat);
      // Mode assisté : une carte de Vie ne se déplace pas à la main (seulement la retourner).
      if (zone !== 'leader' && !(assisted && zone === 'life')) {
        const firstMove = items.length;
        add('En main', move('hand'), zone !== 'hand');
        add('Défausse', move('trash'), zone !== 'trash');
        add('Jouer en Personnage', move('characters'), zone !== 'characters' && data?.category !== 'stage');
        add('Jouer en Terrain', move('stage'), zone !== 'stage' && data?.category === 'stage');
        add('Dessus du deck', move('deck', { index: 0, faceUp: false }));
        add('Dessous du deck', move('deck', { faceUp: false }));
        add('Ajouter à la Vie (face cachée)', move('life', { faceUp: false }), zone !== 'life');
        separateFrom(firstMove);
        groupFrom(firstMove, 'Déplacer vers');
      }
      if (zone === 'life') {
        add(card.faceUp ? 'Retourner face cachée' : 'Retourner face visible', () => dispatch({ type: 'flip', uid }));
      }
      if (zone === 'leader' || zone === 'characters') {
        const first = items.length;
        add('Puissance +1000', () => dispatch({ type: 'setPowerModifier', uid, value: card.powerModifier + 1000 }));
        add('Puissance −1000', () => dispatch({ type: 'setPowerModifier', uid, value: card.powerModifier - 1000 }));
        add('Réinitialiser la puissance', () => dispatch({ type: 'setPowerModifier', uid, value: 0 }), card.powerModifier !== 0);
        separateFrom(first);
        groupFrom(first, 'Puissance');
        // Détacher 1, 2, 3… DON!! (jusqu'à 5 au choix), ou toutes d'un coup.
        const attachedCount = card.attachedDon.length;
        const firstDetach = items.length;
        for (let n = 1; n <= Math.min(attachedCount - 1, 5); n++) {
          add(`Détacher ${n} DON!!`, () => dispatch({ type: 'detachAllDon', targetUid: uid, count: n }));
        }
        if (attachedCount > 0) {
          add(attachedCount === 1 ? 'Détacher la DON!!' : `Détacher toutes les DON!! (${attachedCount})`, () =>
            dispatch({ type: 'detachAllDon', targetUid: uid }),
          );
        }
        separateFrom(firstDetach);
        groupFrom(firstDetach, 'Détacher des DON!!');
        // Statuts posés à la main (badges) : effets adverses ou propres à noter sur la carte.
        const firstStatus = items.length;
        for (const status of ['noAttack', 'noBlock', 'noKO', 'unblockable', 'noRefresh', 'noRest'] as const) {
          const on = card.statuses?.includes(status);
          add(`${on ? '✓ ' : ''}Statut : ${STATUS_NAMES[status]}`, () => dispatch({ type: 'toggleStatus', uid, status }));
        }
        separateFrom(firstStatus);
        groupFrom(firstStatus, 'Statut');
        add('Montrer à l’adversaire (lueur + bip)', () => dispatch({ type: 'ping', player: me, uid, at: Date.now() }));
        separateFrom(items.length - 1);
      }
    }
    // Une carte face cachée (Vie) ne doit pas révéler son nom dans le titre du menu.
    const known = card.faceUp || zone === 'hand';
    const title = isDon ? 'DON!!' : known ? data?.name ?? card.cardId : 'Carte face cachée';
    // Options de la pile (ex. « Parcourir la défausse ») séparées de celles de la carte.
    if (extraItems.length && items[extraItems.length]) items[extraItems.length] = { ...items[extraItems.length], separator: true };
    if (items.length) setMenu({ x, y, title, items });
  };

  // ---------- Glisser-déposer ----------

  const [dragging, setDragging] = useState<DragInfo | null>(null);
  const [dropZone, setDropZone] = useState<ZoneId | null>(null);

  const onDragCard = (drag: DragInfo | null) => {
    setDragging(drag);
    setDropZone(null);
    setSelectedDon(null);
    setMenu(null);
  };

  const draggedCard = dragging ? state.cards[dragging.uid] : undefined;
  const draggingDon = draggedCard?.cardId === DON_CARD_ID;

  /** Zones où la carte glissée peut être posée. */
  const canDrop = (zone: ZoneId): boolean => {
    if (!dragging) return false;
    // Main → main : tri manuel des cartes.
    if (zone === dragging.zone) return zone === 'hand';
    if (draggingDon && assisted && draggedCard?.rested) return zone === 'donDeck';
    if (draggingDon) return zone === 'leader'|| zone === 'characters' || zone === 'cost' || zone === 'donDeck';
    return zone !== 'leader' && zone !== 'cost' && zone !== 'donDeck';
  };

  /**
   * Dépôt d'une carte : elle est placée automatiquement selon la zone et son type.
   * - DON!! sur un Leader ou un Personnage : attachée à cette carte.
   * - Terrain posé chez les Personnages (ou l'inverse) : rangé dans la bonne zone.
   * - Événement posé chez les Personnages : joué, donc envoyé à la défausse.
   * - Deck : dessus du deck, face cachée. Vie : face cachée.
   */
  const onCardDrop = (zone: ZoneId, targetUid: string | null, after = false) => {
    const drag = dragging;
    onDragCard(null);
    if (!drag || !canDrop(zone)) return;
    const card = state.cards[drag.uid];
    if (!card || card.owner !== me) return;
    if (drag.zone === 'hand' && zone === 'hand') {
      const hand = state.players[me].zones.hand;
      const at = targetUid && hand.includes(targetUid) ? hand.indexOf(targetUid) + (after ? 1 : 0) : hand.length;
      // Indice après retrait de la carte de sa place d'origine.
      const index = at > hand.indexOf(card.uid) ? at - 1 : at;
      if (index !== hand.indexOf(card.uid)) dispatch({ type: 'reorderHand', player: me, uid: card.uid, index });
      return;
    }
    const to = (z: ZoneId) => ({ player: me, zone: z });

    if (card.cardId === DON_CARD_ID) {
      if (zone === 'leader' || zone === 'characters') {
        const zoneCards = state.players[me].zones[zone];
        // Sur le Leader, la cible est évidente ; chez les Personnages, il faut lâcher sur une carte.
        const target = targetUid && zoneCards.includes(targetUid) ? targetUid : zone === 'leader' ? zoneCards[0] : null;
        if (target) dispatch({ type: 'attachDon', donUid: card.uid, targetUid: target });
      } else {
        dispatch({ type: 'moveCard', uid: card.uid, to: to(zone) });
      }
      return;
    }

    const category = getCard(card.cardId)?.category;
    let dest = zone;
    if (zone === 'characters' && category === 'stage') dest = 'stage';
    else if (zone === 'characters' && category === 'event') dest = 'trash';
    else if (zone === 'stage' && category === 'character') dest = 'characters';
    if (dest === drag.zone) return;
    // Mode assisté : poser une carte de sa main sur le terrain, c'est la jouer (coût payé en DON!!).
    if (assisted && drag.zone === 'hand' && (dest === 'characters' || dest === 'stage' || (dest === 'trash' && category === 'event'))) {
      requestPlay(card.uid);
      return;
    }

    if (dest === 'deck') dispatch({ type: 'moveCard', uid: card.uid, to: to('deck'), index: 0, faceUp: false });
    else if (dest === 'life') dispatch({ type: 'moveCard', uid: card.uid, to: to('life'), faceUp: false });
    else dispatch({ type: 'moveCard', uid: card.uid, to: to(dest) });
  };

  /** Clic droit sur une de ses piles. */
  const onPileMenu = (player: PlayerId, zone: ZoneId, x: number, y: number) => {
    if (player !== me) return;
    const zones = state.players[me].zones;
    const items: MenuItem[] = [];
    if (zone === 'deck') {
      const top = zones.deck[0];
      items.push(
        { label: 'Piocher', onSelect: () => dispatch({ type: 'draw', player: me, count: 1 }) },
        { label: 'Regarder le dessus du deck…', onSelect: () => openPile('top') },
        { label: 'Chercher dans le deck…', onSelect: () => openPile('deck') },
        { label: 'Mélanger', onSelect: () => dispatch({ type: 'shuffle', zone: { player: me, zone: 'deck' }, seed: newSeed() }) },
      );
      if (top) {
        items.push(
          {
            label: 'Défausser la carte du dessus',
            separator: true,
            onSelect: () => dispatch({ type: 'moveCard', uid: top, to: { player: me, zone: 'trash' } }),
          },
          {
            label: 'Ajouter le dessus à la Vie',
            onSelect: () => dispatch({ type: 'moveCard', uid: top, to: { player: me, zone: 'life' }, faceUp: false }),
          },
        );
      }
    } else if (zone === 'donDeck') {
      items.push(
        { label: '+1 DON!!', onSelect: () => dispatch({ type: 'addDon', player: me, count: 1 }) },
        { label: '+2 DON!!', onSelect: () => dispatch({ type: 'addDon', player: me, count: 2 }) },
      );
      if (donArtCount > 0) items.push(donArtItem);
    } else if (zone === 'trash') {
      // La défausse est face visible : son menu est celui de la carte du dessus.
      const top = zones.trash[zones.trash.length - 1];
      if (top) return onCardMenu(top, 'trash', x, y, [{ label: 'Parcourir la défausse…', onSelect: () => openPile('trash') }]);
    }
    if (items.length) setMenu({ x, y, items });
  };

  /** Comme sur une vraie table : on pioche sur son deck, on prend une DON!! sur son deck DON!!. */
  const onPileClick = (player: PlayerId, zone: ZoneId) => {
    // Défausse (la sienne ou celle de l'adversaire) : liste des cartes qu'elle contient.
    if (zone === 'trash') {
      setPileView({ mode: 'trash', owner: player });
      return;
    }
    if (player !== me) return;
    // Mode assisté : pioche et DON!! sont automatiques (le clic droit reste possible pour corriger).
    if (assisted) {
      showToast('Mode assisté : la pioche et les DON!! sont automatiques (clic droit pour corriger).');
      return;
    }
    if (zone === 'deck') dispatch({ type: 'draw', player: me, count: 1 });
    else if (zone === 'donDeck') dispatch({ type: 'addDon', player: me, count: 1 });
  };

  const opponent = opponentOf(me);

  /** Mise en évidence : attaquant choisi et ses cibles possibles, cartes du combat en cours. */
  const highlights: Record<string, string> = {};
  if (attackFrom) {
    highlights[attackFrom] = 'attack-source';
    for (const uid of [...state.players[opponent].zones.leader, ...state.players[opponent].zones.characters]) {
      if (canBeAttacked(state, me, uid, attackFrom)) highlights[uid] = 'attack-target';
    }
  }
  // Cible à confirmer : oubliée si l'attaque n'est plus possible (effet, annulation…).
  const attackPreview =
    attackFrom && attackTo && !canAttack(state, me, attackFrom) && canBeAttacked(state, me, attackTo, attackFrom)
      ? { attacker: attackFrom, target: attackTo }
      : null;
  if (attackPreview) highlights[attackPreview.target] = 'battle-target';
  if (state.battle) {
    highlights[state.battle.attacker] = 'battle-attacker';
    highlights[state.battle.target] = 'battle-target';
    // Défense : Bloqueurs et cartes de Contre cliquables, le reste de la main grisé.
    const { blockers, counters, events } = defenseNow;
    for (const uid of blockers) highlights[uid] = 'battle-blocker';
    if (counters.length + events.length) {
      for (const uid of state.players[me].zones.hand) {
        highlights[uid] = pickedCounters.includes(uid)
          ? 'battle-counter battle-picked'
          : counters.includes(uid) || events.includes(uid)
            ? 'battle-counter'
            : 'battle-dim';
      }
    }
  }
  if (pinged) highlights[pinged.uid] = pinged.n % 2 ? 'pinged pinged-alt' : 'pinged';

  // Avertissement du moteur (action refusée) : dernière entrée du journal, préfixée par ⚠.
  const lastLog = state.log[state.log.length - 1];
  useEffect(() => {
    if (lastLog && lastLog.player === me && lastLog.text.startsWith('⚠') && lastLog.seq === state.seq) {
      setToast(lastLog.text.slice(1).trim());
    }
  }, [lastLog, me, state.seq]);

  // Un combat ou un changement de tour annule la sélection d'attaquant.
  useEffect(() => setAttackFrom(null), [state.turn.number, state.battle?.attacker]);
  // La cible ne survit pas à l'attaquant choisi.
  useEffect(() => setAttackTo(null), [attackFrom]);

  /** Minuteur de tour (indicatif) : secondes restantes, recalculées chaque seconde. */
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!state.settings?.turnTimer) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [state.settings?.turnTimer]);
  const timeLeft =
    state.settings?.turnTimer && state.turn.startedAt
      ? Math.max(0, state.settings.turnTimer - Math.floor((now - state.turn.startedAt) / 1000))
      : null;

  const PHASES: Record<string, string> = {
    setup: 'Préparation',
    refresh: 'Redressement',
    draw: 'Pioche',
    don: 'DON!!',
    main: 'Phase principale',
    end: 'Fin',
  };

  // Tapis : un tapis prédéfini est partagé avec l'adversaire (son identifiant) ; une image importée
  // reste locale (l'adversaire voit alors le tapis par défaut).
  const sharedMat = matChoice === CUSTOM_MAT_ID ? 'default' : matChoice;
  const myMat = state.players[me]?.mat;
  useEffect(() => {
    if (myMat !== sharedMat) dispatch({ type: 'setMat', player: me, matId: sharedMat });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myMat, sharedMat, me, conn.status]);
  const matBackgrounds: Partial<Record<PlayerId, string>> = {
    [me]: matChoice === CUSTOM_MAT_ID && customMat ? customBackground(customMat) : playmatById(matChoice)?.background,
    [opponentOf(me)]: playmatById(state.players[opponentOf(me)]?.mat)?.background,
  };
  const pickMat = (id: string, image?: string) => {
    setMatChoice(id);
    savePlaymatId(id);
    if (image) setCustomMat(image);
  };

  const boardProps: BoardProps = {
    state,
    me,
    matBackgrounds,
    highlights,
    selectedUid: donSel,
    onCardClick,
    onCardMenu,
    onPileClick,
    onPileMenu,
    onCardHover: hoverCard,
    onCardPeek: setPeek,
    dragging,
    dropZone,
    onDragCard,
    onDragOverZone: setDropZone,
    canDrop,
    onCardDrop,
    onCardDoubleClick,
  };

  const openPage = (page: SitePage) => {
    if (page === 'tournaments') setError(null);
    goTo(page);
  };
  const signIn = () => {
    setAccountNotice(null);
    setAccountDialog('signin');
  };
  const siteMenu = (): SiteMenu => ({
    account,
    accountsEnabled,
    friendRequests: friends.data?.incoming.length ?? 0,
    onFriends: () => setFriendsOpen(true),
    onNavigate: openPage,
  });

  // ---------- Amis et invitations ----------

  /** Partie à deux en cours : les amis me voient « en partie » et leurs invitations attendent. */
  const busy = online && !state.gameOver;
  const friends = useFriends(account?.id ?? null, busy);
  const [friendsOpen, setFriendsOpen] = useState(false);
  /** Ami que j'invite dans ma salle (`n` distingue deux invitations au même ami). */
  const [inviting, setInviting] = useState<{ id: string; pseudo: string; n: number } | null>(null);
  /** Invitation à laquelle je viens de répondre, masquée sans attendre la base. */
  const [answeredInvite, setAnsweredInvite] = useState<string | null>(null);
  const inviteKey = (i: Invite) => `${i.id}:${i.room}`;
  const invite =
    !busy && conn.status !== 'connecting' && rankedSearch === null
      ? friends.data?.invites.find((i) => inviteKey(i) !== answeredInvite)
      : undefined;
  const newInvite = invite ? inviteKey(invite) : null;
  useEffect(() => {
    if (!newInvite) return;
    sfxChoice();
    // La fenêtre « Amis » est modale : elle empêcherait de répondre.
    setFriendsOpen(false);
    // La carte d'invitation suffit onglet visible ; caché, notification du navigateur.
    if (invite) {
      deliver({ title: 'OPSimu', text: `${invite.pseudo} t'invite à jouer.`, seen: true }, showToast);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newInvite]);

  // Demandes d'ami reçues : seules les nouvelles sont signalées (la première lecture sert de repère).
  const knownRequests = useRef<{ user: string; ids: Set<string> } | null>(null);
  const incoming = friends.data?.incoming;
  useEffect(() => {
    if (!incoming || !account) return;
    if (knownRequests.current?.user !== account.id) {
      knownRequests.current = { user: account.id, ids: new Set(incoming.map((p) => p.id)) };
      return;
    }
    const ids = knownRequests.current.ids;
    for (const p of incoming) {
      if (ids.has(p.id)) continue;
      ids.add(p.id);
      deliver(
        { title: 'OPSimu', text: `${p.pseudo} veut devenir ton ami.`, onClick: () => setFriendsOpen(true) },
        showToast,
      );
    }
  }, [incoming, account, showToast]);

  // Tournois : nouveau match ou adversaire prêt (en pause pendant une partie à deux).
  useTournamentWatch(account?.id ?? null, busy, (a) =>
    deliver(
      {
        title: a.tournament,
        text: a.kind === 'match' ? `Ton match contre ${a.opponent} est prêt.` : `${a.opponent} t'attend !`,
        seen: screen === 'tournaments' && tournamentOpen === a.tournamentId,
        onClick: () => {
          setTournamentOpen(a.tournamentId);
          goTo('tournaments');
        },
      },
      showToast,
    ),
  );

  const inviteFriend = (friend: Friend) => {
    if (!account) return;
    setInviting({ id: friend.id, pseudo: friend.pseudo, n: Date.now() });
    // Depuis l'accueil : la salle est d'abord créée, l'invitation part dès qu'elle a son code.
    if (conn.status === 'offline') {
      setFriendsOpen(false);
      hostRoom(account.pseudo);
    }
  };
  const waitingCode = conn.status === 'waiting' ? conn.code : null;
  useEffect(() => {
    if (!inviting || !waitingCode) return;
    sendInvite(inviting.id, waitingCode)
      .then(() => {
        showToast(`Invitation envoyée à ${inviting.pseudo}.`);
        friends.refresh();
      })
      .catch((err: unknown) => {
        setInviting(null);
        showToast(err instanceof Error ? err.message : String(err));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inviting?.n, waitingCode]);
  // Adversaire arrivé ou salle fermée : l'invitation n'a plus d'objet.
  useEffect(() => {
    if (!inviting || (conn.status !== 'connected' && conn.status !== 'offline')) return;
    setInviting(null);
    cancelInvites().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn.status]);
  const declined = !!inviting && !!friends.data?.sent.some((i) => i.id === inviting.id && i.declined);
  useEffect(() => {
    if (!declined || !inviting) return;
    showToast(`${inviting.pseudo} a refusé l'invitation.`);
    setInviting(null);
    cancelInvites().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [declined]);

  const respondInvite = (i: Invite, accept: boolean) => {
    setAnsweredInvite(inviteKey(i));
    answerInvite(i.id, accept)
      .catch(() => undefined)
      .then(friends.refresh);
    if (!accept || !account) return;
    if (inviting) {
      setInviting(null);
      cancelInvites().catch(() => undefined);
    }
    // Table en cours (solo, salle en attente, partie finie) : fermée avant de rejoindre.
    const c = connRef.current;
    if (c.status !== 'offline') {
      saveCurrentReplay();
      if (c.status !== 'reconnecting') c.room.close(true);
    }
    if (sharedDeck || sharedReplay) history.replaceState(history.state, '', location.pathname);
    setSharedDeck(null);
    setSharedReplay(null);
    setAccountDialog(null);
    setFriendsOpen(false);
    setRankedResult(null);
    closeTable();
    joinRoom(account.pseudo, i.room);
  };

  const renderScreen = () => {
  // Lien de deck partagé (?deck=<code>) : deck affiché directement, sans compte.
  if (sharedDeck) {
    if (cardDb.status !== 'ready') {
      return (
        <div className="app">
          <p className={cardDb.status === 'error' ? 'error' : 'status'}>
            {cardDb.status === 'error' ? `Impossible de charger la base de cartes : ${cardDb.message}` : 'Chargement de la base de cartes…'}
          </p>
        </div>
      );
    }
    const closeShared = (next: 'home' | 'decks') => {
      history.replaceState(history.state, '', location.pathname);
      setSharedDeck(null);
      goTo(next);
    };
    return (
      <SharedDeck
        code={sharedDeck}
        storage={account ? `dans le compte de ${account.pseudo}` : 'dans ce navigateur'}
        onBack={() => closeShared('home')}
        onEdit={() => closeShared('decks')}
      />
    );
  }

  // Page rechargée : attendre de savoir si un compte est connecté (decks, replays…).
  if (!accountReady && screen !== 'home' && screen !== 'game' && !sharedReplay) {
    return (
      <div className="app">
        <p className="status">Chargement…</p>
      </div>
    );
  }

  if (screen === 'decks') {
    if (cardDb.status !== 'ready') {
      return (
        <div className="app">
          <p className={cardDb.status === 'error' ? 'error' : 'status'}>
            {cardDb.status === 'error' ? `Impossible de charger la base de cartes : ${cardDb.message}` : 'Chargement de la base de cartes…'}
          </p>
          <button onClick={() => goTo('home')}>← Accueil</button>
        </div>
      );
    }
    return (
      <DeckBuilder
        key={account?.id ?? 'local'}
        storage={account ? `dans le compte de ${account.pseudo}` : 'dans ce navigateur'}
        onBack={() => goTo('home')}
        nav={NavSpace}
      />
    );
  }

  // Lien de replay partagé (?replay=<code>) : lecteur direct, sans compte.
  if (sharedReplay) {
    if (cardDb.status !== 'ready') {
      return (
        <div className="app">
          <p className={cardDb.status === 'error' ? 'error' : 'status'}>
            {cardDb.status === 'error' ? `Impossible de charger la base de cartes : ${cardDb.message}` : 'Chargement de la base de cartes…'}
          </p>
        </div>
      );
    }
    return (
      <SharedReplay
        shareId={sharedReplay}
        onBack={() => {
          history.replaceState(history.state, '', location.pathname);
          setSharedReplay(null);
          goTo('home');
        }}
      />
    );
  }

  if (screen === 'replays') {
    if (cardDb.status !== 'ready') {
      return (
        <div className="app">
          <p className="status">Chargement de la base de cartes…</p>
        </div>
      );
    }
    return (
      <Replays key={account?.id ?? 'local'} nav={NavSpace} signedIn={!!account} onSignIn={accountsEnabled ? signIn : undefined} />
    );
  }

  if (screen === 'stats') {
    if (cardDb.status !== 'ready') {
      return (
        <div className="app">
          <p className="status">Chargement de la base de cartes…</p>
        </div>
      );
    }
    return <Stats key={account?.id ?? 'local'} nav={NavSpace} signedIn={!!account} onSignIn={accountsEnabled ? signIn : undefined} />;
  }

  if (screen === 'tutorial') {
    if (cardDb.status !== 'ready') {
      return (
        <div className="app">
          <p className={cardDb.status === 'error' ? 'error' : 'status'}>
            {cardDb.status === 'error' ? `Impossible de charger la base de cartes : ${cardDb.message}` : 'Chargement de la base de cartes…'}
          </p>
          <button onClick={() => goTo('home')}>← Accueil</button>
        </div>
      );
    }
    return <Tutorial nav={NavSpace} />;
  }

  if (screen === 'meta') {
    if (cardDb.status !== 'ready') {
      return (
        <div className="app">
          <p className={cardDb.status === 'error' ? 'error' : 'status'}>
            {cardDb.status === 'error' ? `Impossible de charger la base de cartes : ${cardDb.message}` : 'Chargement de la base de cartes…'}
          </p>
          <button onClick={() => goTo('home')}>← Accueil</button>
        </div>
      );
    }
    return (
      <>
        <Meta
          key={account?.id ?? 'local'}
          nav={NavSpace}
          storage={account ? `dans le compte de ${account.pseudo}` : 'dans ce navigateur'}
          onEdit={() => goTo('decks')}
          onFight={setMetaFight}
        />
        {metaFight && (
          <AiSetup
            ready
            fixed={metaFight}
            level={aiLevel}
            onLevel={setAiLevel}
            speed={aiSpeed}
            onSpeed={setAiSpeed}
            onStart={(deck) => playAi(account?.pseudo ?? (nameRef.current || DEFAULT_NAME), deck)}
            onClose={() => setMetaFight(null)}
          />
        )}
      </>
    );
  }

  if (screen === 'ladder') {
    return <Ladder account={account} nav={NavSpace} onSignIn={accountsEnabled ? signIn : undefined} />;
  }

  if (screen === 'tournaments') {
    if (cardDb.status !== 'ready') {
      return (
        <div className="app">
          <p className={cardDb.status === 'error' ? 'error' : 'status'}>
            {cardDb.status === 'error' ? `Impossible de charger la base de cartes : ${cardDb.message}` : 'Chargement de la base de cartes…'}
          </p>
          <button onClick={() => goTo('home')}>← Accueil</button>
        </div>
      );
    }
    return (
        <Tournaments
          key={account?.id ?? 'local'}
          account={account}
          nav={NavSpace}
          openId={tournamentOpen}
          onOpen={(id) => {
            setError(null);
            setTournamentOpen(id);
          }}
          onPlay={startTournamentGame}
          connecting={conn.status === 'connecting'}
          error={error}
          onSignIn={accountsEnabled ? signIn : undefined}
        />
    );
  }

  if (screen === 'home') {
    return (
      <>
        <Home
          key={account?.id ?? 'local'}
          initialName={account?.pseudo ?? nameRef.current}
          busy={conn.status === 'connecting'}
          error={error ?? accountNotice}
          notice={rankedResult}
          onHost={hostRoom}
          onJoin={joinRoom}
          onSolo={playSolo}
          onAi={setAiSetup}
          menu={siteMenu()}
          nav={NavSpace}
          invitedRoom={invitedRoom}
          onRanked={(name) => {
            setError(null);
            setRankedResult(null);
            setRankedOutcome(null);
            setRankedSearch(name);
          }}
          localDeckCount={localDeckCount}
          onAccount={(mode) => {
            setAccountNotice(null);
            setAccountDialog(mode);
          }}
          onSignOut={logOut}
          onMoveDecks={moveDecks}
          onDeleteAccount={removeAccount}
        />
        {rankedSearch !== null && <RankedQueue onMatched={startRanked} onCancel={() => setRankedSearch(null)} />}
        {aiSetup !== null && (
          <AiSetup
            ready={cardDb.status === 'ready'}
            level={aiLevel}
            onLevel={setAiLevel}
            speed={aiSpeed}
            onSpeed={setAiSpeed}
            onStart={(deck) => playAi(aiSetup, deck)}
            onClose={() => setAiSetup(null)}
          />
        )}
      </>
    );
  }

  return (
    <div className={`app game${phonePanel ? ` show-${phonePanel}` : ''}`}>
      {phonePanel && (
        <button
          className="phone-backdrop"
          aria-label="Fermer"
          onClick={() => {
            if (phonePanel === 'log') setChatSeen(state.chat?.length ?? 0);
            setPhonePanel(null);
          }}
        />
      )}
      <header className="topbar">
        <Logo />
        <div className="net">
          {conn.status === 'offline' && !aiDeck && <span>Entraînement solo — {state.players[me].name}</span>}
          {aiDeck && <span>Partie contre l'IA — {state.players[me].name}</span>}
          {conn.status === 'connecting' && <span>Connexion…</span>}
          {conn.status === 'waiting' && (
            <span>
              Salle <strong>{conn.code}</strong> — en attente de l'adversaire
            </span>
          )}
          {conn.status === 'waiting' && !rankedRef.current && !tourRef.current && (
            <button onClick={() => void copyRoomLink(conn.code)}>Copier le lien d’invitation</button>
          )}
          {tourRef.current && (
            <span className="ranked-badge" title="Match de tournoi : l'Elo n'est pas en jeu">
              🏆 {tourRef.current.tournament} · vs {tourRef.current.opponent}
            </span>
          )}
          {conn.status === 'waiting' && account && !rankedRef.current && !tourRef.current && (
            <button onClick={() => setFriendsOpen(true)}>Inviter un ami</button>
          )}
          {(conn.status === 'connected' || conn.status === 'reconnecting') && (
            <span>
              Salle <strong>{conn.code}</strong> — {conn.status === 'connected' ? 'connecté' : 'reconnexion…'} (
              {me === 'p1' ? 'hôte' : 'invité'})
            </span>
          )}
          {rankedRef.current && (
            <span className="ranked-badge" title="Partie classée : l'Elo est en jeu">
              🏆 {rankedResult ?? `Classée vs ${rankedRef.current.opponent} (${rankedRef.current.opponentElo})`}
            </span>
          )}
          {/* L'IA suit les règles : pas de bac à sable contre elle. */}
          {!aiDeck && (
            <label className="assist-switch">
              <input
                type="checkbox"
                role="switch"
                checked={assisted}
                onChange={(e) => dispatch({ type: 'setSettings', settings: { assisted: e.target.checked } })}
              />
              Mode assisté
            </label>
          )}
          <button
            className="undo"
            data-en="Undo"
            onClick={() => dispatch({ type: 'requestUndo', player: me })}
            disabled={!!state.undoRequest}
            title={conn.status === 'offline' ? 'Annule la dernière action' : "Demande à l'adversaire d'annuler la dernière action"}
          >
            Annuler
          </button>
          {accountsEnabled && (
            <button onClick={() => setBugOpen(true)} title="Signaler un bug (description, capture, état de la partie)">
              Bug
            </button>
          )}
          <GameSettings>
            {(close) => (
              <>
                <h4>Partie</h4>
                <select
                  value={state.settings?.turnTimer ?? 0}
                  onChange={(e) => dispatch({ type: 'setSettings', settings: { turnTimer: Number(e.target.value) } })}
                  aria-label="Minuteur de tour"
                >
                  <option value={0}>Sans minuteur</option>
                  <option value={120}>Minuteur 2 min</option>
                  <option value={180}>Minuteur 3 min</option>
                  <option value={300}>Minuteur 5 min</option>
                </select>
                {aiDeck && (
                  <select value={aiSpeed} onChange={(e) => setAiSpeed(e.target.value as AiSpeed)} aria-label="Rythme de l'IA">
                    {AI_SPEEDS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                )}
                {/* En salle à deux, le deck se choisit dans le menu d'avant-partie. */}
                {cardDb.status === 'ready' && conn.status === 'offline' && !aiDeck && state.players[me].zones.leader.length > 0 && (
                  <button
                    onClick={() => {
                      setDeckPanelOpen(true);
                      close();
                    }}
                  >
                    🃏 Changer de deck
                  </button>
                )}
                <h4>Affichage</h4>
                <LangSwitch />
                <button
                  onClick={() => {
                    setMatPickerOpen(true);
                    close();
                  }}
                  title="Choisir le fond de ta moitié de table"
                >
                  🖼 Tapis de jeu
                </button>
                {online && (
                  <button onClick={() => setEmotesMuted(!emotesMuted)} title="Bulles et son des messages rapides de l'adversaire">
                    {emotesMuted ? '🔕 Afficher les emotes adverses' : '💬 Masquer les emotes adverses'}
                  </button>
                )}
                <button data-shortcut="fullscreen" onClick={toggleFullscreen} title="Plein écran (Échap pour quitter)">
                  {fullscreen ? '🗗 Quitter le plein écran' : '⛶ Plein écran'}
                </button>
                {!isTouchDevice() && (
                  <button
                    onClick={() => {
                      setShortcutsOpen(true);
                      close();
                    }}
                  >
                    ⌨ Raccourcis
                  </button>
                )}
                <h4>Son</h4>
                <MusicPlayer menu />
                {assisted && (
                  <button
                    className="concede"
                    onClick={() => {
                      setConfirmDialog('concede');
                      close();
                    }}
                    disabled={!!state.gameOver}
                  >
                    🏳 Abandonner la partie
                  </button>
                )}
              </>
            )}
          </GameSettings>
          <button onClick={() => leave()}>Quitter</button>
        </div>
      </header>
      {bugOpen && (
        <BugReport
          state={state}
          me={me}
          mode={aiDeck ? `contre l'IA ${aiLevel === 'medium' ? 'Moyen' : 'Facile'} (${aiDeck.id})` : conn.status === 'offline' ? 'solo' :`salle ${conn.status === 'waiting' || online ? conn.code : '?'} — ${me === 'p1' ? 'hôte' : 'invité'}`}
          onClose={() => setBugOpen(false)}
        />
      )}

      {/* Téléphone : la barre du haut est dans un volet, le code de la salle doit rester sous les yeux. */}
      {(conn.status === 'connecting' || conn.status === 'waiting') && (
        <div className="phone-room">
          {conn.status === 'connecting' ? (
            <span>Connexion…</span>
          ) : (
            <span>
              Salle <strong>{conn.code}</strong> — en attente de l'adversaire
            </span>
          )}
          {conn.status === 'waiting' && !rankedRef.current && !tourRef.current && (
            <button onClick={() => void copyRoomLink(conn.code)}>Copier le lien</button>
          )}
          {conn.status === 'waiting' && account && !rankedRef.current && !tourRef.current && (
            <button onClick={() => setFriendsOpen(true)}>Inviter un ami</button>
          )}
          <button onClick={() => leave()}>Quitter</button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {cardDb.status === 'loading' && <p className="status">Chargement de la base de cartes…</p>}
      {cardDb.status === 'error' && (
        <p className="error">Impossible de charger la base de cartes : {cardDb.message}</p>
      )}

      {/* Table en 3 colonnes (inspirée d'OPTCGsim) : mains + aperçu | tapis | tour + actions. */}
      <div className="table">
        <div className="side side-left">
          <PlayerPlate
            state={state}
            player={opponent}
            bubble={!emotesMuted && <EmoteBubble key={opponent} chat={state.chat} player={opponent} />}
          />
          <Hand {...boardProps} player={opponent} />
          <CardPreview cardId={hovered} />
          <div className="phone-tools">
            <button onClick={() => setPhonePanel('menu')}>☰ Menu</button>
            <button
              className={online && (state.chat?.length ?? 0) > chatSeen ? 'unread' : undefined}
              onClick={() => setPhonePanel('log')}
            >
              Journal
            </button>
          </div>
          <PlayerPlate state={state} player={me} mine bubble={<EmoteBubble key={me} chat={state.chat} player={me} />}>
            <CounterCount state={state} player={me} />
            <button
              className="sort-hand"
              data-shortcut="sortHand"
              onClick={() => dispatch({ type: 'sortHand', player: me })}
              disabled={state.players[me].zones.hand.length < 2}
              title="Trier la main par coût, les doublons côte à côte"
            >
              Trier
            </button>
          </PlayerPlate>
        </div>

        {/* Ma main chevauche à moitié le bas du tapis (survol = carte entièrement visible). */}
        <div className="board-col">
          <Playmat {...boardProps} />
          <Hand {...boardProps} player={me} />
        </div>

        <div className="side side-right">
          {!noDeck && (
            <div className={`turn${state.turn.activePlayer === me ? ' my-turn' : ''}`}>
              <span className="turn-number">
                Tour {state.turn.number} {state.turn.activePlayer === me && <em>· à toi</em>}
              </span>
              {state.turn.activePlayer !== me && <span className="turn-player">Tour de {state.players[state.turn.activePlayer].name}</span>}
              <TurnCompass
                phase={assisted ? state.turn.phase : null}
                phaseName={assisted ? (PHASES[state.turn.phase] ?? state.turn.phase) : 'Mode manuel'}
                mine={state.turn.activePlayer === me}
                disabled={endTurnDisabled}
                onEnd={() => dispatch({ type: 'endTurn', player: me, at: Date.now() })}
              />
              {timeLeft !== null && (
                <span className={`turn-timer${timeLeft === 0 ? ' over' : timeLeft <= 30 ? ' low' : ''}`}>
                  ⏱ {Math.floor(timeLeft / 60)}:{String(timeLeft % 60).padStart(2, '0')}
                  {timeLeft === 0 && ' — temps écoulé'}
                </span>
              )}
            </div>
          )}

          <button className="phone-undo" data-en="Undo" onClick={() => dispatch({ type: 'requestUndo', player: me })} disabled={!!state.undoRequest}>
            Annuler
          </button>

          {/* Solo : ouvert tant qu'aucun deck n'est chargé, puis sur demande (menu Réglages). */}
          {cardDb.status === 'ready' && conn.status === 'offline' && !aiDeck && (deckPanelOpen || state.players[me].zones.leader.length === 0) && (
            <div className="deck-panel">
              <div className="deck-panel-head">
                <strong>Mon deck ({cardDb.count} cartes connues)</strong>
                {state.players[me].zones.leader.length > 0 && (
                  <button className="link" onClick={() => setDeckPanelOpen(false)}>
                    Fermer
                  </button>
                )}
              </div>
              <DeckImport
                onLoad={(deck, arts) => {
                  loadDeck(deck, arts);
                  setDeckPanelOpen(false);
                }}
              />
            </div>
          )}

          {!assisted && !noDeck && (
            <section className="manual-actions" aria-label="Actions manuelles">
              <h3>Actions manuelles</h3>
              <button onClick={() => dispatch({ type: 'draw', player: me, count: 1 })}>
                <i aria-hidden="true">↓</i>Piocher
              </button>
              <button onClick={() => dispatch({ type: 'shuffle', zone: { player: me, zone: 'deck' }, seed: newSeed() })}>
                <i aria-hidden="true">⇄</i>Mélanger
              </button>
              <button onClick={() => dispatch({ type: 'addDon', player: me, count: 1 })}>
                <i>+1</i>DON!!
              </button>
              <button onClick={() => dispatch({ type: 'addDon', player: me, count: 2 })}>
                <i>+2</i>DON!!
              </button>
            </section>
          )}
          {attackFrom && (
            <p className="attack-hint">
              Attaque avec {getCard(state.cards[attackFrom]?.cardId ?? '')?.name} : clique sur la cible.{' '}
              <button className="link" data-shortcut="cancel" onClick={() => setAttackFrom(null)}>
                Annuler
              </button>
            </p>
          )}

          {/* Journal (moitié haute) et chat (moitié basse) ; en solo, le journal prend toute la place. */}
          <div className={`log-chat${online ? ' with-chat' : ''}`}>
            <GameLog state={state} me={me} />
            {online && (
              <ChatBox
                state={state}
                me={me}
                onSend={(text) => dispatch({ type: 'chat', player: me, text, at: Date.now() })}
                tools={<EmoteBar onSend={(emote) => dispatch({ type: 'chat', player: me, text: '', emote, at: Date.now() })} />}
              />
            )}
          </div>
        </div>
      </div>

      {isTouchDevice()
        ? (menu || peek) && <CardSheet state={state} cardId={peek} menu={menu} onClose={closeMenu} />
        : menu && <ContextMenu menu={menu} onClose={closeMenu} />}
      {dragging && <DragGhost state={state} drag={dragging} />}
      <BattleArrow state={state} preview={attackPreview} />
      {shortcutsOpen && <ShortcutsDialog signedIn={!!account} onClose={() => setShortcutsOpen(false)} />}
      {confirmDialog && (
        <ConfirmDialog
          title={
            confirmDialog === 'concede'
              ? 'Abandonner la partie ?'
              : confirmDialog === 'back' ? 'Quitter la partie ?' : tourRef.current ? 'Quitter le match de tournoi ?' : 'Quitter la partie classée ?'
          }
          message={
            confirmDialog === 'concede'
              ? 'La victoire sera donnée à ton adversaire.'
              : confirmDialog === 'back'
                ? conn.status === 'offline' ? 'La partie en cours sera perdue.' : 'La salle sera fermée de ton côté.'
                : `Quitter ${tourRef.current ? 'un match de tournoi' : 'une partie classée'} en cours compte comme une défaite.`
          }
          confirmLabel={confirmDialog === 'concede' ? 'Abandonner' : confirmDialog === 'back' ? 'Quitter' : 'Quitter quand même'}
          onConfirm={() => (confirmDialog === 'concede' ? dispatch({ type: 'concede', player: me }) : leave(true))}
          onClose={() => setConfirmDialog(null)}
        />
      )}

      {/* Mode assisté : combat partagé, choix en attente, annulation, fin de partie. */}
      {cardDb.status === 'ready' && (
        <>
          <BattlePanel
            state={state}
            me={me}
            dispatch={dispatch}
            onHover={hoverCard}
            picked={pickedCounters}
            onConfirm={confirmCounters}
            onClear={() => setCounterPick([])}
          />
          {attackPreview && (
            <ConfirmAttack
              state={state}
              {...attackPreview}
              onHover={hoverCard}
              onConfirm={() => {
                dispatch({ type: 'declareAttack', player: me, ...attackPreview });
                setAttackFrom(null);
              }}
              onCancel={() => setAttackTo(null)}
            />
          )}
          {confirmPlay && state.players[me].zones.hand.includes(confirmPlay) && (
            <ConfirmPlay
              key={confirmPlay}
              state={state}
              uid={confirmPlay}
              onHover={hoverCard}
              onConfirm={() => {
                dispatch({ type: 'playCard', player: me, uid: confirmPlay });
                setConfirmPlay(null);
              }}
              onCancel={() => setConfirmPlay(null)}
            />
          )}
          <PendingPrompt
            state={state}
            me={me}
            dispatch={dispatch}
            onHover={hoverCard}
            online={online}
            onOpenPile={openPile}
            auto
          />
          {pileView && (
            <PileBrowser
              key={`${pileView.mode}-${pileView.owner}-${pileView.count ?? ''}`}
              state={state}
              me={me}
              owner={pileView.owner}
              mode={pileView.mode}
              initialCount={pileView.count}
              dispatch={dispatch}
              onHover={hoverCard}
              onClose={() => {
                setPileView(null);
                setZoomed(null);
              }}
            />
          )}
          {/* Grand aperçu par-dessus les fenêtres (sinon flouté derrière elles). */}
          {zoomed && (pileView || state.pending[0]?.player === me) && <ZoomPreview cardId={zoomed} state={state} />}
          <UndoPrompt state={state} me={me} dispatch={dispatch} />
          {!gameOverSeen && state.gameOver && (
            <GameOverVersus
              state={state}
              me={me}
              elo={rankedElo()}
              rankedNote={rankedRef.current && rankedOutcome?.status !== 'done' ? rankedResult : null}
              onLeave={leave}
              leaveLabel={tourRef.current ? 'Retour au tournoi' : undefined}
              onClose={() => setGameOverSeen(true)}
            />
          )}
        </>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}

      {duel && cardDb.status === 'ready' && !bothLocked && (!tourRef.current || lobby.decks[me]) && (
        <DeckSelect state={state} me={me} onLock={lockDeck} />
      )}
      {duel && cardDb.status === 'ready' && bothLocked && !vsDone && (
        <VersusScreen
          state={state}
          me={me}
          elo={
            rankedRef.current
              ? {
                  [rankedRef.current.role]: rankedRef.current.myElo,
                  [opponentOf(rankedRef.current.role)]: rankedRef.current.opponentElo,
                } as Record<PlayerId, number>
              : null
          }
          onChooseFirst={(first) => dispatch({ type: 'chooseFirst', player: me, first })}
          onOpening={() => setVsOpening(true)}
          onDone={() => setVsDone(true)}
        />
      )}
      {duel && cardDb.status === 'ready' && (vsOpening || vsDone) && !mulliganDone && (
        <MulliganScreen
          state={state}
          me={me}
          onDecide={(redraw) => dispatch({ type: 'mulligan', player: me, redraw, seed: newSeed() })}
          onDone={() => setMulliganDone(true)}
        />
      )}
      {conn.status === 'reconnecting' && (
        <ReconnectOverlay
          until={conn.until}
          waitingForOpponent={conn.claim}
          ranked={!!pendingStakes()}
          onLeave={() => leave()}
        />
      )}
      {donPickerOpen && (
        <DonArtPicker
          current={state.players[me].donArt}
          onPick={pickDonArt}
          onClose={() => setDonPickerOpen(false)}
        />
      )}
      {matPickerOpen && (
        <PlaymatPicker current={matChoice} customImage={customMat} onPick={pickMat} onClose={() => setMatPickerOpen(false)} />
      )}
    </div>
  );
  };

  return (
    <>
      {screen !== 'game' && !sharedDeck && !sharedReplay && <SiteNav fixed current={screen} menu={siteMenu()} onSignIn={signIn} />}
      {renderScreen()}
      {accountDialog && (
        <AccountDialog
          initialMode={accountDialog}
          suggestedPseudo={nameRef.current}
          onClose={() => {
            setAccountDialog(null);
            endRecovery();
          }}
        />
      )}
      {friendsOpen && account && (
        <FriendsDialog
          friends={friends}
          invited={inviting && friends.data?.sent.some((i) => i.id === inviting.id) ? inviting.id : null}
          canInvite={conn.status === 'offline' || conn.status === 'waiting'}
          onInvite={inviteFriend}
          onClose={() => setFriendsOpen(false)}
        />
      )}
      {invite && (
        <InviteCard
          invite={invite}
          warning={screen === 'decks' ? 'Enregistre ton deck avant de rejoindre.' : null}
          onAccept={() => respondInvite(invite, true)}
          onDecline={() => respondInvite(invite, false)}
        />
      )}
    </>
  );
}
