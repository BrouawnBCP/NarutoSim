// Images des cartes, facultatives : <id>.png (ou .jpg / .webp), chakra.png et dos.png.
// Elles ne sont jamais commitées (dépôt public, illustrations de Bandai). Deux sources, la première
// trouvée l'emporte :
// 1. public/cartes/ sur l'ordinateur (développement) : liste fournie par le module virtuel de vite.config.ts ;
// 2. un stockage en ligne (pour tous les joueurs) dont l'adresse est dans VITE_CARTES_URL, réglée dans
//    Cloudflare. Ce stockage contient les images et un index.json qui les liste (`npm run cartes:index`).
// Sans image, l'interface garde le rendu HTML des cartes.

import { useSyncExternalStore } from 'react';
import fichiers from 'virtual:cartes-locales';
import { CHAKRA_CARD_ID } from '../../game/catalog';

const PRIORITE = ['png', 'webp', 'jpg', 'jpeg'];
const IMAGE = /\.(png|jpe?g|webp)$/i;

const parNom = new Map<string, string>();
let version = 0;
const abonnes = new Set<() => void>();

function ext(f: string): string {
  return f.slice(f.lastIndexOf('.') + 1).toLowerCase();
}

function ajouter(liste: string[], base: string) {
  const tries = liste.filter((f) => IMAGE.test(f)).sort((a, b) => PRIORITE.indexOf(ext(a)) - PRIORITE.indexOf(ext(b)));
  for (const f of tries) {
    const nom = f.replace(/\.[^.]+$/, '').toLowerCase();
    if (!parNom.has(nom)) parNom.set(nom, `${base}${encodeURIComponent(f)}`);
  }
}

ajouter(fichiers, `${import.meta.env.BASE_URL}cartes/`);

/** Adresse du stockage en ligne, terminée par « / » (vide : pas de stockage). */
const DISTANT = ((import.meta.env.VITE_CARTES_URL as string | undefined) ?? '').trim().replace(/\/?$/, '/');

if (DISTANT !== '/' && typeof window !== 'undefined') {
  fetch(`${DISTANT}index.json`, { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : []))
    .then((liste: unknown) => {
      if (!Array.isArray(liste)) return;
      const avant = parNom.size;
      ajouter(liste.filter((f): f is string => typeof f === 'string'), DISTANT);
      if (parNom.size === avant) return;
      // Préchargement : les cartes s'affichent sans à-coup pendant les animations.
      for (const url of parNom.values()) new Image().src = url;
      version++;
      abonnes.forEach((f) => f());
    })
    .catch(() => undefined);
}

/** Re-rend le composant quand les images en ligne sont connues (à placer en haut de l'application). */
export function useImagesCartes(): number {
  return useSyncExternalStore(
    (f) => {
      abonnes.add(f);
      return () => abonnes.delete(f);
    },
    () => version,
  );
}

/** Image du recto d'une carte (le Chakra prend chakra.png s'il n'a pas d'image à son code). */
export function imageCarte(cardId: string | undefined): string | undefined {
  if (!cardId) return undefined;
  const id = cardId.toLowerCase();
  return parNom.get(id) ?? (cardId === CHAKRA_CARD_ID ? parNom.get('chakra') : undefined);
}

/** Image du dos des cartes. */
export function imageDos(): string | undefined {
  return parNom.get('dos');
}
