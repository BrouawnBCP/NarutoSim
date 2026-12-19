// Tapis de jeu : fonds prédéfinis sur le thème de One Piece (dessins originaux : dégradés et motifs
// SVG, aucune illustration officielle), et image personnalisée importée par le joueur.
//
// Chaque joueur a son propre tapis (sa moitié de table). Un tapis prédéfini est partagé avec
// l'adversaire (seul son identifiant circule) ; une image importée reste dans ce navigateur.

export interface Playmat {
  id: string;
  name: string;
  /** Valeur CSS `background` de la moitié de table. */
  background: string;
}

const svg = (body: string, w: number, h: number) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>${body}</svg>`)}")`;

// Vagues de la Grand Line.
const WAVES = svg(
  "<path d='M0 20 Q15 8 30 20 T60 20 T90 20 T120 20' fill='none' stroke='rgba(255,255,255,0.13)' stroke-width='2'/>" +
    "<path d='M-15 36 Q0 24 15 36 T45 36 T75 36 T105 36 T135 36' fill='none' stroke='rgba(255,255,255,0.07)' stroke-width='2'/>",
  120,
  44,
);

// Tête de mort et tibias croisés (pavillon pirate générique).
const JOLLY_ROGER = svg(
  "<g fill='rgba(255,255,255,0.10)'>" +
    "<rect x='18' y='86' width='164' height='16' rx='8' transform='rotate(28 100 94)'/>" +
    "<rect x='18' y='86' width='164' height='16' rx='8' transform='rotate(-28 100 94)'/>" +
    "<path d='M100 22c-30 0-50 20-50 46 0 15 7 27 18 33v15h64v-15c11-6 18-18 18-33 0-26-20-46-50-46z'/>" +
    "</g><g fill='rgba(10,10,14,0.9)'><circle cx='82' cy='68' r='11'/><circle cx='118' cy='68' r='11'/><path d='M100 80l-7 12h14z'/></g>",
  200,
  180,
);

// Ancre de la Marine.
const ANCHOR = svg(
  "<g fill='none' stroke='rgba(255,255,255,0.14)' stroke-width='7' stroke-linecap='round'>" +
    "<circle cx='90' cy='28' r='12'/><path d='M90 40v100M62 64h56M40 110c8 30 30 42 50 42s42-12 50-42'/>" +
    "</g><path d='M28 104l16-6 4 16zM152 104l-16-6-4 16z' fill='rgba(255,255,255,0.14)'/>",
  180,
  170,
);

// Pétales de sakura du Pays des Wa.
const SAKURA = svg(
  "<g fill='rgba(255,183,213,0.20)' transform='translate(40 40)'>" +
    [0, 72, 144, 216, 288].map((a) => `<ellipse cx='0' cy='-11' rx='7' ry='11' transform='rotate(${a})'/>`).join('') +
    "<circle r='3.5' fill='rgba(255,230,120,0.35)'/></g>" +
    "<g fill='rgba(255,183,213,0.12)' transform='translate(100 95) scale(0.6)'>" +
    [0, 72, 144, 216, 288].map((a) => `<ellipse cx='0' cy='-11' rx='7' ry='11' transform='rotate(${a})'/>`).join('') +
    '</g>',
  140,
  130,
);

// Éclairs du Haki des rois.
const HAKI = svg(
  "<path d='M70 0l-18 42h16l-22 48 40-58H70l14-32z' fill='rgba(255,40,40,0.16)'/>" +
    "<path d='M150 60l-10 24h9l-12 27 22-33h-9l8-18z' fill='rgba(255,60,60,0.10)'/>",
  190,
  120,
);

// Avis de recherche.
const WANTED = svg(
  "<g fill='rgba(60,35,10,0.16)' font-family='Georgia,serif' font-weight='bold' text-anchor='middle'>" +
    "<text x='150' y='70' font-size='58'>WANTED</text><text x='150' y='112' font-size='20' letter-spacing='6'>DEAD OR ALIVE</text></g>",
  300,
  130,
);

// Carte au trésor : chemin en pointillés et croix.
const TREASURE = svg(
  "<path d='M10 120 C60 60 110 140 160 80 S240 40 270 60' fill='none' stroke='rgba(90,40,10,0.28)' stroke-width='3' stroke-dasharray='8 7'/>" +
    "<path d='M262 50l16 16M278 50l-16 16' stroke='rgba(150,20,20,0.45)' stroke-width='5' stroke-linecap='round'/>",
  290,
  150,
);

