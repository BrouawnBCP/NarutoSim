-- Schéma Supabase d'OPSimu.
-- À exécuter une fois dans le projet Supabase : menu « SQL Editor » → « New query » → coller → « Run ».
-- Le script peut être relancé sans risque (il ne recrée que ce qui manque).

-- Decks des joueurs. Les identifiants sont générés par l'application (ex. « deck-lx2k3-a8f0c »),
-- ce qui permet de transférer tels quels les decks enregistrés dans le navigateur.
create table if not exists public.decks (
  id          text        primary key,
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  name        text        not null check (char_length(name) between 1 and 60),
  leader      text        not null default '',
  -- Nombre d'exemplaires par code de carte, hors Leader : { "OP01-016": 4, ... }
  cards       jsonb       not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

-- Illustration choisie par code de carte : { "OP01-001": "OP01-001_p1", ... } (ajoutée après la v1).
alter table public.decks add column if not exists arts jsonb not null default '{}'::jsonb;

create index if not exists decks_user_updated on public.decks (user_id, updated_at desc);

-- Accès à la table pour les joueurs connectés uniquement (rôle « authenticated »).
-- Les projets Supabase récents n'accordent plus ces droits automatiquement aux tables créées en SQL.
-- Les visiteurs non connectés (rôle « anon ») n'ont aucun droit sur cette table.
revoke all on public.decks from anon;
grant select, insert, update, delete on public.decks to authenticated;

-- Sécurité au niveau des lignes : chaque joueur ne voit et ne modifie que ses propres decks.
alter table public.decks enable row level security;

drop policy if exists "decks: lecture de ses decks" on public.decks;
create policy "decks: lecture de ses decks" on public.decks
  for select using (auth.uid() = user_id);

drop policy if exists "decks: création de ses decks" on public.decks;
create policy "decks: création de ses decks" on public.decks
  for insert with check (auth.uid() = user_id);

drop policy if exists "decks: modification de ses decks" on public.decks;
create policy "decks: modification de ses decks" on public.decks
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "decks: suppression de ses decks" on public.decks;
create policy "decks: suppression de ses decks" on public.decks
  for delete using (auth.uid() = user_id);

-- Rapports de bug envoyés depuis le simulateur (bouton « Signaler un bug »).
-- Tout le monde peut en envoyer (connecté ou non), en nombre limité. Le site ne peut ni les lire,
-- ni les modifier, ni les supprimer : `npm run reports` les lit avec un jeton secret (voir plus bas).
create table if not exists public.bug_reports (
  id          bigint      generated always as identity primary key,
  created_at  timestamptz not null default now(),
  author      text        not null default '' check (char_length(author) <= 60),
  description text        not null check (char_length(description) between 1 and 4000),
  -- Contexte de la partie : mode, tour, derniers messages du journal, état de la partie.
  context     jsonb       not null default '{}'::jsonb,
  -- Capture d'écran en « data URL » JPEG (facultative, 3 Mo maximum).
  screenshot  text        check (screenshot is null or char_length(screenshot) <= 3000000)
);

revoke all on public.bug_reports from anon, authenticated;
grant insert on public.bug_reports to anon, authenticated;
grant usage on sequence public.bug_reports_id_seq to anon, authenticated;

alter table public.bug_reports enable row level security;

drop policy if exists "bug_reports: envoi" on public.bug_reports;
create policy "bug_reports: envoi" on public.bug_reports for insert with check (true);

drop policy if exists "bug_reports: lecture" on public.bug_reports;

-- Limites d'envoi, pour qu'on ne puisse pas saturer la base : 15 rapports par heure et 40 par jour,
-- dont 8 et 20 au plus sans compte (il reste toujours de la place pour les joueurs connectés).
-- 150 rapports conservés : au-delà, les plus anciens sont effacés (ceux sans compte d'abord),
-- pour que la table ne se bloque jamais.
alter table public.bug_reports add column if not exists signed_in boolean not null default false;

create or replace function public.limit_bug_reports()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Les envois simultanés passent un par un, sinon ils échapperaient au comptage.
  perform pg_advisory_xact_lock(hashtext('bug_reports'));
  -- Date et compte fixés par la base (sinon ils contourneraient les limites).
  new.created_at := now();
  new.signed_in := auth.uid() is not null;
  if (select count(*) from public.bug_reports where created_at > now() - interval '1 hour') >= 15
     or (select count(*) from public.bug_reports where created_at > now() - interval '1 day') >= 40
     or (not new.signed_in and (
           (select count(*) from public.bug_reports
              where not signed_in and created_at > now() - interval '1 hour') >= 8
           or (select count(*) from public.bug_reports
              where not signed_in and created_at > now() - interval '1 day') >= 20)) then
    raise exception 'Trop de rapports reçus pour le moment : réessaie plus tard.';
  end if;
  if pg_column_size(new.context) > 2000000 then
    raise exception 'Rapport trop volumineux.';
  end if;
  -- Fait la place du nouveau rapport. Les rapports du jour restent : ils comptent dans les limites.
  delete from public.bug_reports where id in (
    select id from public.bug_reports
      where created_at <= now() - interval '1 day'
      order by signed_in, created_at
      limit greatest(0, (select count(*) from public.bug_reports) - 149));
  return new;
end;
$$;

revoke all on function public.limit_bug_reports() from public, anon, authenticated;

drop trigger if exists bug_reports_limit on public.bug_reports;
create trigger bug_reports_limit before insert on public.bug_reports
  for each row execute function public.limit_bug_reports();

-- Jetons secrets, invisibles depuis le site. Celui des rapports est tiré au hasard ici ; pour le lire :
--   select value from public.app_secrets where name = 'bug_reports';
-- puis le copier dans .env.local : BUG_REPORTS_TOKEN=...
create table if not exists public.app_secrets (
  name   text primary key,
  value  text not null
);

revoke all on public.app_secrets from anon, authenticated;
alter table public.app_secrets enable row level security;

insert into public.app_secrets (name, value)
  values ('bug_reports', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
  on conflict (name) do nothing;

create or replace function public.get_bug_reports(token text, max_rows integer default 10, report_id bigint default null)
returns setof public.bug_reports
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.app_secrets s where s.name = 'bug_reports' and s.value = token) then
    raise exception 'Jeton invalide.';
  end if;
  return query
    select * from public.bug_reports b
    where report_id is null or b.id = report_id
    order by b.id desc
    limit greatest(1, least(50, max_rows));
end;
$$;

revoke all on function public.get_bug_reports(text, integer, bigint) from public;
grant execute on function public.get_bug_reports(text, integer, bigint) to anon, authenticated;

-- Replays des parties en ligne. Chaque joueur connecté garde sa propre copie (même `id` de partie
-- chez les deux joueurs) : état de départ + liste des actions, rejouées par le moteur.
create table if not exists public.replays (
  id          text        not null,
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  -- Place du joueur dans la partie (« p1 » = hôte, « p2 » = invité).
  me          text        not null check (me in ('p1', 'p2')),
  p1_name     text        not null default '' check (char_length(p1_name) <= 60),
  p2_name     text        not null default '' check (char_length(p2_name) <= 60),
  p1_leader   text        not null default '',
  p2_leader   text        not null default '',
  -- Gagnant (« p1 », « p2 ») ou null si la partie n'est pas allée à son terme.
  winner      text        check (winner is null or winner in ('p1', 'p2')),
  turns       integer     not null default 0,
  -- { v, start, frames } : voir src/game/replay.ts (3 Mo maximum).
  data        jsonb       not null check (pg_column_size(data) <= 3000000),
  primary key (user_id, id)
);

create index if not exists replays_user_created on public.replays (user_id, created_at desc);

revoke all on public.replays from anon;
grant select, insert, update, delete on public.replays to authenticated;

alter table public.replays enable row level security;

drop policy if exists "replays: lecture des siens" on public.replays;
create policy "replays: lecture des siens" on public.replays for select using (auth.uid() = user_id);

drop policy if exists "replays: création des siens" on public.replays;
create policy "replays: création des siens" on public.replays for insert with check (auth.uid() = user_id);

drop policy if exists "replays: modification des siens" on public.replays;
create policy "replays: modification des siens" on public.replays
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "replays: suppression des siens" on public.replays;
create policy "replays: suppression des siens" on public.replays for delete using (auth.uid() = user_id);

-- Partage public d'un replay : un code aléatoire (null = non partagé). Le lien
-- « https://…/?replay=<code> » se lit par la fonction ci-dessous, accessible à tous (même sans
-- compte), qui ne renvoie que le replay de ce code : impossible de lister les replays des autres.
alter table public.replays add column if not exists share_id text unique
  check (share_id is null or char_length(share_id) between 12 and 40);

create or replace function public.get_shared_replay(sid text)
returns table (
  id text, created_at timestamptz, me text, p1_name text, p2_name text,
  p1_leader text, p2_leader text, winner text, turns integer, data jsonb
)
language sql stable security definer set search_path = public as $$
  select r.id, r.created_at, r.me, r.p1_name, r.p2_name, r.p1_leader, r.p2_leader, r.winner, r.turns, r.data
  from public.replays r
  where r.share_id = sid and sid is not null
  limit 1;
$$;

revoke all on function public.get_shared_replay(text) from public;
grant execute on function public.get_shared_replay(text) to anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- Parties classées (ladder) : Elo de chaque joueur et historique des matchs classés.
-- Lecture publique (page « Classement ») ; AUCUNE écriture directe depuis le site :
-- tout passe par les fonctions « security definer » ci-dessous, sinon n'importe qui
-- pourrait modifier son Elo depuis la console du navigateur.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.ratings (
  user_id     uuid        primary key references auth.users (id) on delete cascade,
  pseudo      text        not null default '' check (char_length(pseudo) <= 60),
  elo         integer     not null default 1000,
  peak        integer     not null default 1000,
  wins        integer     not null default 0,
  losses      integer     not null default 0,
  updated_at  timestamptz not null default now()
);

create index if not exists ratings_elo on public.ratings (elo desc);

revoke all on public.ratings from anon, authenticated;
grant select on public.ratings to anon, authenticated;

alter table public.ratings enable row level security;

drop policy if exists "ratings: lecture publique" on public.ratings;
create policy "ratings: lecture publique" on public.ratings for select using (true);

-- Un match classé : créé par la file d'attente (étape suivante), terminé quand les deux joueurs
-- ont déclaré le même gagnant. « disputed » = déclarations contradictoires, à vérifier.
create table if not exists public.matches (
  id             bigint      generated always as identity primary key,
  created_at     timestamptz not null default now(),
  finished_at    timestamptz,
  p1             uuid        not null references auth.users (id) on delete cascade,
  p2             uuid        not null references auth.users (id) on delete cascade,
  p1_leader      text        not null default '',
  p2_leader      text        not null default '',
  status         text        not null default 'playing'
                             check (status in ('playing', 'done', 'disputed', 'cancelled')),
  -- Gagnant déclaré par chaque joueur.
  p1_report      text        check (p1_report is null or p1_report in ('p1', 'p2')),
  p2_report      text        check (p2_report is null or p2_report in ('p1', 'p2')),
  winner         text        check (winner is null or winner in ('p1', 'p2')),
  p1_elo_before  integer,
  p2_elo_before  integer,
  p1_delta       integer,
  p2_delta       integer,
  check (p1 <> p2)
);

create index if not exists matches_p1 on public.matches (p1, created_at desc);
create index if not exists matches_p2 on public.matches (p2, created_at desc);

revoke all on public.matches from anon, authenticated;
-- Seules les colonnes de résultat sont lisibles : ni le code de salle (un intrus pourrait la
-- rejoindre), ni les identifiants des joueurs. Les fonctions ci-dessous gardent l'accès complet.
grant select (id, created_at, finished_at, status, winner, p1_leader, p2_leader,
              p1_elo_before, p2_elo_before, p1_delta, p2_delta)
  on public.matches to anon, authenticated;

alter table public.matches enable row level security;

drop policy if exists "matches: lecture publique" on public.matches;
create policy "matches: lecture publique" on public.matches for select using (true);

-- Crée (ou met à jour) la ligne de classement du joueur connecté, avec le pseudo de son compte.
create or replace function public.ensure_my_rating()
returns public.ratings
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  nick text;
  result public.ratings;
begin
  if me is null then
    raise exception 'Connexion requise.';
  end if;
  -- Jamais de partie de l'adresse e-mail : le classement est public.
  select left(coalesce(nullif(trim(u.raw_user_meta_data ->> 'pseudo'), ''), 'Joueur'), 60)
    into nick from auth.users u where u.id = me;
  insert into public.ratings (user_id, pseudo) values (me, coalesce(nick, ''))
    on conflict (user_id) do update set pseudo = excluded.pseudo
    returning * into result;
  return result;
end;
$$;

revoke all on function public.ensure_my_rating() from public;
grant execute on function public.ensure_my_rating() to authenticated;

-- Applique le résultat d'un match à l'Elo des deux joueurs (Elo classique, base 400).
-- K = 48 pendant les 10 premières parties classées (placement), puis 32. Elo minimum : 100.
-- Fonction interne : non accessible depuis le site, appelée par la déclaration de résultat.
create or replace function public.apply_match_result(match_id bigint, win text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  m public.matches;
  r1 public.ratings;
  r2 public.ratings;
  k1 integer;
  k2 integer;
  e1 double precision;
  s1 double precision;
  d1 integer;
  d2 integer;
begin
  if win not in ('p1', 'p2') then
    raise exception 'Gagnant invalide : %', win;
  end if;
  select * into m from public.matches where id = match_id for update;
  if not found or m.status = 'done' then
    return;
  end if;

  insert into public.ratings (user_id) values (m.p1), (m.p2) on conflict (user_id) do nothing;
  -- Verrouille les deux lignes dans un ordre fixe (évite les interblocages).
  perform 1 from public.ratings where user_id in (m.p1, m.p2) order by user_id for update;
  select * into r1 from public.ratings where user_id = m.p1;
  select * into r2 from public.ratings where user_id = m.p2;

  k1 := case when r1.wins + r1.losses < 10 then 48 else 32 end;
  k2 := case when r2.wins + r2.losses < 10 then 48 else 32 end;
  e1 := 1.0 / (1.0 + power(10.0, (r2.elo - r1.elo) / 400.0));
  s1 := case when win = 'p1' then 1.0 else 0.0 end;
  d1 := greatest(100, r1.elo + round(k1 * (s1 - e1))::integer) - r1.elo;
  d2 := greatest(100, r2.elo + round(k2 * ((1.0 - s1) - (1.0 - e1)))::integer) - r2.elo;

  update public.ratings set
    elo = elo + d1, peak = greatest(peak, elo + d1),
    wins = wins + (case when win = 'p1' then 1 else 0 end),
    losses = losses + (case when win = 'p2' then 1 else 0 end),
    updated_at = now()
  where user_id = m.p1;
  update public.ratings set
    elo = elo + d2, peak = greatest(peak, elo + d2),
    wins = wins + (case when win = 'p2' then 1 else 0 end),
    losses = losses + (case when win = 'p1' then 1 else 0 end),
    updated_at = now()
  where user_id = m.p2;

  update public.matches set
    status = 'done', winner = win, finished_at = now(),
    p1_elo_before = r1.elo, p2_elo_before = r2.elo, p1_delta = d1, p2_delta = d2
  where id = match_id;
end;
$$;

revoke all on function public.apply_match_result(bigint, text) from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- File d'attente des parties classées. Le site interroge la base toutes les 2 secondes
-- (`queue_poll`) ; deux joueurs d'Elo proche sont associés, l'écart accepté s'élargit avec
-- l'attente (±100, puis +25 toutes les 5 secondes, jusqu'à ±1000). Le match reçoit un code de
-- salle : le joueur qui attendait depuis le plus longtemps crée la salle (p1), l'autre la rejoint.
-- Table invisible depuis le site : tout passe par les fonctions ci-dessous.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.matches add column if not exists room text;

create table if not exists public.queue (
  user_id    uuid        primary key references auth.users (id) on delete cascade,
  elo        integer     not null,
  joined_at  timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  match_id   bigint      references public.matches (id) on delete set null
);

revoke all on public.queue from anon, authenticated;
alter table public.queue enable row level security;

-- Écart d'Elo accepté après `waited` d'attente.
create or replace function public.queue_tolerance(waited interval)
returns integer
language sql immutable as $$
  select least(1000, 100 + 25 * floor(extract(epoch from waited) / 5))::integer;
$$;

-- Cherche un adversaire pour `me` (fonction interne). Renvoie l'identifiant du match, ou null.
create or replace function public.queue_try_match(me uuid)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  q public.queue;
  opp public.queue;
  mid bigint;
begin
  select * into q from public.queue where user_id = me for update;
  if not found then
    return null;
  end if;
  if q.match_id is not null then
    return q.match_id;
  end if;
  -- Les deux joueurs doivent accepter l'écart (chacun selon son temps d'attente : le plus
  -- patient l'emporte). « skip locked » : un joueur en cours d'association est ignoré.
  select * into opp from public.queue o
    where o.user_id <> me
      and o.match_id is null
      and o.last_seen > now() - interval '15 seconds'
      and abs(o.elo - q.elo) <= greatest(public.queue_tolerance(now() - q.joined_at),
                                         public.queue_tolerance(now() - o.joined_at))
    order by abs(o.elo - q.elo), o.joined_at
    limit 1
    for update skip locked;
  if not found then
    return null;
  end if;
  insert into public.matches (p1, p2, room)
    values (opp.user_id, me, upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)))
    returning id into mid;
  update public.queue set match_id = mid where user_id in (me, opp.user_id);
  return mid;
