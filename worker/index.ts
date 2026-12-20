// Worker du site (chantier D) : sert les fichiers du site et l'API des comptes sous /api/*.
//
// Base Cloudflare D1 « narutosimu » (schéma : migrations/0001_comptes.sql), liée sous le nom DB.
// Comptes : pseudo + mot de passe (PBKDF2-SHA256), session dans un cookie HttpOnly dont seule
// l'empreinte est en base. Parties : l'hôte PeerJS est p1, l'invité p2 ; chacun annonce le gagnant,
// le résultat ne compte que si les deux annonces concordent (ou si un seul a répondu au bout de
// DELAI_FORFAIT_MS : l'autre a quitté). Classement Elo pour les parties classées.

interface D1Result<T> {
  results: T[];
  meta: { changes: number; last_row_id: number };
}
interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result<unknown>>;
}
interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result<unknown>[]>;
}
interface Env {
  DB: D1Database;
  ASSETS: { fetch(req: Request): Promise<Response> };
}

const COOKIE = 'ns_session';
const SESSION_MS = 30 * 24 * 3600 * 1000;
const ITERATIONS = 100_000; // Maximum accepté par PBKDF2 sur Workers.
/** Un seul rapport de résultat : il devient définitif après ce délai (l'adversaire est parti). */
const DELAI_FORFAIT_MS = 5 * 60 * 1000;
/** Partie jamais conclue : abandonnée après ce délai. */
const DELAI_ABANDON_MS = 6 * 3600 * 1000;
/** File d'attente : entrée retirée si le joueur ne l'interroge plus. */
const SILENCE_FILE_MS = 20_000;
/** Freinage des connexions : au-delà de ce nombre d'échecs en 15 min (par pseudo ou par adresse). */
const MAX_ECHECS = 10;
const FENETRE_ECHECS_MS = 15 * 60 * 1000;
const COTE_INITIALE = 1000;
const K_ELO = 32;

type Seat = 'p1' | 'p2';
type ModePartie = 'classique' | 'classee';

interface Joueur {
  id: number;
  pseudo: string;
  cote: number;
  classees: number;
  victoires: number;
  defaites: number;
  cree_le: number;
}
interface Partie {
  id: number;
  mode: ModePartie;
  salle: string;
  hote: number;
  invite: number | null;
  deck_hote: string | null;
  deck_invite: string | null;
  statut: string;
  rapport_hote: Seat | null;
  rapport_invite: Seat | null;
  premier_rapport_le: number | null;
  gagnant: Seat | null;
  delta_hote: number | null;
  delta_invite: number | null;
  cree_le: number;
  fini_le: number | null;
}

class Refus extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- outils

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });

const b64 = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (bytes: Uint8Array) => b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const aleatoire = (n: number) => crypto.getRandomValues(new Uint8Array(n));

async function sha256(texte: string): Promise<string> {
  return b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texte)));
}

async function pbkdf2(motDePasse: string, sel: Uint8Array, iterations: number): Promise<Uint8Array> {
  const cle = await crypto.subtle.importKey('raw', new TextEncoder().encode(motDePasse), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sel, iterations }, cle, 256));
}

async function hacher(motDePasse: string): Promise<string> {
  const sel = aleatoire(16);
  return `pbkdf2$${ITERATIONS}$${b64(sel)}$${b64(await pbkdf2(motDePasse, sel, ITERATIONS))}`;
}

async function verifier(motDePasse: string, stocke: string): Promise<boolean> {
  const [algo, iter, sel, empreinte] = stocke.split('$');
  if (algo !== 'pbkdf2') return false;
  const calcule = await pbkdf2(motDePasse, unb64(sel), Number(iter));
  const attendu = unb64(empreinte);
  if (calcule.length !== attendu.length) return false;
  let diff = 0;
  for (let i = 0; i < calcule.length; i++) diff |= calcule[i] ^ attendu[i];
  return diff === 0;
}

function lireCookie(req: Request, nom: string): string | null {
  for (const morceau of (req.headers.get('Cookie') ?? '').split(';')) {
    const [k, ...v] = morceau.trim().split('=');
    if (k === nom) return v.join('=');
  }
  return null;
}

