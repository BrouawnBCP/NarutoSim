// Voile « Tourne ton téléphone » : le site se joue en paysage, et l'iPhone ne permet pas de
// l'imposer. Affiché seulement sur un téléphone tenu droit (voir mobile.css).

import { useState } from 'react';

export function RotatePrompt() {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <div className="rotate-prompt" role="alertdialog" aria-labelledby="rotate-title">
      <span className="rotate-phone" aria-hidden="true" />
      <h2 id="rotate-title">Tourne ton téléphone</h2>
      <p>OPSimu se joue à l'horizontale. Pense à désactiver le verrouillage de l'orientation.</p>
      <button onClick={() => setDismissed(true)}>Continuer à la verticale</button>
    </div>
  );
}
