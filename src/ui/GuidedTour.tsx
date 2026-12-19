// Visite guidée d'un vrai écran du site : la mascotte commente, l'élément concerné brille, et les
// clics ailleurs sont bloqués (rien n'est lancé ni enregistré pendant la visite).

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { TourStep } from '../tutorial/tours';
import { usePhoneLayout } from './device';
import { InTour } from './inTour';
import { TutorialGuide } from './TutorialGuide';
import { useTutoMark } from './useTutoMark';

export function GuidedTour({
  steps,
  place,
  onExit,
  children,
}: {
  steps: TourStep[];
  /** Coin où se tient la mascotte, pour ne pas cacher ce qu'elle montre. */
  place: 'left' | 'right' | 'high';
  onExit: () => void;
  children: ReactNode;
}) {
  const [index, setIndex] = useState(0);
  const phone = usePhoneLayout();
  const step = useMemo(() => (phone ? { ...steps[index], ...steps[index].phone } : steps[index]), [steps, index, phone]);
  const last = index === steps.length - 1;
  useTutoMark(step.selector ?? '');

  useEffect(() => {
    const block = (e: Event) => {
      const el = e.target as Element;
      if (el.closest('.tuto-guide, .tour-exit')) return;
      if (e.type === 'click' && step.click && step.selector && el.closest(step.selector)) {
        // L'écran reçoit le clic, puis on avance.
        setTimeout(() => setIndex((i) => i + 1), 500);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    const events = ['click', 'dblclick', 'contextmenu', 'dragstart', 'submit'];
    // Phase de capture : avant les gestionnaires de la page.
    for (const name of events) window.addEventListener(name, block, true);
    return () => events.forEach((name) => window.removeEventListener(name, block, true));
  }, [step]);

  // Sur téléphone, posé à part, il finirait par recouvrir un bouton : il voyage dans la bulle.
  const exit = (
    <button className="tour-exit" onClick={onExit}>
      ✕ Quitter la visite
    </button>
  );
  const next = !step.click && (
    <button
      className="bubble-next"
      onClick={(e) => {
        e.stopPropagation();
        if (last) onExit();
        else setIndex(index + 1);
      }}
    >
      {last ? 'Terminer' : 'Suite ▶'}
    </button>
  );

  return (
    <div className="tutorial-tour">
      <InTour.Provider value={true}>{children}</InTour.Provider>
      {!phone && exit}
      <TutorialGuide text={step.say} pointing={!!step.selector} tip={!step.click} home={place}>
        {phone ? (
          <div className="bubble-actions">
            {exit}
            {next}
          </div>
        ) : (
          next
        )}
      </TutorialGuide>
    </div>
  );
}
