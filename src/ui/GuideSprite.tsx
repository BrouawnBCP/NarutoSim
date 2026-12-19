// Dessin animé de Filou, lu image par image dans les planches d'assets/mascotte/planches/ (cases de
// 160 × 224 alignées, durées dans animations.json) : on sait ainsi quand une animation est finie,
// il se relève en jouant à l'envers celle où il s'assoit, et la fin d'une course reprend la planche
// d'arrivée à partir de son relâchement.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ANIMATIONS from '../assets/mascotte/animations.json';
import { ART } from './guidePlacement';

const SHEETS = import.meta.glob<string>('../assets/mascotte/planches/*.webp', { eager: true, query: '?url', import: 'default' });
const CELL = { width: 160, height: 224 };
/** Durée de chaque image quand il se relève (plus vif que pour s'asseoir). */
const RISE_MS = 90;

/**
 * Planches chargées une fois et gardées : une image dessinée sur le canvas ne laisse jamais de vide,
 * contrairement à un fond CSS qui change d'adresse (iPhone : la mascotte disparaissait un instant).
 */
const IMAGES = new Map<string, HTMLImageElement>();
function imageOf(url: string): HTMLImageElement {
  let image = IMAGES.get(url);
  if (!image) {
    image = new Image();
    image.src = url;
    IMAGES.set(url, image);
  }
  return image;
}

type Name = keyof typeof ANIMATIONS;
/** `releve` : se relever ; `arret-…` : fin d'une course. Les `-miroir` regardent à gauche. */
export type Clip = Name | 'releve' | 'releve-miroir' | 'arret-droite' | 'arret-gauche';

/** Jouées une seule fois, puis la dernière image reste. */
const playsOnce = (clip: Clip) => /^(bravo|idee|assoit-sol|releve|arret)/.test(clip);

function sheetOf(clip: Clip) {
  const rising = clip.startsWith('releve');
  const stopping = clip.startsWith('arret');
  const name = clip.replace('releve', 'assoit-sol').replace('arret', 'arrivee') as Name;
  const sheet = ANIMATIONS[name];
  let frames = sheet.dureesMs.map((ms, i) => ({ column: i, ms }));
  if (rising) frames = frames.reverse().map((f) => ({ ...f, ms: RISE_MS }));
  if (stopping) {
    // Les images de course du début ont déjà été jouées en boucle.
    const release = (sheet as { debutRelachementMs?: number }).debutRelachementMs ?? 0;
    let at = 0;
    frames = frames.filter((f) => (at += f.ms) > release);
  }
  return { url: SHEETS[`../assets/mascotte/planches/${name}.webp`], columns: sheet.colonnes, frames };
}

/**
 * `still` : animations réduites, une seule image par pose. `onEnd` : fin d'une animation jouée une
 * seule fois.
 */
export function GuideSprite({ clip, still, onEnd }: { clip: Clip; still: boolean; onEnd: (clip: Clip) => void }) {
  const [at, setAt] = useState({ clip, i: 0 });
  const sheet = sheetOf(clip);
  const once = playsOnce(clip);
  // Changement d'animation : sa première image tout de suite, sans reste de la précédente.
  const index = still ? (once ? sheet.frames.length - 1 : 0) : at.clip === clip ? at.i : 0;

  // Minuteurs (et non requestAnimationFrame) : continue dans un onglet en arrière-plan.
  useEffect(() => {
    const { frames } = sheetOf(clip);
    let i = 0;
    let timer = 0;
    setAt({ clip, i });
    if (still) {
      if (playsOnce(clip)) timer = window.setTimeout(() => onEnd(clip), 0);
    } else {
      const next = () => {
        if (i === frames.length - 1 && playsOnce(clip)) return onEnd(clip);
        i = (i + 1) % frames.length;
        setAt({ clip, i });
        timer = window.setTimeout(next, frames[i].ms);
      };
      timer = window.setTimeout(next, frames[0].ms);
    }
    return () => window.clearTimeout(timer);
  }, [clip, still, onEnd]);

  useEffect(() => {
    for (const url of Object.values(SHEETS)) imageOf(url);
  }, []);

  const column = sheet.frames[Math.min(index, sheet.frames.length - 1)].column;
  const canvas = useRef<HTMLCanvasElement>(null);
  // Avant l'affichage : l'image précédente reste tant que la nouvelle planche n'est pas prête.
  useLayoutEffect(() => {
    const image = imageOf(sheet.url);
    const draw = () => {
      const paint = canvas.current?.getContext('2d');
      if (!paint) return;
      paint.clearRect(0, 0, CELL.width, CELL.height);
      paint.drawImage(image, column * CELL.width, 0, CELL.width, CELL.height, 0, 0, CELL.width, CELL.height);
    };
    if (image.complete && image.naturalWidth) return draw();
    image.addEventListener('load', draw);
    return () => image.removeEventListener('load', draw);
  }, [sheet.url, column]);

  const { crop } = ART;
  return (
    <canvas
      ref={canvas}
      className="guide-frame"
      width={CELL.width}
      height={CELL.height}
      style={{
        width: `${(CELL.width / crop.width) * 100}%`,
        height: `${(CELL.height / crop.height) * 100}%`,
        left: `${(-crop.x / crop.width) * 100}%`,
        top: `${(-crop.y / crop.height) * 100}%`,
      }}
    />
  );
}
