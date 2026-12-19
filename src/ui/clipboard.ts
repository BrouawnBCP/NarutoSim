import { tr } from '../i18n';

/** Copie dans le presse-papiers (avec repli si l'API est refusée). */
export async function copyText(text: string, fallbackLabel = 'Copie ce lien :'): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return window.prompt(tr(fallbackLabel), text) !== null;
  }
}
