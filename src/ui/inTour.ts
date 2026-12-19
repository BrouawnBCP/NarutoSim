// Visite guidée en cours : une fenêtre modale passerait au-dessus de la mascotte et la rendrait
// inerte, les dialogues s'ouvrent donc sans l'être.

import { createContext, useContext, useEffect, type RefObject } from 'react';

export const InTour = createContext(false);

/** Ouvre le dialogue à son apparition (modal, sauf pendant une visite guidée). */
export function useDialogOpen(dialog: RefObject<HTMLDialogElement>): void {
  const inTour = useContext(InTour);
  useEffect(() => {
    if (inTour) dialog.current?.show();
    else dialog.current?.showModal();
  }, [dialog, inTour]);
}
