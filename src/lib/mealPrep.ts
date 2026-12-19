import type { Food, MealSlot, PlanTemplateMeal } from '@/types';
import { MEAL_SLOTS } from '@/types/meal';
import { quantizeGrams } from './portions';
import { FLEXIBLE, MIN_SHARE, PRE_WORKOUT_ITEMS, itemsTotals } from './trainingDay';
import { MAX_SHARE } from './estimateRebalance';

/* =========================================================================
 *  MEAL PREP par repas.
 *
 *  On prépare souvent un seul repas à l'avance (le déjeuner du lendemain), pas toute la
 *  journée. Les repas cochés (« boîtes ») gardent leurs quantités ; les autres suivent la
 *  cible du jour ET absorbent l'écart des boîtes : si le coach baisse la cible après la
 *  pesée du soir, le petit-déj et le dîner baissent un peu plus pour que la journée tombe
 *  juste. Même règle que les autres recalages : féculents et matières grasses d'un même
 *  pourcentage, protéines intactes, entre MIN_SHARE et MAX_SHARE de la portion.
 *
 *  Stockage (AppSettings.prepDays[date]) : `slots` = repas préparés. ABSENT = journée
 *  entière, ce qu'écrivaient les versions précédentes : un ancien jour coché reste lu tel
 *  quel, sans migration.
 * ========================================================================= */

export interface PrepEntry {
  previous?: PlanTemplateMeal[];
  wasAuto?: boolean;
  slots?: MealSlot[];
}

/** Journée entière préparée (ancien format compris). */
export const isFullPrep = (entry: PrepEntry | undefined): boolean => !!entry && !entry.slots;

/** Repas préparés d'un jour, dans l'ordre de la journée (journée entière : ceux du plan). */
export function preppedSlotsOf(entry: PrepEntry | undefined, plan: PlanTemplateMeal[]): MealSlot[] {
  if (!entry) return [];
  const slots = entry.slots ?? plan.filter((m) => m.items.length > 0).map((m) => m.slot);
  return MEAL_SLOTS.filter((s) => slots.includes(s));
}

/** Repas dont les quantités sont figées hors journée entière (exclus des reports). */
export const partialBoxSlots = (entry: PrepEntry | undefined): MealSlot[] => entry?.slots ?? [];

/** En dessous de cet écart (kcal), on ne touche pas aux repas restants (bruit d'arrondi). */
const MIN_FIT_KCAL = 20;
const BLOCK_IDS = new Set(PRE_WORKOUT_ITEMS.map((it) => it.foodId));

/**
 * Plan `base` (ce que la journée serait sans meal prep) dont les repas `slots` sont
 * remplacés par ceux de `boxes` (les boîtes, quantités telles quelles). L'écart de calories
 * est compensé sur les féculents et le gras des AUTRES repas, pour garder le total de
 * `base`. Hors des bornes MIN_SHARE / MAX_SHARE, la journée s'écarte un peu de sa cible
 * plutôt que de proposer des portions absurdes. Pur.
 */
export function fitAroundBoxes(
  base: PlanTemplateMeal[],
  boxes: PlanTemplateMeal[],
  slots: MealSlot[],
  byId: (id: string) => Food | undefined
): PlanTemplateMeal[] {
  const fixed = new Set(slots.filter((s) => boxes.some((m) => m.slot === s)));
  if (fixed.size === 0) return base;
  const box = (s: MealSlot) => ({ slot: s, items: boxes.find((m) => m.slot === s)!.items.map((it) => ({ ...it })) });
  const merged = [
    ...base.map((m) => (fixed.has(m.slot) ? box(m.slot) : m)),
    ...[...fixed].filter((s) => !base.some((m) => m.slot === s)).map(box)
  ];
  const kcal = (p: PlanTemplateMeal[]) => itemsTotals(p.flatMap((m) => m.items), byId).kcal;
  const wanted = kcal(base) - kcal(merged);
  const isFlexible = (slot: MealSlot, foodId: string) =>
    !fixed.has(slot) && !BLOCK_IDS.has(foodId) && FLEXIBLE.has(byId(foodId)?.category ?? '');
  const flexKcal = itemsTotals(merged.flatMap((m) => m.items.filter((it) => isFlexible(m.slot, it.foodId))), byId).kcal;
  if (flexKcal <= 0 || Math.abs(wanted) < MIN_FIT_KCAL) return merged;
  const share = Math.min(MAX_SHARE, Math.max(MIN_SHARE, 1 + wanted / flexKcal));
  return merged.map((m) => ({
    slot: m.slot,
    items: m.items.map((it) =>
      isFlexible(m.slot, it.foodId) ? { ...it, grams: quantizeGrams(byId(it.foodId), it.grams * share, it.cooked) } : it
    )
  }));
}
