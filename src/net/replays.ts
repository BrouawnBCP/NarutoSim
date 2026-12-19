// Replays enregistrés dans le compte (table Supabase `replays`, voir supabase/schema.sql).

import type { ReplayData, ReplaySummary } from '../legacy-op/game/replay';
import type { PlayerId } from '../legacy-op/game/types';
import { supabase } from './supabase';

export interface ReplayRow extends ReplaySummary {
  id: string;
  created_at: string;
  me: PlayerId;
  /** Code du lien public, ou null si le replay n'est pas partagé. */
  share_id?: string | null;
}

/** Paramètre d'adresse d'un replay partagé : https://opsimu.opsimu.workers.dev/?replay=<code> */
export const SHARE_PARAM = 'replay';

export function shareUrl(shareId: string): string {
  return `${location.origin}/?${SHARE_PARAM}=${encodeURIComponent(shareId)}`;
}

/** Code du replay partagé dans l'adresse de la page, s'il y en a un. */
export function sharedIdFromUrl(): string | null {
  return new URLSearchParams(location.search).get(SHARE_PARAM);
}

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
}

/** Rend le replay public (ou le garde public) et renvoie son code de partage. */
export async function shareReplay(row: ReplayRow): Promise<string> {
  if (!supabase) throw new Error('Comptes indisponibles.');
  if (row.share_id) return row.share_id;
  const code = randomCode();
  const { error } = await supabase.from('replays').update({ share_id: code }).eq('id', row.id);
  if (error) throw new Error(error.message);
  return code;
}

/** Retire le lien public : l'ancien lien ne fonctionne plus. */
export async function unshareReplay(row: ReplayRow): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('replays').update({ share_id: null }).eq('id', row.id);
  if (error) throw new Error(error.message);
}

/** Replay partagé, lisible par tout le monde (même sans compte). */
export async function loadSharedReplay(shareId: string): Promise<{ row: ReplayRow; data: ReplayData }> {
  if (!supabase) throw new Error('Replays indisponibles sur ce site.');
  const { data, error } = await supabase.rpc('get_shared_replay', { sid: shareId });
  if (error) throw new Error(error.message);
  const found = (data as (ReplayRow & { data: ReplayData })[] | null)?.[0];
  if (!found) throw new Error("Ce replay n'existe pas ou n'est plus partagé.");
  const { data: replay, ...row } = found;
  return { row: { ...row, share_id: shareId }, data: replay };
}

export function newReplayId(): string {
  return `game-${Date.now().toString(36)}-${Math.floor(Math.random() * 0xfffff).toString(36)}`;
}

/** Enregistre (ou met à jour) le replay dans le compte connecté. */
export async function saveReplay(id: string, me: PlayerId, summary: ReplaySummary, data: ReplayData): Promise<void> {
  if (!supabase) return;
  const { data: session } = await supabase.auth.getSession();
  if (!session.session) return; // Pas de compte : rien n'est gardé.
  const { error } = await supabase
    .from('replays')
    .upsert({ id, me, ...summary, data }, { onConflict: 'user_id,id' });
  if (error) throw new Error(error.message);
}

export async function listReplays(limit = 100): Promise<ReplayRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('replays')
    .select('id, created_at, me, p1_name, p2_name, p1_leader, p2_leader, winner, turns, share_id')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as ReplayRow[];
}

export async function loadReplay(id: string): Promise<ReplayData> {
  if (!supabase) throw new Error('Comptes indisponibles.');
  const { data, error } = await supabase.from('replays').select('data').eq('id', id).single();
  if (error) throw new Error(error.message);
  return data.data as ReplayData;
}

export async function deleteReplay(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('replays').delete().eq('id', id);
  if (error) throw new Error(error.message);
}
