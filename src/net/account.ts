// Compte du joueur : inscription, connexion, déconnexion, et suivi de la session.

import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { authErrorMessage, supabase } from './supabase';

export interface Account {
  id: string;
  email: string;
  /** Pseudo choisi à l'inscription (repris à la table). */
  pseudo: string;
}

function toAccount(user: User | null | undefined): Account | null {
  if (!user) return null;
  const pseudo = (user.user_metadata?.pseudo as string | undefined)?.trim();
  // Jamais de partie de l'adresse e-mail comme pseudo : il est visible des autres joueurs.
  return { id: user.id, email: user.email ?? '', pseudo: pseudo || 'Joueur' };
}

/**
 * Compte connecté (ou null), mis à jour à la connexion, à la déconnexion et au retour
 * sur le site (la session est gardée par le navigateur).
 */
export function useAccount(): {
  account: Account | null;
  ready: boolean;
  /** Arrivée par un lien « mot de passe oublié » : il faut choisir un nouveau mot de passe. */
  recovering: boolean;
  endRecovery: () => void;
} {
  const [account, setAccount] = useState<Account | null>(null);
  const [ready, setReady] = useState(!supabase);
  const [recovering, setRecovering] = useState(false);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setAccount(toAccount(data.session?.user));
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      setAccount(toAccount(session?.user));
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  return { account, ready, recovering, endRecovery: () => setRecovering(false) };
}

function client() {
  if (!supabase) throw new Error('Les comptes ne sont pas configurés sur ce site.');
  return supabase;
}

/**
 * Crée un compte. Renvoie `needsConfirmation` si Supabase demande de confirmer l'adresse
 * e-mail avant la première connexion (réglage par défaut des projets Supabase).
 */
export async function signUp(email: string, password: string, pseudo: string): Promise<{ needsConfirmation: boolean }> {
  const { data, error } = await client().auth.signUp({
    email: email.trim(),
    password,
    options: { data: { pseudo: pseudo.trim() }, emailRedirectTo: window.location.origin + '/' },
  });
  if (error) throw new Error(authErrorMessage(error));
  return { needsConfirmation: !data.session };
}

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await client().auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(authErrorMessage(error));
}

export async function signOut(): Promise<void> {
  const { error } = await client().auth.signOut();
  if (error) throw new Error(authErrorMessage(error));
}

/** Supprime définitivement le compte connecté et ses données en ligne, puis déconnecte. */
export async function deleteAccount(): Promise<void> {
  const { error } = await client().rpc('delete_my_account');
  if (error) throw new Error(authErrorMessage(error.message));
  // Le compte n'existe plus : on efface seulement la session gardée par le navigateur.
  await client().auth.signOut({ scope: 'local' });
}

/** Envoie un e-mail pour choisir un nouveau mot de passe. */
export async function sendPasswordReset(email: string): Promise<void> {
  const { error } = await client().auth.resetPasswordForEmail(email.trim(), {
    redirectTo: window.location.origin + '/',
  });
  if (error) throw new Error(authErrorMessage(error));
}

/** Change le mot de passe du compte connecté (après un lien de réinitialisation, par exemple). */
export async function updatePassword(password: string): Promise<void> {
  const { error } = await client().auth.updateUser({ password });
  if (error) throw new Error(authErrorMessage(error));
}

/** Change le pseudo du compte connecté. */
export async function updatePseudo(pseudo: string): Promise<void> {
  const { error } = await client().auth.updateUser({ data: { pseudo: pseudo.trim() } });
  if (error) throw new Error(authErrorMessage(error));
}
