// Sleeves : dos des cartes d'un deck, vus par les deux joueurs (main adverse, deck, Vie…).
//
// - Images déposées dans `src/assets/sleeves/` : prises automatiquement (une par fichier). Un fichier
//   nommé « officiel.* » (ou « default.* ») devient le dos par défaut — c'est là que va le vrai dos
//   de carte One Piece TCG.
// - Image personnelle importée (URL data:, petite JPEG) : transmise à l'adversaire avec le deck.

const FILES = import.meta.glob('../assets/sleeves/*.{png,jpg,jpeg,webp,avif}', { eager: true, query: '?url', import: 'default' }) as Record<
  string,
  string
>;

export interface Sleeve {
  id: string;
  name: string;
  /** Fond CSS du dos de carte. */
  background: string;
}

const fileName = (path: string) => path.split('/').pop()!.replace(/\.[^.]+$/, '');
const pretty = (name: string) => name.replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

const IMAGE_SLEEVES: Sleeve[] = Object.entries(FILES)
  .map(([path, url]) => ({ id: `file:${fileName(path)}`, name: pretty(fileName(path)), background: `center / cover no-repeat url("${url}")` }))
  .sort((a, b) => Number(/officiel|default/i.test(b.id)) - Number(/officiel|default/i.test(a.id)) || a.name.localeCompare(b.name));

export const SLEEVES: Sleeve[] = IMAGE_SLEEVES;

/** Dos par défaut : l'image officielle (à défaut, la première image du dossier). */
export const DEFAULT_SLEEVE = IMAGE_SLEEVES[0]?.id ?? '';

export const CUSTOM_SLEEVE_MAX_LENGTH = 60_000;

export function isCustomSleeve(id: string | undefined): id is string {
  return !!id && id.startsWith('data:image/') && id.length <= CUSTOM_SLEEVE_MAX_LENGTH;
}

/** Fond CSS du dos des cartes pour une sleeve (identifiant inconnu : dos par défaut). */
export function sleeveBackground(id: string | undefined): string {
  if (isCustomSleeve(id)) return `center / cover no-repeat url("${id}")`;
  // Couleur unie seulement si le dossier est vide.
  return SLEEVES.find((s) => s.id === knownSleeve(id))?.background ?? '#0f1d3d';
}

/** Identifiant utilisable : une sleeve disparue (ancien dos, image retirée) devient le dos par défaut. */
export function knownSleeve(id: string | undefined): string {
  return isCustomSleeve(id) || SLEEVES.some((s) => s.id === id) ? id! : DEFAULT_SLEEVE;
}

const PREF_KEY = 'opsimu.sleeve';

/** Dernière sleeve choisie (decks collés sans sleeve, partie solo). */
export function preferredSleeve(): string {
  try {
    return knownSleeve(localStorage.getItem(PREF_KEY) ?? undefined);
  } catch {
    return DEFAULT_SLEEVE;
  }
}

export function setPreferredSleeve(id: string): void {
  try {
    localStorage.setItem(PREF_KEY, id);
  } catch {
    // Stockage bloqué : sans conséquence.
  }
}

/** Image importée → petite JPEG au format carte (transmise à l'adversaire, donc légère). */
export async function importCustomSleeve(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error("Ce fichier n'est pas une image.");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image illisible.'));
      el.src = url;
    });
    const W = 180;
    const H = 252;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponible.');
    const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const sw = W / scale;
    const sh = H / scale;
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, W, H);
    let data = '';
    for (const q of [0.8, 0.65, 0.5, 0.35]) {
      data = canvas.toDataURL('image/jpeg', q);
      if (data.length <= CUSTOM_SLEEVE_MAX_LENGTH) break;
    }
    if (!isCustomSleeve(data)) throw new Error('Image trop lourde.');
    return data;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Nom lisible d'une sleeve. */
export function sleeveName(id: string): string {
  if (isCustomSleeve(id)) return 'Image perso';
  return SLEEVES.find((x) => x.id === id)?.name ?? 'Par défaut';
}
