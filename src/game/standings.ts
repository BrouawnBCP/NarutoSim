// Classement d'un tournoi, calculé à partir de ses matchs (les appariements, eux, sont faits par la
// base : voir supabase/schema.sql).

export interface StandingPlayer {
  id: string;
  /** Tirage au sort du départ : dernier départage. */
  seed: number | null;
}

export interface StandingMatch {
  p1: string | null;
  /** null : exempt (victoire d'office de p1). */
  p2: string | null;
  winner: 'p1' | 'p2' | null;
}

export interface Standing {
  id: string;
  wins: number;
  losses: number;
  /** Taux de victoire moyen des adversaires rencontrés (au moins 1/3 chacun), entre 0 et 1. */
  omw: number;
}

const MIN_RATE = 1 / 3;

/** Joueurs du premier au dernier : victoires (exempt compris), puis force des adversaires. */
export function standings(players: StandingPlayer[], matches: StandingMatch[]): Standing[] {
  const rows = new Map(players.map((p) => [p.id, { wins: 0, losses: 0, played: 0, won: 0, opponents: [] as string[] }]));
  for (const m of matches) {
    if (!m.winner) continue;
    for (const side of ['p1', 'p2'] as const) {
      const row = rows.get(m[side] ?? '');
      if (!row) continue;
      const won = m.winner === side;
      if (won) row.wins++;
      else row.losses++;
      const opponent = side === 'p1' ? m.p2 : m.p1;
      // Un exempt compte comme une victoire, mais pas dans la force des adversaires.
      if (opponent) {
        row.opponents.push(opponent);
        row.played++;
        if (won) row.won++;
      }
    }
  }
  const rate = (id: string) => {
    const row = rows.get(id);
    return row && row.played ? Math.max(MIN_RATE, row.won / row.played) : MIN_RATE;
  };
  return players
    .map((p) => {
      const row = rows.get(p.id)!;
      const omw = row.opponents.length ? row.opponents.reduce((sum, id) => sum + rate(id), 0) / row.opponents.length : 0;
      return { id: p.id, wins: row.wins, losses: row.losses, omw, seed: p.seed ?? 0 };
    })
    .sort((a, b) => b.wins - a.wins || b.omw - a.omw || a.seed - b.seed)
    .map(({ id, wins, losses, omw }) => ({ id, wins, losses, omw }));
}

/** Nom d'une ronde d'un arbre à élimination directe (`rounds` : nombre total de rondes). */
export function bracketRoundName(round: number, rounds: number): string {
  const left = rounds - round;
  if (left === 0) return 'Finale';
  if (left === 1) return 'Demi-finales';
  if (left === 2) return 'Quarts de finale';
  return `${2 ** left}es de finale`;
}
