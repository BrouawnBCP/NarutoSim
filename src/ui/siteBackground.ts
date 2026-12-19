// Fond d'écran du site (accueil, partie, éditeur, avant-partie) : choix gardé dans le navigateur,
// appliqué via la variable CSS --site-bg lue par toutes les feuilles de style.

// Les originaux (accueil.jpg et les deux PNG) restent dans assets/ ; seules ces copies sont servies.
import sunset from '../assets/fond-coucher.webp';
import sunsetThumb from '../assets/fond-coucher-mini.webp';
import moon from '../assets/fond-lune.webp';
import moonThumb from '../assets/fond-lune-mini.webp';
import bay from '../assets/fond-baie.webp';
import bayThumb from '../assets/fond-baie-mini.webp';

export interface SiteBackground {
  id: string;
  name: string;
  url: string;
  /** Vignette du choix : évite de télécharger les fonds non choisis. */
  thumb: string;
}

export const SITE_BACKGROUNDS: SiteBackground[] = [
  { id: 'sunset', name: 'Coucher de soleil', url: sunset, thumb: sunsetThumb },
  { id: 'moon', name: 'Affrontement sous la pleine lune', url: moon, thumb: moonThumb },
  { id: 'bay', name: 'Baie dorée et cité insulaire', url: bay, thumb: bayThumb },
];

const KEY = 'opsimu.siteBackground';
const listeners = new Set<() => void>();

export function savedBackgroundId(): string {
  try {
    const id = localStorage.getItem(KEY);
    if (id && SITE_BACKGROUNDS.some((b) => b.id === id)) return id;
  } catch {
    // Stockage indisponible : fond par défaut.
  }
  return SITE_BACKGROUNDS[0].id;
}

function apply(id: string): void {
  const bg = SITE_BACKGROUNDS.find((b) => b.id === id) ?? SITE_BACKGROUNDS[0];
  document.documentElement.style.setProperty('--site-bg', `url("${bg.url}")`);
}

let current = savedBackgroundId();
apply(current);

export function getBackgroundId(): string {
  return current;
}

export function setBackgroundId(id: string): void {
  current = id;
  apply(id);
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Le choix vaut pour cette session seulement.
  }
  listeners.forEach((l) => l());
}

export function subscribeBackground(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
