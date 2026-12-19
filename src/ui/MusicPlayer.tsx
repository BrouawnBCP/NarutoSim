import { useEffect, useRef, useState } from 'react';
import { loadSfxPrefs, saveSfxPrefs, sfxPlayCard } from './sfx';

/**
 * Musique de fond pendant les parties. Chaque fichier audio déposé dans `src/assets/music/`
 * est ajouté automatiquement (pas de liste à tenir) ; les pistes s'enchaînent dans un ordre
 * aléatoire. Volume et coupure sont mémorisés dans le navigateur.
 * À côté, le bouton 🔔 règle séparément les effets sonores (voir sfx.ts).
 */
const TRACKS: string[] = Object.values(
  import.meta.glob('../assets/music/*.{mp3,ogg,m4a,wav,webm}', { eager: true, query: '?url', import: 'default' }) as Record<
    string,
    string
  >,
);

// « .v2 » : le son est devenu coupé par défaut ; l'ancienne clé (son actif d'office) est ignorée.
const KEY = 'opsimu.music.v2';

function loadPrefs(): { volume: number; muted: boolean } {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? '');
    if (typeof p.volume === 'number' && typeof p.muted === 'boolean') return p;
  } catch {
    /* préférences absentes ou invalides */
  }
  return { volume: 0.3, muted: true };
}

function shuffled(n: number, avoidFirst?: number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  // Évite de rejouer la même piste juste après la fin d'un tour de liste.
  if (n > 1 && a[0] === avoidFirst) [a[0], a[1]] = [a[1], a[0]];
  return a;
}

/**
 * Lecteur unique pour tout le site : la musique continue quand on change de page (accueil, partie,
 * decks…) et chaque bouton 🔊 pilote le même lecteur, avec les mêmes préférences enregistrées.
 */
let audio: HTMLAudioElement | null = null;
let queue: number[] = [];
let last: number | undefined;

function waitForGesture(): void {
  const resume = () => {
    audio?.play().catch(() => {});
    window.removeEventListener('pointerdown', resume);
    window.removeEventListener('keydown', resume);
  };
  // Les navigateurs bloquent la lecture avant une interaction : on relance au premier clic.
  window.addEventListener('pointerdown', resume);
  window.addEventListener('keydown', resume);
}

function nextTrack(): void {
  if (!audio) return;
  if (!queue.length) queue = shuffled(TRACKS.length, last);
  const i = queue.shift()!;
  last = i;
  audio.src = TRACKS[i];
  audio.play().catch(() => waitForGesture());
}

function applyPrefs(p: { volume: number; muted: boolean }): void {
  if (!audio) return;
  audio.volume = p.volume;
  audio.muted = p.muted || p.volume === 0;
}

function startMusic(): void {
  if (audio || !TRACKS.length) return;
  audio = new Audio();
  applyPrefs(loadPrefs());
  audio.addEventListener('ended', nextTrack);
  audio.addEventListener('error', nextTrack);
  nextTrack();
}

/** `menu` : une ligne par réglage, curseurs toujours visibles (menu Réglages en partie). */
export function MusicPlayer({ menu = false }: { menu?: boolean }) {
  const [prefs, setPrefs] = useState(loadPrefs);
  const [open, setOpen] = useState(false);
  const [sfx, setSfx] = useState(loadSfxPrefs);
  useEffect(() => saveSfxPrefs(sfx), [sfx]);
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(prefs));
    applyPrefs(prefs);
  }, [prefs]);
  useEffect(startMusic, []);
  const nextRef = useRef(nextTrack);
  const silent = prefs.muted || prefs.volume === 0;
  const icon = silent ? '🔇' : prefs.volume < 0.4 ? '🔈' : prefs.volume < 0.75 ? '🔉' : '🔊';
  const sfxSilent = sfx.muted || sfx.volume === 0;
  const sfxVol = sfxSilent ? 0 : Math.round(sfx.volume * 100);

  const sfxSlider = (
    <input
      className="music-volume"
      type="range"
      min={0}
      max={100}
      value={sfxVol}
      onChange={(e) => setSfx({ volume: Number(e.target.value) / 100, muted: false })}
      onPointerUp={() => sfxPlayCard()}
      aria-label="Volume des effets sonores"
      title={`Sons : ${sfxVol} %`}
    />
  );
  const sfxButton = (
    <button
      className="music-toggle"
      onClick={() => {
        setSfx((p) => ({ volume: p.volume === 0 ? 0.7 : p.volume, muted: !sfxSilent }));
      }}
      onMouseEnter={() => setOpen(true)}
      onFocus={() => setOpen(true)}
      title={sfxSilent ? 'Activer les effets sonores' : 'Couper les effets sonores'}
      aria-label={sfxSilent ? 'Activer les effets sonores' : 'Couper les effets sonores'}
    >
      {sfxSilent ? '🔕' : '🔔'}
    </button>
  );
  const musicButton = TRACKS.length > 0 && (
    <button
      className="music-toggle"
      data-shortcut={menu ? 'music' : undefined}
      onClick={() => setPrefs((p) => ({ volume: p.volume === 0 ? 0.3 : p.volume, muted: !silent }))}
      onMouseEnter={() => setOpen(true)}
      onFocus={() => setOpen(true)}
      title={silent ? 'Activer la musique' : 'Couper la musique'}
      aria-label={silent ? 'Activer la musique' : 'Couper la musique'}
    >
      {icon}
    </button>
  );
  const musicSlider = TRACKS.length > 0 && (
    <input
      className="music-volume"
      type="range"
      min={0}
      max={100}
      value={silent ? 0 : Math.round(prefs.volume * 100)}
      onChange={(e) => setPrefs({ volume: Number(e.target.value) / 100, muted: false })}
      aria-label="Volume de la musique"
      title={`Volume : ${silent ? 0 : Math.round(prefs.volume * 100)} %`}
    />
  );
  const nextButton = TRACKS.length > 1 && (
    <button className="music-next" onClick={() => nextRef.current()} title="Musique suivante" aria-label="Musique suivante">
      ⏭
    </button>
  );

  if (menu) {
    return (
      <>
        <div className="music">
          {sfxButton}
          <span className="music-label">Effets</span>
          {sfxSlider}
        </div>
        {TRACKS.length > 0 && (
          <div className="music">
            {musicButton}
            <span className="music-label">Musique</span>
            {musicSlider}
            {nextButton}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="music" onMouseLeave={() => setOpen(false)}>
      {open && sfxSlider}
      {sfxButton}
      {musicButton}
      {open && musicSlider}
      {open && nextButton}
    </div>
  );
}
