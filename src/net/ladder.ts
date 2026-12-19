// Classement des parties classées (tables Supabase `ratings` et `matches`, voir supabase/schema.sql).
// Le site ne fait que lire : l'Elo est calculé par la base (fonction `apply_match_result`).

import { supabase } from './supabase';

export interface Rating {
  user_id: string;
  pseudo: string;
  elo: number;
  peak: number;
  wins: number;
  losses: number;
}

/** Elo de départ (identique à la valeur par défaut de la table). */
export const START_ELO = 1000;

/** Joueurs classés (au moins une partie classée), du meilleur Elo au moins bon. */
export async function loadLeaderboard(limit = 100): Promise<Rating[]> {
  if (!supabase) throw new Error('Classement indisponible sur ce site.');
  const { data, error } = await supabase
    .from('ratings')
    .select('user_id, pseudo, elo, peak, wins, losses')
    .or('wins.gt.0,losses.gt.0')
    .order('elo', { ascending: false })
    .order('wins', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as Rating[];
}

/** Ligne du joueur connecté (créée au besoin) et son rang parmi les joueurs classés. */
export async function loadMyRating(): Promise<{ rating: Rating; rank: number | null }> {
  if (!supabase) throw new Error('Classement indisponible sur ce site.');
  const { data, error } = await supabase.rpc('ensure_my_rating');
  if (error) throw new Error(error.message);
  const rating = data as Rating;
  if (rating.wins + rating.losses === 0) return { rating, rank: null };
  const { count, error: countError } = await supabase
    .from('ratings')
    .select('user_id', { count: 'exact', head: true })
    .or('wins.gt.0,losses.gt.0')
    .gt('elo', rating.elo);
  if (countError) throw new Error(countError.message);
  return { rating, rank: (count ?? 0) + 1 };
}

// ---------- Face-à-face (fonction my_rivals) ----------

/** Bilan classé du joueur connecté contre un adversaire. */
export interface Rival {
  pseudo: string;
  elo: number;
  wins: number;
  losses: number;
  last_won: boolean;
  last_at: string;
}

/** `from` inclus, `to` exclu (AAAA-MM-JJ, jours locaux) ; null : sans limite. */
export async function loadRivals(from: string | null, to: string | null): Promise<Rival[]> {
  if (!supabase) throw new Error('Statistiques indisponibles sur ce site.');
  const instant = (day: string | null) => (day ? new Date(`${day}T00:00:00`).toISOString() : null);
  const { data, error } = await supabase.rpc('my_rivals', { since: instant(from), until: instant(to) });
  if (error) throw new Error(error.message);
  return (data ?? []) as Rival[];
}

// ---------- File d'attente (fonctions join_queue / queue_poll / leave_queue) ----------

export interface QueueStatus {
  status: 'idle' | 'waiting' | 'matched' | 'cancelled';
  match_id: number | null;
  /** p1 : crée la salle ; p2 : la rejoint. */
  role: 'p1' | 'p2' | null;
  room: string | null;
  opponent: string | null;
  opponent_elo: number | null;
  my_elo: number | null;
  /** Secondes d'attente et écart d'Elo accepté (statut « waiting »). */
  waited: number | null;
  tolerance: number | null;
}

/** Match classé trouvé par la file d'attente. */
export interface RankedMatch {
  matchId: number;
  role: 'p1' | 'p2';
  room: string;
  opponent: string;
  opponentElo: number;
  myElo: number;
}

async function queueCall(fn: 'join_queue' | 'queue_poll'): Promise<QueueStatus> {
  if (!supabase) throw new Error('Parties classées indisponibles sur ce site.');
  const { data, error } = await supabase.rpc(fn);
  if (error) throw new Error(error.message);
  const row = (data as QueueStatus[] | null)?.[0];
  if (!row) throw new Error('Réponse inattendue de la file d’attente.');
  return row;
}

export const joinQueue = () => queueCall('join_queue');
export const pollQueue = () => queueCall('queue_poll');

export async function leaveQueue(): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.rpc('leave_queue');
  if (error) throw new Error(error.message);
}

export function toRankedMatch(s: QueueStatus): RankedMatch | null {
  if (s.status !== 'matched' || s.match_id === null || !s.role || !s.room) return null;
  return {
    matchId: s.match_id,
    role: s.role,
    room: s.room,
    opponent: s.opponent ?? 'Adversaire',
    opponentElo: s.opponent_elo ?? START_ELO,
    myElo: s.my_elo ?? START_ELO,
  };
}

// ---------- Résultat d'un match classé (fonction report_match_result) ----------

export interface MatchResult {
  /** 'playing' : en attente de la déclaration de l'adversaire. */
  status: 'playing' | 'done' | 'disputed' | 'cancelled';
  winner: 'p1' | 'p2' | null;
  p1_delta: number | null;
  p2_delta: number | null;
  p1_elo_before: number | null;
  p2_elo_before: number | null;
}

/** Déclare le gagnant du match (une seule fois par joueur ; les suivantes sont ignorées). */
export async function reportMatchResult(matchId: number, winner: 'p1' | 'p2'): Promise<MatchResult> {
  if (!supabase) throw new Error('Parties classées indisponibles sur ce site.');
  const { data, error } = await supabase.rpc('report_match_result', { mid: matchId, win: winner });
  if (error) throw new Error(error.message);
  const row = (data as MatchResult[] | null)?.[0];
  if (!row) throw new Error('Match introuvable.');
  return row;
}

/** Intervalle du signe de vie envoyé à la table (la base tolère 5 minutes de silence). */
export const MATCH_ALIVE_MS = 45000;

/**
 * Signe de vie pendant une partie classée : tant qu'il arrive, la base ne valide pas le résultat
 * déclaré par le seul adversaire. Sans effet si la base n'a pas encore la fonction match_alive.
 */
export function sendMatchAlive(matchId: number): void {
  void supabase?.rpc('match_alive', { mid: matchId }).then(() => {});
}

/** État actuel du match (lecture publique), pour savoir si l'adversaire a confirmé. */
export async function loadMatchResult(matchId: number): Promise<MatchResult> {
  if (!supabase) throw new Error('Parties classées indisponibles sur ce site.');
  const { data, error } = await supabase
    .from('matches')
    .select('status, winner, p1_delta, p2_delta, p1_elo_before, p2_elo_before')
    .eq('id', matchId)
    .single();
  if (error) throw new Error(error.message);
  return data as MatchResult;
}

/** Phrase de bilan pour le joueur `me`, ou null si le match n'est pas encore réglé. */
export function describeResult(r: MatchResult, me: 'p1' | 'p2'): string | null {
  if (r.status === 'disputed') return 'Résultats contradictoires : le match est signalé, l’Elo ne change pas.';
  if (r.status === 'cancelled') return 'Match classé annulé : l’Elo ne change pas.';
  if (r.status !== 'done') return null;
  const delta = (me === 'p1' ? r.p1_delta : r.p2_delta) ?? 0;
  const before = (me === 'p1' ? r.p1_elo_before : r.p2_elo_before) ?? START_ELO;
  const label = r.winner === me ? 'Victoire classée' : 'Défaite classée';
  return `${label} : ${delta >= 0 ? '+' : ''}${delta} Elo (${before} → ${before + delta}).`;
}

export function winRate(r: Pick<Rating, 'wins' | 'losses'>): string {
  const total = r.wins + r.losses;
  return total ? `${Math.round((100 * r.wins) / total)} %` : '—';
}
