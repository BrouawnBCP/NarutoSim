// Tournois (compte connecté) : appels aux fonctions de la base (supabase/schema.sql), qui font les
// appariements et font avancer les rondes.

import type { SavedDeck } from '../cards/deckStore';
import type { StandingMatch, StandingPlayer } from '../legacy-op/game/standings';
import type { PlayerId } from '../legacy-op/game/types';
import { authErrorMessage, supabase } from './supabase';

export type TournamentFormat = 'bracket' | 'swiss';
export type TournamentStatus = 'open' | 'running' | 'done' | 'cancelled';

export const FORMAT_NAMES: Record<TournamentFormat, string> = { bracket: 'Élimination directe', swiss: 'Rondes suisses' };

/** Deck inscrit, gardé par la base : celui qui sera joué à chaque match. */
export type TournamentDeck = Pick<SavedDeck, 'name' | 'leader' | 'cards' | 'arts' | 'sleeve'>;

export interface TournamentSummary {
  id: number;
  name: string;
  format: TournamentFormat;
  status: TournamentStatus;
  public: boolean;
  players: number;
  max: number;
  organizer: string;
  joined: boolean;
}

export interface TournamentPlayer extends StandingPlayer {
  pseudo: string;
  dropped: boolean;
  /** null tant que le tournoi n'est pas lancé (sauf pour soi). */
  leader: string | null;
}

export interface TournamentMatch extends StandingMatch {
  id: number;
  round: number;
  slot: number;
  status: 'playing' | 'done' | 'disputed';
}

export interface Tournament {
  id: number;
  name: string;
  format: TournamentFormat;
  status: TournamentStatus;
  public: boolean;
  max: number;
  round: number;
  rounds: number;
  /** Code d'inscription, connu des seuls inscrits. */
  code: string | null;
  /** Mon identifiant. */
  me: string;
  /** J'en suis l'organisateur. */
  organizer: boolean;
  joined: boolean;
  deck: TournamentDeck | null;
  players: TournamentPlayer[];
  matches: TournamentMatch[];
  /** Mon match à jouer, ou null. */
  mine: {
    id: number;
    role: PlayerId;
    room: string;
    opponent: string;
    opponentReady: boolean;
    /** J'ai déjà déclaré un résultat : en attente de l'adversaire. */
    reported: boolean;
  } | null;
}

/** Match de tournoi à jouer à la table (p1 crée la salle `room`, p2 la rejoint). */
export interface TournamentGame {
  matchId: number;
  tournamentId: number;
  tournament: string;
  role: PlayerId;
  room: string;
  opponent: string;
  deck: TournamentDeck;
}

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error('Les comptes ne sont pas configurés sur ce site.');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.code === 'PGRST202') throw new Error('Les tournois ne sont pas encore activés sur ce site.');
    throw new Error(authErrorMessage(error.message));
  }
  return data as T;
}

export const listTournaments = () => call<TournamentSummary[]>('tournament_list');

export const viewTournament = (id: number, ready: number | null = null) =>
  call<Tournament>('tournament_view', { p_tid: id, p_ready: ready });

export const createTournament = (
  name: string,
  format: TournamentFormat,
  isPublic: boolean,
  max: number,
  deck: TournamentDeck,
) => call<number>('tournament_create', { p_name: name, p_format: format, p_public: isPublic, p_max: max, p_deck: deck });

/** Inscription (ou changement de deck) : par identifiant ou par code. Renvoie l'identifiant. */
export const joinTournament = (deck: TournamentDeck, target: { id: number } | { code: string }) =>
  call<number>('tournament_join', {
    p_deck: deck,
    p_tid: 'id' in target ? target.id : null,
    p_code: 'code' in target ? target.code : null,
  });

export const startTournament = (id: number) => call<void>('tournament_start', { p_tid: id });
export const leaveTournament = (id: number) => call<void>('tournament_leave', { p_tid: id });
export const cancelTournament = (id: number) => call<void>('tournament_cancel', { p_tid: id });
export const reportTournamentMatch = (matchId: number, winner: PlayerId) =>
  call<void>('tournament_report', { p_mid: matchId, p_win: winner });
export const decideTournamentMatch = (matchId: number, winner: PlayerId) =>
  call<void>('tournament_decide', { p_mid: matchId, p_win: winner });
