// Bandeau de début de tour (maquette docs/maquettes/bandeau-tour.html, variante B retenue) : un
// parchemin s'ouvre du milieu vers les bords, deux rouleaux s'écartant jusqu'aux bords de la table,
// reste affiché un instant, puis les deux rouleaux reviennent ensemble et le referment au milieu.
// Même papier et même rouleau que les menus de la partie. Mouvement réduit : simple fondu.

import { useEffect, useRef } from 'react';
import { mouvementReduit } from './animations';

const LARGEUR = 1280;
const ROUL = 26;
/** Durées (ms) : ouverture, pause, fermeture. */
export const DUREES_BANDEAU = { ouverture: 380, pause: 1000, fermeture: 340 };

const PAPIER =
  'radial-gradient(ellipse at 30% 20%, rgba(255,255,255,.55), transparent 60%), linear-gradient(180deg, #fbf4de 0%, #f4e7c4 55%, #ead9ad 100%)';
const ROULEAU = 'linear-gradient(90deg, #8f6c12 0%, #d8b24a 22%, #f6dc84 42%, #e5c25a 62%, #b38b22 85%, #7c5a0c 100%)';
const EMBOUT = 'linear-gradient(90deg, #4a0f19 0%, #8d2434 25%, #c44a58 45%, #9b2a3a 70%, #4a0f19 100%)';

function Rouleau({ refEl }: { refEl: React.RefObject<HTMLDivElement> }) {
  const embout = { position: 'absolute' as const, left: -4, right: -4, height: 12, borderRadius: 6, background: EMBOUT, boxShadow: '0 1px 2px rgba(0,0,0,.4)' };
  return (
    <div
      ref={refEl}
      style={{ position: 'absolute', top: -9, bottom: -9, left: -ROUL, width: ROUL, borderRadius: 8, background: ROULEAU, boxShadow: '2px 0 6px rgba(60,40,10,.5)', opacity: 0 }}
    >
      <div style={{ ...embout, top: -6 }} />
      <div style={{ ...embout, bottom: -6 }} />
    </div>
  );
}

export function BandeauTour({ titre, accent, sous, couleur, onFin }: { titre: string; accent: string; sous: string; couleur: string; onFin: () => void }) {
  const voile = useRef<HTMLDivElement>(null);
  const papier = useRef<HTMLDivElement>(null);
  const rg = useRef<HTMLDivElement>(null);
  const rd = useRef<HTMLDivElement>(null);
  const fin = useRef(onFin);
  fin.current = onFin;

  useEffect(() => {
    const { ouverture, pause, fermeture } = DUREES_BANDEAU;
    const total = ouverture + pause + fermeture;
    const anims: Animation[] = [];
    const anim = (el: HTMLElement | null, kf: Keyframe[], o: KeyframeAnimationOptions) => {
      if (el) anims.push(el.animate(kf, { fill: 'forwards', ...o }));
    };
    anim(voile.current, [{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: total });
    if (mouvementReduit()) {
      anim(papier.current, [{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: total });
    } else {
      const sortie = 'cubic-bezier(.2,.8,.2,1)';
      const entree = 'cubic-bezier(.6,0,.8,.4)';
      const milieu = LARGEUR / 2;
      // Ouverture : du milieu vers les bords.
      anim(papier.current, [{ clipPath: 'inset(0 50% 0 50%)' }, { clipPath: 'inset(0 0% 0 0%)' }], { duration: ouverture, easing: sortie });
      anim(rg.current, [{ transform: `translateX(${milieu}px)` }, { transform: `translateX(${ROUL}px)` }], { duration: ouverture, easing: sortie });
      anim(rd.current, [{ transform: `translateX(${milieu + ROUL}px)` }, { transform: `translateX(${LARGEUR}px)` }], { duration: ouverture, easing: sortie });
      // Fermeture : les deux rouleaux reviennent ensemble au milieu.
      const t = ouverture + pause;
      anim(papier.current, [{ clipPath: 'inset(0 0% 0 0%)' }, { clipPath: 'inset(0 50% 0 50%)' }], { duration: fermeture, delay: t, easing: entree });
      anim(rg.current, [{ transform: `translateX(${ROUL}px)` }, { transform: `translateX(${milieu}px)` }], { duration: fermeture, delay: t, easing: entree });
      anim(rd.current, [{ transform: `translateX(${LARGEUR}px)` }, { transform: `translateX(${milieu + ROUL}px)` }], { duration: fermeture, delay: t, easing: entree });
      for (const r of [rg.current, rd.current]) {
        anim(r, [{ opacity: 0 }, { opacity: 1, offset: 0.02 }, { opacity: 1, offset: 0.98 }, { opacity: 0 }], { duration: total });
      }
    }
    const minuteur = window.setTimeout(() => fin.current(), total + 30);
    return () => {
      window.clearTimeout(minuteur);
      anims.forEach((a) => a.cancel());
    };
  }, []);

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 80 }}>
      <div ref={voile} style={{ position: 'absolute', inset: 0, background: 'rgba(10,5,15,.35)', opacity: 0 }} />
      <div style={{ position: 'absolute', left: 0, top: 296, width: LARGEUR, height: 128 }}>
        <div
          ref={papier}
          style={{
            position: 'absolute', inset: 0, boxSizing: 'border-box', overflow: 'hidden', background: PAPIER, color: '#2b1b12',
            boxShadow: 'inset 0 0 0 5px #f8efd5, inset 0 0 0 7px rgba(107,90,58,.75), inset 0 0 18px rgba(140,110,60,.35)',
            filter: 'drop-shadow(0 10px 18px rgba(10,5,15,.55))', clipPath: 'inset(0 50% 0 50%)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 28,
          }}
        >
          <div
            style={{
              width: 74, height: 74, borderRadius: 10, background: couleur, color: '#fbf4de', fontSize: 44, transform: 'rotate(-6deg)',
              display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `inset 0 0 0 3px #fbf4de, inset 0 0 0 5px ${couleur}`,
            }}
          >
            番
          </div>
          <div>
            <div style={{ fontSize: 50, lineHeight: 1, letterSpacing: 1 }}>
              <span style={{ color: couleur }}>{accent}</span> {titre}
            </div>
            <div style={{ fontSize: 16, color: '#6b5a3a', marginTop: 6 }}>{sous}</div>
          </div>
        </div>
        <Rouleau refEl={rg} />
        <Rouleau refEl={rd} />
      </div>
    </div>
  );
}
