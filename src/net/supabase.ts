// Client Supabase : comptes joueurs et decks enregistrés en ligne.
//
// Les deux valeurs viennent de .env.local (voir .env.example). Sans elles, `supabase` vaut null
// et OPSimu fonctionne sans comptes : les decks restent dans le navigateur.
// La clé utilisée est la clé publique « anon » : la sécurité repose sur les règles de la base
// (row level security, voir supabase/schema.sql), qui limitent chaque joueur à ses propres decks.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Le tableau de bord affiche aussi l'adresse de l'API REST (…supabase.co/rest/v1/) :
// on accepte les deux et on garde l'adresse de base du projet.
const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)
  ?.trim()
  .replace(/\/(rest|auth)\/v1\/?$/, '')
  .replace(/\/+$/, '');
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

export const supabase: SupabaseClient | null =
  url && anonKey
    ? createClient(url, anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      })
    : null;

/** Les comptes sont-ils disponibles sur ce site ? */
export const accountsEnabled = supabase !== null;

/** Traduit les messages d'erreur courants de Supabase Auth. */
export function authErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const known: [RegExp, string][] = [
    [/invalid login credentials/i, 'E-mail ou mot de passe incorrect.'],
    [/email not confirmed/i, "Adresse e-mail pas encore confirmée : clique sur le lien reçu par e-mail."],
    [/user already registered/i, 'Un compte existe déjà avec cette adresse e-mail.'],
    [/password should be at least (\d+)/i, 'Mot de passe trop court (6 caractères minimum).'],
    [/unable to validate email|invalid email/i, 'Adresse e-mail invalide.'],
    [/rate limit|too many requests/i, 'Trop de tentatives : réessaie dans quelques minutes.'],
    [/failed to fetch|network/i, 'Connexion au serveur de comptes impossible. Vérifie ta connexion internet.'],
  ];
  return known.find(([re]) => re.test(message))?.[1] ?? message;
}
