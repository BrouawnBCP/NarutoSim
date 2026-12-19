// Éléments communs au lancer de dés et à la fin de partie : fonds aux couleurs des Leaders,
// dés en volume et bateau pirate en pixel art qui vogue vers le gagnant.

import { useEffect, useRef, type CSSProperties } from 'react';
import { getCard } from '../cards/cardData';

const TINTS: Record<string, [string, string]> = {
  red: ['#c8321f', '#7a1710'],
  green: ['#1f8f5a', '#0e5138'],
  blue: ['#1f6fc4', '#123d75'],
  purple: ['#7b3aa8', '#40195f'],
  black: ['#6b6f85', '#23252f'],
  yellow: ['#d9a416', '#8a5a08'],
};

/** Variables CSS du côté d'un joueur : les couleurs de son Leader (bicolore : une de chaque). */
export function leaderTint(leader: string | undefined): CSSProperties {
  const colors = (getCard(leader ?? '')?.colors ?? []).map((c) => TINTS[c.toLowerCase()]).filter(Boolean);
  const [c1, c2] = colors.length > 1 ? [colors[0][0], colors[1][0]] : colors.length ? colors[0] : ['#2b3a7a', '#141c46'];
  return { '--c1': c1, '--c2': c2 } as CSSProperties;
}

const PIPS: Record<number, number[]> = {
  1: [5],
  2: [3, 7],
  3: [3, 5, 7],
  4: [1, 3, 7, 9],
  5: [1, 3, 5, 7, 9],
  6: [1, 3, 4, 6, 7, 9],
};
/** Place de chaque face sur le cube, et rotation qui l'amène devant le joueur. */
const FACE: Record<number, string> = { 1: 'rotateY(0deg)', 2: 'rotateY(90deg)', 3: 'rotateX(90deg)', 4: 'rotateX(-90deg)', 5: 'rotateY(-90deg)', 6: 'rotateY(180deg)' };
const SHOW: Record<number, [number, number]> = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };

/** Dé lancé : il culbute tant que `rolling`, puis retombe sur `value`. */
export function Die({ value, rolling, side }: { value: number; rolling: boolean; side: 'left' | 'right' }) {
  const cube = useRef<HTMLDivElement>(null);
  const jet = useRef<HTMLDivElement>(null);
  const way = side === 'left' ? 1 : -1;
  const [x, y] = SHOW[value] ?? SHOW[1];
  const pose = `rotateX(${x}deg) rotateY(${y}deg) rotateZ(0deg)`;

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (rolling) {
      const spin = cube.current?.animate(
        [{ transform: 'rotateX(0deg) rotateY(0deg) rotateZ(0deg)' }, { transform: `rotateX(720deg) rotateY(${360 * way}deg) rotateZ(${360 * way}deg)` }],
        { duration: 900, iterations: Infinity },
      );
      const hop = jet.current?.animate(
        [{ translate: '0 0' }, { translate: `${-22 * way}px -70px`, easing: 'ease-in' }, { translate: '0 0' }],
        { duration: 620, iterations: Infinity, easing: 'ease-out' },
      );
      return () => {
        spin?.cancel();
        hop?.cancel();
      };
    }
    // Retombée : dernière culbute et deux rebonds de plus en plus bas.
    cube.current?.animate([{ transform: `rotateX(${x - 720}deg) rotateY(${y - 360 * way}deg) rotateZ(${180 * way}deg)` }, { transform: pose }], {
      duration: 900,
      easing: 'cubic-bezier(.15,.6,.25,1)',
    });
    jet.current?.animate(
      [{ translate: `${-60 * way}px -90px` }, { translate: `${-24 * way}px 8px`, offset: 0.45 }, { translate: `${-10 * way}px -28px`, offset: 0.68 }, { translate: '0 0' }],
      { duration: 900 },
    );
  }, [rolling, value, way, x, y, pose]);

  return (
    <div className="die3d" role="img" aria-label={rolling ? 'Dé en train de rouler' : `Dé : ${value}`}>
      <div className="die-throw" ref={jet}>
        <div className="die-tilt">
          <div className="die-cube" ref={cube} style={{ transform: pose }}>
            {[1, 2, 3, 4, 5, 6].map((v) => (
              <div key={v} className={`die-face${v === 1 ? ' ace' : ''}`} style={{ transform: `${FACE[v]} translateZ(var(--half))` }}>
                {PIPS[v].map((p) => (
                  <i key={p} style={{ gridArea: `${Math.ceil(p / 3)} / ${((p - 1) % 3) + 1}` }} />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
      <span className="die-shadow" />
    </div>
  );
}

/* Bateau : une lettre = un pixel. */
const PIXELS = [
  '...............K................',
  '...............KRRRR............',
  '...............KRRRRRR..........',
  '...............KRRR.............',
  '...............K................',
  '.........WWWWWWKWWWWWWW.........',
  '........WWWWWWWKWWWWWWWW........',
  '........WWWWKKKKKKKWWWWW........',
  '.......WWWWKKKKKKKKKWWWWW.......',
  '.......WWWWKWWKKKWWKWWWWW.......',
  '.......WWWWKKKKWKKKKWWWWW.......',
  '........WWWWKKKKKKKWWWWW........',
  '........SWWWWKWKWKWWWWWS........',
  '.........SSWWWWWWWWWSSS.........',
  '...............K................',
  '.YY............K...........YY...',
  '.BBY...........K..........YBB...',
  '.BBBYYYYYYYYYYYYYYYYYYYYYYBBB...',
  '..BBBBBBBBBBBBBBBBBBBBBBBBBBB...',
  '..BBBDDBBBDDBBBDDBBBDDBBBBBB....',
  '...BBDDBBBDDBBBDDBBBDDBBBBB.....',
  '....bbbbbbbbbbbbbbbbbbbbbbb.....',
  '.....bbbbbbbbbbbbbbbbbbbbb......',
];
const COLORS: Record<string, string> = { K: '#1a1024', R: '#e0381b', W: '#f6efdc', S: '#cdbf9d', Y: '#f2b84b', B: '#8a4a22', b: '#5a2d16', D: '#241008', C: '#bfeeff' };
const FOAM = ['C..C...CC....C..CC....C...C..C..', '.CCCCC...CCCC..CCCCCC..CCCC.CCC.'];

const pixels = (rows: string[], top: number) =>
  rows.flatMap((row, y) =>
    [...row].map((c, x) => (COLORS[c] ? <rect key={`${x}-${y}`} x={x} y={y + top} width="1.02" height="1.02" fill={COLORS[c]} /> : null)),
  );

/** Au centre tant que le gagnant n'est pas connu, puis il navigue vers lui. */
export function PirateShip({ toward }: { toward: 'left' | 'right' | null }) {
  return (
    <div className={`pirate-ship${toward ? ` to-${toward}` : ''}`} aria-hidden="true">
      <div className="ship-facing">
        <svg viewBox="0 0 32 25" shapeRendering="crispEdges">
          {pixels(PIXELS, 0)}
          <g className="ship-foam">{pixels(FOAM, 23)}</g>
        </svg>
      </div>
    </div>
  );
}
