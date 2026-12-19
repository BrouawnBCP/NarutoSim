// La mascotte du tutoriel (petit pirate original) et sa bulle de manga. Elle va à côté de ce qu'il
// faut montrer (guidePlacement.ts), en marchant ou en courant (guideMotion.ts) ; ses animations sont
// jouées par GuideSprite.tsx.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { planTrip, type Trip } from './guideMotion';
import { ART, findTarget, placeGuide, type Home, type Placement } from './guidePlacement';
import { GuideSprite, type Clip } from './GuideSprite';

/** Intervalle entre deux regards sur l'écran. */
const LOOK_MS = 150;
/** Nouvelle étape : le temps de savoir où aller avant de parler. */
const SETTLE_MS = 450;
/** En deçà de cette distance (px), il se décale sans marcher. */
const STEP_PX = 40;
/** Temps pendant lequel il lève le doigt (ampoule) après une explication. */
const IDEA_MS = 2200;
/** Sans rien à faire pendant ce temps, il s'assoit. */
const REST_MS = 6000;

const stillPlease = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Trajet en cours : l'animation du moment. */
type Walk = { clip: Clip } | null;
/**
 * La mascotte et sa bulle. Le texte s'écrit lettre par lettre (il parle pendant ce temps) ;
 * `shout` : exclamation courte (« Super ! ») ; `oops` : mauvais clic ; `pointing` : va montrer ce
 * qui brille ; `thinking` : l'adversaire ou les règles jouent ; `tip` : explication à retenir ;
 * `home` : coin où il se tient quand il n'y a rien à montrer.
 */
