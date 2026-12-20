// Comptes et parties enregistrées (chantier D) : client de l'API du Worker (worker/index.ts, /api/*).
// La session est un cookie HttpOnly posé par le serveur : rien de secret n'est gardé côté page.

import { useEffect, useState } from 'react';
import type { PlayerId } from '../game/types';

export interface Joueur {
  id: number;
  pseudo: string;
  cote: number;
  classees: number;
  victoires: number;
  defaites: number;
  creeLe: number;
}

export type ModePartie = 'classique' | 'classee';

/** Partie enregistrée, vue par un des deux joueurs (`moi` : son siège, p1 = hôte de la salle). */
export interface PartieEnregistree {
  id: number;
  mode: ModePartie;
  salle: string;
  statut: 'attente' | 'en_cours' | 'terminee' | 'contestee' | 'abandonnee';
  moi: PlayerId | null;
  adversaire: { pseudo: string; cote: number } | null;
  gagnant: PlayerId | null;
  delta: number | null;
  monRapport: PlayerId | null;
}

export interface LigneHistorique {
  id: number;
  mode: ModePartie;
  statut: PartieEnregistree['statut'];
  le: number;
  adversaire: string;
  deck: string | null;
  deckAdverse: string | null;
  resultat: 'victoire' | 'defaite' | null;
  delta: number | null;
}

export interface Profil {
  joueur: Joueur;
  rang: number | null;
  parties: LigneHistorique[];
}

export type ReponseFile = { etat: 'attente'; depuis: number; enFile: number } | { etat: 'trouve'; partie: PartieEnregistree };

export class ErreurApi extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function appel<T>(methode: 'GET' | 'POST' | 'DELETE', chemin: string, corps?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/${chemin}`, {
      method: methode,
      credentials: 'same-origin',
      headers: methode === 'GET' ? undefined : { 'Content-Type': 'application/json' },
      body: methode === 'GET' ? undefined : JSON.stringify(corps ?? {}),
    });
  } catch {
    throw new ErreurApi(0, 'Serveur des comptes injoignable.');
  }
  const type = r.headers.get('Content-Type') ?? '';
  // Serveur de dev sans Worker : la page d'accueil revient à la place du JSON.
  if (!type.includes('application/json')) throw new ErreurApi(503, 'Comptes indisponibles ici (serveur sans API).');
  const data = (await r.json()) as T & { erreur?: string };
  if (!r.ok) throw new ErreurApi(r.status, data.erreur ?? `Erreur ${r.status}`);
  return data;
}

// ---------------------------------------------------------------- joueur connecté (partagé par tous les écrans)

type EtatCompte = { charge: boolean; joueur: Joueur | null; indisponible: boolean };
let etat: EtatCompte = { charge: false, joueur: null, indisponible: false };
const abonnes = new Set<(e: EtatCompte) => void>();
let chargement: Promise<void> | null = null;

function changer(e: Partial<EtatCompte>) {
  etat = { ...etat, ...e };
  abonnes.forEach((f) => f(etat));
}

/** Relit le joueur connecté (après une partie classée : nouvelle cote). */
export function rafraichirCompte(): Promise<void> {
  chargement = appel<{ joueur: Joueur | null }>('GET', 'moi')
    .then((r) => changer({ charge: true, joueur: r.joueur, indisponible: false }))
    .catch(() => changer({ charge: true, joueur: null, indisponible: true }));
  return chargement;
}

/** Joueur connecté (null : invité), chargé une fois pour toute l'application. */
export function useCompte(): EtatCompte {
  const [e, setE] = useState(etat);
  useEffect(() => {
    abonnes.add(setE);
    if (!chargement) void rafraichirCompte();
    setE(etat);
    return () => void abonnes.delete(setE);
  }, []);
  return e;
}

/** Joueur connecté au moment de l'appel (hors React). */
export const joueurActuel = (): Joueur | null => etat.joueur;

export async function inscrire(pseudo: string, motDePasse: string): Promise<Joueur> {
  const r = await appel<{ joueur: Joueur }>('POST', 'inscription', { pseudo, motDePasse });
  changer({ charge: true, joueur: r.joueur, indisponible: false });
  return r.joueur;
}

export async function connecter(pseudo: string, motDePasse: string): Promise<Joueur> {
  const r = await appel<{ joueur: Joueur }>('POST', 'connexion', { pseudo, motDePasse });
  changer({ charge: true, joueur: r.joueur, indisponible: false });
  return r.joueur;
}

export async function deconnecter(): Promise<void> {
  await appel('POST', 'deconnexion');
  changer({ joueur: null });
}

// ---------------------------------------------------------------- parties, file, classement

export const lireProfil = (pseudo: string) => appel<Profil>('GET', `profil/${encodeURIComponent(pseudo)}`);
export const lireClassement = () => appel<{ joueurs: Joueur[] }>('GET', 'classement').then((r) => r.joueurs);

/** Entre dans la file ou l'interroge (à rappeler toutes les 2 s tant que l'état est « attente »). */
export const interrogerFile = (mode: ModePartie, deck: string) => appel<ReponseFile>('POST', 'file', { mode, deck });
export const quitterFile = () => appel('DELETE', 'file').catch(() => undefined);

/** Partie classique sur invitation : l'hôte l'annonce, l'invité la rejoint (si les deux ont un compte). */
export const annoncerPartie = (salle: string, deck: string) => appel<{ partie: PartieEnregistree }>('POST', 'parties', { salle, deck }).then((r) => r.partie);
export const rejoindrePartie = (salle: string, deck: string) =>
  appel<{ partie: PartieEnregistree }>('POST', 'parties/rejoindre', { salle, deck }).then((r) => r.partie);

export const lirePartie = (id: number) => appel<{ partie: PartieEnregistree }>('GET', `parties/${id}`).then((r) => r.partie);

/** Annonce le gagnant (une fois) ; le résultat compte quand l'adversaire annonce le même. */
export const rapporterResultat = (id: number, gagnant: PlayerId) =>
  appel<{ partie: PartieEnregistree }>('POST', `parties/${id}/resultat`, { gagnant }).then((r) => r.partie);
