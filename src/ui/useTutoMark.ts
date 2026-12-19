// Cadre clignotant sur l'élément à cliquer. Attribut `data-tuto` : React ne le gère pas, il survit
// aux rendus ; reposé régulièrement car les boutons apparaissent en cours d'étape.

import { useEffect } from 'react';

export function useTutoMark(selector: string): void {
  useEffect(() => {
    if (!selector) return;
    const clear = (keep: Element[] = []) =>
      document.querySelectorAll<HTMLElement>('[data-tuto]').forEach((el) => !keep.includes(el) && delete el.dataset.tuto);
    const mark = () => {
      const found = [...document.querySelectorAll<HTMLElement>(selector)];
      clear(found);
      for (const el of found) el.dataset.tuto = 'on';
    };
    mark();
    const timer = window.setInterval(mark, 200);
    return () => {
      window.clearInterval(timer);
      clear();
    };
  }, [selector]);
}
