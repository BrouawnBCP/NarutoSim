// Écran d'accueil « Choix du mode » : reprise exacte de docs/maquettes/crepuscule-accueil.dc.html.

import { useEffect, useRef } from 'react';
import cardsFile from '../../../data/cards.json';
import { Scene } from './Scene';
import { clac, clacValider, prechargerSons } from './sons';

export const FOND_ACCUEIL = 'linear-gradient(180deg,#3b2f57 0%,#6d5584 38%,#b58aa3 66%,#e9b493 86%,#f3c99b 100%)';

export type ModeId = 'duel' | 'classe' | 'dojo' | 'libre' | 'decks' | 'lecon' | 'profil';

export interface Mode {
  id: ModeId;
  big: string;
  sub: string;
  desc: string;
}

export const MODES: readonly Mode[] = [
  { id: 'duel', big: 'Duel', sub: 'En ligne', desc: 'Affronte un ami avec ton deck, en direct.' },
  { id: 'classe', big: 'Classé', sub: 'Ranked', desc: 'File d’attente classée : gagne pour faire monter ta cote.' },
  { id: 'dojo', big: 'Dojo', sub: "Contre l'IA", desc: "Entraîne-toi contre l'ordinateur." },
  { id: 'libre', big: 'Libre', sub: 'Les deux camps', desc: 'Joue les deux côtés, règles auto ou bac à sable.' },
  { id: 'decks', big: 'Decks', sub: 'Construire', desc: 'Compose et enregistre tes decks de 50 cartes.' },
  { id: 'lecon', big: 'Leçon', sub: 'Tutoriel', desc: 'Apprends les règles pas à pas.' },
  { id: 'profil', big: 'Profil', sub: 'Compte', desc: 'Ton compte, ton historique de parties et le classement.' },
];

const fichier = cardsFile as unknown as { cards: unknown[]; decks: unknown[] };
const VERSION = `v0.1 · ${fichier.cards.length} cartes · ${fichier.decks.length} decks de démo`;

