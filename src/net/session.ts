// Partie en ligne en cours, gardée dans l'onglet (sessionStorage) : après un F5, le joueur la
// retrouve et se reconnecte. Propre à chaque onglet : deux onglets d'un même navigateur ne se
// mélangent pas.
// Sur téléphone, le système peut fermer l'application en arrière-plan et vider ce stockage : la
// partie est alors gardée dans localStorage, qui survit à la fermeture.

import { isTouchDevice } from '../ui/device';
import type { RankedMatch } from './ladder';
import type { TournamentGame } from './tournaments';
import { replayStates, type ReplayData } from '../legacy-op/game/replay';
import type { GameState, PlayerId } from '../legacy-op/game/types';

const KEY = 'opsimu.session';

/** Temps laissé à un joueur pour revenir après une coupure. */
export const RECONNECT_MS = 90000;

export interface SavedSession {
  v: 1;
  /** Dernière sauvegarde (heure de cet ordinateur). */
  at: number;
  /** Fin du délai si une reconnexion était déjà en cours, sinon null. */
  until: number | null;
  me: PlayerId;
  code: string;
  token?: string;
  ranked: (RankedMatch & { joinTries: number; reported: boolean }) | null;
  /** Match de tournoi en cours. */
  tour?: (TournamentGame & { joinTries: number; reported: boolean }) | null;
  state: GameState;
  /** Hôte : replay en cours d'enregistrement. */
  replay?: { id: string; data: ReplayData };
}

const store = (): Storage => (isTouchDevice() ? localStorage : sessionStorage);

export function saveSession(session: SavedSession): void {
  try {
    store().setItem(KEY, JSON.stringify(session));
  } catch {
    // Stockage plein ou interdit : pas de reprise après un F5 (la reconnexion simple reste possible).
    clearSession();
  }
}

export function clearSession(): void {
  try {
    store().removeItem(KEY);
  } catch {
    // Stockage interdit.
  }
}

/** Partie à reprendre, si le délai n'est pas écoulé. */
export function loadSession(): (SavedSession & { deadline: number }) | null {
  try {
    const raw = store().getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as SavedSession;
    const deadline = s.until ?? s.at + RECONNECT_MS;
    return s.v === 1 && deadline > Date.now() ? { ...s, deadline } : null;
  } catch {
    return null;
  }
}

/** Actions qu'« Annuler » ne remonte pas (elles ne sont pas des actions de jeu). */
export const NOT_UNDOABLE: ReadonlySet<string> = new Set(['requestUndo', 'answerUndo', 'chat', 'ping', 'setMat', 'sortHand']);

/** Reconstruit l'historique d'annulation de l'hôte à partir du replay. */
export function rebuildHistory(data: ReplayData, limit = 60): { states: GameState[]; frames: number[]; auto: GameState[] } {
  const all = replayStates(data);
  let frames: number[] = [];
  data.frames.forEach((frame, i) => {
    if ('back' in frame) frames = frames.filter((f) => f < frame.back);
    else if ('a' in frame && !NOT_UNDOABLE.has(frame.a.type)) frames.push(i);
  });
  frames = frames.slice(-limit);
  // États d'où un geste automatique est parti (voir « Annuler » dans App.tsx).
  const auto = frames.filter((f) => {
    const frame = data.frames[f];
    return 'a' in frame && 'auto' in frame.a && !!frame.a.auto;
  });
  return { states: frames.map((f) => all[f]), frames, auto: auto.map((f) => all[f]) };
}
