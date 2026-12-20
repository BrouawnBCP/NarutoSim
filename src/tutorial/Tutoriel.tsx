// Mode « Leçon » (chantier F) : tutoriel animé sur la vraie table Crépuscule, en mode assisté.
// Menu des leçons, puis une leçon = une position préparée, une bulle de Kéro par étape, la zone
// visée mise en évidence, une flèche pour les glisser ; l'étape avance sur le bon geste (moteur :
// src/tutorial/moteur.ts). L'adversaire est scripté (src/tutorial/lecons.ts).

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Session } from '../game/history';
import { AideClavier, BandeauBas, BandeauEncre, DecorAccueil, FOND_ACCUEIL } from '../ui/crepuscule/Accueil';
import { Scene, useScene } from '../ui/crepuscule/Scene';
import { Table, type EnLigne } from '../ui/crepuscule/Table';
import { Parchemin } from '../ui/crepuscule/Visuels';
import { LECONS, type Etape, type Lecon } from './lecons';
import { Mascotte } from './Mascotte';
import {
  actionAdverse,
  annuler,
  avancer,
  boutonPret,
  ctxDe,
  debut,
  etapeDe,
  finie,
  jouer,
  jouerAdverse,
  type Progression,
} from './moteur';
import { MOI } from './scenario';

const CLE_FAITES = 'narutosimu.tuto-faites';

