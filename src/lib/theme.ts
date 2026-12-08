/**
 * Theme clair / sombre.
 *
 * Le choix vaut `system` par defaut : l'app suit le reglage du telephone et
 * bascule avec lui (mode sombre programme le soir, etc.). Le theme applique
 * est une classe `dark` sur <html> ; les couleurs, elles, sont des variables
 * CSS (voir `styles/index.css`).
 *
 * Le choix vit dans le localStorage, a part des donnees (IndexedDB) : il doit
 * se lire de facon synchrone, avant le premier affichage. Un petit script dans
 * `index.html` pose la classe a ce moment-la, pour eviter un flash blanc a
 * l'ouverture en sombre ; il lit la meme cle : garder les deux en accord.
 */
import { useSyncExternalStore } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';

export const THEME_KEY = 'macrotrack-theme';
export const THEME_PREFS: readonly ThemePref[] = ['system', 'light', 'dark'];

/** Couleur de la barre d'etat / du navigateur, egale au fond de l'ecran. */
const BAR_COLOR = { light: '#F2F2F7', dark: '#000000' } as const;

export function isThemePref(v: unknown): v is ThemePref {
  return typeof v === 'string' && (THEME_PREFS as readonly string[]).includes(v);
}

export function resolveTheme(pref: ThemePref, systemDark: boolean): 'light' | 'dark' {
  if (pref === 'system') return systemDark ? 'dark' : 'light';
  return pref;
}

const media =
  typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const listeners = new Set<() => void>();

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return isThemePref(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

export function setThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {
    // Stockage indisponible (navigation privee) : le choix vaut pour la session.
  }
  current = pref;
  applyTheme();
  listeners.forEach((l) => l());
}

let current: ThemePref = getThemePref();

function applyTheme(): void {
  const theme = resolveTheme(current, media?.matches ?? false);
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLOR[theme]);
}

/** A appeler une fois au demarrage : applique le theme et suit le telephone. */
export function initTheme(): void {
  applyTheme();
  media?.addEventListener('change', applyTheme);
}

/** Le choix courant, pour l'ecran Reglages. */
export function useThemePref(): ThemePref {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}
