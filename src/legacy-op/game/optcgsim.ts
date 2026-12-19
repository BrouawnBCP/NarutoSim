// Conversion d'un journal de combat OPTCGSim (.log, lignes « RZ1 », version 1.38b ou plus) en replay.
// Le journal est suivi tel quel : nos règles ne rejouent rien, chaque étape est une retouche de la table
// (`ReplayPatch`). Une carte mal gérée par notre moteur ne peut donc pas déformer la partie.
//
// Lignes lues :
// - `RZ1|n°|joueur|carte|zone départ|place|zone arrivée|place|vu p1|vu p2|épuisée|bonus|?|exemplaire`
// - `RZ1|CHK|n°|joueur|` puis le nombre de cartes par zone (contrôle)
// - `RZ1|SEM|n°|joueur|clé|carte|carte 2|nombre|nombre` (clé et cartes en base64), suivie du texte anglais
// - `RZ1|COMBAT|n°|joueur|attaquant|cible`, `RZ1|DEFENDER|n°|joueur|bloqueur|…`, `RZ1|END|n°|gagnant|…`

import { currentPower } from '../rules/cardRules';
import { createInitialState } from './reducer';
import { applyPatch, summarize, type ReplayData, type ReplayPatch, type ReplaySummary } from './replay';
import { DON_CARD_ID, PLAYER_IDS, ZONE_IDS, type CardInstance, type GameState, type LogEntry, type PlayerId, type ZoneId } from './types';

/** Zones du simulateur, dans l'ordre de leur numéro (et des colonnes de `CHK`) ; null = DON!! données. */
const SIM_ZONES: readonly (ZoneId | null)[] = ['deck', 'hand', 'characters', 'life', 'donDeck', 'cost', 'trash', 'stage', 'leader', null];
const DON_DECK = 4;
/** Place d'une DON!! donnée : 100 × emplacement du Personnage porteur (99 = Leader) + rang. */
const LEADER_SLOT = 99;

interface Move {
  player: PlayerId;
  card: string;
  from: number;
  fromSlot: number;
  to: number;
  toSlot: number;
  seen: [boolean, boolean];
  rested: boolean;
  power: number;
  sim: string;
}

export interface ImportedReplay {
  data: ReplayData;
  summary: ReplaySummary;
  /** Date de la partie, si le nom du fichier la donne. */
  date?: string;
  /** Contrôles du journal (nombre de cartes par zone) qui ne concordent pas. */
  mismatches: number;
  checks: number;
}

const playerOf = (n: string): PlayerId | null => (n === '1' ? 'p1' : n === '2' ? 'p2' : null);
const other = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

function decode(value: string | undefined): string {
  if (!value) return '';
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(value), (c) => c.charCodeAt(0)));
  } catch {
    return '';
  }
}