/** Flèche du menu : pointe crème lumineuse aux ailes évasées, petite volute au centre. */
function Fleche({ bas }: { bas?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="48"
      height="56"
      viewBox="0 0 48 56"
      style={{ transition: 'transform .15s', filter: 'drop-shadow(0 0 5px rgba(255,236,170,.95)) drop-shadow(0 0 12px rgba(255,226,150,.55))', overflow: 'visible' }}
    >
      <g transform={bas ? 'translate(0 56) scale(1 -1)' : undefined}>
      <path
        d="M24 3 C 28 13, 36 24, 46 33 C 39 31, 33 31, 29 34 C 28 40, 30 45, 34 48 C 29 52, 21 50, 21 44 C 21 40, 21 37, 19 34 C 15 31, 9 31, 2 33 C 12 24, 20 13, 24 3 Z"
        fill="#fff6da"
      />
      <path d="M25 17 C 21 20, 21 25, 25 26 C 28 27, 28 31, 24 33" fill="none" stroke="#d9c48f" strokeWidth="2.2" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function FlecheHaut() {
  return <Fleche />;
}

export function FlecheBas() {
  return <Fleche bas />;
}

/** Décor commun aux écrans d'accueil : nuages, soleil cerclé d'encre, traits d'encre. */
export function DecorAccueil() {
  return (
    <svg aria-hidden="true" width="1280" height="720" viewBox="0 0 1280 720" style={{ position: 'absolute', inset: 0 }}>
      <g fill="#fff" opacity="0.12">
        <ellipse cx="260" cy="300" rx="420" ry="26" />
        <ellipse cx="900" cy="230" rx="380" ry="18" />
        <ellipse cx="640" cy="470" rx="560" ry="22" />
        <ellipse cx="1100" cy="520" rx="300" ry="14" />
      </g>
      <circle cx="1000" cy="330" r="210" fill="#f6b46a" opacity="0.55" />
      <circle cx="1000" cy="330" r="210" fill="none" stroke="#1b1320" strokeWidth="10" strokeDasharray="380 40 120 60 260 30" opacity="0.85" />
      <path d="M760 120 C 880 60, 1100 70, 1240 40 L 1250 52 C 1120 96, 940 100, 790 140 Z" fill="#1b1320" opacity="0.8" />
      <path d="M820 600 C 960 560, 1120 590, 1280 560 L 1280 590 C 1120 620, 960 600, 830 618 Z" fill="#1b1320" opacity="0.6" />
    </svg>
  );
}

/** Éventail de deux dos de cartes 忍. */
export function EventailDos() {
  const dos = (left: number, top: number, rot: number, couleur: string) => (
    <div
      style={{
        position: 'absolute', left, top, width: 190, height: 270, borderRadius: 12, background: '#2a1d2e',
        border: '4px solid #fff3dc', transform: `rotate(${rot}deg)`, boxShadow: '0 14px 30px rgba(20,10,30,.45)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <div
        style={{
          width: 120, height: 120, borderRadius: '50%', border: `6px double ${couleur}`, display: 'flex',
          alignItems: 'center', justifyContent: 'center', fontSize: 56, color: couleur,
        }}
      >
        忍
      </div>
    </div>
  );
  return (
    <div style={{ position: 'absolute', left: 880, top: 150, width: 240, height: 340 }}>
      {dos(-40, 20, -14, '#f08a2c')}
      {dos(70, 0, 6, '#f6c23a')}
    </div>
  );
}

/** Bandeau d'encre en haut à gauche, avec son titre lumineux. */
export function BandeauEncre({ titre }: { titre: string }) {
  return (
    <div style={{ position: 'absolute', left: 0, top: 44, width: 720, height: 120 }}>
      <svg aria-hidden="true" width="720" height="120" viewBox="0 0 720 120" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0 }}>
        <path d="M0 34 C 120 22, 300 20, 520 26 S 690 18, 716 30 L 700 44 L 718 52 L 676 70 C 520 92, 300 100, 110 104 L 40 96 L 66 88 L 0 86 Z" fill="#17111a" />
        <path d="M30 40 L 640 36 L 640 40 L 30 46 Z M60 92 L 560 84 L 560 87 L 60 96 Z" fill="#3a2c3f" />
      </svg>
      <div
        style={{
          position: 'absolute', left: 70, top: 20, fontSize: 54, lineHeight: 1, color: '#fff4c4', transform: 'rotate(-3deg)',
          textShadow: '0 0 14px rgba(255,226,120,.75),0 2px 0 #3a2a10', whiteSpace: 'nowrap',
        }}
      >
        {titre}
      </div>
    </div>
  );
}

/** Grand mot dégradé orange → jaune contouré de crème, et son sous-titre. Il « flotte » : zoom et
    dézoom très légers en boucle (crep-flotte), et un petit à-coup à chaque changement (crep-surgit). */
export function GrandMot({ big, sub, onClick }: { big: string; sub: string; onClick?: () => void }) {
  return (
    <div style={{ position: 'absolute', left: 70, top: 240, width: 760, height: 250, transform: 'rotate(-4deg)' }}>
      <div key={big} className="crep-surgit">
      <div className="crep-flotte">
      <div
        style={{ position: 'relative', display: 'inline-block', cursor: onClick ? 'pointer' : undefined }}
        onClick={onClick}
        role={onClick ? 'button' : undefined}
        aria-label={onClick ? `Lancer ${big}` : undefined}
      >
        <div style={{ fontSize: 196, lineHeight: 1, color: '#fff9ec', WebkitTextStroke: '22px #fff9ec', textShadow: '0 18px 26px rgba(40,20,50,.45)' }}>{big}</div>
        <div
          style={{
            position: 'absolute', left: 0, top: 0, fontSize: 196, lineHeight: 1,
            background: 'linear-gradient(100deg,#e2471c 0%,#f28a1d 45%,#f7d21b 100%)', WebkitBackgroundClip: 'text',
            backgroundClip: 'text', color: 'transparent',
          }}
        >
          {big}
        </div>
      </div>
      <div style={{ marginTop: 4, marginLeft: 24, fontSize: 34, color: '#fff', textShadow: '0 2px 0 #3b2a40,0 0 10px rgba(40,20,50,.6)' }}>{sub}</div>
      </div>
      </div>
    </div>
  );
}

/** Bandeau bas avec la description, aligné à droite. */
export function BandeauBas({ texte }: { texte: string }) {
  return (
    <div style={{ position: 'absolute', left: 0, top: 600, width: 1280, height: 64 }}>
      <svg aria-hidden="true" width="1280" height="64" viewBox="0 0 1280 64" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0 }}>
        <path d="M120 8 C 400 2, 900 4, 1280 6 L 1280 58 C 900 62, 420 60, 150 56 L 100 50 L 140 44 L 90 30 Z" fill="#140e16" opacity="0.88" />
      </svg>
      <div style={{ position: 'absolute', right: 48, top: 14, fontSize: 24, color: '#fff' }}>{texte}</div>
    </div>
  );
}

export interface Touche {
  touche: string;
  libelle: string;
  action?: () => void;
}