export const PLAYMATS: Playmat[] = [
  {
    id: 'default',
    name: 'OPSimu (bleu)',
    background: 'transparent',
  },
  {
    id: 'grand-line',
    name: 'Grand Line',
    background: `${WAVES}, radial-gradient(ellipse at 50% 0%, #1f6fb2 0%, #0d3b66 55%, #061f3a 100%)`,
  },
  {
    id: 'ship-deck',
    name: 'Pont du navire',
    background:
      'repeating-linear-gradient(0deg, rgba(0,0,0,0.28) 0 2px, transparent 2px 46px), ' +
      'repeating-linear-gradient(90deg, rgba(0,0,0,0.12) 0 1px, transparent 1px 160px), ' +
      'linear-gradient(180deg, #7a4b28 0%, #5e3719 50%, #4a2a12 100%)',
  },
  {
    id: 'jolly-roger',
    name: 'Pavillon pirate',
    background: `${JOLLY_ROGER} center / min(48%, 340px) no-repeat, radial-gradient(ellipse at 50% 50%, #2b2b33 0%, #0b0b10 100%)`,
  },
  {
    id: 'marine',
    name: 'QG de la Marine',
    background: `${ANCHOR} center / min(30%, 220px) no-repeat, repeating-linear-gradient(135deg, rgba(255,255,255,0.05) 0 18px, transparent 18px 36px), linear-gradient(180deg, #1c3d6e 0%, #102849 100%)`,
  },
  {
    id: 'wano',
    name: 'Pays des Wa',
    background: `${SAKURA}, radial-gradient(ellipse at 50% 30%, #8c1c2b 0%, #5a0f1c 60%, #320811 100%)`,
  },
  {
    id: 'haki',
    name: 'Haki des rois',
    background: `${HAKI}, radial-gradient(ellipse at 50% 50%, #3a0d12 0%, #12060a 70%, #050203 100%)`,
  },
  {
    id: 'wanted',
    name: 'Avis de recherche',
    background: `${WANTED} center / min(70%, 520px) no-repeat, radial-gradient(ellipse at 50% 50%, #b48a55 0%, #8a6234 70%, #5f4020 100%)`,
  },
  {
    id: 'treasure',
    name: 'Carte au trésor',
    background: `${TREASURE} center / min(80%, 600px) no-repeat, repeating-radial-gradient(circle at 30% 40%, rgba(90,50,20,0.05) 0 14px, transparent 14px 30px), linear-gradient(135deg, #a7834f 0%, #7d5a2e 100%)`,
  },
  {
    id: 'sky-island',
    name: 'Île céleste',
    background:
      'radial-gradient(ellipse 22% 14% at 18% 28%, rgba(255,255,255,0.35), transparent 70%), ' +
      'radial-gradient(ellipse 28% 16% at 72% 62%, rgba(255,255,255,0.28), transparent 70%), ' +
      'radial-gradient(ellipse 18% 10% at 45% 85%, rgba(255,255,255,0.22), transparent 70%), ' +
      'linear-gradient(180deg, #3d84c6 0%, #23598f 100%)',
  },
];

export const CUSTOM_MAT_ID = 'custom';

export function playmatById(id: string | undefined): Playmat | undefined {
  return PLAYMATS.find((m) => m.id === id);
}

// ---------- Choix enregistré dans le navigateur ----------

const MAT_KEY = 'opsimu.playmat';
const CUSTOM_KEY = 'opsimu.playmat.custom';

export function savedPlaymatId(): string {
  try {
    return localStorage.getItem(MAT_KEY) ?? 'default';
  } catch {
    return 'default';
  }
}

export function savePlaymatId(id: string): void {
  try {
    localStorage.setItem(MAT_KEY, id);
  } catch {
    // Stockage indisponible : le choix vaut pour cette session seulement.
  }
}

export function savedCustomImage(): string | null {
  try {
    return localStorage.getItem(CUSTOM_KEY);
  } catch {
    return null;
  }
}

/** Enregistre l'image importée ; false si le navigateur n'a plus de place. */
export function saveCustomImage(dataUrl: string): boolean {
  try {
    localStorage.setItem(CUSTOM_KEY, dataUrl);
    return true;
  } catch {
    return false;
  }
}

/** Fond CSS d'une image personnalisée, assombrie pour que cartes et zones restent lisibles. */
export function customBackground(dataUrl: string): string {
  return `linear-gradient(rgba(6, 12, 30, 0.35), rgba(6, 12, 30, 0.35)), url("${dataUrl}") center / cover no-repeat`;
}

/**
 * Réduit une image importée (au plus 1600 px de large, JPEG) pour qu'elle tienne dans le stockage
 * du navigateur (quelques centaines de Ko).
 */
export function shrinkImage(file: File, maxWidth = 1600): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Lecture du fichier impossible.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Ce fichier n'est pas une image lisible."));
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Image impossible à traiter.'));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
