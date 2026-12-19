// Raccourcis de la partie : liste des actions, touches par défaut, lecture du clavier et de la souris,
// et sauvegarde (dans le compte si connecté, sinon dans le navigateur).
//
// Une « touche » est une chaîne : « T », « Space », « Ctrl+Z », « Shift+B », « 1 », « Mouse3 »…
// Les lettres suivent le clavier du joueur (AZERTY ou QWERTY) ; les chiffres suivent leur place
// sur le clavier (inutile de tenir Maj en AZERTY).

import { useSyncExternalStore } from 'react';
import { EMOTES } from '../game/emotes';
import { supabase } from '../net/supabase';

export type ShortcutGroup = 'play' | 'view' | 'emotes';

export interface ShortcutAction {
  id: string;
  group: ShortcutGroup;
  label: string;
  /** Emote : son icône, affichée devant le texte. */
  icon?: string;
  /** Touche d'origine, ou null (à choisir par le joueur). */
  key: string | null;
}

export const SHORTCUT_GROUPS: { id: ShortcutGroup; label: string }[] = [
  { id: 'play', label: 'Répondre au jeu' },
  { id: 'view', label: 'Main et affichage' },
  { id: 'emotes', label: 'Emotes' },
];

const play = (id: string, label: string, key: string): ShortcutAction => ({ id, group: 'play', label, key });
const view = (id: string, label: string, key: string): ShortcutAction => ({ id, group: 'view', label, key });

export const SHORTCUTS: readonly ShortcutAction[] = [
  play('endTurn', 'Fin de tour', 'Space'),
  play('undo', 'Annuler la dernière action', 'Ctrl+Z'),
  play('confirm', 'Valider la fenêtre ouverte', 'Enter'),
  play('cancel', 'Annuler la sélection ou réduire la fenêtre', 'Escape'),
  play('pass', 'Ne pas bloquer / résoudre le combat', 'F'),
  play('decline', 'Refuser, passer ou ne rien faire', 'X'),
  ...Array.from({ length: 9 }, (_, i) => play(`option${i + 1}`, `Choisir l'option ${i + 1}`, String(i + 1))),
  play('triggerActivate', 'Activer le Trigger', 'G'),
  play('triggerHand', 'Trigger : prendre la carte en main', 'H'),
  play('undoAccept', "Accepter la demande d'annulation", 'O'),
  play('undoRefuse', "Refuser la demande d'annulation", 'N'),
  view('sortHand', 'Trier la main', 'T'),
  view('myTrash', 'Ouvrir ma défausse', 'B'),
  view('theirTrash', 'Ouvrir la défausse adverse', 'Shift+B'),
  view('toggleWindow', "Réduire ou réafficher la fenêtre d'effet", 'R'),
  view('fullscreen', 'Plein écran', 'P'),
  view('music', 'Couper ou activer la musique', 'M'),
  ...EMOTES.map((e): ShortcutAction => ({ id: `emote:${e.id}`, group: 'emotes', label: e.text, icon: e.icon, key: null })),
];

export interface ShortcutPrefs {
  /** Seulement les touches changées par le joueur (null = raccourci retiré). */
  keys: Record<string, string | null>;
  skipPlayConfirm: boolean;
  skipAttackConfirm: boolean;
}

export const DEFAULT_PREFS: ShortcutPrefs = { keys: {}, skipPlayConfirm: false, skipAttackConfirm: false };

export function bindingOf(prefs: ShortcutPrefs, id: string): string | null {
  if (id in prefs.keys) return prefs.keys[id];
  const key = SHORTCUTS.find((a) => a.id === id)?.key ?? null;
  // Une touche que le joueur a déjà donnée à une autre action lui reste (raccourci ajouté depuis).
  return key && Object.values(prefs.keys).includes(key) ? null : key;
}

/** Action déclenchée par une touche, ou undefined. */
export function actionFor(prefs: ShortcutPrefs, binding: string): string | undefined {
  return SHORTCUTS.find((a) => bindingOf(prefs, a.id) === binding)?.id;
}

/** Donne une touche à une action ; elle est retirée de l'action qui l'avait (renvoyée dans `taken`). */
export function assign(prefs: ShortcutPrefs, id: string, binding: string | null): { prefs: ShortcutPrefs; taken?: ShortcutAction } {
  const keys = { ...prefs.keys };
  const taken = binding ? SHORTCUTS.find((a) => a.id !== id && bindingOf(prefs, a.id) === binding) : undefined;
  const set = (action: string, value: string | null) => {
    if (value === (SHORTCUTS.find((a) => a.id === action)?.key ?? null)) delete keys[action];
    else keys[action] = value;
  };
  if (taken) set(taken.id, null);
  set(id, binding);
  return { prefs: { ...prefs, keys }, taken };
}