const cookieSession = (jeton: string, maxAge: number) => `${COOKIE}=${jeton}; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

async function corps(req: Request): Promise<Record<string, unknown>> {
  try {
    const c = await req.json();
    return c && typeof c === 'object' ? (c as Record<string, unknown>) : {};
  } catch {
    throw new Refus(400, 'Requête illisible.');
  }
}

const texte = (v: unknown, max = 200): string => (typeof v === 'string' ? v.slice(0, max) : '');
const deckValide = (v: unknown): string | null => (typeof v === 'string' && /^[a-z0-9-]{1,40}$/.test(v) ? v : null);
const salleValide = (v: unknown): string => {
  const s = texte(v, 12).toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(s)) throw new Refus(400, 'Code de salle invalide.');
  return s;
};
const codeSalle = () => {
  const lettres = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(aleatoire(8), (b) => lettres[b % lettres.length]).join('');
};

const publicJoueur = (j: Joueur) => ({
  id: j.id,
  pseudo: j.pseudo,
  cote: j.cote,
  classees: j.classees,
  victoires: j.victoires,
  defaites: j.defaites,
  creeLe: j.cree_le,
});

const COLONNES_JOUEUR = 'id, pseudo, cote, classees, victoires, defaites, cree_le';

// ---------------------------------------------------------------- sessions

async function joueurConnecte(env: Env, req: Request): Promise<Joueur | null> {
  const jeton = lireCookie(req, COOKIE);
  if (!jeton) return null;
  return env.DB.prepare(
    `SELECT j.${COLONNES_JOUEUR.split(', ').join(', j.')} FROM sessions s JOIN joueurs j ON j.id = s.joueur WHERE s.jeton = ? AND s.expire_le > ?`,
  )
    .bind(await sha256(jeton), Date.now())
    .first<Joueur>();
}

async function exigerJoueur(env: Env, req: Request): Promise<Joueur> {
  const j = await joueurConnecte(env, req);
  if (!j) throw new Refus(401, 'Connecte-toi d’abord.');
  return j;
}

async function ouvrirSession(env: Env, joueur: Joueur): Promise<Response> {
  const jeton = b64url(aleatoire(32));
  await env.DB.prepare('INSERT INTO sessions (jeton, joueur, expire_le) VALUES (?, ?, ?)')
    .bind(await sha256(jeton), joueur.id, Date.now() + SESSION_MS)
    .run();
  return json({ joueur: publicJoueur(joueur) }, 200, { 'Set-Cookie': cookieSession(jeton, SESSION_MS / 1000) });
}

function adresse(req: Request): string {
  return req.headers.get('CF-Connecting-IP') ?? 'local';
}

async function verifierFreinage(env: Env, cles: string[]) {
  const depuis = Date.now() - FENETRE_ECHECS_MS;
  for (const cle of cles) {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM echecs WHERE cle = ? AND le > ?').bind(cle, depuis).first<{ n: number }>();
    if ((n?.n ?? 0) >= MAX_ECHECS) throw new Refus(429, 'Trop d’essais : réessaie dans un quart d’heure.');
  }
}

// ---------------------------------------------------------------- comptes

const PSEUDO = /^[\p{L}\p{N}_-]{3,20}$/u;

async function inscription(env: Env, req: Request): Promise<Response> {
  const c = await corps(req);
  const pseudo = texte(c.pseudo, 40).trim();
  const motDePasse = texte(c.motDePasse, 200);
  if (!PSEUDO.test(pseudo)) throw new Refus(400, 'Pseudo : 3 à 20 lettres, chiffres, « _ » ou « - ».');
  if (motDePasse.length < 8) throw new Refus(400, 'Mot de passe : 8 caractères au moins.');
  await verifierFreinage(env, [`ip:${adresse(req)}`]);
  const cle = pseudo.toLowerCase();
  if (await env.DB.prepare('SELECT 1 FROM joueurs WHERE pseudo_cle = ?').bind(cle).first()) throw new Refus(409, 'Ce pseudo est déjà pris.');
  const maintenant = Date.now();
  const res = await env.DB.prepare('INSERT INTO joueurs (pseudo, pseudo_cle, mot_de_passe, cote, cree_le) VALUES (?, ?, ?, ?, ?)')
    .bind(pseudo, cle, await hacher(motDePasse), COTE_INITIALE, maintenant)
    .run();
  // Une inscription compte comme un essai : freine la création de comptes en rafale depuis une adresse.
  await env.DB.prepare('INSERT INTO echecs (cle, le) VALUES (?, ?)').bind(`ip:${adresse(req)}`, maintenant).run();
  return ouvrirSession(env, { id: res.meta.last_row_id, pseudo, cote: COTE_INITIALE, classees: 0, victoires: 0, defaites: 0, cree_le: maintenant });
}

async function connexion(env: Env, req: Request): Promise<Response> {
  const c = await corps(req);
  const pseudo = texte(c.pseudo, 40).trim();
  const motDePasse = texte(c.motDePasse, 200);
  const cles = [`pseudo:${pseudo.toLowerCase()}`, `ip:${adresse(req)}`];
  await verifierFreinage(env, cles);
  const ligne = await env.DB.prepare(`SELECT ${COLONNES_JOUEUR}, mot_de_passe FROM joueurs WHERE pseudo_cle = ?`)
    .bind(pseudo.toLowerCase())
    .first<Joueur & { mot_de_passe: string }>();
  if (!ligne || !(await verifier(motDePasse, ligne.mot_de_passe))) {
    const le = Date.now();
    await env.DB.batch(cles.map((cle) => env.DB.prepare('INSERT INTO echecs (cle, le) VALUES (?, ?)').bind(cle, le)));
    throw new Refus(401, 'Pseudo ou mot de passe incorrect.');
  }
  return ouvrirSession(env, ligne);
}

async function deconnexion(env: Env, req: Request): Promise<Response> {
  const jeton = lireCookie(req, COOKIE);
  if (jeton) await env.DB.prepare('DELETE FROM sessions WHERE jeton = ?').bind(await sha256(jeton)).run();
  return json({ ok: true }, 200, { 'Set-Cookie': cookieSession('', 0) });
}

// ---------------------------------------------------------------- parties

const siege = (p: Partie, joueur: number): Seat | null => (p.hote === joueur ? 'p1' : p.invite === joueur ? 'p2' : null);

async function lirePartie(env: Env, id: number): Promise<Partie | null> {
  return env.DB.prepare('SELECT * FROM parties WHERE id = ?').bind(id).first<Partie>();
}

/** Ce que voit un joueur de sa partie : adversaire, résultat, variation de cote. */
async function vuePartie(env: Env, p: Partie, joueur: number) {
  const moi = siege(p, joueur);
  const autre = moi === 'p1' ? p.invite : p.hote;
  const adv = autre ? await env.DB.prepare(`SELECT ${COLONNES_JOUEUR} FROM joueurs WHERE id = ?`).bind(autre).first<Joueur>() : null;
  return {
    id: p.id,
    mode: p.mode,
    salle: p.salle,
    statut: p.statut,
    moi,
    adversaire: adv ? { pseudo: adv.pseudo, cote: adv.cote } : null,
    gagnant: p.gagnant,
    delta: moi === 'p1' ? p.delta_hote : moi === 'p2' ? p.delta_invite : null,
    monRapport: moi === 'p1' ? p.rapport_hote : moi === 'p2' ? p.rapport_invite : null,
  };
}

/** Elo : variation de cote du joueur A (score 1 = victoire). */
export function deltaElo(coteA: number, coteB: number, score: 0 | 1): number {
  const attendu = 1 / (1 + 10 ** ((coteB - coteA) / 400));
  return Math.round(K_ELO * (score - attendu));
}

/** Conclut la partie si les rapports le permettent (concordants, contraires, ou un seul après le délai). */
async function conclure(env: Env, p: Partie, maintenant = Date.now()): Promise<void> {
  if (p.statut !== 'en_cours' || p.invite === null) return;
  let gagnant: Seat | null = null;
  if (p.rapport_hote && p.rapport_invite) {
    if (p.rapport_hote !== p.rapport_invite) {
      await env.DB.prepare("UPDATE parties SET statut = 'contestee', fini_le = ? WHERE id = ? AND statut = 'en_cours'").bind(maintenant, p.id).run();
      return;
    }
    gagnant = p.rapport_hote;
  } else if ((p.rapport_hote || p.rapport_invite) && p.premier_rapport_le !== null && maintenant - p.premier_rapport_le >= DELAI_FORFAIT_MS) {
    gagnant = p.rapport_hote ?? p.rapport_invite;
  }
  if (!gagnant) return;

  if (p.mode !== 'classee') {
    await env.DB.prepare("UPDATE parties SET statut = 'terminee', gagnant = ?, fini_le = ? WHERE id = ? AND statut = 'en_cours'").bind(gagnant, maintenant, p.id).run();
    return;
  }
  const lire = (id: number) => env.DB.prepare(`SELECT ${COLONNES_JOUEUR} FROM joueurs WHERE id = ?`).bind(id).first<Joueur>();
  const [hote, invite] = await Promise.all([lire(p.hote), lire(p.invite)]);
  if (!hote || !invite) return;
  const dH = deltaElo(hote.cote, invite.cote, gagnant === 'p1' ? 1 : 0);
  const dI = deltaElo(invite.cote, hote.cote, gagnant === 'p2' ? 1 : 0);
  // La ligne de la partie est verrouillée par son statut : un seul appel applique les cotes.
  const res = await env.DB.prepare(
    "UPDATE parties SET statut = 'terminee', gagnant = ?, delta_hote = ?, delta_invite = ?, fini_le = ? WHERE id = ? AND statut = 'en_cours'",
  )
    .bind(gagnant, dH, dI, maintenant, p.id)
    .run();
  if (res.meta.changes !== 1) return;
  const maj = (id: number, delta: number, gagne: boolean) =>
    env.DB.prepare('UPDATE joueurs SET cote = MAX(100, cote + ?), classees = classees + 1, victoires = victoires + ?, defaites = defaites + ? WHERE id = ?').bind(
      delta,
      gagne ? 1 : 0,
      gagne ? 0 : 1,
      id,
    );
  await env.DB.batch([maj(p.hote, dH, gagnant === 'p1'), maj(p.invite, dI, gagnant === 'p2')]);
}

/** Ménage paresseux : rapports isolés devenus définitifs, parties abandonnées, vieilles sessions. */
async function entretien(env: Env) {
  const maintenant = Date.now();
  const enRetard = await env.DB.prepare("SELECT * FROM parties WHERE statut = 'en_cours' AND premier_rapport_le IS NOT NULL AND premier_rapport_le < ? LIMIT 20")
    .bind(maintenant - DELAI_FORFAIT_MS)
    .all<Partie>();
  for (const p of enRetard.results) await conclure(env, p, maintenant);
  await env.DB.prepare(
    "UPDATE parties SET statut = 'abandonnee', fini_le = ? WHERE statut IN ('attente', 'en_cours') AND premier_rapport_le IS NULL AND cree_le < ?",
  )
    .bind(maintenant, maintenant - DELAI_ABANDON_MS)
    .run();
  if (Math.random() < 0.05) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expire_le < ?').bind(maintenant),
      env.DB.prepare('DELETE FROM echecs WHERE le < ?').bind(maintenant - FENETRE_ECHECS_MS),
    ]);
  }
}

/** Partie classique sur invitation : l'hôte connecté l'annonce en créant sa salle. */
async function creerPartie(env: Env, req: Request): Promise<Response> {
  const moi = await exigerJoueur(env, req);
  const c = await corps(req);
  const salle = salleValide(c.salle);
  const res = await env.DB.prepare("INSERT INTO parties (mode, salle, hote, deck_hote, statut, cree_le) VALUES ('classique', ?, ?, ?, 'attente', ?)")
    .bind(salle, moi.id, deckValide(c.deck), Date.now())
    .run();
  const p = await lirePartie(env, res.meta.last_row_id);
  return json({ partie: p && (await vuePartie(env, p, moi.id)) });
}

/** L'invité connecté rejoint la partie classique annoncée par l'hôte pour ce code de salle. */
async function rejoindrePartie(env: Env, req: Request): Promise<Response> {
  const moi = await exigerJoueur(env, req);
  const c = await corps(req);
  const salle = salleValide(c.salle);
  const p = await env.DB.prepare("SELECT * FROM parties WHERE salle = ? AND statut = 'attente' AND cree_le > ? ORDER BY id DESC LIMIT 1")
    .bind(salle, Date.now() - DELAI_ABANDON_MS)
    .first<Partie>();
  if (!p) throw new Refus(404, 'Partie non enregistrée (hôte sans compte ?).');
  if (p.hote === moi.id) throw new Refus(409, 'Tu ne peux pas t’affronter toi-même.');
  const res = await env.DB.prepare("UPDATE parties SET invite = ?, deck_invite = ?, statut = 'en_cours' WHERE id = ? AND statut = 'attente'")
    .bind(moi.id, deckValide(c.deck), p.id)
    .run();
  if (res.meta.changes !== 1) throw new Refus(409, 'Partie déjà commencée.');
  const maj = await lirePartie(env, p.id);
  return json({ partie: maj && (await vuePartie(env, maj, moi.id)) });
}

async function voirPartie(env: Env, req: Request, id: number): Promise<Response> {
  const moi = await exigerJoueur(env, req);
  let p = await lirePartie(env, id);
  if (!p || !siege(p, moi.id)) throw new Refus(404, 'Partie introuvable.');
  await conclure(env, p);
  p = (await lirePartie(env, id))!;
  return json({ partie: await vuePartie(env, p, moi.id) });
}

/** Chaque joueur annonce le gagnant une seule fois ; la partie est conclue dès que possible. */
async function rapporter(env: Env, req: Request, id: number): Promise<Response> {
  const moi = await exigerJoueur(env, req);
  const c = await corps(req);
  const gagnant = c.gagnant === 'p1' || c.gagnant === 'p2' ? c.gagnant : null;
  if (!gagnant) throw new Refus(400, 'Gagnant invalide.');
  const p = await lirePartie(env, id);
  const s = p && siege(p, moi.id);
  if (!p || !s) throw new Refus(404, 'Partie introuvable.');
  if (p.statut === 'en_cours') {
    const colonne = s === 'p1' ? 'rapport_hote' : 'rapport_invite';
    const maintenant = Date.now();
    await env.DB.prepare(`UPDATE parties SET ${colonne} = ?, premier_rapport_le = COALESCE(premier_rapport_le, ?) WHERE id = ? AND ${colonne} IS NULL`)
      .bind(gagnant, maintenant, id)
      .run();
    await conclure(env, (await lirePartie(env, id))!, maintenant);
  }
  return json({ partie: await vuePartie(env, (await lirePartie(env, id))!, moi.id) });
}

// ---------------------------------------------------------------- file d'attente

/** Écart de cote accepté : s'élargit avec l'attente (classée) ; tout le monde en partie rapide. */
function fenetre(mode: ModePartie, attenteMs: number): number {
  if (mode === 'classique') return Infinity;
  return attenteMs > 60_000 ? Infinity : 100 + 50 * Math.floor(attenteMs / 5000);
}

/** Entrer dans la file ou l'interroger (toutes les 2 s) : renvoie l'attente ou la partie trouvée. */
async function file(env: Env, req: Request): Promise<Response> {
  const moi = await exigerJoueur(env, req);
  const c = await corps(req);
  const mode: ModePartie = c.mode === 'classique' ? 'classique' : 'classee';
  const deck = deckValide(c.deck);
  const maintenant = Date.now();
  await env.DB.prepare('DELETE FROM file WHERE vu_le < ? AND partie IS NULL').bind(maintenant - SILENCE_FILE_MS).run();

  const trouvee = async (partieId: number) => {
    await env.DB.prepare('DELETE FROM file WHERE joueur = ?').bind(moi.id).run();
    const p = await lirePartie(env, partieId);
    return json({ etat: 'trouve', partie: p && (await vuePartie(env, p, moi.id)) });
  };

  let entree = await env.DB.prepare('SELECT * FROM file WHERE joueur = ?').bind(moi.id).first<{ mode: string; entre_le: number; partie: number | null }>();
  if (entree?.partie) return trouvee(entree.partie);
  if (entree && entree.mode !== mode) {
    await env.DB.prepare('DELETE FROM file WHERE joueur = ?').bind(moi.id).run();
    entree = null;
  }
  if (!entree) {
    await env.DB.prepare('INSERT INTO file (joueur, mode, cote, deck, entre_le, vu_le) VALUES (?, ?, ?, ?, ?, ?)').bind(moi.id, mode, moi.cote, deck, maintenant, maintenant).run();
    entree = { mode, entre_le: maintenant, partie: null };
  } else {
    await env.DB.prepare('UPDATE file SET vu_le = ?, deck = ? WHERE joueur = ?').bind(maintenant, deck, moi.id).run();
  }

  const autres = await env.DB.prepare('SELECT joueur, cote, deck, entre_le FROM file WHERE mode = ? AND joueur != ? AND partie IS NULL ORDER BY entre_le LIMIT 30')
    .bind(mode, moi.id)
    .all<{ joueur: number; cote: number; deck: string | null; entre_le: number }>();
  const adv = autres.results.find((o) => Math.abs(o.cote - moi.cote) <= fenetre(mode, maintenant - Math.min(o.entre_le, entree!.entre_le)));
  if (adv) {
    // Celui qui attendait le plus longtemps héberge la salle (p1).
    const res = await env.DB.prepare("INSERT INTO parties (mode, salle, hote, invite, deck_hote, deck_invite, statut, cree_le) VALUES (?, ?, ?, ?, ?, ?, 'en_cours', ?)")
      .bind(mode, codeSalle(), adv.joueur, moi.id, adv.deck, deck, maintenant)
      .run();
    const id = res.meta.last_row_id;
    // Les deux entrées sont réservées ensemble, ou pas du tout (un autre joueur a pu les prendre).
    const prise = await env.DB.prepare(
      'UPDATE file SET partie = ? WHERE joueur IN (?, ?) AND partie IS NULL AND (SELECT COUNT(*) FROM file WHERE joueur IN (?, ?) AND partie IS NULL) = 2',
    )
      .bind(id, moi.id, adv.joueur, moi.id, adv.joueur)
      .run();
    if (prise.meta.changes === 2) return trouvee(id);
    await env.DB.prepare('DELETE FROM parties WHERE id = ?').bind(id).run();
    const encore = await env.DB.prepare('SELECT partie FROM file WHERE joueur = ?').bind(moi.id).first<{ partie: number | null }>();
    if (encore?.partie) return trouvee(encore.partie);
  }
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM file WHERE mode = ?').bind(mode).first<{ n: number }>();
  return json({ etat: 'attente', depuis: entree.entre_le, enFile: n?.n ?? 1 });
}

async function quitterFile(env: Env, req: Request): Promise<Response> {
  const moi = await exigerJoueur(env, req);
  await env.DB.prepare('DELETE FROM file WHERE joueur = ? AND partie IS NULL').bind(moi.id).run();
  return json({ ok: true });
}

// ---------------------------------------------------------------- profil et classement

async function profil(env: Env, req: Request, pseudo: string): Promise<Response> {
  await entretien(env);
  const j = await env.DB.prepare(`SELECT ${COLONNES_JOUEUR} FROM joueurs WHERE pseudo_cle = ?`).bind(pseudo.toLowerCase()).first<Joueur>();
  if (!j) throw new Refus(404, 'Joueur introuvable.');
  const rang = j.classees
    ? await env.DB.prepare('SELECT COUNT(*) + 1 AS n FROM joueurs WHERE classees > 0 AND cote > ?').bind(j.cote).first<{ n: number }>()
    : null;
  const parties = await env.DB.prepare(
    `SELECT p.id, p.mode, p.statut, p.gagnant, p.hote, p.deck_hote, p.deck_invite, p.delta_hote, p.delta_invite, p.cree_le,
            h.pseudo AS pseudo_hote, i.pseudo AS pseudo_invite
       FROM parties p JOIN joueurs h ON h.id = p.hote JOIN joueurs i ON i.id = p.invite
      WHERE (p.hote = ?1 OR p.invite = ?1) AND p.invite IS NOT NULL
      ORDER BY p.cree_le DESC LIMIT 30`,
  )
    .bind(j.id)
    .all<{
      id: number;
      mode: ModePartie;
      statut: string;
      gagnant: Seat | null;
      hote: number;
      deck_hote: string | null;
      deck_invite: string | null;
      delta_hote: number | null;
      delta_invite: number | null;
      cree_le: number;
      pseudo_hote: string;
      pseudo_invite: string;
    }>();
  void req;
  return json({
    joueur: publicJoueur(j),
    rang: rang?.n ?? null,
    parties: parties.results.map((p) => {
      const estHote = p.hote === j.id;
      const moi: Seat = estHote ? 'p1' : 'p2';
      return {
        id: p.id,
        mode: p.mode,
        statut: p.statut,
        le: p.cree_le,
        adversaire: estHote ? p.pseudo_invite : p.pseudo_hote,
        deck: estHote ? p.deck_hote : p.deck_invite,
        deckAdverse: estHote ? p.deck_invite : p.deck_hote,
        resultat: p.statut !== 'terminee' ? null : p.gagnant === moi ? 'victoire' : 'defaite',
        delta: estHote ? p.delta_hote : p.delta_invite,
      };
    }),
  });
}

async function classement(env: Env): Promise<Response> {
  await entretien(env);
  const r = await env.DB.prepare(`SELECT ${COLONNES_JOUEUR} FROM joueurs WHERE classees > 0 ORDER BY cote DESC, victoires DESC LIMIT 100`).all<Joueur>();
  return json({ joueurs: r.results.map(publicJoueur) });
}

// ---------------------------------------------------------------- aiguillage

async function api(req: Request, env: Env, chemin: string): Promise<Response> {
  const methode = req.method;
  if (methode !== 'GET') {
    // Requêtes d'écriture : seulement depuis le site lui-même (protection CSRF, en plus de SameSite).
    const origine = req.headers.get('Origin');
    if (origine && new URL(origine).host !== (req.headers.get('Host') ?? new URL(req.url).host)) throw new Refus(403, 'Origine refusée.');
    if (!(req.headers.get('Content-Type') ?? '').includes('application/json')) throw new Refus(415, 'JSON attendu.');
  }
  if (!env.DB) throw new Refus(503, 'Comptes indisponibles (base non reliée).');

  const route = `${methode} ${chemin}`;
  if (route === 'POST /api/inscription') return inscription(env, req);
  if (route === 'POST /api/connexion') return connexion(env, req);
  if (route === 'POST /api/deconnexion') return deconnexion(env, req);
  if (route === 'GET /api/moi') {
    const j = await joueurConnecte(env, req);
    return json({ joueur: j && publicJoueur(j) });
  }
  if (route === 'GET /api/classement') return classement(env);
  if (route === 'POST /api/file') return file(env, req);
  if (route === 'DELETE /api/file') return quitterFile(env, req);
  if (route === 'POST /api/parties') return creerPartie(env, req);
  if (route === 'POST /api/parties/rejoindre') return rejoindrePartie(env, req);
  let m = /^GET \/api\/profil\/([^/]{1,40})$/.exec(route);
  if (m) return profil(env, req, decodeURIComponent(m[1]));
  m = /^(GET|POST) \/api\/parties\/(\d+)(\/resultat)?$/.exec(route);
  if (m && methode === 'GET' && !m[3]) return voirPartie(env, req, Number(m[2]));
  if (m && methode === 'POST' && m[3]) return rapporter(env, req, Number(m[2]));
  throw new Refus(404, 'Route inconnue.');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      return await api(req, env, url.pathname);
    } catch (e) {
      if (e instanceof Refus) return json({ erreur: e.message }, e.status);
      console.error(e);
      return json({ erreur: 'Erreur du serveur.' }, 500);
    }
  },
};
