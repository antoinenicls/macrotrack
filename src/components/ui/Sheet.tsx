import { AnimatePresence, motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSheetDrag } from './useSheetDrag';

interface Props {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  /** Pleine hauteur (modale plein écran) ou bottom-sheet ~88vh. */
  fullScreen?: boolean;
}

/**
 * Bottom-sheet style iOS, ou modale fullscreen.
 *
 * Layout en flex-column :
 *  - header (shrink-0) : titre + bouton close (croix)
 *  - content (flex-1 min-h-0) : scrollable, respecte la safe-area bottom
 *
 * `overscroll-behavior: contain` empêche le scroll de "chainer" au body sur iOS
 * (sinon, en butée, c'est l'arrière-plan qui défile).
 */
export function Sheet({ open, onClose, title, children, fullScreen = false }: Props) {
  // Hauteur du clavier virtuel + hauteur visible réelle, via la VisualViewport API.
  // Sur mobile (surtout iOS), l'ouverture du clavier ne réduit pas le layout viewport :
  // une sheet en `bottom: 0` se retrouve donc cachée derrière le clavier. On remonte
  // la sheet de la hauteur du clavier et on borne sa hauteur à la zone visible.
  const [kbInset, setKbInset] = useState(0);
  const [vvHeight, setVvHeight] = useState<number | null>(null);
  // Décalage de la zone visible : à l'ouverture du clavier, iOS fait défiler la page pour
  // montrer le champ (offsetTop > 0) même si le body est figé.
  const [vvTop, setVvTop] = useState(0);

  // Glisser vers le bas pour fermer (bottom-sheet seulement : la plein écran a sa croix).
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useSheetDrag(panelRef, scrollRef, onClose, open && !fullScreen);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!open || !vv) { setKbInset(0); setVvHeight(null); setVvTop(0); return; }
    const update = () => {
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setKbInset(inset);
      setVvHeight(vv.height);
      setVvTop(vv.offsetTop);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      setKbInset(0);
      setVvHeight(null);
      setVvTop(0);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);

    // Bloque le scroll du body sous la sheet (et garde la position pour iOS)
    const scrollY = window.scrollY;
    const body = document.body;
    const prev = { position: body.style.position, top: body.style.top, width: body.style.width };
    body.style.position = 'fixed';
    body.style.top = `-${scrollY}px`;
    body.style.width = '100%';

    return () => {
      window.removeEventListener('keydown', onKey);
      body.style.position = prev.position;
      body.style.top = prev.top;
      body.style.width = prev.width;
      window.scrollTo(0, scrollY);
    };
  }, [open, onClose]);

  // Rendue dans un PORTAIL sur le body, hors de l'arborescence de l'app : ni la zone qui
  // défile ni l'animation de changement d'onglet (transform) ne peuvent la contenir ou
  // passer devant.
  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="bg"
            className="fixed inset-0 bg-black/25 dark:bg-black/60 z-40"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
          />
          <motion.div
            key="sheet"
            role="dialog"
            aria-modal="true"
            className={[
              'fixed inset-x-0 bottom-0 z-50 flex flex-col',
              fullScreen ? 'top-0' : 'max-h-[88vh]'
            ].join(' ')}
            style={
              fullScreen && vvHeight != null
                ? {
                    // Plein écran : calé EXACTEMENT sur la zone visible (entre le haut de
                    // l'écran et le clavier). Avec `top: 0` + hauteur max, la sheet restait
                    // ancrée en haut de la page défilée par iOS et s'arrêtait trop tôt :
                    // le bas de la zone visible laissait voir la page derrière.
                    top: vvTop,
                    bottom: 'auto',
                    height: `${vvHeight}px`
                  }
                : {
                    // Remonte la sheet au-dessus du clavier
                    bottom: kbInset,
                    // Borne la hauteur à la zone visible (clavier ouvert) pour rester scrollable
                    maxHeight: vvHeight != null ? `${vvHeight * 0.92}px` : undefined
                  }
            }
            // Mêmes courbes que GymTrack : montée franche qui se pose en douceur,
            // descente plus rapide.
            initial={{ y: '100%' }}
            animate={{ y: 0, transition: { duration: 0.32, ease: [0.16, 1, 0.3, 1] } }}
            exit={{ y: '100%', transition: { duration: 0.22, ease: [0.4, 0, 1, 1] } }}
          >
            {/* Panneau visible. Distinct du conteneur animé : le glissement vers le bas
                le décale lui (style inline), sans entrer en conflit avec l'animation
                d'entrée / sortie de framer-motion sur le conteneur. */}
            <div
              ref={panelRef}
              className={[
                'flex flex-col flex-1 min-h-0 bg-surface',
                fullScreen ? '' : 'rounded-t-[24px]'
              ].join(' ')}
            >
            {/* Header — fixe en haut */}
            {/* En-tête façon GymTrack : titre Plus Jakarta, « Fermer » en texte, filet. */}
            <div className={['relative shrink-0 border-b border-border', fullScreen ? 'pt-safe' : ''].join(' ')}>
              {/* Poignée : indique que la feuille se ferme en glissant vers le bas */}
              {!fullScreen && <div aria-hidden className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-text/15" />}
              <div className={['flex items-center gap-3 pl-4 pr-1.5 pb-1.5', fullScreen ? 'pt-2' : 'pt-0.5'].join(' ')}>
                {title && (
                  <h3 className="min-w-0 flex-1 font-display text-[17px] font-extrabold leading-tight tracking-[-0.03em]">
                    {title}
                  </h3>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="pressable ml-auto min-h-[44px] shrink-0 rounded-pill px-3 font-display text-[15px] font-bold text-text-muted active:bg-alt"
                >
                  Fermer
                </button>
              </div>
            </div>

            {/* Contenu scrollable — prend la hauteur restante */}
            <div
              ref={scrollRef}
              className="flex-1 min-h-0 overflow-y-auto px-4 pt-3"
              style={{
                overscrollBehavior: 'contain',
                WebkitOverflowScrolling: 'touch',
                touchAction: 'pan-y',
                paddingBottom: 'calc(env(safe-area-inset-bottom) + 1rem)'
              }}
            >
              {children}
            </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body
  );
}
