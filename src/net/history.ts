// Historique personnel des parties en ligne (table Supabase `match_history`, voir supabase/schema.sql).

import { supabase } from './supabase';

export interface MatchRow {
  id: string;
  created_at: string;
  ranked: boolean;
  won: boolean;
  my_leader: string;
  opp_leader: string;
  opp_name: string;
  turns: number;
}

export type NewMatch = Omit<MatchRow, 'created_at'>;

/** Ajoute une partie terminée à l'historique du compte connecté (rien sans compte). */
export async function recordMatch(row: NewMatch): Promise<void> {
  if (!supabase) return;
  const { data: session } = await supabase.auth.getSession();
  if (!session.session) return;
  const { error } = await supabase
    .from('match_history')
    .upsert({ ...row, opp_name: row.opp_name.slice(0, 60) }, { onConflict: 'user_id,id', ignoreDuplicates: true });
  if (error) throw new Error(error.message);
}

/** Toutes les parties du compte connecté, de la plus récente à la plus ancienne. */
export async function listMatches(): Promise<MatchRow[]> {
  if (!supabase) throw new Error('Statistiques indisponibles sur ce site.');
  const out: MatchRow[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('match_history')
      .select('id, created_at, ranked, won, my_leader, opp_leader, opp_name, turns')
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as MatchRow[]));
    if (!data || data.length < PAGE) return out;
  }
}
