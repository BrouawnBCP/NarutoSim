// Kéro, le crapaud scribe : mascotte originale du tutoriel (SVG dessiné ici, aucune image officielle).
// Il cligne des yeux et se balance doucement ; tout s'arrête si l'utilisateur réduit les animations.

export function Mascotte({ taille = 84, parle = false }: { taille?: number; parle?: boolean }) {
  return (
    <svg className={`tuto-kero${parle ? ' parle' : ''}`} width={taille} height={taille} viewBox="0 0 100 100" aria-hidden="true">
      {/* Ombre */}
      <ellipse cx="50" cy="94" rx="30" ry="4" fill="#140e16" opacity="0.25" />
      <g className="tuto-kero-corps">
        {/* Corps */}
        <path d="M18 78 C 14 56, 26 40, 50 40 C 74 40, 86 56, 82 78 C 78 90, 22 90, 18 78 Z" fill="#7fae5a" stroke="#140e16" strokeWidth="3" />
        <path d="M30 80 C 30 64, 70 64, 70 80 C 64 86, 36 86, 30 80 Z" fill="#f3e6c4" stroke="#140e16" strokeWidth="2" />
        {/* Tête et yeux globuleux */}
        <path d="M22 48 C 20 30, 34 22, 50 24 C 66 22, 80 30, 78 48 C 70 54, 30 54, 22 48 Z" fill="#7fae5a" stroke="#140e16" strokeWidth="3" />
        <circle cx="34" cy="26" r="11" fill="#7fae5a" stroke="#140e16" strokeWidth="3" />
        <circle cx="66" cy="26" r="11" fill="#7fae5a" stroke="#140e16" strokeWidth="3" />
        <g className="tuto-kero-yeux">
          <circle cx="34" cy="26" r="6.5" fill="#fff4de" />
          <circle cx="66" cy="26" r="6.5" fill="#fff4de" />
          <circle cx="35.5" cy="27" r="3.4" fill="#140e16" />
          <circle cx="64.5" cy="27" r="3.4" fill="#140e16" />
        </g>
        {/* Bandeau de scribe (tissu rouge, sans symbole) */}
        <path d="M22 38 C 36 33, 64 33, 78 38 L 77 44 C 64 39, 36 39, 23 44 Z" fill="#a3241c" stroke="#140e16" strokeWidth="2" />
        <path d="M77 40 L 90 34 L 88 42 Z" fill="#a3241c" stroke="#140e16" strokeWidth="1.5" />
        {/* Joues et bouche */}
        <circle cx="30" cy="46" r="3" fill="#e9877a" opacity="0.8" />
        <circle cx="70" cy="46" r="3" fill="#e9877a" opacity="0.8" />
        <path className="tuto-kero-bouche" d="M42 47 C 46 51, 54 51, 58 47" fill="none" stroke="#140e16" strokeWidth="2.5" strokeLinecap="round" />
        {/* Rouleau tenu dans la patte */}
        <g transform="rotate(-18 76 66)">
          <rect x="66" y="60" width="22" height="11" rx="2" fill="#fff4de" stroke="#140e16" strokeWidth="2" />
          <rect x="63" y="58" width="5" height="15" rx="2" fill="#c98a3a" stroke="#140e16" strokeWidth="1.5" />
          <rect x="86" y="58" width="5" height="15" rx="2" fill="#c98a3a" stroke="#140e16" strokeWidth="1.5" />
          <path d="M71 64 H 83 M71 67 H 80" stroke="#a3241c" strokeWidth="1.5" />
        </g>
        <ellipse cx="70" cy="72" rx="7" ry="5" fill="#7fae5a" stroke="#140e16" strokeWidth="2" />
        <ellipse cx="28" cy="72" rx="6" ry="5" fill="#7fae5a" stroke="#140e16" strokeWidth="2" />
      </g>
    </svg>
  );
}