export function TutorialGuide({
  text,
  shout,
  oops,
  pointing,
  thinking,
  tip,
  home = 'right',
  children,
}: {
  text: string;
  shout?: boolean;
  oops?: boolean;
  pointing?: boolean;
  thinking?: boolean;
  tip?: boolean;
  home?: Home;
  children?: ReactNode;
}) {
  const area = useRef<HTMLElement>(null);
  const sprite = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const still = stillPlease();

  const [place, setPlace] = useState<Placement | null>(null);
  const placeRef = useRef<Placement | null>(null);
  const [walk, setWalk] = useState<Walk>(null);
  /** Assis, ou en train de s'asseoir et de se relever. */
  const [seated, setSeated] = useState(false);
  const [jumped, setJumped] = useState('');
  // Le saut de joie va toujours jusqu'au bout avant qu'il reparte.
  const jumping = !!shout && jumped !== text;

  const [settled, setSettled] = useState('');
  const settling = !shout && !oops && settled !== text;
  useEffect(() => {
    const t = setTimeout(() => setSettled(text), SETTLE_MS);
    return () => clearTimeout(t);
  }, [text]);

  // Lu par le minuteur, qui ne doit pas repartir à zéro à chaque rendu.
  const scene = useRef({ pointing, stay: false, home, jumping, seated });
  scene.current = { pointing, stay: !!(shout || oops || thinking), home, jumping, seated };
  /** Il veut partir mais doit d'abord se relever. */
  const [leaving, setLeaving] = useState(false);
  const walkTimers = useRef<number[]>([]);
  const gliding = useRef<Animation | null>(null);  const seen = useRef('');

  const move = useCallback((next: Placement) => {
    placeRef.current = next;
    setPlace(next);
  }, []);

  const halt = useCallback(() => {
    walkTimers.current.forEach(window.clearTimeout);
    walkTimers.current = [];
    gliding.current?.cancel();
    gliding.current = null;
  }, []);

  /** Marche ou course jusqu'à la nouvelle place, au rythme du dessin. */
  const travel = useCallback(
    (me: HTMLElement, root: DOMRect, next: Placement) => {
      // Départ de là où il en est (un trajet peut être interrompu).
      const box = me.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const floor = box.top + ((ART.floor - ART.crop.y) / ART.crop.height) * box.height;
      const dx = next.x - x;
      const side = (Math.abs(dx) > 8 ? dx > 0 : next.x < window.innerWidth / 2) ? 'droite' : 'gauche';
      const trip: Trip = planTrip(Math.hypot(dx, next.floor - floor), box.height, side);
      halt();
      move(next);
      gliding.current = me.animate(
        trip.path.map(({ offset, done }) => ({
          offset,
          left: `${x + dx * done - root.left}px`,
          top: `${floor + (next.floor - floor) * done - root.top}px`,
        })),
        { duration: trip.ms, easing: 'linear', fill: 'forwards' },
      );
      setWalk({ clip: trip.run ? `course-${side}` : `marche-${side}` });
      if (trip.run) walkTimers.current.push(window.setTimeout(() => setWalk({ clip: `arret-${side}` }), trip.releaseMs));
      walkTimers.current.push(
        window.setTimeout(() => {
          halt();
          setWalk(null);
        }, trip.ms),
      );
    },
    [halt, move],
  );

  const look = useCallback(() => {
    const root = area.current;
    const me = sprite.current;
    const balloon = bubble.current;
    if (!root || !me || !balloon) return;
    const now = scene.current;
    const bounds = root.getBoundingClientRect();
    const current = placeRef.current;
    const stay = now.stay ? current : null;
    const next = placeGuide({
      bounds,
      height: me.offsetHeight,
      bubble: { width: balloon.offsetWidth, height: balloon.offsetHeight },
      target: now.pointing && !stay ? findTarget() : null,
      home: now.home,
      stay,
      current,
    });
    if (!current) {
      // Première apparition : il part hors de l'écran, par le bord le plus proche, et entre à pied.
      const right = next.x > bounds.left + bounds.width / 2;
      move({ ...next, x: right ? window.innerWidth + me.offsetWidth : -me.offsetWidth });
      return;
    }
    const distance = Math.hypot(next.x - current.x, next.floor - current.floor);
    if (distance < 1) {
      setLeaving(false);
      if (JSON.stringify(next) !== JSON.stringify(current)) move(next);
      return;
    }
    // Vue deux fois de suite : une cible qui ne fait que passer ne provoque pas d'aller-retour.
    const key = `${Math.round(next.x / 8)} ${Math.round(next.floor / 8)}`;
    const stable = key === seen.current;
    seen.current = key;
    if (!stable || now.jumping) return;
    // En route, une retouche de quelques pixels attendra l'arrivée.
    if (distance < STEP_PX && walkTimers.current.length) return;
    if (distance < STEP_PX || stillPlease()) {
      halt();
      setWalk(null);
      return move(next);
    }
    if (now.seated) return setLeaving(true);
    setLeaving(false);
    travel(me, bounds, next);
  }, [halt, move, travel]);

  // Avant l'affichage : la nouvelle bulle ne se voit pas à une mauvaise place.
  useLayoutEffect(() => look(), [look, text, shout, oops, thinking]);
  useEffect(() => {
    const timer = window.setInterval(look, LOOK_MS);
    return () => window.clearInterval(timer);
  }, [look]);
  useEffect(() => halt, [halt]);

  const hidden = !place || !!walk || leaving || settling;

  const [shown, setShown] = useState(0);
  useEffect(() => setShown(0), [text]);
  useEffect(() => {
    if (hidden) return;
    // Minuteur (et non requestAnimationFrame) : continue dans un onglet en arrière-plan.
    const t = setInterval(() => setShown((n) => (n >= text.length ? n : n + 2)), 28);
    return () => clearInterval(t);
  }, [text, hidden]);
  const talking = shown < text.length;

  /** Texte dont l'ampoule a déjà été montrée. */
  const [ideaDone, setIdeaDone] = useState('');
  const pointed = pointing ? place?.point : null;
  const idea = !!tip && !pointed && !talking && ideaDone !== text;
  useEffect(() => {
    if (!idea) return;
    const t = setTimeout(() => setIdeaDone(text), IDEA_MS);
    return () => clearTimeout(t);
  }, [idea, text]);

  const calm = !hidden && !shout && !oops && !thinking && !talking && !pointed && !idea;
  const [rested, setRested] = useState(false);
  useEffect(() => {
    setRested(false);
    if (!calm) return;
    const t = setTimeout(() => setRested(true), REST_MS);
    return () => clearTimeout(t);
  }, [calm, text]);
  const sit = calm && rested;
  useEffect(() => {
    if (sit) setSeated(true);
  }, [sit]);

  // Tourné vers le milieu de l'écran : les dessins « -miroir » regardent à gauche.
  const mirror = place && place.x > window.innerWidth / 2 ? '-miroir' : '';
  const clip: Clip =
    seated && !sit ? `releve${mirror}`
    : sit ? `assoit-sol${mirror}`
    : walk ? walk.clip
    : shout ? `bravo${mirror}`
    : oops ? `oups${mirror}`
    : thinking ? `reflexion${mirror}`
    : hidden ? `repos${mirror}`
    : pointed ? `montre-${pointed}`
    : talking ? `parle${mirror}`
    : idea ? `idee${mirror}`
    : `repos${mirror}`;

  const textRef = useRef(text);
  textRef.current = text;
  const onEnd = useCallback((done: Clip) => {
    if (done.startsWith('releve')) setSeated(false);
    if (done.startsWith('bravo')) setJumped(textRef.current);
  }, []);

  const origin = area.current?.getBoundingClientRect();
  const at = (x: number, y: number): CSSProperties => ({ left: x - (origin?.left ?? 0), top: y - (origin?.top ?? 0) });

  return (
    <aside ref={area} className="tuto-guide">
      <div
        ref={bubble}
        key={text}
        className={`manga-bubble${shout ? ' shout' : ''}${hidden ? ' waiting' : ''}${seated ? ' low' : ''}`}
        data-pos={place?.bubble}
        style={place ? ({ ...at(place.bx, place.by), '--tail': `${place.tail}px` } as CSSProperties) : undefined}
        onClick={() => setShown(text.length)}
      >
        {/* Texte complet réservé dès le départ : la bulle ne change pas de taille pendant l'écriture. */}
        <p aria-hidden="true">
          {text.slice(0, shown)}
          <span className="unwritten">{text.slice(shown)}</span>
        </p>
        <p className="sr-only" role="status">
          {text}
        </p>
        {children}
      </div>
      <div
        ref={sprite}
        data-pose={clip}
        data-facing={mirror ? 'gauche' : 'droite'}
        className="guide-sprite"
        style={
          place
            ? {
                ...at(place.x, place.floor),
                aspectRatio: `${ART.crop.width} / ${ART.crop.height}`,
                // Le point de pose : au milieu, au niveau des pieds.
                translate: `-50% -${((ART.floor - ART.crop.y) / ART.crop.height) * 100}%`,
              }
            : { aspectRatio: `${ART.crop.width} / ${ART.crop.height}`, visibility: 'hidden' }
        }
        aria-hidden="true"
      >
        <GuideSprite clip={clip} still={still} onEnd={onEnd} />
      </div>
    </aside>
  );
}
