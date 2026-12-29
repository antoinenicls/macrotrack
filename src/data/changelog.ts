import type { ChangelogEntry } from '@/lib/whatsNew';

/**
 * Nouveautés montrées dans « Quoi de neuf » (voir `lib/whatsNew.ts`).
 *
 * Une entrée par nouveauté VISIBLE pour l'utilisateur, écrite pour lui : un titre court,
 * une ou deux phrases. Pas les petites retouches ni les corrections internes.
 * Id : `AAAA-MM-JJ-sujet` (date du jour où c'est sorti). La plus récente en haut.
 */
export const CHANGELOG: ChangelogEntry[] = [
  {
    id: '2026-12-29-orange',
    title: "L'orange dans la base",
    body: 'Ajoute-la à tes repas ou remplace un fruit par une orange.'
  },
  {
    id: '2026-12-20-repas-oublie',
    title: 'Repas de la veille rentré en retard',
    body: "Un repas extérieur ajouté après coup sur un jour passé allège bien les jours suivants, comme s'il avait été saisi le jour même."
  },
  {
    id: '2026-12-19-objectif-masse-grasse',
    title: 'Viser un % de masse grasse',
    body: "Dans Poids › Objectif, choisis « Masse grasse » : l'app calcule le poids visé en gardant ta masse maigre, et le recalcule à chaque pesée."
  },
  {
    id: '2026-12-19-equivalences',
    title: 'Des remplacements plus réalistes',
    body: "Un riz décoché devient des pâtes ou des pommes de terre, plus des galettes. Les fruits restent entiers : plus de bout de pomme à côté de ta banane. Pâtes blanches ajoutées, et la liste des alternatives défile enfin."
  },
  {
    id: '2026-12-19-seances-passees',
    title: 'Séances passées : visibles et modifiables',
    body: "Dans Repas, les jours passés de la semaine montrent tes séances faites. Tu peux en compter une, la retirer, ou remettre sur mardi une séance déplacée par erreur."
  },
  {
    id: '2026-12-19-esn',
    title: 'Whey et rice pudding ESN',
    body: "Nouveaux dans la base. Touche ⇄ sur tes galettes un jour de séance pour passer au rice pudding, ou sur ta whey pour la ESN : « Toujours » garde ton choix."
  },
  {
    id: '2026-12-19-meal-prep-repas',
    title: 'Meal prep repas par repas',
    body: "Dans Repas, coche seulement les repas que tu as cuisinés. Ils ne bougent plus, et les autres suivent ta cible : une pesée la veille ne bloque plus ta journée."
  },
  {
    id: '2026-12-11-report-repas-saute',
    title: 'Repas estimé : un repas sauté compte',
    body: "Le surplus reporté sur les jours suivants est recalculé le lendemain sur ce que tu as vraiment mangé. Tu sautes le dîner ? Rien n'est retiré à tort."
  },
  {
    id: '2026-12-11-activite-detaillee',
    title: 'Une maintenance plus juste',
    body: "Dans Plan › Mon profil, le niveau d'activité devient quelques questions : ta journée, tes pas, tes séances, ton cardio. Ton métier et tes pas comptent souvent plus que le sport."
  },
  {
    id: '2026-12-09-cible-menu',
    title: "L'Accueil suit ton menu",
    body: "Tout cocher dans Repas fait 100 % sur l'Accueil. Et le coach ne descend plus assez bas pour vider ton menu de ses féculents."
  },
  {
    id: '2026-12-08-coach-stagnation',
    title: 'Coach : fini les remontées à ta maintenance',
    body: "Quand tes logs ne collent pas à ta balance, la cible suit ta tendance de poids au lieu de remonter d'un coup. La journée en cours ne fausse plus la mesure."
  },
  {
    id: '2026-12-08-repas-estime',
    title: 'Repas estimé : plus de fausse alerte',
    body: "Si ta journée reste dans ta cible, rien n'est retiré du reste du menu ni des jours suivants. Et un aliment remplacé pour un jour suit maintenant les ajustements du coach."
  },
  {
    id: '2026-12-08-courses-plan',
    title: 'Liste de courses : rien que ton plan',
    body: "Plus d'aliments mangés hors plan ni de galettes ajoutées d'office. Sans programme ? Indique tes séances dans « Séances prévues »."
  },
  {
    id: '2026-12-08-theme-sombre',
    title: 'Thème sombre',
    body: 'MacroTrack suit maintenant le mode sombre de ton téléphone. Pour forcer le clair ou le sombre : Plan › Réglages › Apparence.',
  },
  {
    id: '2026-12-05-seance-ratee',
    title: 'Une séance sautée se rattrape',
    body: "Semaine pleine ? Touche « Oui » sur un jour libre et ramène-y une autre séance, même passée si elle n'a pas eu lieu : le menu se recalcule."
  },
  {
    id: '2026-11-28-meal-prep',
    title: 'Coche ton meal prep',
    body: "Dans Repas ou la vue semaine, coche les jours cuisinés : leurs quantités sont bloquées, une séance déplacée ne change que la collation, et la liste de courses les retire."
  },
  {
    id: '2026-11-28-programme',
    title: 'Ton programme, posé d\'office',
    body: "Règle tes jours de séance dans Plan › Objectif : ils sont prévus chaque semaine pour ton meal prep. Un empêchement ? Déplace ou retire la séance dans Repas."
  },
  {
    id: '2026-11-28-seance-avance',
    title: 'Séances prévues à l\'avance',
    body: "Dans Repas, choisis un jour à venir et déclare ta séance : la collation pré-training et le reste du menu sont recalés pour ton meal prep."
  },
  {
    id: '2026-11-28-ecart-recharge',
    title: 'Un écart compte comme recharge',
    body: "Une journée loggée à ta maintenance (resto, cheat meal) vaut un jour de recharge. Un gros repas extérieur un jour où elle est due fait passer la journée en recharge, annulable."
  },
  {
    id: '2026-11-18-nouveau-look',
    title: 'Nouveau look',
    body: "Même allure que GymTrack : nouvelle police, cartes plus légères, boutons qui réagissent au toucher. L'app s'ouvre aussi plus vite et marche hors ligne."
  },
  {
    id: '2026-11-18-quoi-de-neuf',
    title: "Les nouveautés, à l'ouverture",
    body: "Les nouveautés s'affichent ici à l'ouverture, une seule fois. Tu les retrouves dans Plan › Réglages."
  },
  {
    id: '2026-11-18-courses-jours',
    title: 'Liste de courses : choisis les jours',
    body: "Touche un jour pour le retirer : courses en milieu de semaine, resto, week-end à l'extérieur. Les quantités suivent."
  },
  {
    id: '2026-11-12-courses-articles',
    title: 'Une seule liste de courses',
    body: "Ajoute ce qui n'est pas dans ton plan (café, hygiène, entretien…) : chaque article se range dans son rayon."
  },
  {
    id: '2026-11-06-avis',
    title: 'Donne ton avis',
    body: 'Une idée, un bug ? « Donner mon avis » dans les Réglages et en bas des Explications.'
  }
];
