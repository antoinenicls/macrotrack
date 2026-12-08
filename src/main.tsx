import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';
import { initTheme } from './lib/theme';

// Thème clair / sombre (Plan › Réglages › Apparence). La classe `dark` est déjà posée
// par le script d'index.html ; on retire seulement un reste de l'ancien thème.
document.documentElement.classList.remove('theme-light');
initTheme();

/**
 * Hauteur réelle du viewport. 100vh compte la barre d'URL rétractile de Safari mobile
 * et déborde : on mesure la vraie hauteur et on la publie en variable CSS (--vh), sur
 * laquelle le shell se cale (comme GymTrack).
 */
function syncViewportHeight(): void {
  document.documentElement.style.setProperty('--vh', `${window.innerHeight}px`);
}
syncViewportHeight();
window.addEventListener('resize', syncViewportHeight);
window.addEventListener('orientationchange', syncViewportHeight);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