/** « Nami [<mark>…OP11-041…</mark>] » → « Nami ». */
const cardLabel = (value: string | undefined): string => decode(value).replace(/\s*\[<mark>.*$/, '').replace(/<[^>]*>/g, '').trim();

/** Pseudo sans le numéro de compte ni les caractères invisibles. */
const cleanName = (name: string): string => name.replace(/[​-‏﻿]/g, '').replace(/#\d+$/, '').trim().slice(0, 24);

/** Texte anglais d'une ligne du journal, sans balises. */
const plain = (line: string): string => line.replace(/<[^>]*>/g, '').replace(/[​-‏﻿]/g, '').trim();

interface Message {
  key: string;
  a: string;
  b: string;
  n: number;
}

/** Message du journal de partie (en français, traduit à l'affichage comme celui de nos parties). */
function describe({ key, a, b, n }: Message): string | null {
  switch (key) {
    case 'Log.Mulligan': return 'fait un mulligan';
    case 'Log.DrawCard': return `pioche ${n} carte(s)`;
    case 'Log.DrawDon': return `ajoute ${n} DON!!`;
    case 'Log.Deploy': return `joue ${a}`;
    case 'Log.AttachDonMulti': return `donne ${n} DON!! à ${a}`;
    case 'Log.AttachRestedDon': return `${a} : donne ${n} DON!! épuisée(s) à ${b}`;
    case 'Log.Attack': return `attaque ${b} avec ${a}`;
    case 'Log.Blocker': return `bloque avec ${a}`;
    case 'Log.Counter': return `contre avec ${a} : +${n}`;
    case 'Log.UseCounter': return `joue le Contre de ${a}`;
    case 'Log.CombatBuff': return `${a} : ${b} ${signed(n)} pour ce combat`;
    case 'Log.ActionBuff': return `${a} : puissance de ${b} ${signed(n)}`;
    case 'Log.AttackFail': return 'L’attaque échoue';
    case 'Log.LeaderHit': return `${a} subit ${n} dégât(s)`;
    case 'Log.LeaderHitAction': return `${a} : inflige ${n} dégât(s)`;
    case 'Log.Destroyed': return `${a} est mis K.O.`;
    case 'Log.ActionDestroy': return `${a} : met K.O. ${b}`;
    case 'Log.ActionDrawCard': return `${a} : pioche ${n} carte(s)`;
    case 'Log.ActionDrawDon': return `${a} : ajoute ${n} DON!!`;
    case 'Log.DrawRestedDon': return `${a} : ajoute ${n} DON!! épuisée(s)`;
    case 'Log.ActionActivateDon': return `${a} : redresse ${n} DON!!`;
    case 'Log.RestDon': return `${a} : épuise ${n} DON!!`;
    case 'Log.DonMinus': return `${a} : renvoie ${n} DON!!`;
    case 'Log.ActionTrashCard': return `${a} : défausse ${b}`;
    case 'Log.TrashCard': return `défausse ${a}`;
    case 'Log.ActionDeploy': return `${a} : met ${b} en jeu`;
    case 'Log.PlayOtherFromTrash': return `${a} : met ${b} en jeu depuis la défausse`;
    case 'Log.DrawFromTopDeck': return `${a} : révèle et prend ${b}`;
    case 'Log.TopDeckToBottom': return 'place des cartes sous le deck';
    case 'Log.AddDeckToLife': return `${a} : ajoute une carte du deck à la Vie`;
    case 'Log.ActionDestroyLife': return `${a} : prend ${n} carte(s) Vie en main`;
    case 'Log.TrashTopLife': return `${a} : défausse la carte Vie du dessus`;
    case 'Log.TrashLife': return `défausse ${a} depuis la Vie`;
    case 'Log.FlipLifeUp': return `${a} : retourne ${n} carte(s) Vie face visible`;
    case 'Log.SetOtherRest': return `${a} : épuise ${b}`;
    case 'Log.SetBasePower': return `${a} : change la puissance de base de ${b}`;
    case 'Log.SilenceCard': return `${a} : annule les effets de ${b}`;
    case 'Log.UseTrigger': return `${a} : active son [Trigger]`;
    case 'Log.EndTurn': return 'termine son tour';
    case 'Log.Concede': return 'abandonne';
    default: return null;
  }
}

const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);

/** Date de la partie d'après le nom que le simulateur donne au fichier. */
function dateFromName(fileName: string): string | undefined {
  const stamp = /(\d{4}-\d\d-\d\d)T(\d\d)\.(\d\d)\.(\d\d)/.exec(fileName);
  return stamp ? `${stamp[1]}T${stamp[2]}:${stamp[3]}:${stamp[4]}` : undefined;
}

/**
 * Moment de la partie, pour classer les journaux : celui du nom du fichier, car la date du fichier
 * change quand on le copie (`cp` sur Mac), sinon la date du fichier.
 */
export function logTime(file: { name: string; lastModified: number }): number {
  const date = dateFromName(file.name);
  return date ? new Date(date).getTime() : file.lastModified;
}

/** Aperçu d'un journal pour la liste du dossier (sans le convertir) ; null si ce n'en est pas un. */
export function peekOptcgSimLog(text: string, fileName: string): Omit<ReplaySummary, 'turns'> & { date?: string } | null {
  const names: Record<PlayerId, string> = { p1: 'Joueur 1', p2: 'Joueur 2' };
  const leaders: Record<PlayerId, string> = { p1: '', p2: '' };
  let winner: PlayerId | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('RZ1|PLY|')) {
      const r = line.split('|');
      const p = playerOf(r[2]);
      if (!p) continue;
      if (r[3]) names[p] = cleanName(r[3]) || names[p];
      if (r[4]) leaders[p] = r[4];
    } else if (line.startsWith('RZ1|END|')) winner = playerOf(line.split('|')[3]);
  }
  if (!leaders.p1 && !leaders.p2) return null;
  return { p1_name: names.p1, p2_name: names.p2, p1_leader: leaders.p1, p2_leader: leaders.p2, winner, date: dateFromName(fileName) };
}

