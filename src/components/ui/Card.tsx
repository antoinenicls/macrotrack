import type { HTMLAttributes, ReactNode } from 'react';

interface Props extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

/**
 * Carte, même dessin que GymTrack : blanche, filet fin, rayon 20 px, sans ombre.
 * Fond et couleur en style : ils suivent le theme (variables de index.css).
 */
export function Card({ children, className = '', style, ...rest }: Props) {
  return (
    <div
      className={['rounded-card border border-border p-4', className].join(' ')}
      style={{ backgroundColor: 'rgb(var(--c-surface))', color: 'rgb(var(--c-text))', ...style }}
      {...rest}
    >
      {children}
    </div>
  );
}
