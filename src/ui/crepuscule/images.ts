// Images de cartes locales, facultatives : public/cartes/<id>.png (ou .jpg / .webp),
// public/cartes/chakra.png et public/cartes/dos.png. Elles ne sont jamais commitées (dépôt public,
// illustrations de Bandai) ; sans elles, l'interface garde le rendu HTML des cartes.
// La liste des fichiers présents vient du module virtuel déclaré dans vite.config.ts.

import fichiers from 'virtual:cartes-locales';
import { CHAKRA_CARD_ID } from '../../game/catalog';

const PRIORITE = ['png', 'webp', 'jpg', 'jpeg'];

const parNom = new Map<string, string>();
for (const f of [...fichiers].sort((a, b) => PRIORITE.indexOf(ext(a)) - PRIORITE.indexOf(ext(b)))) {
  const nom = f.replace(/\.[^.]+$/, '').toLowerCase();
  if (!parNom.has(nom)) parNom.set(nom, `${import.meta.env.BASE_URL}cartes/${encodeURIComponent(f)}`);
}

function ext(f: string): string {
  return f.slice(f.lastIndexOf('.') + 1).toLowerCase();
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
