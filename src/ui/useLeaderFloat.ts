// Leader qui flotte (animation CSS `leader-float`, voir styles.css) : au survol il se stabilise en
// douceur depuis sa position du moment, et quand la souris part il se remet à flotter.
// Purement visuel.

import { useEffect } from 'react';

const SELECTOR = '.zone-leader .card-slot';

export function useLeaderFloat() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let current: HTMLElement | null = null;

    const release = () => {
      current?.classList.remove('float-still');
      current = null;
    };
    const onOver = (e: MouseEvent) => {
      const slot = e.target instanceof Element ? e.target.closest<HTMLElement>(SELECTOR) : null;
      if (slot === current) return;
      release();
      if (!slot) return;
      const cs = getComputedStyle(slot);
      const from = { translate: cs.translate, rotate: cs.rotate, scale: cs.scale };
      slot.classList.add('float-still');
      current = slot;
      slot.animate([from, { translate: 'none', rotate: 'none', scale: 'none' }], { duration: 450, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' });
    };
    document.addEventListener('mouseover', onOver);
    document.documentElement.addEventListener('mouseleave', release);
    return () => {
      document.removeEventListener('mouseover', onOver);
      document.documentElement.removeEventListener('mouseleave', release);
      release();
    };
  }, []);
}

