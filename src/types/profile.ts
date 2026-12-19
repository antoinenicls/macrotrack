export type Sex = 'M' | 'F';

/**
 * Direction de l'objectif nutritionnel.
 *  - 'cut'      : sèche (déficit, perte de poids visée)
 *  - 'maintain' : maintien (ni déficit ni surplus)
 *  - 'bulk'     : prise de masse (surplus, gain de poids visé)
 * Source de vérité de la direction : évite de deviner via le signe de `deficitKcal`
 * (ambigu à 0). Le moteur du coach reçoit un `deficitKcal` SIGNÉ (positif = déficit,
 * négatif = surplus) dérivé de ce mode et du rythme visé.
 */
export type GoalMode = 'cut' | 'maintain' | 'bulk';

export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'very-active';

export const ACTIVITY_FACTORS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.5,
  active: 1.725,
  'very-active': 1.9
};

export const ACTIVITY_LABEL: Record<ActivityLevel, string> = {
  sedentary: 'Sédentaire',
  light: 'Léger (1-3 séances/sem)',
  moderate: 'Modéré (4-5 séances/sem)',
  active: 'Actif (6-7 séances + cardio)',
  'very-active': 'Très actif (athlète)'
};

/** Type de journée hors sport : ce que le métier fait dépenser en plus des pas. */
export type DayType = 'seated' | 'standing' | 'physical';
/** Pas moyens par jour, par tranche (personne ne connaît sa moyenne au pas près). */
export type StepsBand = 'lt5k' | '5to8k' | '8to12k' | 'gt12k';

/**
 * Activité détaillée : remplace le niveau unique `activity`, qui mélangeait le sport
 * et l'activité du quotidien. Absente = profil d'avant → on garde `activity`.
 */
export interface ActivityDetail {
  dayType: DayType;
  steps: StepsBand;
  /** Séances de musculation par semaine (0-7). */
  sessionsPerWeek: number;
  /** Durée d'une séance, en minutes. */
  sessionMin: number;
  /** Cardio par semaine, en minutes (en plus des pas). */
  cardioMinPerWeek: number;
}

export interface Profile {
  id: 'me';
  name?: string;
  sex: Sex;
  ageYears: number;
  heightCm: number;
  weightKg: number;
  /** % masse grasse (optionnel). Si présent ET `useBodyFat !== false`, on utilise Katch-McArdle. */
  bodyFatPct?: number;
  /**
   * L'utilisateur suit-il sa masse grasse ? `false` = NON (pas de balance à impédance) :
   * on masque la saisie du %MG et les calculs basculent sur les formules SANS masse grasse
   * (BMR Mifflin-St Jeor, protéines sur le poids total, fourchettes de rythme par défaut).
   * Absent / `true` = OUI (comportement historique). Quand on passe à `false`, `bodyFatPct`
   * est effacé pour que tout le moteur adapte ses formules automatiquement.
   */
  useBodyFat?: boolean;
  /** Poids cible (kg) pour la projection d'atteinte d'objectif (optionnel). */
  goalWeightKg?: number;
  /**
   * %MG visé (optionnel). Présent (et %MG suivi) : il REMPLACE `goalWeightKg`, converti en
   * poids à masse maigre constante à chaque pesée (cf. lib/trend.effectiveGoalWeightKg).
   * `goalWeightKg` est gardé tel quel pour revenir à un objectif de poids.
   */
  goalBodyFatPct?: number;
  /** Niveau d'activité. Avec `activityDetail`, c'est le niveau le plus proche (repère). */
  activity: ActivityLevel;
  /** Activité détaillée (optionnelle). Si présente, elle remplace `activity` dans les calculs. */
  activityDetail?: ActivityDetail;
  /** Cibles : si vides → calculées auto. */
  targetKcal?: number;
  targetProteinG?: number;
  targetFatG?: number;
  targetCarbsG?: number;
  /** Paramètres de calcul macro auto */
  proteinPerKg: number; // g/kg de poids
  fatPerKg: number;     // g/kg de poids
  updatedAt: number;
}

export interface MacroTargets {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
}