function lireFaites(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLE_FAITES) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function Tutoriel({ accueil, dojo }: { accueil: () => void; dojo?: () => void }) {
  const [lecon, setLecon] = useState<number | null>(null);
  const [essai, setEssai] = useState(0);
  const [faites, setFaites] = useState(lireFaites);

  const terminer = (id: string) => {
    if (faites.includes(id)) return;
    const f = [...faites, id];
    localStorage.setItem(CLE_FAITES, JSON.stringify(f));
    setFaites(f);
  };
  const ouvrir = (i: number) => {
    setEssai((e) => e + 1);
    setLecon(i);
  };

  return (
    <>
      <style>{STYLES}</style>
      {lecon === null ? (
        <MenuLecons faites={faites} ouvrir={ouvrir} retour={accueil} />
      ) : (
        <PartieLecon
          key={`${lecon}-${essai}`}
          lecon={LECONS[lecon]}
          index={lecon}
          quitter={() => setLecon(null)}
          recommencer={() => ouvrir(lecon)}
          suivante={lecon + 1 < LECONS.length ? () => ouvrir(lecon + 1) : undefined}
          dojo={dojo}
          terminer={terminer}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Menu des leçons

function MenuLecons({ faites, ouvrir, retour }: { faites: string[]; ouvrir: (i: number) => void; retour: () => void }) {
  const prochaine = Math.max(0, LECONS.findIndex((l) => !faites.includes(l.id)));
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        retour();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        ouvrir(prochaine);
      }
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  });

  return (
    <Scene fond={FOND_ACCUEIL}>
      <div className="crep-ecran" style={{ background: FOND_ACCUEIL }}>
        <DecorAccueil />
        <BandeauEncre titre="Leçons" />
        <Parchemin style={{ left: 60, top: 112, width: 900, zIndex: 5 }} papier={{ padding: '14px 22px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
            <div style={{ fontSize: 26, color: 'var(--encre-rouge)' }}>Le dojo de Kéro</div>
            <div style={{ fontSize: 12, opacity: 0.75 }}>
              {faites.length} / {LECONS.length} leçons terminées
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {LECONS.map((l, i) => {
              const faite = faites.includes(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  className="crep-choix-deck tuto-choix"
                  aria-checked={i === prochaine}
                  role="radio"
                  onClick={() => ouvrir(i)}
                  style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                >
                  <span className="tuto-numero" data-faite={faite ? '1' : undefined}>
                    {faite ? '✓' : i + 1}
                  </span>
                  <span>
                    <span style={{ display: 'block', fontSize: 15 }}>{l.titre}</span>
                    <span style={{ display: 'block', fontSize: 11, opacity: 0.75 }}>{l.resume}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: 12 }}>
            <button className="crep-bouton-principal" onClick={() => ouvrir(prochaine)}>
              {faites.length ? 'Continuer' : 'Commencer'}
            </button>
            <button className="crep-bouton-papier" onClick={retour}>
              Retour
            </button>
          </div>
        </Parchemin>
        <div style={{ position: 'absolute', left: 990, top: 190, width: 250, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, zIndex: 5 }}>
          <div className="crep-etiquette tuto-dit" style={{ padding: '8px 12px', fontSize: 13, lineHeight: 1.35, textAlign: 'center' }}>
            Chaque leçon se joue sur la vraie table : fais le geste demandé pour avancer !
          </div>
          <Mascotte taille={170} />
        </div>
        <BandeauBas texte="12 leçons : toutes les règles, et tous les gestes du simulateur." />
        <AideClavier
          touches={[
            { touche: 'Entrée', libelle: faites.length ? 'Continuer' : 'Commencer', action: () => ouvrir(prochaine) },
            { touche: 'Échap', libelle: 'Retour', action: retour },
          ]}
        />
      </div>
    </Scene>
  );
}

// ---------------------------------------------------------------------------------------------
// Une leçon

function PartieLecon({
  lecon,
  index,
  quitter,
  recommencer,
  suivante,
  dojo,
  terminer,
}: {
  lecon: Lecon;
  index: number;
  quitter: () => void;
  recommencer: () => void;
  suivante?: () => void;
  dojo?: () => void;
  terminer: (id: string) => void;
}) {
  const [p, setPBrut] = useState<Progression>(() => debut(lecon));
  const ref = useRef(p);
  const setP = (q: Progression) => {
    ref.current = q;
    setPBrut(q);
  };
  const [indice, setIndice] = useState<{ texte: string; cle: number } | null>(null);
  const etape = etapeDe(lecon, p);
  const fini = finie(lecon, p);
  const state = p.session.state;

  useEffect(() => setIndice(null), [p.n]);
  useEffect(() => {
    if (fini) terminer(lecon.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fini]);

  // L'adversaire : un geste à la fois, après un délai, abandonné si la table a changé.
  useEffect(() => {
    const s = p.session.state;
    const a = actionAdverse(lecon, s);
    if (!a) return;
    const t = window.setTimeout(() => {
      if (ref.current.session.state === s) setP(jouerAdverse(lecon, ref.current, a));
    }, 1100);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.session.state]);

  // Gestes sur la table sans action du moteur (clic, double-clic, clic droit sur un élément).
  useEffect(() => {
    const dom = etape?.dom;
    if (!dom) return;
    const surGeste = (ev: Event) => {
      const cible = ev.target as Element | null;
      if (!cible?.closest || cible.closest('.tuto-bulle')) return;
      const sel = dom.cible(ctxDe(ref.current.session.state));
      if (sel && trouver(sel).some((el) => el.contains(cible))) setP(avancer(lecon, ref.current));
    };
    document.addEventListener(dom.geste, surGeste, true);
    return () => document.removeEventListener(dom.geste, surGeste, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.n]);

  const enLigne: EnLigne = {
    moi: MOI,
    envoyer: (actions) => {
      let q = ref.current;
      let bloque = false;
      for (const a of actions) {
        const r = jouer(lecon, q, a);
        q = r.p;
        bloque ||= r.bloque;
      }
      setP(q);
      if (bloque) setIndice((i) => ({ texte: etapeDe(lecon, q)?.indice ?? 'Suis la consigne de la bulle.', cle: (i?.cle ?? 0) + 1 }));
    },
    demanderAnnulation: () => setP(annuler(lecon, ref.current)),
  };
  const setSession = (f: (s: Session) => Session) => setP({ ...ref.current, session: f(ref.current.session) });

  return (
    <Table session={p.session} setSession={setSession} accueil={quitter} enLigne={enLigne}>
      {/* Calque « crep-ecran » : police et couleurs d'encre du thème ; il laisse passer les gestes. */}
      <div className="crep-ecran" style={{ position: 'absolute', inset: 0, background: 'none', pointerEvents: 'none', zIndex: 55 }}>
      {!fini && etape && <Guide etape={etape} p={p} />}
      {!fini && etape && (
        <Bulle
          key={p.n}
          etape={etape}
          lecon={lecon}
          index={index}
          n={p.n}
          indice={indice}
          pret={boutonPret(etape, state)}
          valider={() => setP(avancer(lecon, ref.current))}
          recommencer={recommencer}
          quitter={quitter}
        />
      )}
      {fini && (
        <div className="tuto-bulle" style={{ left: 390, top: 210, width: 500 }}>
          <Parchemin rapide style={{ position: 'relative', left: 0, top: 0, width: '100%' }} papier={{ padding: '16px 20px', display: 'flex', gap: 14, alignItems: 'center' }}>
            <Mascotte taille={110} parle />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 28, lineHeight: 1, color: 'var(--encre-rouge)' }}>Leçon terminée !</div>
              <div style={{ fontSize: 13, lineHeight: 1.4 }}>
                {suivante ? `Prochaine leçon : ${LECONS[index + 1].titre}.` : 'Tu as terminé toutes les leçons. Le Dojo t’attend !'}
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {suivante && (
                  <button className="crep-bouton-principal petit" onClick={suivante}>
                    Leçon suivante
                  </button>
                )}
                {!suivante && dojo && (
                  <button className="crep-bouton-principal petit" onClick={dojo}>
                    Aller au Dojo
                  </button>
                )}
                <button className="crep-bouton-papier petit" onClick={quitter}>
                  Leçons
                </button>
                <button className="crep-bouton-papier petit" onClick={recommencer}>
                  Rejouer
                </button>
              </div>
            </div>
          </Parchemin>
        </div>
      )}
      </div>
    </Table>
  );
}

// ---------------------------------------------------------------------------------------------
// Repérage des éléments de la table

interface Cadre {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Sélecteur CSS, ou « titre:Riposte ! » (panneau dont le titre est ce texte), ou « bouton:Garder ». */
function trouver(sel: string): Element[] {
  const racine = document.querySelector('.crep-scene') ?? document;
  if (sel.startsWith('titre:')) {
    const t = sel.slice(6);
    return [...racine.querySelectorAll('.crep-panneau-titre')].filter((e) => e.textContent?.trim() === t).map((e) => e.closest('.crep-panneau') ?? e);
  }
  if (sel.startsWith('bouton:')) {
    const t = sel.slice(7);
    return [...racine.querySelectorAll('button')].filter((e) => e.textContent?.trim() === t && !e.closest('.tuto-bulle'));
  }
  try {
    return [...racine.querySelectorAll(sel)];
  } catch {
    return [];
  }
}

function useCadres(etape: Etape, p: Progression) {
  const { versScene } = useScene();
  const [cadres, setCadres] = useState<{ vise: Cadre[]; de?: Cadre; vers?: Cadre }>({ vise: [] });
  const ref = useRef(p);
  ref.current = p;
  const dernier = useRef('');
  useEffect(() => {
    const cadre = (el: Element): Cadre | null => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      const a = versScene(r.left, r.top);
      const b = versScene(r.right, r.bottom);
      return { x: Math.round(a.x), y: Math.round(a.y), w: Math.round(b.x - a.x), h: Math.round(b.y - a.y) };
    };
    const premier = (sel: string | undefined) => (sel ? trouver(sel).map(cadre).find((c): c is Cadre => !!c) : undefined);
    const maj = () => {
      const c = ctxDe(ref.current.session.state);
      const vise = (etape.vise?.(c) ?? []).flatMap((sel) => (sel ? trouver(sel).map(cadre).filter((x): x is Cadre => !!x) : []));
      const g = etape.glisse?.(c);
      const suivant = { vise, de: premier(g?.[0]), vers: premier(g?.[1]) };
      const json = JSON.stringify(suivant);
      if (json !== dernier.current) {
        dernier.current = json;
        setCadres(suivant);
      }
    };
    maj();
    const t = window.setInterval(maj, 200);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etape]);
  return cadres;
}

/** Halos sur les zones visées et flèche animée du glisser attendu. */
function Guide({ etape, p }: { etape: Etape; p: Progression }) {
  const { vise, de, vers } = useCadres(etape, p);
  const halos = [...vise, ...(de ? [de] : []), ...(vers ? [vers] : [])];
  const centre = (c: Cadre) => ({ x: c.x + c.w / 2, y: c.y + c.h / 2 });
  return (
    <>
      {halos.map((c, i) => (
        <div key={i} className="tuto-halo" style={{ left: c.x - 6, top: c.y - 6, width: c.w + 12, height: c.h + 12 }} />
      ))}
      {de && vers && (() => {
        const a = centre(de);
        const b = centre(vers);
        const mx = (a.x + b.x) / 2;
        const my = Math.min(a.y, b.y) - 60;
        return (
          <>
            <svg aria-hidden="true" width="1280" height="720" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 57 }}>
              <defs>
                <marker id="tuto-pointe" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0 0 L10 5 L0 10 Z" fill="#f7c21b" stroke="#140e16" strokeWidth="1" />
                </marker>
              </defs>
              <path d={`M${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`} fill="none" stroke="#140e16" strokeWidth="7" opacity="0.45" />
              <path className="tuto-trait" d={`M${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`} fill="none" stroke="#f7c21b" strokeWidth="4" markerEnd="url(#tuto-pointe)" />
            </svg>
            <div className="tuto-fantome" style={{ left: a.x, top: a.y, ['--dx' as string]: `${b.x - a.x}px`, ['--dy' as string]: `${b.y - a.y}px` } as CSSProperties} />
          </>
        );
      })()}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// La bulle de Kéro

const LARGEUR_BULLE = 420;
const HAUTEUR_BULLE = 190;

const borne = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** Place la bulle à côté de ce qui est visé, sans le couvrir. */
function placer(etape: Etape, cadres: Cadre[]): { left: number; top: number } {
  if (etape.ou) return { left: etape.ou.x, top: etape.ou.y };
  if (!cadres.length) return { left: 430, top: 250 };
  const x0 = Math.min(...cadres.map((c) => c.x));
  const y0 = Math.min(...cadres.map((c) => c.y));
  const x1 = Math.max(...cadres.map((c) => c.x + c.w));
  const y1 = Math.max(...cadres.map((c) => c.y + c.h));
  const W = LARGEUR_BULLE;
  const H = HAUTEUR_BULLE;
  // Panneaux de droite (Riposte !, Réponse ?, Choisis) : bulle à leur gauche.
  if (x0 > 900) return { left: borne(x0 - W - 30, 20, 860), top: borne(y0, 44, 720 - H - 10) };
  const left = borne((x0 + x1) / 2 - W / 2, 20, 1280 - W - 20);
  if (y0 - H - 24 >= 40) return { left, top: y0 - H - 24 };
  if (y1 + 24 + H <= 710) return { left, top: y1 + 24 };
  // Visé du haut en bas (glisser d'un camp à l'autre) : sur le côté.
  return { left: (x0 + x1) / 2 > 640 ? 20 : 1280 - W - 20, top: 250 };
}

function Texte({ t }: { t: string }) {
  return (
    <>
      {t.split(/\*([^*]+)\*/).map((m, i) => (i % 2 ? <strong key={i} className="tuto-fort">{m}</strong> : m))}
    </>
  );
}

function Bulle({
  etape,
  lecon,
  index,
  n,
  indice,
  pret,
  valider,
  recommencer,
  quitter,
}: {
  etape: Etape;
  lecon: Lecon;
  index: number;
  n: number;
  indice: { texte: string; cle: number } | null;
  pret: boolean;
  valider: () => void;
  recommencer: () => void;
  quitter: () => void;
}) {
  // Position calculée une fois les zones repérées (lue sur les halos déjà affichés).
  const [pos, setPos] = useState<{ left: number; top: number } | null>(etape.ou ? { left: etape.ou.x, top: etape.ou.y } : null);
  const { versScene } = useScene();
  useEffect(() => {
    if (etape.ou) return;
    const t = window.setTimeout(() => {
      const cadres = [...document.querySelectorAll('.tuto-halo')].map((el) => {
        const r = el.getBoundingClientRect();
        const a = versScene(r.left, r.top);
        const b = versScene(r.right, r.bottom);
        return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
      });
      setPos(placer(etape, cadres));
    }, 60);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etape]);

  // Entrée : valide le bouton de la bulle.
  useEffect(() => {
    if (!pret) return;
    const surTouche = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        valider();
      }
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  });

  if (!pos) return null;
  const attente = !etape.bouton && !etape.action && !etape.dom && !etape.annuler;
  return (
    <div className="tuto-bulle" role="dialog" aria-live="polite" aria-label={`Leçon ${index + 1}`} style={{ left: pos.left, top: pos.top, width: LARGEUR_BULLE }}>
      <Parchemin rapide style={{ position: 'relative', left: 0, top: 0, width: '100%' }} papier={{ padding: '10px 14px 12px 12px', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <div style={{ flexShrink: 0, marginTop: 4 }}>
          <Mascotte taille={70} parle />
        </div>
        <div key={indice?.cle ?? 0} className={indice ? 'tuto-secousse' : undefined} style={{ display: 'flex', flexDirection: 'column', gap: 7, minWidth: 0, flexGrow: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, opacity: 0.8 }}>
            <span style={{ color: 'var(--encre-rouge)' }}>
              Leçon {index + 1} · {lecon.titre}
            </span>
            <span className="tuto-points" aria-label={`Étape ${n + 1} sur ${lecon.etapes.length}`}>
              {lecon.etapes.map((_, i) => (
                <span key={i} data-on={i <= n ? '1' : undefined} />
              ))}
            </span>
          </div>
          <div style={{ fontSize: 13, lineHeight: 1.42 }}>
            <Texte t={etape.texte} />
          </div>
          {indice && (
            <div style={{ fontSize: 12, color: 'var(--encre-rouge)' }}>
              Pas encore ! {indice.texte}
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {pret && (
              <button className="crep-bouton-principal petit" onClick={valider}>
                {etape.bouton}
              </button>
            )}
            {attente && (
              <span className="tuto-attente" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
            )}
            <span style={{ flexGrow: 1 }} />
            <span className="crep-lien" style={{ fontSize: 11 }} onClick={recommencer}>
              Recommencer
            </span>
            <span className="crep-lien" style={{ fontSize: 11 }} onClick={quitter}>
              Leçons
            </span>
          </div>
        </div>
      </Parchemin>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

const STYLES = `
.tuto-bulle { position: absolute; z-index: 58; pointer-events: auto; animation: tuto-entree .38s cubic-bezier(.2,1.4,.4,1) both; transition: left .3s, top .3s; }
@keyframes tuto-entree { from { opacity: 0; transform: translateY(14px) scale(.94); } to { opacity: 1; transform: none; } }
.tuto-secousse { animation: tuto-secousse .42s; }
@keyframes tuto-secousse { 20% { transform: translateX(-7px); } 40% { transform: translateX(7px); } 60% { transform: translateX(-4px); } 80% { transform: translateX(3px); } }
.tuto-fort { color: var(--encre-rouge); font-weight: normal; }
.tuto-halo { position: absolute; box-sizing: border-box; border: 3px solid #f7c21b; border-radius: 12px; pointer-events: none; z-index: 56;
  box-shadow: 0 0 0 3px rgba(20,14,22,.45), 0 0 18px 4px rgba(247,194,27,.7); animation: tuto-pouls 1.3s ease-in-out infinite; }
@keyframes tuto-pouls { 50% { box-shadow: 0 0 0 3px rgba(20,14,22,.45), 0 0 30px 10px rgba(247,194,27,.95); transform: scale(1.03); } }
.tuto-trait { stroke-dasharray: 10 8; animation: tuto-trait .7s linear infinite; }
@keyframes tuto-trait { to { stroke-dashoffset: -18; } }
.tuto-fantome { position: absolute; width: 34px; height: 48px; margin: -24px 0 0 -17px; border-radius: 5px; background: #fff4de; border: 2px solid #140e16;
  box-shadow: 0 0 14px #f7c21b; pointer-events: none; z-index: 57; animation: tuto-glisse 1.9s ease-in-out infinite; }
@keyframes tuto-glisse { 0% { transform: translate(0,0) scale(.85); opacity: 0; } 15% { transform: translate(0,0) scale(1.08); opacity: 1; }
  75% { transform: translate(var(--dx), var(--dy)) scale(1); opacity: 1; } 100% { transform: translate(var(--dx), var(--dy)) scale(.9); opacity: 0; } }
.tuto-kero-corps { transform-origin: 50px 88px; animation: tuto-balance 2.6s ease-in-out infinite; }
@keyframes tuto-balance { 50% { transform: rotate(-3deg) translateY(-2px); } }
.tuto-kero-yeux { transform-origin: 50px 26px; animation: tuto-cligne 4.6s infinite; }
@keyframes tuto-cligne { 0%, 93%, 100% { transform: scaleY(1); } 96% { transform: scaleY(.1); } }
.tuto-kero.parle .tuto-kero-bouche { animation: tuto-bouche .5s ease-in-out 3; transform-origin: 50px 48px; }
@keyframes tuto-bouche { 50% { transform: scaleY(1.9); } }
.tuto-points { display: inline-flex; gap: 3px; }
.tuto-points span { width: 7px; height: 7px; border-radius: 50%; border: 1.5px solid var(--encre); box-sizing: border-box; }
.tuto-points span[data-on] { background: var(--encre-rouge); border-color: var(--encre-rouge); }
.tuto-attente { display: inline-flex; gap: 4px; }
.tuto-attente span { width: 6px; height: 6px; border-radius: 50%; background: var(--encre-rouge); animation: tuto-point 1.2s infinite; }
.tuto-attente span:nth-child(2) { animation-delay: .2s; } .tuto-attente span:nth-child(3) { animation-delay: .4s; }
@keyframes tuto-point { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }
.tuto-numero { flex-shrink: 0; width: 26px; height: 26px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center;
  border: 2px solid currentColor; font-size: 13px; margin-right: 10px; }
.tuto-numero[data-faite] { background: #3f7a3a; color: #fff4de; border-color: #3f7a3a; }
.tuto-dit { animation: tuto-entree .5s .2s both; }
@media (prefers-reduced-motion: reduce) {
  .tuto-bulle, .tuto-secousse, .tuto-halo, .tuto-trait, .tuto-kero-corps, .tuto-kero-yeux, .tuto-kero .tuto-kero-bouche, .tuto-attente span, .tuto-dit { animation: none !important; }
  .tuto-bulle { transition: none; }
  .tuto-fantome { display: none; }
}
`;