/** Aide clavier en bas à droite (chaque aide est aussi cliquable). */
export function AideClavier({ touches }: { touches: Touche[] }) {
  return (
    <div style={{ position: 'absolute', right: 40, bottom: 14, display: 'flex', gap: 26, fontSize: 20, color: '#fff', textShadow: '0 2px 4px rgba(0,0,0,.6)' }}>
      {touches.map((t) => (
        <span key={t.touche} className={t.action ? 'crep-aide' : undefined} style={{ display: 'flex', alignItems: 'center', gap: 8 }} onClick={t.action}>
          <span style={{ border: '2px solid #fff', borderRadius: 6, padding: '0 8px', fontSize: 15 }}>{t.touche}</span>
          {t.libelle}
        </span>
      ))}
    </div>
  );
}

export function Accueil({ index, setIndex: changer, choisir: lancer }: { index: number; setIndex: (i: number) => void; choisir: (m: Mode) => void }) {
  const mode = MODES[index];
  const setIndex = (i: number) => {
    if (i !== index) clac();
    changer(i);
  };
  const choisir = (m: Mode) => {
    clacValider();
    lancer(m);
  };
  const precedent = () => setIndex((index + MODES.length - 1) % MODES.length);
  const suivant = () => setIndex((index + 1) % MODES.length);

  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        precedent();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        suivant();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        choisir(mode);
      }
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  });

  useEffect(prechargerSons, []);

  // Molette : vers le bas = mode suivant, vers le haut = précédent. Un cran à la fois (les pavés
  // tactiles envoient des dizaines d'événements par geste).
  const derniereMolette = useRef(0);
  const surMolette = (e: React.WheelEvent) => {
    if (Math.abs(e.deltaY) < 4) return;
    const maintenant = performance.now();
    if (maintenant - derniereMolette.current < 220) return;
    derniereMolette.current = maintenant;
    if (e.deltaY > 0) suivant();
    else precedent();
  };

  return (
    <Scene fond={FOND_ACCUEIL}>
      <div className="crep-ecran" style={{ background: FOND_ACCUEIL }} onWheel={surMolette} onPointerDown={prechargerSons}>
        <DecorAccueil />
        <EventailDos />
        <BandeauEncre titre="Choix du mode" />

        <div style={{ position: 'absolute', right: 40, top: 28, fontSize: 18, color: '#fff', textShadow: '0 2px 6px rgba(30,15,40,.8)' }}>{VERSION}</div>

        <div style={{ position: 'absolute', left: 330, top: 128, zIndex: 3 }}>
          <button className="crep-nav" aria-label="Mode précédent" onClick={precedent}>
            <FlecheHaut />
          </button>
        </div>

        <GrandMot big={mode.big} sub={mode.sub} onClick={() => choisir(mode)} />

        <div style={{ position: 'absolute', left: 330, top: 530, zIndex: 3 }}>
          <button className="crep-nav" aria-label="Mode suivant" onClick={suivant}>
            <FlecheBas />
          </button>
        </div>

        <div style={{ position: 'absolute', left: 40, top: 230, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {MODES.map((m, k) => (
            <div
              key={m.id}
              title={m.big}
              onClick={() => setIndex(k)}
              style={{ width: 10, height: k === index ? 34 : 10, borderRadius: 6, background: '#fff8e6', opacity: k === index ? 1 : 0.5, cursor: 'pointer', transition: 'height .15s' }}
            />
          ))}
        </div>

        <BandeauBas texte={mode.desc} />

        <AideClavier
          touches={[
            { touche: '↑↓', libelle: 'Changer', action: suivant },
            { touche: 'Entrée', libelle: 'Valider', action: () => choisir(mode) },
            { touche: 'Échap', libelle: 'Retour' },
          ]}
        />
      </div>
    </Scene>
  );
}

/** Mode pas encore disponible : même décor, même typographie. */
export function Bientot({ mode, retour }: { mode: Mode; retour: () => void }) {
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Backspace') {
        e.preventDefault();
        retour();
      }
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  }, [retour]);

  return (
    <Scene fond={FOND_ACCUEIL}>
      <div className="crep-ecran" style={{ background: FOND_ACCUEIL }}>
        <DecorAccueil />
        <EventailDos />
        <BandeauEncre titre="Bientôt" />
        <div style={{ position: 'absolute', right: 40, top: 28, fontSize: 18, color: '#fff', textShadow: '0 2px 6px rgba(30,15,40,.8)' }}>{VERSION}</div>
        <GrandMot big={mode.big} sub={`${mode.sub} · bientôt`} />
        <BandeauBas texte="Ce mode arrive bientôt. En attendant, essaie Libre !" />
        <AideClavier touches={[{ touche: 'Échap', libelle: 'Retour', action: retour }]} />
      </div>
    </Scene>
  );
}