export function convertOptcgSimLog(text: string, fileName = ''): ImportedReplay {
  const lines = text.split(/\r?\n/);
  const rows = lines.map((l) => (l.startsWith('RZ1|') ? l.split('|') : null));

  // Premier passage : pseudos, exemplaires de cartes et contenu de départ des zones.
  const names: Record<PlayerId, string> = { p1: 'Joueur 1', p2: 'Joueur 2' };
  const copies = new Map<string, { player: PlayerId; card: string; zone: number }>();
  const donCount: Partial<Record<PlayerId, number>> = {};
  for (const r of rows) {
    if (!r) continue;
    if (r[1] === 'PLY') {
      const p = playerOf(r[2]);
      if (p && r[3]) names[p] = cleanName(r[3]) || names[p];
    } else if (r[1] === 'CHK') {
      const p = playerOf(r[3]);
      if (p) donCount[p] ??= Number(r[4 + DON_DECK]);
    } else {
      const m = readMove(r);
      if (!m || m.card === 'Don') continue;
      const known = copies.get(m.sim);
      if (!known) copies.set(m.sim, { player: m.player, card: m.card, zone: m.from });
      else if (!known.card) known.card = m.card;
    }
  }
  if (![...copies.values()].some((c) => c.zone === 0)) {
    throw new Error('Journal non reconnu : il faut un journal de combat d’OPTCGSim (version 1.38b ou plus récente).');
  }

  // Table de départ.
  const state: GameState = createInitialState(names);
  state.turn = { number: 0, activePlayer: 'p1', phase: 'setup' };
  const uids = new Map<string, string>();
  const add = (uid: string, owner: PlayerId, cardId: string, zone: ZoneId) => {
    const faceUp = zone === 'leader' || zone === 'donDeck';
    state.cards[uid] = { uid, cardId, owner, faceUp, rested: false, attachedDon: [], powerModifier: 0 };
    state.players[owner].zones[zone].push(uid);
  };
  for (const [sim, c] of copies) {
    const zone = SIM_ZONES[c.zone];
    if (!zone || !c.card) continue;
    const uid = `${c.player}-${sim}`;
    uids.set(sim, uid);
    add(uid, c.player, c.card, zone);
  }
  /** DON!! pas encore apparues dans le journal (elles dorment dans le deck DON!!). */
  const spareDon: Record<PlayerId, string[]> = { p1: [], p2: [] };
  for (const p of PLAYER_IDS) {
    for (let i = 0; i < (donCount[p] ?? 10); i++) {
      const uid = `${p}-don${i}`;
      add(uid, p, DON_CARD_ID, 'donDeck');
      spareDon[p].push(uid);
    }
  }

  const start = structuredClone(state);
  const frames: ReplayData['frames'] = [];
  let mirror = structuredClone(start);
  let logged: LogEntry[] = [];
  let mismatches = 0;
  let checks = 0;

  /** Enregistre ce qui a changé depuis l'étape précédente. */
  const flush = () => {
    const patch = diff(mirror, state, logged);
    logged = [];
    if (!patch) return;
    frames.push({ p: patch });
    mirror = applyPatch(mirror, patch);
    state.seq = mirror.seq;
  };

  const detach = (uid: string) => {
    for (const card of Object.values(state.cards)) {
      const i = card.attachedDon.indexOf(uid);
      if (i >= 0) card.attachedDon.splice(i, 1);
    }
    for (const p of PLAYER_IDS) {
      for (const zone of ZONE_IDS) {
        const i = state.players[p].zones[zone].indexOf(uid);
        if (i >= 0) state.players[p].zones[zone].splice(i, 1);
      }
    }
  };

  const apply = (m: Move) => {
    let uid = uids.get(m.sim);
    if (!uid && m.card === 'Don') {
      uid = spareDon[m.player].shift();
      if (uid) uids.set(m.sim, uid);
    }
    const card = uid ? state.cards[uid] : undefined;
    if (!uid || !card) return;
    detach(uid);
    const zone = SIM_ZONES[m.to];
    card.rested = m.rested;
    card.powerModifier = zone === 'characters' || zone === 'leader' ? m.power : 0;
    // La carte vue par les deux joueurs est face visible (Vie retournée, carte révélée).
    card.faceUp = zone === null || (zone !== 'deck' && zone !== 'hand' && (zone !== 'life' || (m.seen[0] && m.seen[1])));
    if (zone === null) {
      const holder = Math.floor(m.toSlot / 100);
      const z = state.players[m.player].zones;
      const host = holder === LEADER_SLOT ? z.leader[0] : z.characters[holder];
      if (host) state.cards[host].attachedDon.push(uid);
      else z.cost.push(uid);
      return;
    }
    // Dans le simulateur, une zone est une liste qui se resserre quand une carte la quitte : la place
    // d'arrivée est un rang. Le dessus du deck et de la Vie est chez lui le dernier, chez nous le premier.
    const list = state.players[m.player].zones[zone];
    const index = zone === 'deck' || zone === 'life' ? list.length - m.toSlot : m.toSlot;
    list.splice(Math.max(0, Math.min(index, list.length)), 0, uid);
  };
  const check = (r: string[]) => {
    const p = playerOf(r[3]);
    if (!p) return;
    const zones = state.players[p].zones;
    const attached = Object.values(state.cards).reduce((n, c) => n + (c.owner === p ? c.attachedDon.length : 0), 0);
    checks++;
    if (SIM_ZONES.some((zone, i) => Number(r[4 + i]) !== (zone ? zones[zone].length : attached))) mismatches++;
  };

  const say = (player: PlayerId | null, msg: string) => logged.push({ seq: state.seq, player, text: msg });
  let battleOver = false;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r) continue;
    const kind = r[1];
    if (kind === 'CHK') check(r);
    else if (kind === 'COMBAT') {
      const attacker = uids.get(r[4]);
      const target = uids.get(r[5]);
      if (attacker && target) {
        flush();
        battleOver = false;
        state.battle = { attacker, target, originalTarget: target, step: 'counter', attackBonus: 0, defenseBonus: 0 };
      }
    } else if (kind === 'DEFENDER') {
      const blocker = uids.get(r[4]);
      if (state.battle && blocker) state.battle = { ...state.battle, target: blocker, blocker };
    } else if (kind === 'END') {
      const winner = playerOf(r[3]);
      if (winner) {
        state.gameOver = { winner, reason: /concede/.test(r[4] ?? '') ? 'abandon' : 'partie terminée' };
        state.battle = undefined;
        say(null, `🏆 ${state.players[winner].name} gagne la partie (${state.gameOver.reason})`);
      }
    } else if (kind === 'SEM') {
      const message: Message = { key: decode(r[4]), a: cardLabel(r[5]), b: cardLabel(r[6]), n: Number(r[7]) };
      const player = playerOf(r[3]);
      flush();
      if (battleOver) {
        state.battle = undefined;
        battleOver = false;
      }
      if (message.key === 'Msg.ChoseFirst' && player) {
        const second = /second/i.test(plain(lines[i + 1] ?? ''));
        const first = second ? other(player) : player;
        state.turn = { number: 1, activePlayer: first, phase: 'main', firstPlayer: first };
        say(player, second ? `laisse ${state.players[first].name} commencer` : 'choisit de commencer');
      } else if (message.key === 'Log.CombatResult') {
        const b = state.battle;
        const atk = Number(r[7]);
        const def = Number(r[8]);
        if (b) {
          // Les puissances affichées sont celles du journal, quoi que calculent nos effets.
          const bonus = (uid: string, total: number) => total - (currentPower(state, state.cards[uid] as CardInstance) ?? total);
          state.battle = { ...b, attackBonus: bonus(b.attacker, atk), defenseBonus: bonus(b.target, def) };
          state.lastBattle = { seq: state.seq + 1, attacker: b.attacker, target: b.target, atk, def, attackerWins: atk >= def };
          say(null, `combat : ${atk} contre ${def}`);
          battleOver = true;
        }
      } else {
        if (message.key === 'Log.Counter' && state.battle) {
          state.battle = { ...state.battle, defenseBonus: state.battle.defenseBonus + message.n };
        }
        if (message.key === 'Log.EndTurn') {
          state.battle = undefined;
          state.turn = { ...state.turn, number: state.turn.number + 1, activePlayer: other(state.turn.activePlayer) };
        }
        const msg = describe(message);
        if (msg) say(player, msg);
      }
    } else {
      const m = readMove(r);
      if (m) apply(m);
    }
  }
  flush();

  return {
    data: { v: 1, start, frames },
    summary: summarize(state),
    date: dateFromName(fileName),
    mismatches,
    checks,
  };
}

