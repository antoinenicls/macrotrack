import type { Food, PlanTemplateMeal } from '@/types';
import type { FoodResolver } from '@/data/seedWeeklyRotation';
import { toNativeGrams } from './nutrition';
import { quantizeGrams } from './portions';
import { equivalentGrams, swapCookedFlag } from './swap';

/* =========================================================================
 *  Jour de SÉANCE : collation pré-training pour une seule date.
 *
 *  Les jours d'entraînement ne sont pas fixes : l'utilisateur déclare la séance le jour
 *  même ou à l'avance (pour son meal prep). La collation reçoit alors le bloc pré-training
 *  (galettes de riz + miel + banane : glucides rapides, peu de gras et de fibres) ;
 *  ses protéines (fromage blanc, whey) ET ses oléagineux sont gardés (mangés après la
 *  séance), seuls ses glucides / fruits / appoints (fruits rouges, crème de riz) sont
 *  retirés. Le bloc est servi TEL QUEL (ce sont les quantités réellement mangées).
 *
 *  Ses calories sont compensées en réduisant d'un MÊME pourcentage tous les féculents
 *  et matières grasses du reste de la journée (protéines intactes), chacun gardant au
 *  moins MIN_SHARE de sa portion normale. Ne PAS faire porter toute la compensation sur
 *  les seuls féculents (via le solveur macro) : sur une cible de sèche basse, il y en a
 *  trop peu et ils tombaient à quelques grammes (riz, pâtes, flocons à 1-8 g). Si le
 *  plancher ne suffit pas, la journée dépasse un peu sa cible plutôt que de proposer des
 *  portions absurdes : un jour d'entraînement le supporte. Pur, sans I/O.
 * ========================================================================= */

/**
 * Collation pré-training, quantités fixes : 4 galettes (2 = 15 g), 1 banane moyenne,
 * ½ c.à.c de miel par galette (~3,5 g). La cannelle n'est pas comptée (~2 kcal).
 */
export const PRE_WORKOUT_ITEMS: PlanTemplateMeal['items'] = [
  { foodId: 'galettes-riz-complet', grams: 30, cooked: false },
  { foodId: 'banane', grams: 110, cooked: false },
  { foodId: 'miel-fleurs', grams: 14, cooked: false }
];

const BLOCK_IDS = new Set(PRE_WORKOUT_ITEMS.map((it) => it.foodId));

/**
 * Élément du bloc pré-training ? Marqué `preWorkout`, ou aliment du bloc d'origine (plans
 * écrits avant le marquage). Le bloc est servi tel quel : aucun recalage ne le touche.
 */
export function isPreWorkoutItem(it: { foodId: string; preWorkout?: boolean }): boolean {
  return !!it.preWorkout || BLOCK_IDS.has(it.foodId);
}

/**
 * Bloc pré-training de l'utilisateur : ses remplacements durables y sont appliqués
 * (galettes → rice pudding, à calories égales), chaque élément marqué `preWorkout`.
 * `isBlocked` écarte un aliment exclu par le profil alimentaire.
 */
export function preWorkoutItems(
  byId: (id: string) => Food | undefined,
  swaps?: Record<string, string>,
  isBlocked?: (foodId: string) => boolean
): PlanTemplateMeal['items'] {
  const out: PlanTemplateMeal['items'] = [];
  for (const it of PRE_WORKOUT_ITEMS) {
    const from = byId(it.foodId);
    const to = swaps?.[it.foodId] ? byId(swaps[it.foodId]) : undefined;
    if (to && from && !(isBlocked?.(to.id) ?? false)) {
      const cooked = swapCookedFlag(to, it.cooked);
      out.push({ foodId: to.id, grams: equivalentGrams(from, it.grams, it.cooked, to, cooked), cooked, preWorkout: true });
    } else if (from && !(isBlocked?.(it.foodId) ?? false)) {
      out.push({ ...it, preWorkout: true });
    }
  }
  return out;
}

