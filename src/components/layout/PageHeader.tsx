import type { ReactNode } from 'react';

interface Props {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  /**
   * Titre lu par VoiceOver mais pas affiché : sur un onglet, la barre du bas dit déjà où
   * l'on est, le gros titre ne ferait que prendre de la place. Il ne reste à l'écran que
   * la précision (`subtitle`, en petit) et l'action de page (`right`), s'il y en a.
   */
  hideTitle?: boolean;
}

/**
 * Titre de page, dans la typographie de GymTrack : gros titre Plus Jakarta très gras,
 * resserré, et la précision (date, contexte) en dessous, en gris. L'éventuelle action de
 * la page (`right`) est ancrée en haut à droite.
 */
export function PageHeader({ title, subtitle, right, hideTitle }: Props) {
  if (hideTitle) {
    if (!subtitle && !right) return <h1 className="sr-only">{title}</h1>;
    return (
      <header className="flex min-h-9 items-center justify-between gap-3 pt-2">
        <h1 className="sr-only">{title}</h1>
        {subtitle
          ? <p className="text-[13px] font-medium text-text-muted first-letter:uppercase">{subtitle}</p>
          : <span />}
        {right && <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">{right}</div>}
      </header>
    );
  }
  return (
    // Sans sous-titre, le groupe de droite (bouton, date) est centré sur la ligne du titre ;
    // avec, il reste calé en haut, face au titre.
    <header className={`flex justify-between gap-3 pb-2 pt-3 ${subtitle ? 'items-start' : 'items-center'}`}>
      {/* min-w-0 : sans lui, un titre long pousse le groupe de droite hors de l'écran. */}
      <div className="min-w-0">
        <h1 className="font-display text-[32px] font-black leading-[1.04] tracking-[-1.5px] text-text">
          {title}
        </h1>
        {subtitle && <p className="mt-1 text-[15px] text-text-muted first-letter:uppercase">{subtitle}</p>}
      </div>
      {/* whitespace-nowrap : l'action de page ne coupe jamais son libellé en deux. */}
      {right && <div className={`flex shrink-0 items-center gap-2 whitespace-nowrap ${subtitle ? 'pt-1' : ''}`}>{right}</div>}
    </header>
  );
}