end;
$$;

revoke all on function public.queue_try_match(uuid) from public, anon, authenticated;

-- État de la recherche du joueur connecté (et nouvelle tentative d'association).
--   status = 'idle' (pas dans la file), 'waiting', 'matched' (match trouvé : role, room, adversaire)
--   ou 'cancelled' (l'adversaire a quitté la file au même moment : relancer la recherche).
create or replace function public.queue_poll()
returns table (
  status text, match_id bigint, role text, room text,
  opponent text, opponent_elo integer, my_elo integer, waited integer, tolerance integer
)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  q public.queue;
  mid bigint;
  m public.matches;
  opp_id uuid;
begin
  if me is null then
    raise exception 'Connexion requise.';
  end if;
  update public.queue set last_seen = now() where user_id = me returning * into q;
  if not found then
    return query select 'idle'::text, null::bigint, null::text, null::text, null::text, null::integer,
      null::integer, null::integer, null::integer;
    return;
  end if;
  mid := public.queue_try_match(me);
  if mid is null then
    return query select 'waiting'::text, null::bigint, null::text, null::text, null::text, null::integer,
      q.elo, extract(epoch from now() - q.joined_at)::integer, public.queue_tolerance(now() - q.joined_at);
    return;
  end if;
  select * into m from public.matches where id = mid;
  delete from public.queue where user_id = me;
  if m.status = 'cancelled' then
    return query select 'cancelled'::text, mid, null::text, null::text, null::text, null::integer,
      q.elo, null::integer, null::integer;
    return;
  end if;
  opp_id := case when m.p1 = me then m.p2 else m.p1 end;
  return query
    select 'matched'::text, mid, case when m.p1 = me then 'p1' else 'p2' end, m.room,
      r.pseudo, r.elo, q.elo, null::integer, null::integer
    from public.ratings r where r.user_id = opp_id;
end;
$$;

revoke all on function public.queue_poll() from public;
grant execute on function public.queue_poll() to authenticated;

-- Entre dans la file (ou y revient : l'attente repart de zéro).
create or replace function public.join_queue()
returns table (
  status text, match_id bigint, role text, room text,
  opponent text, opponent_elo integer, my_elo integer, waited integer, tolerance integer
)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  r public.ratings;
begin
  -- Règle les matchs classés en suspens (fonction définie plus bas, résolue à l'exécution).
  perform public.settle_stale_matches();
  r := public.ensure_my_rating();
  -- Ménage : joueurs partis sans quitter la file.
  delete from public.queue where match_id is null and last_seen < now() - interval '1 minute';
  insert into public.queue (user_id, elo) values (r.user_id, r.elo)
    on conflict (user_id) do update
      set elo = excluded.elo, joined_at = now(), last_seen = now(), match_id = null;
  return query select * from public.queue_poll();
end;
$$;

revoke all on function public.join_queue() from public;
grant execute on function public.join_queue() to authenticated;

-- Quitte la file. Si un match venait d'être trouvé, il est annulé (l'adversaire relance sa recherche).
create or replace function public.leave_queue()
returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  mid bigint;
begin
  delete from public.queue where user_id = me returning match_id into mid;
  if mid is not null then
    update public.matches set status = 'cancelled', finished_at = now()
      where id = mid and status = 'playing';
  end if;
end;
$$;

revoke all on function public.leave_queue() from public;
grant execute on function public.leave_queue() to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- Résultat des parties classées. Chaque joueur déclare le gagnant (fin de partie, abandon,
-- déconnexion de l'adversaire). Deux déclarations identiques → Elo mis à jour ; contradictoires
-- → match « disputed » (à vérifier à la main, pas d'Elo). Une seule déclaration est acceptée
-- après 10 minutes, et seulement si l'autre joueur a disparu (onglet fermé, par exemple) : tant que
-- sa page est ouverte à la table elle donne signe de vie (match_alive), sinon n'importe qui pourrait
-- se déclarer vainqueur en début de partie et attendre.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.matches add column if not exists reported_at timestamptz;
-- Dernier signe de vie de chaque joueur à la table.
alter table public.matches add column if not exists p1_seen timestamptz;
alter table public.matches add column if not exists p2_seen timestamptz;

-- Signe de vie du joueur connecté, envoyé par le site pendant sa partie classée.
create or replace function public.match_alive(mid bigint)
returns void
language sql security definer set search_path = public as $$
  update public.matches set
    p1_seen = case when p1 = auth.uid() then now() else p1_seen end,
    p2_seen = case when p2 = auth.uid() then now() else p2_seen end
  where id = mid and status = 'playing' and auth.uid() in (p1, p2);
$$;

revoke all on function public.match_alive(bigint) from public, anon;
grant execute on function public.match_alive(bigint) to authenticated;

-- Règle les matchs restés en suspens (fonction interne, appelée par la file et les déclarations).
create or replace function public.settle_stale_matches()
returns void
language plpgsql security definer set search_path = public as $$
declare
  m record;
begin
  for m in
    select id, coalesce(p1_report, p2_report) as win from public.matches
    where status = 'playing' and reported_at < now() - interval '10 minutes'
      and (p1_report is null) <> (p2_report is null)
      -- Le joueur qui n'a rien déclaré n'est plus à la table depuis 5 minutes.
      and coalesce(case when p1_report is null then p1_seen else p2_seen end, created_at)
          < now() - interval '5 minutes'
    limit 50
  loop
    perform public.apply_match_result(m.id, m.win);
  end loop;
  -- Personne n'a rien déclaré en 3 heures : la partie n'a sans doute jamais commencé.
  update public.matches set status = 'cancelled', finished_at = now()
    where status = 'playing' and reported_at is null and created_at < now() - interval '3 hours';
  -- Une seule déclaration, mais l'autre joueur est resté à la table sans jamais confirmer.
  update public.matches set status = 'disputed', finished_at = now()
    where status = 'playing' and reported_at < now() - interval '3 hours';
end;
$$;

revoke all on function public.settle_stale_matches() from public, anon, authenticated;

-- Déclaration du joueur connecté pour le match `mid` : `win` = 'p1' ou 'p2'.
-- Renvoie l'état du match après la déclaration (status 'playing' = en attente de l'adversaire).
create or replace function public.report_match_result(mid bigint, win text)
returns table (status text, winner text, p1_delta integer, p2_delta integer, p1_elo_before integer, p2_elo_before integer)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  m public.matches;
begin
  if me is null then
    raise exception 'Connexion requise.';
  end if;
  if win not in ('p1', 'p2') then
    raise exception 'Gagnant invalide.';
  end if;
  select * into m from public.matches where id = mid for update;
  if not found or me not in (m.p1, m.p2) then
    raise exception 'Match introuvable.';
  end if;
  if m.status = 'playing' then
    -- Première déclaration de chaque joueur seulement (impossible de changer d'avis).
    if me = m.p1 and m.p1_report is null then
      update public.matches set p1_report = win, reported_at = coalesce(reported_at, now()) where id = mid
        returning * into m;
    elsif me = m.p2 and m.p2_report is null then
      update public.matches set p2_report = win, reported_at = coalesce(reported_at, now()) where id = mid
        returning * into m;
    end if;
    if m.p1_report is not null and m.p2_report is not null then
      if m.p1_report = m.p2_report then
        perform public.apply_match_result(mid, m.p1_report);
      else
        update public.matches set status = 'disputed', finished_at = now() where id = mid;
      end if;
    end if;
  end if;
  perform public.settle_stale_matches();
  return query select x.status, x.winner, x.p1_delta, x.p2_delta, x.p1_elo_before, x.p2_elo_before
    from public.matches x where x.id = mid;
end;
$$;

revoke all on function public.report_match_result(bigint, text) from public;
grant execute on function public.report_match_result(bigint, text) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- Historique personnel des parties en ligne (page « Statistiques ») : une ligne par partie
-- terminée et par joueur connecté. Indépendant des replays (supprimer un replay ne change pas
-- les statistiques). Chacun ne voit et n'ajoute que ses propres lignes.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.match_history (
  id          text        not null,
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now(),
  ranked      boolean     not null default false,
  won         boolean     not null,
  my_leader   text        not null default '' check (char_length(my_leader) <= 20),
  opp_leader  text        not null default '' check (char_length(opp_leader) <= 20),
  opp_name    text        not null default '' check (char_length(opp_name) <= 60),
  turns       integer     not null default 0,
  primary key (user_id, id)
);

create index if not exists match_history_user_created on public.match_history (user_id, created_at desc);

revoke all on public.match_history from anon;
grant select, insert on public.match_history to authenticated;

alter table public.match_history enable row level security;

drop policy if exists "match_history: lecture des siennes" on public.match_history;
create policy "match_history: lecture des siennes" on public.match_history for select using (auth.uid() = user_id);

drop policy if exists "match_history: création des siennes" on public.match_history;
create policy "match_history: création des siennes" on public.match_history
  for insert with check (auth.uid() = user_id);

-- Reprise des parties passées : uniquement tant que l'historique est vide (relancer le script
-- ne crée donc pas de doublons).
do $$
begin
  if not exists (select 1 from public.match_history) then
    insert into public.match_history (id, user_id, created_at, ranked, won, my_leader, opp_leader, opp_name)
    select 'ranked-' || m.id, x.uid, coalesce(m.finished_at, m.created_at), true, m.winner = x.side,
           case when x.side = 'p1' then m.p1_leader else m.p2_leader end,
           case when x.side = 'p1' then m.p2_leader else m.p1_leader end,
           coalesce((select r.pseudo from public.ratings r where r.user_id = case when x.side = 'p1' then m.p2 else m.p1 end), '')
    from public.matches m
    cross join lateral (values (m.p1, 'p1'), (m.p2, 'p2')) as x (uid, side)
    where m.status = 'done' and m.winner is not null
    on conflict do nothing;

    -- 2. replays terminés qui ne correspondent pas à un de ces matchs classés (parties classiques).
    insert into public.match_history (id, user_id, created_at, ranked, won, my_leader, opp_leader, opp_name, turns)
    select r.id, r.user_id, r.created_at, false, r.winner = r.me,
           case when r.me = 'p1' then r.p1_leader else r.p2_leader end,
           case when r.me = 'p1' then r.p2_leader else r.p1_leader end,
           left(case when r.me = 'p1' then r.p2_name else r.p1_name end, 60),
           r.turns
    from public.replays r
    where r.winner is not null
      and not exists (
        select 1 from public.matches m
        where m.status = 'done' and r.user_id in (m.p1, m.p2)
          and r.created_at between m.created_at and m.created_at + interval '3 hours'
      )
    on conflict do nothing;
  end if;
end;
$$;

-- Face-à-face classés du joueur connecté, un par adversaire (page « Statistiques », vue
-- « Rivalités »). Calculé sur `matches` (résultats confirmés) et non sur `match_history` : le
-- compte de l'adversaire est connu, même s'il change de pseudo. Aucun identifiant n'est renvoyé.
create or replace function public.my_rivals(since timestamptz default null, until timestamptz default null)
returns table (pseudo text, elo integer, wins integer, losses integer, last_won boolean, last_at timestamptz)
language sql stable security definer set search_path = public as $$
  with duels as (
    select case when m.p1 = auth.uid() then m.p2 else m.p1 end as opp,
           m.winner = case when m.p1 = auth.uid() then 'p1' else 'p2' end as won,
           coalesce(m.finished_at, m.created_at) as at
    from public.matches m
    where auth.uid() in (m.p1, m.p2) and m.status = 'done' and m.winner is not null
  )
  select r.pseudo, r.elo,
         (count(*) filter (where d.won))::integer,
         (count(*) filter (where not d.won))::integer,
         (array_agg(d.won order by d.at desc))[1],
         max(d.at)
  from duels d
  join public.ratings r on r.user_id = d.opp
  where (since is null or d.at >= since) and (until is null or d.at < until)
  group by d.opp, r.pseudo, r.elo;
$$;

revoke all on function public.my_rivals(timestamptz, timestamptz) from public, anon;
grant execute on function public.my_rivals(timestamptz, timestamptz) to authenticated;

-- Anciennes lignes du classement créées sans pseudo (elles reprenaient le début de l'e-mail).
update public.ratings r set pseudo = 'Joueur'
from auth.users u
where u.id = r.user_id and coalesce(trim(u.raw_user_meta_data ->> 'pseudo'), '') = '';

-- ─────────────────────────────────────────────────────────────────────────────
-- Liste d'amis et invitations. On ajoute un ami avec son « code ami » (8 caractères), il accepte
-- la demande, puis chacun voit si l'autre est en ligne et peut l'inviter dans sa salle. Le site
-- interroge la base toutes les quelques secondes (`friends_poll`).
-- Tables invisibles depuis le site : tout passe par les fonctions ci-dessous, qui ne montrent à un
-- joueur que ses propres amis, demandes et invitations.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.profiles (
  user_id    uuid        primary key references auth.users (id) on delete cascade,
  code       text        not null unique,
  -- Dernier signe de vie, et « en partie à ce moment-là » : la présence en ligne.
  last_seen  timestamptz not null default now(),
  playing    boolean     not null default false
);

create table if not exists public.friendships (
  from_id     uuid        not null references auth.users (id) on delete cascade,
  to_id       uuid        not null references auth.users (id) on delete cascade,
  accepted    boolean     not null default false,
  created_at  timestamptz not null default now(),
  primary key (from_id, to_id),
  check (from_id <> to_id)
);

-- Une seule ligne par paire de joueurs, quel que soit le sens de la demande.
create unique index if not exists friendships_pair
  on public.friendships (least(from_id, to_id), greatest(from_id, to_id));
create index if not exists friendships_to on public.friendships (to_id);

-- Invitation dans une salle, valable 2 minutes.
create table if not exists public.invites (
  from_id     uuid        not null references auth.users (id) on delete cascade,
  to_id       uuid        not null references auth.users (id) on delete cascade,
  room        text        not null check (room ~ '^[A-Z0-9]{4,12}$'),
  declined    boolean     not null default false,
  created_at  timestamptz not null default now(),
  primary key (from_id, to_id)
);

create index if not exists invites_to on public.invites (to_id);

revoke all on public.profiles, public.friendships, public.invites from anon, authenticated;
alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.invites enable row level security;

-- Pseudo d'un compte (fonction interne). Jamais de partie de l'adresse e-mail.
create or replace function public.pseudo_of(uid uuid)
returns text
language sql stable security definer set search_path = public as $$
  select left(coalesce(nullif(trim(u.raw_user_meta_data ->> 'pseudo'), ''), 'Joueur'), 60)
  from auth.users u where u.id = uid;
$$;

revoke all on function public.pseudo_of(uuid) from public, anon, authenticated;

-- Signe de vie du joueur connecté, et tout ce qui le concerne : son code ami, ses amis (en ligne
-- ou non), les demandes reçues et envoyées, les invitations reçues et envoyées.
create or replace function public.friends_poll(am_playing boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  my_code text;
begin
  if me is null then
    raise exception 'Connexion requise.';
  end if;
  update public.profiles set last_seen = now(), playing = am_playing where user_id = me
    returning code into my_code;
  if not found then
    insert into public.profiles (user_id, code, playing)
      values (me, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), am_playing)
      on conflict (user_id) do update set last_seen = now()
      returning code into my_code;
  end if;
  delete from public.invites
    where (from_id = me or to_id = me) and created_at < now() - interval '2 minutes';

  return jsonb_build_object(
    'code', my_code,
    -- En ligne : signe de vie depuis moins de 75 s (un onglet en arrière-plan ralentit les envois).
    'friends', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.other,
        'pseudo', public.pseudo_of(f.other),
        'online', coalesce(p.last_seen > now() - interval '75 seconds', false),
        'playing', coalesce(p.playing, false)))
      from (
        select case when from_id = me then to_id else from_id end as other
        from public.friendships where accepted and me in (from_id, to_id)
      ) f
      left join public.profiles p on p.user_id = f.other), '[]'::jsonb),
    'incoming', coalesce((
      select jsonb_agg(jsonb_build_object('id', from_id, 'pseudo', public.pseudo_of(from_id)) order by created_at)
      from public.friendships where to_id = me and not accepted), '[]'::jsonb),
    'outgoing', coalesce((
      select jsonb_agg(jsonb_build_object('id', to_id, 'pseudo', public.pseudo_of(to_id)) order by created_at)
      from public.friendships where from_id = me and not accepted), '[]'::jsonb),
    'invites', coalesce((
      select jsonb_agg(jsonb_build_object('id', from_id, 'pseudo', public.pseudo_of(from_id), 'room', room)
        order by created_at desc)
      from public.invites where to_id = me and not declined), '[]'::jsonb),
    'sent', coalesce((
      select jsonb_agg(jsonb_build_object('id', to_id, 'declined', declined))
      from public.invites where from_id = me), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.friends_poll(boolean) from public, anon;
grant execute on function public.friends_poll(boolean) to authenticated;

-- Demande d'ami à partir d'un code. Renvoie 'sent', 'accepted' (l'autre avait déjà fait la
-- demande), 'pending' (demande déjà envoyée) ou 'friends' (déjà amis).
create or replace function public.add_friend(friend_code text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  other uuid;
  f public.friendships;
begin
  if me is null then
    raise exception 'Connexion requise.';
  end if;
  select user_id into other from public.profiles where code = upper(trim(friend_code));
  if other is null then
    raise exception 'Aucun joueur avec ce code ami.';
  end if;
  if other = me then
    raise exception 'C''est ton propre code ami.';
  end if;
  select * into f from public.friendships
    where (from_id = me and to_id = other) or (from_id = other and to_id = me) for update;
  if found then
    if f.accepted then
      return 'friends';
    elsif f.from_id = me then
      return 'pending';
    end if;
    update public.friendships set accepted = true where from_id = other and to_id = me;
    return 'accepted';
  end if;
  -- Limites, pour qu'on ne puisse pas saturer la base ni harceler.
  if (select count(*) from public.friendships where from_id = me and not accepted) >= 20 then
    raise exception 'Trop de demandes en attente : annules-en avant d''en envoyer d''autres.';
  end if;
  if (select count(*) from public.friendships where me in (from_id, to_id)) >= 100
     or (select count(*) from public.friendships where other in (from_id, to_id)) >= 100 then
    raise exception 'Liste d''amis pleine.';
  end if;
  insert into public.friendships (from_id, to_id) values (me, other) on conflict do nothing;
  return 'sent';
end;
$$;

revoke all on function public.add_friend(text) from public, anon;
grant execute on function public.add_friend(text) to authenticated;

-- Réponse à une demande reçue.
create or replace function public.answer_friend(other uuid, accept boolean)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if accept then
    update public.friendships set accepted = true where from_id = other and to_id = auth.uid();
  else
    delete from public.friendships where from_id = other and to_id = auth.uid() and not accepted;
  end if;
end;
$$;

revoke all on function public.answer_friend(uuid, boolean) from public, anon;
grant execute on function public.answer_friend(uuid, boolean) to authenticated;

-- Retire un ami, ou annule une demande envoyée.
create or replace function public.remove_friend(other uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
begin
  delete from public.friendships
    where (from_id = me and to_id = other) or (from_id = other and to_id = me);
  delete from public.invites
    where (from_id = me and to_id = other) or (from_id = other and to_id = me);
end;
$$;

revoke all on function public.remove_friend(uuid) from public, anon;
grant execute on function public.remove_friend(uuid) to authenticated;

-- Invite un ami dans sa salle (une seule invitation à la fois : la précédente est remplacée).
create or replace function public.send_invite(friend uuid, room_code text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
begin
  if not exists (
    select 1 from public.friendships f
    where f.accepted and ((f.from_id = me and f.to_id = friend) or (f.from_id = friend and f.to_id = me))
  ) then
    raise exception 'Ce joueur n''est pas dans ta liste d''amis.';
  end if;
  delete from public.invites where from_id = me and to_id <> friend;
  insert into public.invites (from_id, to_id, room) values (me, friend, upper(room_code))
    on conflict (from_id, to_id) do update set room = excluded.room, declined = false, created_at = now();
end;
$$;

revoke all on function public.send_invite(uuid, text) from public, anon;
grant execute on function public.send_invite(uuid, text) to authenticated;

-- Annule ses invitations envoyées (salle fermée, ou adversaire arrivé).
create or replace function public.cancel_invites()
returns void
language sql security definer set search_path = public as $$
  delete from public.invites where from_id = auth.uid();
$$;

revoke all on function public.cancel_invites() from public, anon;
grant execute on function public.cancel_invites() to authenticated;

-- Réponse à une invitation reçue : acceptée, elle disparaît ; refusée, l'expéditeur en est informé.
create or replace function public.answer_invite(sender uuid, accept boolean)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if accept then
    delete from public.invites where from_id = sender and to_id = auth.uid();
  else
    update public.invites set declined = true where from_id = sender and to_id = auth.uid();
  end if;
end;
$$;

revoke all on function public.answer_invite(uuid, boolean) from public, anon;
grant execute on function public.answer_invite(uuid, boolean) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- Tournois (élimination directe ou rondes suisses), sans effet sur l'Elo. Chaque joueur s'inscrit
-- avec un deck, verrouillé dès le lancement. La base fait les appariements et passe à la ronde
-- suivante dès que tous les matchs sont réglés. Résultats : déclarés par les deux joueurs comme en
-- classé ; l'organisateur tranche les litiges et les absences.
-- Tables invisibles depuis le site : tout passe par les fonctions ci-dessous.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.tournaments (
  id          bigint      generated always as identity primary key,
  created_at  timestamptz not null default now(),
  code        text        not null unique,
  name        text        not null check (char_length(name) between 1 and 60),
  organizer   uuid        not null references auth.users (id) on delete cascade,
  format      text        not null check (format in ('bracket', 'swiss')),
  is_public   boolean     not null default false,
  max_players integer     not null check (max_players between 2 and 32),
  status      text        not null default 'open' check (status in ('open', 'running', 'done', 'cancelled')),
  -- Ronde en cours (0 avant le lancement) et nombre total de rondes.
  round       integer     not null default 0,
  rounds      integer     not null default 0
);

create table if not exists public.tournament_players (
  tournament_id bigint      not null references public.tournaments (id) on delete cascade,
  user_id       uuid        not null references auth.users (id) on delete cascade,
  joined_at     timestamptz not null default now(),
  -- Deck inscrit : { name, leader, cards, arts, sleeve }. Visible de son seul propriétaire.
  deck          jsonb       not null,
  seed          integer,
  dropped       boolean     not null default false,
  primary key (tournament_id, user_id)
);

create index if not exists tournament_players_user on public.tournament_players (user_id);

create table if not exists public.tournament_matches (
  id            bigint      generated always as identity primary key,
  tournament_id bigint      not null references public.tournaments (id) on delete cascade,
  round         integer     not null,
  slot          integer     not null,
  p1            uuid        references auth.users (id) on delete set null,
  -- null : exempt (victoire d'office de p1).
  p2            uuid        references auth.users (id) on delete set null,
  room          text        not null,
  status        text        not null default 'playing' check (status in ('playing', 'done', 'disputed')),
  winner        text        check (winner is null or winner in ('p1', 'p2')),
  p1_report     text        check (p1_report is null or p1_report in ('p1', 'p2')),
  p2_report     text        check (p2_report is null or p2_report in ('p1', 'p2')),
  reported_at   timestamptz,
  -- Dernier « je suis prêt » de chaque joueur : la partie se lance quand les deux sont récents.
  p1_ready      timestamptz,
  p2_ready      timestamptz,
  unique (tournament_id, round, slot)
);

revoke all on public.tournaments, public.tournament_players, public.tournament_matches from anon, authenticated;
alter table public.tournaments enable row level security;
alter table public.tournament_players enable row level security;
alter table public.tournament_matches enable row level security;

-- Appariement suisse (interne) : associe les joueurs voisins du classement `p_ids` (nombre pair)
-- sans revanche, en revenant en arrière au besoin. Renvoie la liste par paires, ou null.
create or replace function public.tournament_pair(p_tid bigint, p_ids uuid[])
returns uuid[]
language plpgsql security definer set search_path = public as $$
declare
  n integer := cardinality(p_ids);
  rest uuid[];
  sub uuid[];
begin
  if n = 0 then
    return p_ids;
  end if;
  for i in 2..n loop
    if not exists (
      select 1 from public.tournament_matches m
      where m.tournament_id = p_tid
        and ((m.p1 = p_ids[1] and m.p2 = p_ids[i]) or (m.p1 = p_ids[i] and m.p2 = p_ids[1]))
    ) then
      select coalesce(array_agg(t.x order by t.o), '{}') into rest
        from unnest(p_ids) with ordinality t(x, o) where t.o not in (1, i);
      sub := public.tournament_pair(p_tid, rest);
      if sub is not null then
        return array[p_ids[1], p_ids[i]] || sub;
      end if;
    end if;
  end loop;
  return null;
end;
$$;

revoke all on function public.tournament_pair(bigint, uuid[]) from public, anon, authenticated;

-- Ajoute un match à la ronde (interne). Un seul joueur : exempt, déjà gagné.
create or replace function public.tournament_add_match(p_tid bigint, p_round integer, p_slot integer, a uuid, b uuid)
returns void
language sql security definer set search_path = public as $$
  insert into public.tournament_matches (tournament_id, round, slot, p1, p2, room, status, winner)
  values (p_tid, p_round, p_slot, coalesce(a, b), case when a is null then null else b end,
    upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)),
    case when a is null or b is null then 'done' else 'playing' end,
    case when a is null or b is null then 'p1' end);
$$;

revoke all on function public.tournament_add_match(bigint, integer, integer, uuid, uuid) from public, anon, authenticated;

-- Crée les matchs de la ronde suivante (interne).
create or replace function public.tournament_next_round(p_tid bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  r integer;
  n integer;
  size integer;
  ord integer[] := array[1];
  ids uuid[];
  pairs uuid[];
  bye uuid;
  a uuid;
  b uuid;
  slots integer;
begin
  select * into t from public.tournaments where id = p_tid;
  r := t.round + 1;
  update public.tournaments set round = r where id = p_tid;

  if t.format = 'bracket' and r = 1 then
    -- Placement classique des têtes de série (tirées au sort) : les exempts sont répartis.
    select count(*) into n from public.tournament_players where tournament_id = p_tid;
    size := 2 ^ t.rounds;
    while cardinality(ord) < size loop
      select array_agg(x.v order by s.o, x.k) into ord
        from unnest(ord) with ordinality s(seed, o)
        cross join lateral (values (1, s.seed), (2, 2 * cardinality(ord) + 1 - s.seed)) x(k, v);
    end loop;
    for i in 0..(size / 2 - 1) loop
      a := null;
      b := null;
      select user_id into a from public.tournament_players where tournament_id = p_tid and seed = ord[2 * i + 1];
      select user_id into b from public.tournament_players where tournament_id = p_tid and seed = ord[2 * i + 2];
      perform public.tournament_add_match(p_tid, r, i, a, b);
    end loop;

  elsif t.format = 'bracket' then
    -- Les vainqueurs des matchs 2j et 2j+1 se rencontrent.
    select count(*) / 2 into slots from public.tournament_matches where tournament_id = p_tid and round = r - 1;
    for i in 0..(slots - 1) loop
      a := null;
      b := null;
      select case when winner = 'p1' then p1 else p2 end into a from public.tournament_matches
        where tournament_id = p_tid and round = r - 1 and slot = 2 * i;
      select case when winner = 'p1' then p1 else p2 end into b from public.tournament_matches
        where tournament_id = p_tid and round = r - 1 and slot = 2 * i + 1;
      perform public.tournament_add_match(p_tid, r, i, a, b);
    end loop;

  else
    -- Suisse : joueurs encore là, par nombre de victoires (au hasard à égalité).
    select coalesce(array_agg(q.user_id order by q.wins desc, q.luck), '{}') into ids from (
      select p.user_id, random() as luck, (
        select count(*) from public.tournament_matches m
        where m.tournament_id = p_tid
          and ((m.winner = 'p1' and m.p1 = p.user_id) or (m.winner = 'p2' and m.p2 = p.user_id))
      ) as wins
      from public.tournament_players p where p.tournament_id = p_tid and not p.dropped
    ) q;
    -- Nombre impair : exempt pour le moins bien classé qui ne l'a pas encore été.
    if cardinality(ids) % 2 = 1 then
      select u.x into bye from unnest(ids) with ordinality u(x, o)
        order by exists (
          select 1 from public.tournament_matches m
          where m.tournament_id = p_tid and m.p1 = u.x and m.p2 is null
        ), u.o desc
        limit 1;
      ids := array_remove(ids, bye);
    end if;
    -- Sans appariement possible sans revanche, les voisins du classement se rencontrent.
    pairs := coalesce(public.tournament_pair(p_tid, ids), ids);
    for i in 0..(cardinality(pairs) / 2 - 1) loop
      perform public.tournament_add_match(p_tid, r, i, pairs[2 * i + 1], pairs[2 * i + 2]);
    end loop;
    if bye is not null then
      perform public.tournament_add_match(p_tid, r, cardinality(pairs) / 2, bye, null);
    end if;
  end if;
end;
$$;

revoke all on function public.tournament_next_round(bigint) from public, anon, authenticated;

-- Fait avancer un tournoi en cours (interne) : victoires d'office contre les joueurs partis, puis
-- ronde suivante ou fin quand tous les matchs de la ronde sont réglés.
create or replace function public.tournament_advance(p_tid bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
begin
  loop
    select * into t from public.tournaments where id = p_tid for update;
    if not found or t.status <> 'running' then
      return;
    end if;
    update public.tournament_matches m set status = 'done', winner = case
        when exists (select 1 from public.tournament_players p
          where p.tournament_id = p_tid and p.user_id = m.p1 and not p.dropped) then 'p1' else 'p2' end
      where m.tournament_id = p_tid and m.round = t.round and m.status <> 'done'
        and (select count(*) from public.tournament_players p
          where p.tournament_id = p_tid and p.user_id in (m.p1, m.p2) and not p.dropped) < 2;
    if exists (select 1 from public.tournament_matches
        where tournament_id = p_tid and round = t.round and status <> 'done') then
      return;
    end if;
    if t.round >= t.rounds or (select count(*) from public.tournament_players
        where tournament_id = p_tid and not dropped) < 2 then
      update public.tournaments set status = 'done' where id = p_tid;
      return;
    end if;
    perform public.tournament_next_round(p_tid);
  end loop;
end;
$$;

revoke all on function public.tournament_advance(bigint) from public, anon, authenticated;

-- Inscription (par identifiant pour un tournoi public, ou par code), ou changement de deck tant que
-- le tournoi n'est pas lancé. Renvoie l'identifiant du tournoi.
create or replace function public.tournament_join(p_deck jsonb, p_tid bigint default null, p_code text default null)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  t public.tournaments;
  already boolean;
begin
  if me is null then
    raise exception 'Connexion requise.';
  end if;
  if p_deck is null or coalesce(p_deck ->> 'leader', '') = '' or jsonb_typeof(p_deck -> 'cards') is distinct from 'object'
     or length(p_deck::text) > 20000 then
    raise exception 'Deck invalide.';
  end if;
  select * into t from public.tournaments
    where (p_code is not null and code = upper(trim(p_code))) or (p_code is null and id = p_tid)
    for update;
  if not found then
    raise exception 'Tournoi introuvable.';
  end if;
  already := exists (select 1 from public.tournament_players where tournament_id = t.id and user_id = me);
  if p_code is null and not t.is_public and not already then
    raise exception 'Ce tournoi est privé : il faut son code.';
  end if;
  if t.status <> 'open' then
    -- Un inscrit qui retape le code retrouve simplement son tournoi.
    if already then
      return t.id;
    end if;
    raise exception 'Les inscriptions sont closes.';
  end if;
  if not already and (select count(*) from public.tournament_players where tournament_id = t.id) >= t.max_players then
    raise exception 'Le tournoi est complet.';
  end if;
  insert into public.tournament_players (tournament_id, user_id, deck) values (t.id, me, p_deck)
    on conflict (tournament_id, user_id) do update set deck = excluded.deck;
  return t.id;
end;
$$;

revoke all on function public.tournament_join(jsonb, bigint, text) from public, anon;
grant execute on function public.tournament_join(jsonb, bigint, text) to authenticated;

-- Crée un tournoi et y inscrit son organisateur.
create or replace function public.tournament_create(
  p_name text, p_format text, p_public boolean, p_max integer, p_deck jsonb
)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  new_id bigint;
  new_code text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
begin
  if me is null then
    raise exception 'Connexion requise.';
  end if;
  -- Ménage : tournois jamais lancés ou abandonnés, puis effacement des anciens.
  update public.tournaments set status = 'cancelled'
    where (status = 'open' and created_at < now() - interval '1 day')
       or (status = 'running' and created_at < now() - interval '7 days');
  delete from public.tournaments where created_at < now() - interval '30 days';
  if (select count(*) from public.tournaments where organizer = me and status in ('open', 'running')) >= 3 then
    raise exception 'Tu organises déjà 3 tournois : termine ou annule-en un.';
  end if;
  insert into public.tournaments (code, name, organizer, format, is_public, max_players)
    values (new_code, left(trim(p_name), 60), me, p_format, p_public, p_max)
    returning id into new_id;
  perform public.tournament_join(p_deck, new_id, new_code);
  return new_id;
end;
$$;

revoke all on function public.tournament_create(text, text, boolean, integer, jsonb) from public, anon;
grant execute on function public.tournament_create(text, text, boolean, integer, jsonb) to authenticated;

-- Lancement par l'organisateur : tirage au sort et première ronde.
create or replace function public.tournament_start(p_tid bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  n integer;
  total integer := 0;
begin
  select * into t from public.tournaments where id = p_tid for update;
  if not found or t.organizer is distinct from auth.uid() or t.status <> 'open' then
    raise exception 'Lancement impossible.';
  end if;
  select count(*) into n from public.tournament_players where tournament_id = p_tid;
  if n < 2 then
    raise exception 'Il faut au moins 2 joueurs.';
  end if;
  while 2 ^ total < n loop
    total := total + 1;
  end loop;
  update public.tournament_players p set seed = q.rank from (
    select user_id, row_number() over (order by random()) as rank
    from public.tournament_players where tournament_id = p_tid
  ) q where p.tournament_id = p_tid and p.user_id = q.user_id;
  update public.tournaments set status = 'running', rounds = total where id = p_tid;
  perform public.tournament_next_round(p_tid);
  perform public.tournament_advance(p_tid);
end;
$$;

revoke all on function public.tournament_start(bigint) from public, anon;
grant execute on function public.tournament_start(bigint) to authenticated;

-- Se retire. Avant le lancement : désinscription (l'organisateur annule le tournoi). Ensuite :
-- abandon, le match en cours revient à l'adversaire.
create or replace function public.tournament_leave(p_tid bigint)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  t public.tournaments;
begin
  select * into t from public.tournaments where id = p_tid for update;
  if not found then
    return;
  end if;
  if t.status = 'open' then
    if t.organizer = me then
      update public.tournaments set status = 'cancelled' where id = p_tid;
    else
      delete from public.tournament_players where tournament_id = p_tid and user_id = me;
    end if;
  elsif t.status = 'running' then
    update public.tournament_players set dropped = true where tournament_id = p_tid and user_id = me;
    perform public.tournament_advance(p_tid);
  end if;
end;
$$;

revoke all on function public.tournament_leave(bigint) from public, anon;
grant execute on function public.tournament_leave(bigint) to authenticated;

-- Annulation par l'organisateur.
create or replace function public.tournament_cancel(p_tid bigint)
returns void
language sql security definer set search_path = public as $$
  update public.tournaments set status = 'cancelled'
    where id = p_tid and organizer = auth.uid() and status in ('open', 'running');
$$;

revoke all on function public.tournament_cancel(bigint) from public, anon;
grant execute on function public.tournament_cancel(bigint) to authenticated;

-- Déclaration du gagnant par un des deux joueurs (une seule fois chacun).
create or replace function public.tournament_report(p_mid bigint, p_win text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  tid bigint;
  m public.tournament_matches;
begin
  if me is null or p_win not in ('p1', 'p2') then
    raise exception 'Déclaration invalide.';
  end if;
  select tournament_id into tid from public.tournament_matches where id = p_mid;
  -- Verrou du tournoi d'abord, comme partout (évite les interblocages).
  perform 1 from public.tournaments where id = tid for update;
  select * into m from public.tournament_matches where id = p_mid for update;
  if not found or (me is distinct from m.p1 and me is distinct from m.p2) then
    raise exception 'Match introuvable.';
  end if;
  if m.status <> 'playing' then
    return;
  end if;
  update public.tournament_matches set
    p1_report = case when me = m.p1 then coalesce(p1_report, p_win) else p1_report end,
    p2_report = case when me = m.p2 then coalesce(p2_report, p_win) else p2_report end,
    reported_at = coalesce(reported_at, now())
    where id = p_mid returning * into m;
  if m.p1_report is not null and m.p2_report is not null then
    update public.tournament_matches set
      status = case when m.p1_report = m.p2_report then 'done' else 'disputed' end,
      winner = case when m.p1_report = m.p2_report then m.p1_report end
      where id = p_mid;
    perform public.tournament_advance(tid);
  end if;
end;
$$;

revoke all on function public.tournament_report(bigint, text) from public, anon;
grant execute on function public.tournament_report(bigint, text) to authenticated;

-- Résultat imposé par l'organisateur (litige, joueur absent), sur un match de la ronde en cours.
create or replace function public.tournament_decide(p_mid bigint, p_win text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
begin
  select x.* into t from public.tournaments x
    join public.tournament_matches m on m.tournament_id = x.id
    where m.id = p_mid for update of x;
  if not found or t.organizer is distinct from auth.uid() or p_win not in ('p1', 'p2') then
    raise exception 'Réservé à l''organisateur.';
  end if;
  update public.tournament_matches set status = 'done', winner = p_win
    where id = p_mid and round = t.round and status <> 'done';
  perform public.tournament_advance(t.id);
end;
$$;

revoke all on function public.tournament_decide(bigint, text) from public, anon;
grant execute on function public.tournament_decide(bigint, text) to authenticated;

-- Tournois affichés : les publics encore ouverts, et ceux où le joueur est inscrit.
create or replace function public.tournament_list()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Connexion requise.';
  end if;
  return coalesce((
    select jsonb_agg(q.item order by q.mine desc, q.created_at desc) from (
      select t.created_at, p.user_id is not null as mine, jsonb_build_object(
        'id', t.id, 'name', t.name, 'format', t.format, 'status', t.status, 'public', t.is_public,
        'players', (select count(*) from public.tournament_players c where c.tournament_id = t.id),
        'max', t.max_players, 'organizer', public.pseudo_of(t.organizer),
        'joined', p.user_id is not null) as item
      from public.tournaments t
      left join public.tournament_players p on p.tournament_id = t.id and p.user_id = me
      where (p.user_id is not null and t.status <> 'cancelled' and t.created_at > now() - interval '7 days')
         or (t.is_public and t.status = 'open' and t.created_at > now() - interval '1 day')
      order by (p.user_id is not null) desc, t.created_at desc
      limit 50
    ) q), '[]'::jsonb);
end;
$$;

revoke all on function public.tournament_list() from public, anon;
grant execute on function public.tournament_list() to authenticated;

-- Tout un tournoi, tel que le joueur connecté a le droit de le voir. `p_ready` : identifiant de son
-- match s'il se déclare prêt (répété tant qu'il attend son adversaire).
create or replace function public.tournament_view(p_tid bigint, p_ready bigint default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  t public.tournaments;
  mine public.tournament_players;
  joined boolean;
  s record;
begin
  if me is null then
    raise exception 'Connexion requise.';
  end if;
  select * into t from public.tournaments where id = p_tid;
  if not found then
    raise exception 'Tournoi introuvable.';
  end if;
  select * into mine from public.tournament_players where tournament_id = p_tid and user_id = me;
  joined := found;
  if not joined and not t.is_public then
    raise exception 'Ce tournoi est privé.';
  end if;

  -- Une seule déclaration depuis plus de 10 minutes : elle est validée.
  for s in
    select id, coalesce(p1_report, p2_report) as win from public.tournament_matches
    where tournament_id = p_tid and status = 'playing' and reported_at < now() - interval '10 minutes'
      and (p1_report is null) <> (p2_report is null)
  loop
    perform 1 from public.tournaments where id = p_tid for update;
    update public.tournament_matches set status = 'done', winner = s.win where id = s.id and status = 'playing';
    perform public.tournament_advance(p_tid);
  end loop;

  if p_ready is not null then
    update public.tournament_matches set
      p1_ready = case when p1 = me then now() else p1_ready end,
      p2_ready = case when p2 = me then now() else p2_ready end
      where id = p_ready and tournament_id = p_tid and status = 'playing' and me in (p1, p2);
  end if;
  select * into t from public.tournaments where id = p_tid;

  return jsonb_build_object(
    'id', t.id, 'name', t.name, 'format', t.format, 'status', t.status, 'public', t.is_public,
    'max', t.max_players, 'round', t.round, 'rounds', t.rounds,
    'code', case when joined then t.code end,
    'me', me,
    'organizer', t.organizer = me,
    'joined', joined,
    'deck', mine.deck,
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.user_id, 'pseudo', public.pseudo_of(p.user_id), 'seed', p.seed, 'dropped', p.dropped,
        -- Les Leaders restent secrets jusqu'au lancement.
        'leader', case when t.status <> 'open' or p.user_id = me then p.deck ->> 'leader' end)
        order by p.joined_at)
      from public.tournament_players p where p.tournament_id = p_tid), '[]'::jsonb),
    'matches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'round', m.round, 'slot', m.slot, 'p1', m.p1, 'p2', m.p2,
        'status', m.status, 'winner', m.winner) order by m.round, m.slot)
      from public.tournament_matches m where m.tournament_id = p_tid), '[]'::jsonb),
    -- Mon match à jouer (le code de salle n'est donné qu'aux deux joueurs).
    'mine', (
      select jsonb_build_object(
        'id', m.id,
        'role', case when m.p1 = me then 'p1' else 'p2' end,
        'room', m.room,
        'opponent', public.pseudo_of(case when m.p1 = me then m.p2 else m.p1 end),
        'opponentReady', coalesce(
          -- Fenêtre courte (la page est relue toutes les 2,5 s) : un « prêt » annulé s'oublie vite.
          (case when m.p1 = me then m.p2_ready else m.p1_ready end) > now() - interval '8 seconds', false),
        'reported', (case when m.p1 = me then m.p1_report else m.p2_report end) is not null)
      from public.tournament_matches m
      where m.tournament_id = p_tid and t.status = 'running' and m.round = t.round
        and m.status = 'playing' and me in (m.p1, m.p2))
  );
end;
$$;

revoke all on function public.tournament_view(bigint, bigint) from public, anon;
grant execute on function public.tournament_view(bigint, bigint) to authenticated;

-- Suppression de son propre compte (bouton de la fenêtre « Confidentialité ») : les decks, replays,
-- statistiques, classement, matchs classés et amis liés au compte sont effacés en cascade.
create or replace function public.delete_my_account()
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Connexion requise.';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
