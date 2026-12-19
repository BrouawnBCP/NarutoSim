// Où se tient Filou : à côté de ce qu'il montre, la main tendue vers lui, sans cacher ni la cible
// ni, autant que possible, les boutons et les cartes ; sans cible, à son coin habituel.

export type BubblePos = 'above' | 'below' | 'left' | 'right';
/** Coin habituel (`GuidedTour` le choisit selon l'écran visité). */
export type Home = 'left' | 'right' | 'high';

/** Bras tendu : vers le haut ou le bas, à gauche ou à droite (animations `montre-…`). */
export type Pointing = `${'haut' | 'bas'}-${'gauche' | 'droite'}`;

/** Place de Filou : centre et sol du dessin, coin de sa bulle, côté vers lequel il montre. */
export interface Placement {
  x: number;
  floor: number;
  bubble: BubblePos;
  bx: number;
  by: number;
  /** Abscisse de la pointe de la bulle, depuis son bord gauche. */
  tail: number;
  point: Pointing | null;
}


export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Dimensions du dessin, en pixels des planches (cases de 160 × 224, sol à 216). */
export const ART = {
  /** Partie utile commune à toutes les poses. */
  crop: { x: 14, y: 6, width: 132, height: 212 },
  centre: 80,
  floor: 216,
  /** Corps debout : demi-largeur et hauteur au-dessus du sol. */
  halfBody: 36,
  body: 172,
  /** Bout du doigt tendu : écart au centre, et hauteur au-dessus du sol selon la direction. */
  reach: 56,
  hand: { haut: 146, bas: 106 },
  /** Écart vertical visé entre le doigt et le milieu de la cible : le bras la désigne en biais. */
  lean: 24,
};

/** Coût d'un bras levé vers une cible plus basse, ou l'inverse. */
const WRONG_WAY = 320;
/** Coût d'un geste qui l'obligerait à tourner le dos au milieu de l'écran. */
const BACK_TURNED = 220;
/** Espace entre le doigt et la cible, entre Filou et sa bulle. */
const GAP = 12;
const BUBBLE_GAP = 20;
/** Fenêtres posées sur le jeu : leur texte doit rester lisible. */
const PANELS = 'dialog[open], .opponent-effect, .effect-bar, .battle-panel, .pending-banner';
/** Ce que la mascotte évite de recouvrir, et le poids de chaque pixel caché. */
const OBSTACLES: [string, number][] = [
  ['button, input, select, textarea, a[href]', 0.03],
  ['.card', 0.008],
  [PANELS, 0.045],
];

const area = (a: Box, b: Box) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const size = (b: Box) => (b.right - b.left) * (b.bottom - b.top);
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, Math.max(min, max)));

