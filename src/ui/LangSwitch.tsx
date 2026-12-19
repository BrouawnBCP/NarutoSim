// Choix de la langue : flottant sur l'accueil, ailleurs rangé dans « Réglages » (en partie) ou dans
// l'en-tête de l'écran. Drapeaux dessinés : Windows n'affiche pas les émojis de drapeaux.

import { useSyncExternalStore } from 'react';
import { getLang, setLang, subscribeLang, type Lang } from '../i18n';
import { SITE_BACKGROUNDS, getBackgroundId, setBackgroundId, subscribeBackground } from './siteBackground';

const FLAGS: { lang: Lang; label: string; flag: JSX.Element }[] = [
  {
    lang: 'fr',
    label: 'Français',
    flag: (
      <svg viewBox="0 0 60 40" aria-hidden="true">
        <path fill="#fff" d="M0 0h60v40H0z" />
        <path fill="#0055a4" d="M0 0h20v40H0z" />
        <path fill="#ef4135" d="M40 0h20v40H40z" />
      </svg>
    ),
  },
  {
    lang: 'en',
    label: 'English',
    flag: (
      <svg viewBox="0 0 60 40" aria-hidden="true">
        <path fill="#012169" d="M0 0h60v40H0z" />
        <path stroke="#fff" strokeWidth="8" d="M0 0l60 40M60 0L0 40" />
        <path stroke="#c8102e" strokeWidth="3" d="M0 0l60 40M60 0L0 40" />
        <path stroke="#fff" strokeWidth="13" d="M30 0v40M0 20h60" />
        <path stroke="#c8102e" strokeWidth="8" d="M30 0v40M0 20h60" />
      </svg>
    ),
  },
];

export function LangSwitch() {
  const current = useSyncExternalStore(subscribeLang, getLang);
  const bg = useSyncExternalStore(subscribeBackground, getBackgroundId);
  return (
    <div className="lang-switch" role="group" aria-label="Language / Langue" translate="no">
      {FLAGS.map((f) => (
        <button
          key={f.lang}
          type="button"
          lang={f.lang}
          className={f.lang === current ? 'on' : undefined}
          aria-pressed={f.lang === current}
          title={f.label}
          aria-label={f.label}
          onClick={(e) => {
            // Sans le focus : la barre d'espace reste le raccourci de fin de tour.
            e.currentTarget.blur();
            setLang(f.lang);
          }}
        >
          {f.flag}
        </button>
      ))}
      <span className="bg-sep" aria-hidden="true" />
      {SITE_BACKGROUNDS.map((b) => (
        <button
          key={b.id}
          type="button"
          className={b.id === bg ? 'bg-pick on' : 'bg-pick'}
          aria-pressed={b.id === bg}
          title={b.name}
          aria-label={b.name}
          style={{ backgroundImage: `url("${b.thumb}")` }}
          onClick={(e) => {
            e.currentTarget.blur();
            setBackgroundId(b.id);
          }}
        />
      ))}
    </div>
  );
}