/**
 * Séances déclarées, par date. `previous` = plan figé de ce jour AVANT la séance (absent =
 * le template du jour), restauré à l'annulation. `auto` = posée d'office par le programme
 * (jours habituels) : son plan suit alors les ré-ajustements du coach. Une séance déclarée
 * ou déplacée à la main, ou dont le meal prep est fait, garde au contraire les quantités du
 * moment, celles des boîtes.
 *
 * `swaps` = remplacements d'aliments faits sur ce jour (« riz → pommes de terre »), dans
 * l'ordre. Ils sont ré-appliqués quand le plan est recalculé : un simple remplacement ne
 * fige plus la journée (avant, il la sortait du suivi du coach, et le jour pouvait rester
 * des centaines de kcal sous la cible).
 */
export interface TrainingEntry {
  previous?: PlanTemplateMeal[];
  auto?: boolean;
  swaps?: DaySwap[];
}

/** Remplacement d'un aliment par un autre sur un repas d'un jour précis. */
export interface DaySwap {
  slot: PlanTemplateMeal['slot'];
  from: string;
  to: string;
}
export type TrainingDays = Record<string, TrainingEntry>;

interface TrainingSettings {
  trainingDays?: TrainingDays;
  /** Ancien format (une seule séance, aujourd'hui) : relu pour ne rien perdre. */
  trainingDay?: { date: string; previous?: PlanTemplateMeal[] };
  planSnapshots?: Record<string, PlanTemplateMeal[]>;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Date locale YYYY-MM-DD → Date à midi (évite tout effet de changement d'heure). */
const at = (key: string) => new Date(`${key}T12:00:00`);
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plusDays = (key: string, n: number) => { const d = at(key); d.setDate(d.getDate() + n); return keyOf(d); };

/** Jour ISO de la semaine (1 = lundi … 7 = dimanche). */
export function isoWeekday(key: string): number {
  const d = at(key).getDay();
  return d === 0 ? 7 : d;
}

/** Lundi de la semaine de `key`. */
export function weekStartKey(key: string): string {
  return plusDays(key, 1 - isoWeekday(key));
}

/** Les 7 dates (lundi → dimanche) de la semaine de `key`. */
export function weekDates(key: string): string[] {
  const monday = weekStartKey(key);
  return Array.from({ length: 7 }, (_, i) => plusDays(monday, i));
}

/**
 * Séances de la semaine en cours et à venir (ancien format fusionné). Les jours déjà passés
 * de la semaine sont GARDÉS : ils comptent dans le plafond du programme (5 séances prévues,
 * 2 déjà faites → plus que 3 à placer).
 */
export function trainingDaysOf(s: TrainingSettings, today: string): TrainingDays {
  const from = weekStartKey(today);
  const out: TrainingDays = {};
  if (s.trainingDay && s.trainingDay.date >= from) out[s.trainingDay.date] = { previous: s.trainingDay.previous };
  for (const [d, v] of Object.entries(s.trainingDays ?? {})) if (d >= from) out[d] = v;
  return out;
}

/**
 * Séance déclarée ET appliquée ce jour-là. Le marqueur seul ne suffit pas : un reset du plan
 * (nouvelle rotation) peut avoir effacé le snapshot du jour, la séance n'est alors plus là.
 */
export function isTrainingDeclared(s: TrainingSettings, date: string, today: string): boolean {
  return !!trainingDaysOf(s, today)[date] && !!s.planSnapshots?.[date];
}

/** Nombre de séances posées dans la semaine de `date`. */
export function sessionsInWeek(days: TrainingDays, date: string): number {
  return weekDates(date).filter((d) => days[d]).length;
}

/**
 * Peut-on AJOUTER une séance la semaine de `date` ? Le programme fixe un plafond (ses jours
 * habituels) : on peut en faire moins, jamais plus. Sans programme réglé, pas de plafond.
 */
export function canAddSession(program: number[] | undefined, days: TrainingDays, date: string): boolean {
  if (!program || program.length === 0) return true;
  return sessionsInWeek(days, date) < program.length;
}

/**
 * Jours où une séance peut être DÉPLACÉE : même semaine, pas déjà en séance. Un jour passé
 * de la semaine en cours compte aussi : la séance y a eu lieu (ramenée par erreur sur un
 * autre jour, ou faite plus tôt que prévu).
 */
export function moveTargets(days: TrainingDays, from: string, today: string): string[] {
  return weekDates(from).filter((d) => d >= weekStartKey(today) && d !== from && !days[d]);
}

/**
 * Jours du programme à poser d'office, d'aujourd'hui à `horizonEnd` inclus : jours habituels
 * pas encore posés ni retirés (`skips`), dans la limite du programme pour chaque semaine (une
 * séance déplacée sur un autre jour compte déjà).
 */
export function programDatesToSchedule(p: {
  program: number[] | undefined;
  days: TrainingDays;
  skips: string[] | undefined;
  today: string;
  horizonEnd: string;
}): string[] {
  const program = p.program ?? [];
  if (program.length === 0) return [];
  const skips = new Set(p.skips ?? []);
  const taken = { ...p.days };
  const out: string[] = [];
  for (let d = p.today; d <= p.horizonEnd; d = plusDays(d, 1)) {
    if (!program.includes(isoWeekday(d)) || taken[d] || skips.has(d)) continue;
    if (sessionsInWeek(taken, d) >= program.length) continue;
    taken[d] = { auto: true };
    out.push(d);
  }
  return out;
}

/** Dernier jour posé d'office : la fin de la semaine prochaine (ce que montre la bande de jours). */
export function programHorizonEnd(today: string): string {
  return plusDays(weekStartKey(today), 13);
}

/**
 * Remplace le créneau `slot` de `plan` par celui de `source` (ou le retire si `source` n'en a
 * pas). Sert au déplacement d'une séance « boîtes déjà prêtes » : seule la collation suit la
 * séance, les repas déjà préparés ne bougent pas.
 */
export function withSlotFrom(plan: PlanTemplateMeal[], source: PlanTemplateMeal[], slot: PlanTemplateMeal['slot'] = 'collation'): PlanTemplateMeal[] {
  const repl = source.find((m) => m.slot === slot);
  const rest = plan.filter((m) => m.slot !== slot);
  return repl ? [...rest, { slot, items: repl.items.map((it) => ({ ...it })) }] : rest;
}

/**
 * Séances par semaine supposées tant que l'utilisateur ne l'a pas réglé (liste de courses).
 * Zéro : la liste ne doit contenir que le plan. Supposer des séances y faisait entrer
 * galettes / miel / banane chez des gens qui ne s'entraînent pas ou n'en mangent jamais.
 */
export const DEFAULT_SESSIONS_PER_WEEK = 0;

/** Une journée (plan ou log) est une journée de séance si elle contient le bloc pré-training. */
export function isTrainingDay(meals: Array<{ items: Array<{ foodId: string; preWorkout?: boolean }> }>): boolean {
  const marker = PRE_WORKOUT_ITEMS[0].foodId;
  return meals.some((m) => m.items.some((it) => it.preWorkout || it.foodId === marker));
}

/**
 * Bloc pré-training à prévoir sur la liste de courses. Les séances étant déclarées le jour
 * même, les jours à venir n'en contiennent pas encore : on ajoute le bloc pour les séances
 * de la semaine qui ne figurent pas déjà dans un jour (déjà faites ou déclarées).
 */
export function pendingTrainingItems(
  sessionsPerWeek: number,
  sessionsAlreadyCounted: number,
  isBlocked?: (foodId: string) => boolean,
  /** Bloc de l'utilisateur (cf. preWorkoutItems), le bloc d'origine sinon. */
  block: PlanTemplateMeal['items'] = PRE_WORKOUT_ITEMS
): PlanTemplateMeal['items'] {
  const left = Math.max(0, Math.round(sessionsPerWeek) - sessionsAlreadyCounted);
  if (left === 0) return [];
  return block
    .filter((it) => !(isBlocked?.(it.foodId) ?? false))
    .map((it) => ({ ...it, grams: it.grams * left }));
}

/**
 * Repas d'un jour pour la liste de courses : toujours son PLAN (template ou plan figé),
 * jamais ce qui a été loggé. Un aliment mangé hors plan (resto, snack acheté à part)
 * n'a rien à faire sur la liste, et un jour entamé compte en entier.
 *
 * Seule exception : une séance faite ce jour-là (bloc pré-training dans le log) dont le
 * plan n'a plus trace (plan figé d'un jour passé effacé). Le bloc est alors ajouté pour
 * que la séance compte : sinon la liste la croirait encore à faire et l'ajouterait en trop.
 */
export function shoppingDayMeals(
  planned: PlanTemplateMeal[],
  logged: Array<{ items: Array<{ foodId: string }> }>,
  isBlocked?: (foodId: string) => boolean
): PlanTemplateMeal[] {
  if (!isTrainingDay(logged) || isTrainingDay(planned)) return planned;
  const block = PRE_WORKOUT_ITEMS.filter((it) => !(isBlocked?.(it.foodId) ?? false)).map((it) => ({ ...it }));
  const hasCollation = planned.some((m) => m.slot === 'collation');
  return hasCollation
    ? planned.map((m) => (m.slot === 'collation' ? { slot: m.slot, items: [...m.items, ...block] } : m))
    : [...planned, { slot: 'collation' as const, items: block }];
}

/** Totaux kcal / protéines / lipides d'une liste d'items. */
export function itemsTotals(items: PlanTemplateMeal['items'], byId: FoodResolver) {
  let kcal = 0, protein = 0, fat = 0;
  for (const it of items) {
    const f = byId(it.foodId);
    if (!f) continue;
    const g = toNativeGrams(f, it.grams, it.cooked) / 100;
    kcal += f.kcalPer100g * g;
    protein += f.proteinPer100g * g;
    fat += f.fatPer100g * g;
  }
  return { kcal, protein, fat };
}

/** Catégories gardées dans la collation d'un jour de séance (mangées après l'entraînement). */
const KEPT_IN_COLLATION = new Set(['proteine', 'lipide']);
/** Catégories réduites pour faire de la place au bloc (les protéines ne bougent jamais). */
export const FLEXIBLE = new Set(['glucide', 'lipide']);
/** Part minimale gardée de chaque féculent / matière grasse : jamais de portion ridicule. */
export const MIN_SHARE = 0.6;

const allItems = (day: PlanTemplateMeal[]) => day.flatMap((m) => m.items);

/**
 * Transforme le plan d'une journée en journée de séance, à calories égales tant que le
 * plancher MIN_SHARE le permet (que le jour soit normal ou déjà en recharge). `isBlocked`
 * écarte un aliment du bloc exclu par le profil alimentaire. Sans collation, elle est créée.
 */
export function buildTrainingDayPlan(
  day: PlanTemplateMeal[],
  byId: FoodResolver,
  isBlocked?: (foodId: string) => boolean,
  /** Remplacements durables (galettes → rice pudding…), appliqués au bloc. */
  swaps?: Record<string, string>
): PlanTemplateMeal[] {
  const block = preWorkoutItems(byId as (id: string) => Food | undefined, swaps, isBlocked);
  const targetKcal = itemsTotals(allItems(day), byId).kcal;

  // Collation réduite à ses protéines et oléagineux ; le bloc la complète à la fin.
  const rest = day.map((m) =>
    m.slot === 'collation'
      ? { slot: m.slot, items: m.items.filter((it) => KEPT_IN_COLLATION.has(byId(it.foodId)?.category ?? '')) }
      : { slot: m.slot, items: [...m.items] }
  );

  // Calories en trop une fois le bloc ajouté, à retirer des féculents / matières grasses.
  const isFlexible = (foodId: string) => FLEXIBLE.has(byId(foodId)?.category ?? '');
  const excess = itemsTotals(allItems(rest), byId).kcal + itemsTotals(block, byId).kcal - targetKcal;
  const flexKcal = itemsTotals(allItems(rest).filter((it) => isFlexible(it.foodId)), byId).kcal;
  const share = excess > 0 && flexKcal > 0 ? Math.max(MIN_SHARE, 1 - excess / flexKcal) : 1;

  const scaled = rest.map((m) => ({
    slot: m.slot,
    items: m.items.map((it) =>
      share < 1 && isFlexible(it.foodId)
        ? { ...it, grams: quantizeGrams(byId(it.foodId), it.grams * share, it.cooked) }
        : it
    )
  }));

  const hasCollation = scaled.some((m) => m.slot === 'collation');
  const withBlock = hasCollation
    ? scaled.map((m) => (m.slot === 'collation' ? { slot: m.slot, items: [...m.items, ...block] } : m))
    : [...scaled, { slot: 'collation' as const, items: block }];
  return withBlock.filter((m) => m.items.length > 0);
}