/** Ce qu'il faut montrer : les éléments marqués réunis s'ils sont voisins, sinon le premier visible. */
export function findTarget(): Box | null {
  // Un élément masqué n'a pas de taille.
  const boxes = [...document.querySelectorAll('[data-tuto]')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  if (!boxes.length) return null;
  const union = {
    left: Math.min(...boxes.map((b) => b.left)),
    top: Math.min(...boxes.map((b) => b.top)),
    right: Math.max(...boxes.map((b) => b.right)),
    bottom: Math.max(...boxes.map((b) => b.bottom)),
  };
  return size(union) < window.innerWidth * window.innerHeight * 0.2 ? union : boxes[0];
}

function findObstacles(): { box: Box; weight: number }[] {
  const screen = window.innerWidth * window.innerHeight;
  return OBSTACLES.flatMap(([selector, weight]) =>
    [...document.querySelectorAll(selector)]
      .filter((el) => !el.closest('.tuto-guide'))
      .map((el) => ({ box: el.getBoundingClientRect() as Box, weight }))
      // Les voiles qui couvrent l'écran ne comptent pas.
      .filter(({ box }) => size(box) > 0 && size(box) < screen * 0.4),
  );
}

export interface Scene {
  bounds: Box;
  /** Hauteur à l'écran de la partie utile du dessin. */
  height: number;
  bubble: { width: number; height: number };
  /** Élément à montrer ; null : retour au coin habituel. */
  target: Box | null;
  home: Home;
  /** Filou ne doit pas bouger : seule sa bulle est replacée. */
  stay: Placement | null;
  current: Placement | null;
}

/**
 * Meilleure place pour la scène. La place actuelle est gardée tant qu'elle reste presque aussi
 * bonne : il ne fait pas les cent pas pour quelques pixels.
 */
export function placeGuide({ bounds, height, bubble, target, home, stay, current }: Scene): Placement {
  const s = height / ART.crop.height;
  const half = ART.halfBody * s;
  const body = ART.body * s;
  /** Demi-largeur du dessin entier, bras tendu compris. */
  const wide = (ART.crop.width / 2) * s;
  const obstacles = findObstacles();
  const xMin = bounds.left + wide;
  const xMax = bounds.right - wide;
  const floorMin = bounds.top + body;
  const floorMax = bounds.bottom - (ART.crop.y + ART.crop.height - ART.floor) * s;

  const homeSpot = {
    x: home === 'left' ? window.innerWidth * 0.4 + bubble.width / 2 : bounds.right - wide - (home === 'high' ? 24 : 0),
    floor: home === 'right' ? floorMax : bounds.bottom - window.innerHeight * (home === 'high' ? 0.3 : 0.22),
  };

  /** Coût d'une place : cible cachée surtout, puis boutons et cartes, puis éloignement. */
  const cost = (x: number, floor: number, pos: BubblePos) => {
    const me = { left: x - half, right: x + half, top: floor - body, bottom: floor };
    const gapX = BUBBLE_GAP;
    let bx = x - bubble.width / 2;
    let by = me.top - BUBBLE_GAP - bubble.height;
    if (pos === 'below') by = me.bottom + BUBBLE_GAP;
    if (pos === 'left' || pos === 'right') {
      bx = pos === 'left' ? me.left - gapX - bubble.width : me.right + gapX;
      by = me.top;
    }
    bx = clamp(bx, bounds.left, bounds.right - bubble.width);
    by = clamp(by, bounds.top, bounds.bottom - bubble.height);
    const balloon = { left: bx, top: by, right: bx + bubble.width, bottom: by + bubble.height };

    let total = { above: 0, left: 40, right: 40, below: 60 }[pos];
    // Bulle ramenée dans l'écran par-dessus lui.
    const over = area(me, balloon);
    if (over > 0) total += 600 + over * 0.1;
    for (const part of [me, balloon]) {
      for (const o of obstacles) total += area(part, o.box) * o.weight;
      if (target) {
        const hidden = area(part, target);
        if (hidden > 0) total += 800 + (2000 * hidden) / Math.min(size(part), size(target));
      }
    }
    let point: Placement['point'] = null;
    if (target) {
      const cx = (target.left + target.right) / 2;
      const cy = (target.top + target.bottom) / 2;
      const side = cx < x ? 'gauche' : 'droite';
      const tipX = x + (side === 'gauche' ? -1 : 1) * ART.reach * s;
      // Écart entre le doigt et le bord de la cible tourné vers lui.
      const edge = side === 'gauche' ? target.right + GAP : target.left - GAP;
      total += Math.abs(tipX - edge) * 2;
      // À gauche de l'écran il regarde à droite, et inversement.
      if ((side === 'droite') !== x < window.innerWidth / 2) total += BACK_TURNED;
      // Bras levé ou baissé : celui qui vise le mieux la cible.
      const aim = (['haut', 'bas'] as const)
        .map((way) => {
          const tipY = floor - ART.hand[way] * s;
          /** De combien la cible est du bon côté du doigt (au-dessus pour « haut »). */
          const ahead = way === 'haut' ? tipY - cy : cy - tipY;
          const wrong = ahead < -(target.bottom - target.top) / 2 ? WRONG_WAY : 0;
          return { way, miss: Math.abs(ahead - ART.lean * s) * 2 + wrong };
        })
        .reduce((a, b) => (b.miss < a.miss ? b : a));
      total += aim.miss;
      point = `${aim.way}-${side}`;
    } else {
      total += Math.hypot(x - homeSpot.x, floor - homeSpot.floor) * 0.8;
    }
    const placement: Placement = { x, floor, bubble: pos, bx, by, tail: clamp(x - bx, 24, bubble.width - 24), point };
    return { placement, total };
  };

  let spots: { x: number; floor: number }[];
  if (stay) {
    spots = [stay];
  } else if (target) {
    const cy = (target.top + target.bottom) / 2;
    // Hauteurs idéales bras levé (cible un peu au-dessus du doigt) et bras baissé.
    const ideal = cy + (ART.hand.haut + ART.lean) * s;
    const lower = cy + (ART.hand.bas - ART.lean) * s;
    // À droite puis à gauche de la cible, à la bonne hauteur puis un peu plus haut ou plus bas.
    const xs = [target.right + GAP + ART.reach * s, target.left - GAP - ART.reach * s];
    xs.push(xs[0] + body * 0.6, xs[1] - body * 0.6);
    const floors = [ideal, lower, ideal + body * 0.5, lower - body * 0.5, target.top - GAP, target.bottom + GAP + body, floorMax];
    // Cible dans une fenêtre : se tenir à côté d'elle est aussi possible.
    const panel = document.querySelector('[data-tuto]')?.closest(PANELS)?.getBoundingClientRect();
    if (panel) xs.push(panel.right + wide, panel.left - wide);
    spots = xs.flatMap((x) => floors.map((floor) => ({ x, floor })));
    // Cible très large ou très haute : les coins de l'écran restent possibles.
    for (const x of [xMin, xMax]) spots.push({ x, floor: floorMax }, { x, floor: floorMin });
  } else {
    spots = [homeSpot, { x: xMax, floor: floorMax }, { x: xMin, floor: floorMax }, { x: xMax, floor: floorMin + bubble.height }];
  }

  const inside = (p: { x: number; floor: number }) => ({ x: clamp(p.x, xMin, xMax), floor: clamp(p.floor, floorMin, floorMax) });
  const positions: BubblePos[] = ['above', 'left', 'right', 'below'];
  const best = (list: { x: number; floor: number }[]) =>
    list
      .map(inside)
      .flatMap((p) => positions.map((pos) => cost(p.x, p.floor, pos)))
      .reduce((a, b) => (b.total < a.total ? b : a));

  const found = best(spots);
  if (!stay && current) {
    const kept = best([current]);
    if (kept.total <= found.total + 90) return kept.placement;
  }
  return found.placement;
}
