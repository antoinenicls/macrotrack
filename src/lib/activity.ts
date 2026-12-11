import { ACTIVITY_FACTORS, type ActivityDetail, type ActivityLevel, type DayType, type Profile, type StepsBand } from '@/types';

/* =========================================================================
 *  Facteur d'activité (maintenance = BMR × facteur).
 *
 *  L'ancien choix unique (« Modéré : 4-5 séances/sem »…) mélangeait le sport et
 *  l'activité du quotidien, alors que c'est le quotidien (métier, pas) qui fait le
 *  plus varier la dépense. Avec l'activité détaillée, on additionne :
 *    - la journée type   : BMR × 1,2 / 1,25 / 1,35 (repas digérés compris) ;
 *    - les pas au-delà de ~3 500/j, déjà dans 1,2 : 0,0004 kcal / kg / pas ;
 *    - la muscu : 3,5 kcal / kg / h nets (au-delà du repos), moyennés sur 7 jours ;
 *    - le cardio : 5 kcal / kg / h nets, moyennés sur 7 jours.
 *  Puis on reconvertit en facteur, borné à 1,2-2,2 (mêmes bornes que le facteur mesuré).
 *  Ce n'est qu'un point de départ : le coach le remplace par la maintenance mesurée.
 * ========================================================================= */

export const DAY_TYPE_FACTOR: Record<DayType, number> = {
  seated: 1.2,
  standing: 1.25,
  physical: 1.35
};

export const DAY_TYPE_LABEL: Record<DayType, string> = {
  seated: 'Assise',
  standing: 'En partie debout',
  physical: 'Physique'
};

/** Pas moyens retenus pour chaque tranche. */
export const STEPS_BAND_VALUE: Record<StepsBand, number> = {
  lt5k: 4000,
  '5to8k': 6500,
  '8to12k': 10000,
  gt12k: 14000
};

export const STEPS_BAND_LABEL: Record<StepsBand, string> = {
  lt5k: '< 5 000',
  '5to8k': '5 à 8 000',
  '8to12k': '8 à 12 000',
  gt12k: '12 000 +'
};

/** Pas déjà comptés dans le facteur 1,2 d'une journée sédentaire. */
const BASELINE_STEPS = 3500;
const KCAL_PER_KG_PER_STEP = 0.0004;
const LIFT_KCAL_PER_KG_PER_H = 3.5;
const CARDIO_KCAL_PER_KG_PER_H = 5;
const MIN_FACTOR = 1.2;
const MAX_FACTOR = 2.2;

/** Dépense quotidienne moyenne hors journée type (pas + muscu + cardio), en kcal. */
export function extraActivityKcal(d: ActivityDetail, weightKg: number): number {
  const steps = Math.max(0, STEPS_BAND_VALUE[d.steps] - BASELINE_STEPS) * KCAL_PER_KG_PER_STEP * weightKg;
  const lift = (d.sessionsPerWeek * (d.sessionMin / 60) * LIFT_KCAL_PER_KG_PER_H * weightKg) / 7;
  const cardio = ((d.cardioMinPerWeek / 60) * CARDIO_KCAL_PER_KG_PER_H * weightKg) / 7;
  return steps + lift + cardio;
}

/** Facteur d'activité calculé depuis l'activité détaillée (BMR connu). */
export function detailFactor(d: ActivityDetail, bmrKcal: number, weightKg: number): number {
  if (!(bmrKcal > 0)) return DAY_TYPE_FACTOR[d.dayType];
  const f = DAY_TYPE_FACTOR[d.dayType] + extraActivityKcal(d, weightKg) / bmrKcal;
  return Math.round(Math.max(MIN_FACTOR, Math.min(MAX_FACTOR, f)) * 1000) / 1000;
}

/**
 * Facteur DÉCLARÉ du profil : activité détaillée si l'utilisateur l'a remplie, sinon
 * l'ancien niveau. `bmrKcal` est passé par l'appelant (évite un import circulaire avec
 * nutrition.ts).
 */
export function declaredActivityFactor(
  p: Pick<Profile, 'activity' | 'activityDetail' | 'weightKg'>,
  bmrKcal: number
): number {
  if (p.activityDetail) return detailFactor(p.activityDetail, bmrKcal, p.weightKg);
  return ACTIVITY_FACTORS[p.activity] ?? ACTIVITY_FACTORS.moderate;
}

/** Niveau de l'ancienne échelle le plus proche d'un facteur (repère, sauvegardes). */
export function nearestActivityLevel(factor: number): ActivityLevel {
  let best: ActivityLevel = 'sedentary';
  for (const level of Object.keys(ACTIVITY_FACTORS) as ActivityLevel[]) {
    if (Math.abs(ACTIVITY_FACTORS[level] - factor) < Math.abs(ACTIVITY_FACTORS[best] - factor)) best = level;
  }
  return best;
}

/**
 * Aligne le nombre de séances de l'activité détaillée sur « Mon programme » (jours fixes) :
 * une seule saisie pour les deux. Renvoie le profil à enregistrer, ou `null` si rien ne
 * change (pas de programme, activité pas encore renseignée, ou déjà alignée). Un programme
 * vidé ne touche à rien : la séance se règle alors dans le profil.
 */
export function withProgramSessions<P extends Profile>(profile: P, programDays: number, bmrKcal: number): P | null {
  const d = profile.activityDetail;
  if (!d || programDays <= 0 || d.sessionsPerWeek === programDays) return null;
  const activityDetail = { ...d, sessionsPerWeek: programDays };
  return {
    ...profile,
    activityDetail,
    activity: nearestActivityLevel(detailFactor(activityDetail, bmrKcal, profile.weightKg))
  };
}