function readMove(r: string[]): Move | null {
  const player = playerOf(r[2]);
  if (r.length < 14 || !/^\d+$/.test(r[1]) || !player) return null;
  return {
    player,
    card: r[3],
    from: Number(r[4]),
    fromSlot: Number(r[5]),
    to: Number(r[6]),
    toSlot: Number(r[7]),
    seen: [r[8] === '1', r[9] === '1'],
    rested: r[10] === '1',
    power: Number(r[11]) || 0,
    sim: r[13],
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Retouche qui fait passer de `before` à `after`, ou null si rien de visible n'a changé. */
function diff(before: GameState, after: GameState, log: LogEntry[]): ReplayPatch | null {
  const patch: ReplayPatch = {};
  for (const [uid, card] of Object.entries(after.cards)) {
    if (!same(before.cards[uid], card)) (patch.cards ??= {})[uid] = structuredClone(card);
  }
  for (const p of PLAYER_IDS) {
    for (const zone of ZONE_IDS) {
      const list = after.players[p].zones[zone];
      // L'ordre d'un deck face cachée ne se voit pas : inutile d'enregistrer ses mélanges.
      const visible = zone === 'deck' ? (l: string[]) => [...l].sort() : (l: string[]) => l;
      if (!same(visible(before.players[p].zones[zone]), visible(list))) {
        patch.zones ??= {};
        (patch.zones[p] ??= {})[zone] = [...list];
      }
    }
  }
  if (!same(before.turn, after.turn)) patch.turn = { ...after.turn };
  if (!same(before.battle, after.battle)) patch.battle = after.battle ? structuredClone(after.battle) : null;
  if (!same(before.lastBattle, after.lastBattle)) patch.lastBattle = after.lastBattle;
  if (!same(before.gameOver, after.gameOver)) patch.gameOver = after.gameOver;
  if (log.length) patch.log = log;
  return Object.keys(patch).length ? patch : null;
}
