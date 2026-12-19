// Téléphone et tablette : détection et comportements propres à l'écran tactile.

import { useEffect, useState } from 'react';

/** Téléphone tenu à l'horizontale : même condition que dans mobile.css. */
const PHONE_LAYOUT = '(pointer: coarse) and (orientation: landscape) and (max-height: 500px)';

/** Pour les rares différences de contenu (et pas seulement de style) sur téléphone. */
export function usePhoneLayout(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE_LAYOUT).matches);
  useEffect(() => {
    const query = window.matchMedia(PHONE_LAYOUT);
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return phone;
}

/** Écrans figés sur téléphone : seules leurs zones à défilement bougent. */
const FIXED_SCREENS = '.cr-fenetre, .app.game, .app.replays-page, .app.replay-viewer, .app.tutorial-menu, .home, .builder';

/** Appareil dont le pointeur principal est le doigt (un PC à écran tactile n'en fait pas partie). */
export const isTouchDevice = (): boolean => window.matchMedia?.('(pointer: coarse)').matches ?? false;

const LONG_PRESS_MS = 450;

/**
 * Appui long au doigt (l'iPhone n'a pas d'événement « clic droit ») : appelé à chaque début de
 * contact, `fire` ne l'est que si le doigt reste posé sans bouger. Le toucher qui suit est avalé.
 */
export function startLongPress(
  e: { pointerType: string; pointerId: number; clientX: number; clientY: number },
  fire: (x: number, y: number) => void,
): void {
  if (e.pointerType !== 'touch') return;
  const { pointerId, clientX: x, clientY: y } = e;
  const end = () => {
    clearTimeout(timer);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId && Math.hypot(ev.clientX - x, ev.clientY - y) > 10) end();
  };
  const timer = setTimeout(() => {
    end();
    swallowNextClick();
    fire(x, y);
  }, LONG_PRESS_MS);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

/** Au-delà de l'écart qui annule l'appui long : les deux gestes ne se déclenchent jamais ensemble. */
const DRAG_START_PX = 12;
/** Un doigt tient déjà une carte : les autres contacts n'en prennent pas. */
let fingerBusy = false;

/**
 * Glisser au doigt (événements pointeur : le glisser-déposer HTML5 est inutilisable sur iPhone).
 * Rien ne se passe tant que le doigt n'a pas bougé : toucher et appui long restent intacts.
 * La zone touchée doit être en `touch-action: none`, sinon Safari reprend le geste pour défiler.
 * Renvoie de quoi abandonner (l'appui long a pris la main).
 */
export function startTouchDrag(
  e: { pointerType: string; pointerId: number; clientX: number; clientY: number; target: EventTarget },
  on: {
    start: (x: number, y: number) => void;
    move: (x: number, y: number) => void;
    /** `drop` : le doigt s'est levé ; sinon le système a interrompu le geste. */
    end: (x: number, y: number, drop: boolean) => void;
  },
): () => void {
  if (e.pointerType !== 'touch' || fingerBusy) return () => undefined;
  const { pointerId, clientX: x0, clientY: y0 } = e;
  // Sans capture, les mouvements arrivent jusqu'à la fenêtre même si la carte quitte la page.
  const origin = e.target as Element;
  if (origin.hasPointerCapture?.(pointerId)) origin.releasePointerCapture(pointerId);
  let dragging = false;
  const stop = () => {
    fingerBusy = false;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    if (!dragging) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) <= DRAG_START_PX) return;
      dragging = true;
      swallowNextClick();
      on.start(ev.clientX, ev.clientY);
    } else on.move(ev.clientX, ev.clientY);
  };
  const finish = (ev: PointerEvent, drop: boolean) => {
    if (ev.pointerId !== pointerId) return;
    stop();
    if (dragging) on.end(ev.clientX, ev.clientY, drop);
  };
  const up = (ev: PointerEvent) => finish(ev, true);
  const cancel = (ev: PointerEvent) => finish(ev, false);
  fingerBusy = true;
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  return stop;
}

/** Le doigt qui se relève après un appui long ou un glissement ne doit rien actionner. */
function swallowNextClick(): void {
  const stop = (ev: Event) => {
    ev.preventDefault();
    ev.stopPropagation();
  };
  const release = () => {
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('pointercancel', release, true);
    setTimeout(() => window.removeEventListener('click', stop, true), 400);
  };
  window.addEventListener('click', stop, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', release, true);
}

/**
 * Écrans figés : la page ne doit jamais bouger sous le doigt (l'iPhone la fait rebondir
 * même quand tout tient à l'écran). Seules les zones qui ont réellement à défiler le peuvent.
 */
export function lockPageScroll(): void {
  if (!isTouchDevice()) return;
  let startX = 0;
  let startY = 0;
  document.addEventListener(
    'touchstart',
    (e) => {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    },
    { passive: true },
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      // Les écrans de chargement, eux, défilent avec la page.
      if (!document.querySelector(FIXED_SCREENS)) return;
      // Curseur de réglage (volume, replay) : le doigt le déplace.
      if (e.target instanceof HTMLInputElement && e.target.type === 'range') return;
      const vertical = Math.abs(e.touches[0].clientY - startY) >= Math.abs(e.touches[0].clientX - startX);
      for (let el = e.target as Element | null; el && el !== document.body; el = el.parentElement) {
        const style = getComputedStyle(el);
        const overflow = vertical ? style.overflowY : style.overflowX;
        const room = vertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
        if ((overflow === 'auto' || overflow === 'scroll') && room > 1) return;
      }
      if (e.cancelable) e.preventDefault();
    },
    { passive: false },
  );
}

/**
 * iPhone en paysage : le système réserve la même marge des deux côtés, alors que l'encoche n'est
 * que d'un côté. `data-notch` sur <html> dit lequel, pour rendre l'autre à l'affichage.
 */
export function watchNotchSide(): void {
  if (!isTouchDevice()) return;
  const update = () => {
    // 90° : haut du téléphone à gauche ; -90° (ou 270°) : à droite.
    const angle = (window as { orientation?: number }).orientation ?? window.screen.orientation?.angle;
    const side = angle === 90 ? 'left' : angle === -90 || angle === 270 ? 'right' : '';
    document.documentElement.dataset.notch = side;
  };
  update();
  window.addEventListener('orientationchange', update);
  window.addEventListener('resize', update);
}

/** Empêche la mise en veille de l'écran tant que `active` (partie en cours sur téléphone). */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !isTouchDevice() || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    // Le système relâche le verrou quand l'application passe en arrière-plan : repris au retour.
    const request = () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      navigator.wakeLock.request('screen').then(
        (granted) => {
          if (stopped) void granted.release();
          else lock = granted;
        },
        () => undefined, // Refusé (batterie faible…) : l'écran se mettra en veille comme d'habitude.
      );
    };
    request();
    document.addEventListener('visibilitychange', request);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', request);
      void lock?.release();
    };
  }, [active]);
}