// ---------- Clavier et souris ----------

const MODIFIER_KEYS = ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Dead', 'Unidentified'];

function withModifiers(e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }, key: string): string {
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${key}`;
}

/** Touche enfoncée, ou null si elle ne peut pas servir de raccourci (touche de modification seule, Alt). */
export function keyBinding(e: KeyboardEvent): string | null {
  if (e.altKey || MODIFIER_KEYS.includes(e.key)) return null;
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
  const key = digit ?? (e.code === 'Space' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key);
  return withModifiers(e, key);
}

/** Clic molette ou bouton latéral (les clics gauche et droit gardent leur rôle). */
export function mouseBinding(e: MouseEvent): string | null {
  return e.button === 1 || e.button === 3 || e.button === 4 ? withModifiers(e, `Mouse${e.button}`) : null;
}

/** Touches gardées par le navigateur : les prendre fermerait l'onglet, rechargerait la page… */
export function isReserved(binding: string): boolean {
  if (/^(?:Ctrl\+)?(?:Shift\+)?(?:F5|F11|F12|Tab)$/.test(binding)) return true;
  if (binding.startsWith('Ctrl+Shift+') && !binding.includes('Mouse')) return true;
  return /^Ctrl\+[WTNRLPSFJHDOUQ0-9+\-=]$/.test(binding);
}

const KEY_NAMES: Record<string, string> = {
  Space: 'Espace',
  Enter: 'Entrée',
  Escape: 'Échap',
  Backspace: 'Retour arrière',
  Delete: 'Suppr',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Mouse1: 'Clic molette',
  Mouse3: 'Souris : précédent',
  Mouse4: 'Souris : suivant',
  Shift: 'Maj',
};

/** Texte affiché pour une touche, morceau par morceau (chacun est traduisible). */
export function bindingParts(binding: string): string[] {
  // La touche « + » elle-même ne doit pas être coupée.
  return binding.split(/\+(?!$)/).map((p) => KEY_NAMES[p] ?? p);
}

// ---------- Sauvegarde ----------

const LOCAL_KEY = 'opsimu.shortcuts';

function parsePrefs(raw: unknown): ShortcutPrefs | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<ShortcutPrefs>;
  const keys: ShortcutPrefs['keys'] = {};
  for (const [id, value] of Object.entries(p.keys ?? {})) {
    if (SHORTCUTS.some((a) => a.id === id) && (value === null || typeof value === 'string')) keys[id] = value;
  }
  return { keys, skipPlayConfirm: p.skipPlayConfirm === true, skipAttackConfirm: p.skipAttackConfirm === true };
}

function loadLocal(): ShortcutPrefs {
  try {
    return parsePrefs(JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '')) ?? DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

let current = loadLocal();
const listeners = new Set<() => void>();

function publish(prefs: ShortcutPrefs): void {
  current = prefs;
  localStorage.setItem(LOCAL_KEY, JSON.stringify(prefs));
  listeners.forEach((l) => l());
}

export function useShortcuts(): ShortcutPrefs {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let accountId: string | null = null;

/** Enregistre tout de suite ici, puis dans le compte (regroupé : plusieurs changements, un seul envoi). */
export function saveShortcuts(prefs: ShortcutPrefs, onError?: () => void): void {
  publish(prefs);
  clearTimeout(saveTimer);
  if (!supabase || !accountId) return;
  const client = supabase;
  saveTimer = setTimeout(() => {
    client.auth
      .updateUser({ data: { shortcuts: current } })
      .then(({ error }) => error && onError?.())
      .catch(() => onError?.());
  }, 800);
}

/**
 * À la connexion : les raccourcis du compte remplacent ceux du navigateur. Un compte qui n'en a pas
 * encore garde ceux du navigateur (envoyés au premier changement).
 */
export function syncShortcuts(id: string | null): void {
  accountId = id;
  if (!supabase || !id) return;
  // `getUser` interroge le serveur : la session gardée ici peut dater d'avant un changement fait ailleurs.
  supabase.auth
    .getUser()
    .then(({ data }) => {
      const saved = parsePrefs(data.user?.user_metadata?.shortcuts);
      if (saved && accountId === id) publish(saved);
    })
    .catch(() => undefined);
}
