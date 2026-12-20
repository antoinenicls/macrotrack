import { create } from 'zustand';
import type { GoalMode, Profile, PlanTemplateMeal, Meal, FoodTag, MealSlot } from '@/types';
import { profileRepo, settingsRepo } from '@/services/repositories';
import type { FullSettings } from '@/services/repositories/settingsRepo';
import type { Food } from '@/types';
import { computeMacrosFromGrams, proteinTargetG, fatTargetG, muscleSafeFloorKcal, carbFloorKcal, bmr, tdee, macrosForItem, sumMacros } from '@/lib/nutrition';
import { computeAdaptiveTarget, estimateMaintenance, refeedGuidance, lastRecharge, shouldAutoRefeed, MAINTENANCE_WINDOW_DAYS } from '@/lib/coach';
import { smoothedCurrentKg, smoothedBodyFatPct, effectiveGoalWeightKg } from '@/lib/trend';
import { withProgramSessions } from '@/lib/activity';
import { getTemplateForDate } from '@/lib/templates';
import { addDays, dayKey, todayKey } from '@/lib/dates';
import { MAX_CARRY_DAYS, applyCarryOver, carryOverFor, carrySettingsOf, finalSurplus, planKcal } from '@/lib/estimateRebalance';
import { SEED_WEEKLY_ROTATION, scaleRotationToTargets } from '@/data/seedWeeklyRotation';
import { substituteRotationToAllowed } from '@/lib/foodSelection';
import { usableFoodIds, isExcluded } from '@/lib/diet';
import { applyFoodSwaps, applyDaySwaps, swapInDayPlan } from '@/lib/swap';
import { applyMealStructure } from '@/lib/mealStructure';
import { injectAddonFoods } from '@/lib/addons';
import { buildTrainingDayPlan, isTrainingDay, trainingDaysOf, canAddSession, programDatesToSchedule, programHorizonEnd, isoWeekday, weekStartKey, withSlotFrom, type DaySwap, type TrainingDays } from '@/lib/trainingDay';
import type { ShoppingState } from '@/lib/shoppingExtras';
import { fitAroundBoxes, isFullPrep, partialBoxSlots, type PrepEntry } from '@/lib/mealPrep';

/**
 * Entrées communes du jour de recharge, mêmes que RefeedCard : maintenance mesurée si dispo,
 * sinon formule ; protéines courantes tenues constantes. `g.recommended` garde contre un
 * refeed hors sèche ou à %MG trop haut (où il n'a pas de sens).
 */
async function refeedContext(profile: Profile, settings: FullSettings) {
  const [{ useFoodsStore }, { useWeightStore }, { mealsRepo }] = await Promise.all([
    import('./foodsStore'),
    import('./weightStore'),
    import('@/services/repositories')
  ]);
  const byId = useFoodsStore.getState().byId;
  const weights = useWeightStore.getState().weights;
  const meals = await mealsRepo.all();
  const deficit = settings.deficitKcal ?? 0;
  const est = estimateMaintenance(meals, byId, weights, MAINTENANCE_WINDOW_DAYS);
  const maintenanceKcal = est.ok ? est.tdee : Math.round(tdee(profile));
  const currentProteinG = profile.targetProteinG ?? proteinTargetG(profile, deficit);
  const g = refeedGuidance(profile, maintenanceKcal, currentProteinG, deficit);
  return { g, byId, meals, deficit, maintenanceKcal };
}

/**
 * Construit le plan hebdo appliqué : rotation curée → substitution des aliments non
 * autorisés par la sélection (même rôle) → scaling « protéines-fixes » sur les cibles.
 * `selectedFoodIds` absent → aucune substitution (rotation intacte).
 */
function buildScaledPlan(
  settings: FullSettings,
  foods: Food[],
  byId: (id: string) => Food | undefined,
  kcal: number,
  protein: number,
  fat: number
): Record<string, PlanTemplateMeal[]> {
  // Exclusions strictes appliquées AVANT toute substitution : un aliment interdit ne doit
  // jamais pouvoir rentrer par la porte de derrière.
  const allowed = usableFoodIds(settings.selectedFoodIds, settings.excludedTags, foods);
  const rotation = substituteRotationToAllowed(
    SEED_WEEKLY_ROTATION, allowed, byId,
    (f) => isExcluded(f, settings.excludedTags)
  );
  // Remplacements durables APRÈS la substitution : un choix explicite de l'utilisateur
  // prime sur celui du moteur.
  const swapped = applyFoodSwaps(rotation, settings.foodSwaps, byId);
  // Ingrédients d'appoint disponibles injectés APRÈS la substitution (jamais remplacés par
  // un autre du même rôle) mais AVANT le scaling, pour qu'ils entrent dans le budget
  // calorique et que le plan se re-échelonne autour d'eux.
  const withAddons = injectAddonFoods(
    swapped, settings.addonFoods,
    (id) => isExcluded(byId(id), settings.excludedTags)
  );
  // `byId` (et pas la base seed figée) : le plan peut contenir des aliments créés par
  // l'utilisateur, ou des aliments du seed dont il a corrigé les macros.
  const scaled = scaleRotationToTargets(withAddons, kcal, protein, fat, byId);
  // Structure des repas EN DERNIER : elle ne fait que déplacer des aliments d'un repas à
  // l'autre, donc elle ne peut pas dérégler des cibles déjà atteintes.
  return applyMealStructure(scaled, settings.activeSlots);
}

/**
 * Une journée est « entamée » dès qu'au moins un aliment DU PLAN a été coché ce jour-là.
 * C'est le seul cas où réécrire le plan du jour poserait problème (des aliments déjà
 * validés se « dé-valideraient »). Tant que rien n'est coché, on peut recalculer le
 * menu du jour en direct.
 */
function isTodayStarted(meals: Meal[]): boolean {
  const today = todayKey();
  return meals.some((m) => m.date === today && m.items.some((it) => it.fromTemplate));
}

/**
 * Fige le plan du JOUR avant qu'un ré-ajustement (nouvelle sélection d'aliments, nouvelle
 * cible…) ne réécrive les templates hebdo — MAIS uniquement si la journée est déjà entamée
 * (`started`). Sinon on NE fige PAS : la modification s'applique IMMÉDIATEMENT au menu du
 * jour (au lieu d'attendre demain). Ainsi, changer ses aliments un jour où l'on n'a encore
 * rien coché met le plan à jour tout de suite ; si on a déjà validé des aliments, on protège
 * la journée en cours (le changement prend effet demain). Préserve la valeur du matin si un
 * snapshot existait déjà, et ne conserve jamais de snapshot de jour passé.
 * `settings` doit être l'état AVANT rescale.
 *
 * Un snapshot du jour DÉJÀ présent est toujours conservé, même si la journée n'est pas
 * entamée : il ne peut venir que d'un gel du matin ou d'un remplacement ponctuel décidé
 * par l'utilisateur, et un re-calibrage automatique n'a pas à effacer ce choix.
 */
function freezeTodayPlan(settings: FullSettings, started: boolean): Record<string, PlanTemplateMeal[]> {
  const today = todayKey();
  const next: Record<string, PlanTemplateMeal[]> = {};
  // Conserve d'éventuels snapshots FUTURS ; on ne garde jamais le passé.
  for (const [date, plan] of Object.entries(settings.planSnapshots ?? {})) {
    if (date > today) next[date] = plan;
  }
  const existing = settings.planSnapshots?.[today];
  if (existing) next[today] = existing;
  else if (started) next[today] = getTemplateForDate(today, settings);
  return next;
}

interface ProfileState {
  profile: Profile | null;
  settings: FullSettings | null;
  loaded: boolean;
  load: () => Promise<void>;
  saveProfile: (p: Profile) => Promise<void>;
  saveSettings: (s: FullSettings) => Promise<void>;
  savePlanTemplate: (tpl: PlanTemplateMeal[]) => Promise<void>;
  /** Sauvegarde un plan spécifique pour un jour de la semaine ISO (1=lundi..7=dimanche). */
  saveWeekdayTemplate: (weekday: number, tpl: PlanTemplateMeal[]) => Promise<void>;
  /** Supprime le plan spécifique d'un jour (retour au plan commun). */
  clearWeekdayTemplate: (weekday: number) => Promise<void>;
  /** Remplace les 7 plans hebdo (utilisé pour charger la rotation pré-conçue). */
  saveAllWeeklyTemplates: (rotation: Record<string, PlanTemplateMeal[]>) => Promise<void>;
  /**
   * Met à jour le stock garde-manger d'un aliment (grammes d'achat).
   * `grams <= 0` retire l'entrée (plus de stock déclaré).
   */
  setPantryStock: (foodId: string, grams: number) => Promise<void>;
  /**
   * Met à jour les articles « en plus » de la liste de courses à partir de l'état
   * le plus récent du store (sûr même pour des mises à jour rapprochées). Renvoyer
   * le même état (référence) n'écrit rien.
   */
  updateShopping: (fn: (cur: ShoppingState) => ShoppingState) => Promise<void>;
  /**
   * Recalcule et APPLIQUE la cible calorique du jour à partir des recommandations
   * du coach (maintenance mesurée, ou correction anti-stagnation ±150), puis
   * re-scale le plan. Appelé automatiquement après une pesée si `adaptiveTargets`
   * est actif → l'utilisateur n'a qu'à suivre le chiffre affiché.
   */
  recalcTargetsFromWeight: () => Promise<void>;
  /**
   * Fixe une cible calorique explicite (ex. issue de la maintenance mesurée par le
   * coach), recalcule les macros et re-scale le plan en protéines-fixes.
   */
  applyTargetKcal: (kcal: number) => Promise<void>;
  /**
   * Met à jour la liste des aliments autorisés et RECONSTRUIT le plan (substitution par
   * rôle + scaling), sur les cibles courantes. Le changement s'applique dès demain
   * (journée en cours figée).
   */
  setSelectedFoods: (ids: string[]) => Promise<void>;
  /**
   * Reconstruit le plan à sélection INCHANGÉE (ex. après édition des macros d'un aliment,
   * ou ajout/suppression d'un aliment) pour que les portions reflètent les nouvelles valeurs.
   */
  rebuildPlan: () => Promise<void>;
  /**
   * Remplacement DURABLE d'un aliment par un autre dans toute la rotation. Le remplaçant
   * entre aussi dans la sélection : le vouloir au menu, c'est l'accepter dans sa diète.
   */
  setFoodSwap: (fromFoodId: string, toFoodId: string) => Promise<void>;
  /** Annule un remplacement durable (retour à l'aliment d'origine). */
  clearFoodSwap: (fromFoodId: string) => Promise<void>;
  /** Choisit les repas de la journée (les repas retirés sont reversés, pas supprimés). */
  setActiveSlots: (slots: MealSlot[]) => Promise<void>;
  /**
   * Bascule la disponibilité d'un ingrédient d'appoint (« j'en ai / j'en ai pas ») et
   * reconstruit le plan : disponible → injecté et le plan se re-échelonne autour de lui ;
   * indisponible → retiré, les autres aliments absorbent ses calories. Cf. lib/addons.
   * `addonId` = clé stable de l'appoint (pas l'aliment, qui change avec le parfum).
   */
  setAddonAvailable: (addonId: string, available: boolean) => Promise<void>;
  /**
   * Choisit la VARIANTE active d'un ingrédient d'appoint (parfum, marque) et reconstruit le
   * plan. Sans effet si la variante n'est pas déclarée pour cet appoint.
   */
  setAddonVariant: (addonId: string, foodId: string) => Promise<void>;
  /**
   * Reprend une sèche au rythme donné (%/sem) après une phase de récupération : repose une
   * date de sèche fraîche, efface le marqueur de récupération, réactive l'adaptatif et
   * recalcule. Utilisé par le rappel « récup faite » (RecoveryCard).
   */
  resumeCut: (ratePctPerWeek: number) => Promise<void>;
  /**
   * Active / lève la pause diète (vacances). En pause : cible tenue à la maintenance,
   * recalcul auto suspendu. À la reprise : la cible du mode/rythme configuré est rétablie.
   */
  setDietPaused: (paused: boolean) => Promise<void>;
  /**
   * Pose les exclusions strictes (profil alimentaire, allergies) et reconstruit le plan.
   * Les remplacements durables qui pointaient vers un aliment devenu interdit sont
   * supprimés : les garder ferait rentrer l'aliment exclu par la porte de derrière.
   */
  setExcludedTags: (tags: FoodTag[]) => Promise<void>;
  /**
   * Remplacement PONCTUEL, pour une seule date : écrit le plan figé de ce jour sans
   * toucher à la rotation. Le lendemain, le menu d'origine revient.
   */
  swapForDay: (dateKey: string, slot: PlanTemplateMeal['slot'], fromFoodId: string, to: Food) => Promise<void>;
  /**
   * Applique un JOUR DE RECHARGE (refeed) à AUJOURD'HUI en un tap : re-scale le plan du jour
   * à la maintenance (protéines inchangées, lipides bas, glucides ↑) et le fige en snapshot
   * du jour. Se reverte tout seul demain. No-op si un refeed n'est pas recommandé (hors
   * sèche, %MG trop haut). Cf. [[zero-manual-steps]].
   */
  applyRefeedToday: () => Promise<void>;
  /**
   * Après la saisie d'un repas extérieur AUJOURD'HUI : bascule la journée en recharge si elle
   * est due et que le repas dépasse nettement le créneau prévu (cf. coach.shouldAutoRefeed).
   * Renvoie vrai si la recharge a été appliquée (pour le signaler, annulable).
   */
  autoRefeedForEstimate: (overshootKcal: number) => Promise<boolean>;
  /** Annule le refeed du jour : retire le snapshot du jour et le marqueur (retour au plan de sèche). */
  clearRefeedToday: () => Promise<void>;
  /**
   * Déclare une SÉANCE à une date (aujourd'hui ou à venir, pour le meal prep) : la collation
   * devient le bloc pré-training (galettes, miel, banane) et le reste du jour se
   * re-échelonne autour, figé en snapshot de ce jour. Cf. lib/trainingDay.
   */
  applyTraining: (date: string) => Promise<'added' | 'full' | 'noop'>;
  /**
   * Retire la séance d'une date : restaure le plan de ce jour d'avant la séance. Un jour du
   * programme retiré n'est plus reposé d'office (semaine chargée, déplacement…).
   */
  clearTraining: (date: string) => Promise<void>;
  /**
   * Déplace une séance sur un autre jour de la même semaine. `keepBoxes` : les repas sont
   * déjà préparés → seule la collation suit la séance (bloc pré-training retiré de `from`,
   * posé sur `to`), le reste des deux journées ne bouge pas. Sinon les deux menus sont recalés.
   */
  moveTraining: (from: string, to: string, keepBoxes: boolean) => Promise<void>;
  /** Règle les jours habituels du programme (ISO 1-7) et pose les séances qui en découlent. */
  setTrainingProgram: (weekdays: number[]) => Promise<void>;
  /** Pose d'office les séances du programme jusqu'à la fin de la semaine prochaine. */
  syncProgramSessions: () => Promise<void>;
  /**
   * Coche / décoche le MEAL PREP d'un ou plusieurs jours (aujourd'hui ou à venir) : cochés,
   * leurs quantités sont figées telles qu'affichées (ce sont celles des boîtes).
   */
  setPrepDone: (dates: string[], done: boolean) => Promise<void>;
  /**
   * Meal prep PAR REPAS d'un jour : `slots` = repas préparés (vide = aucun, tous ceux du plan
   * = journée entière). Les boîtes gardent leurs quantités, les autres repas suivent la cible
   * et absorbent l'écart (cf. lib/mealPrep).
   */
  setPrepSlots: (date: string, slots: MealSlot[]) => Promise<void>;
  /**
   * Mémorise le surplus non compensable d'un jour avec repas estimé (0 = l'efface), reporté
   * sur les jours suivants. Purge les dates sorties de la fenêtre de report. `loggedKcal`
   * (journée passée corrigée après coup) : le surplus est soldé aussitôt sur ce qui a été mangé.
   */
  setEstimateSurplus: (date: string, kcal: number, refKcal: number, loggedKcal?: number) => Promise<void>;
  /**
   * Journées finies avec un repas estimé : ramène leur surplus à ce qui a vraiment été mangé
   * (un dîner sauté ne se reporte pas). À l'ouverture de l'app et à son retour au premier plan.
   */
  finalizeEstimateSurplus: () => Promise<void>;
}

/** Snapshots sans les dates passées (même règle de purge partout). */
function futureSnapshots(settings: FullSettings, today: string): Record<string, PlanTemplateMeal[]> {
  const out: Record<string, PlanTemplateMeal[]> = {};
  for (const [date, plan] of Object.entries(settings.planSnapshots ?? {})) {
    if (date >= today) out[date] = plan;
  }
  return out;
}

/**
 * Réglages avec les séances `days` (passé purgé), au nouveau format : l'ancien champ
 * `trainingDay` (une seule séance) est retiré, son contenu ayant été repris par trainingDaysOf.
 */
function withTrainingDays(settings: FullSettings, days: TrainingDays, skips = settings.trainingSkips): FullSettings {
  const { trainingDay: _legacy, ...rest } = settings;
  void _legacy;
  const today = todayKey();
  const from = weekStartKey(today);
  return {
    ...rest,
    trainingDays: trainingDaysOf({ trainingDays: days }, today),
    trainingSkips: [...new Set((skips ?? []).filter((d) => d >= from))]
  };
}

/** Meal prep du jour fait (au moins une boîte prête) ? */
const isPrepped = (settings: FullSettings, date: string) => !!settings.prepDays?.[date];
/** Journée entière préparée ? */
const isFullyPrepped = (settings: FullSettings, date: string) => isFullPrep(settings.prepDays?.[date]);

/**
 * Plan `next` d'un jour (séance posée, retirée…) en gardant ses boîtes, prises dans `current`.
 * Journée entière préparée : seule la collation suit (`withSlotFrom`). Meal prep par repas :
 * les boîtes restent, sauf la collation qu'une séance change toujours, et les autres repas
 * absorbent l'écart. Sans meal prep : `next` tel quel.
 */
function withBoxes(
  settings: FullSettings,
  date: string,
  current: PlanTemplateMeal[],
  next: PlanTemplateMeal[],
  byId: (id: string) => Food | undefined
): PlanTemplateMeal[] {
  const entry = settings.prepDays?.[date];
  if (!entry) return next;
  if (isFullPrep(entry)) return withSlotFrom(current, next);
  return fitAroundBoxes(next, current, partialBoxSlots(entry).filter((s) => s !== 'collation'), byId);
}

/**
 * Plan qu'aurait le jour SANS son meal prep, `null` = le template du jour (pas de plan figé) :
 * séance du programme → recalculée sur la cible ; séance à la main → son plan figé ; jour
 * avec remplacements → template + remplacements ; sinon le plan figé d'avant la coche.
 */
function planWithoutPrep(
  date: string,
  settings: FullSettings,
  entry: PrepEntry | undefined,
  byId: (id: string) => Food | undefined
): PlanTemplateMeal[] | null {
  const t = trainingDaysOf(settings, todayKey())[date];
  if (t) return t.auto || entry?.wasAuto ? autoSessionPlan(date, settings, byId, t.swaps) : getTemplateForDate(date, settings);
  const swaps = settings.daySwaps?.[date];
  if (swaps?.length && settings.lastRefeedDate !== date) return applyDaySwaps(templateWithoutSnapshot(date, settings), swaps, byId);
  if (entry?.previous && !isTrainingDay(entry.previous)) return entry.previous;
  return null;
}

/** Meal prep sans les jours passés. */
function prepDaysFrom(settings: FullSettings, today: string): NonNullable<FullSettings['prepDays']> {
  const out: NonNullable<FullSettings['prepDays']> = {};
  for (const [d, v] of Object.entries(settings.prepDays ?? {})) if (d >= today) out[d] = v;
  return out;
}

/** Le jour fait-il partie du programme (jours habituels) ? */
const isProgramDay = (settings: FullSettings, date: string) =>
  (settings.trainingProgram ?? []).includes(isoWeekday(date));

/**
 * Après un ré-ajustement de la cible (rotation rebâtie) : les séances posées d'office par le
 * programme suivent la nouvelle cible, comme un jour normal, remplacements d'aliments du
 * jour ré-appliqués. Celles déclarées ou déplacées à la main, ou au meal prep fait, gardent
 * leurs quantités (boîtes). Aujourd'hui aussi suit la cible tant que rien n'est coché.
 */
function refreshAutoSessions(
  next: FullSettings,
  byId: (id: string) => Food | undefined,
  todayStarted = true
): FullSettings {
  const today = todayKey();
  const days = trainingDaysOf(next, today);
  const planSnapshots = { ...(next.planSnapshots ?? {}) };
  const follows = (date: string) => date > today || (date === today && !todayStarted);
  for (const [date, entry] of Object.entries(days)) {
    if (!follows(date) || !entry.auto || entry.previous || isPrepped(next, date)) continue;
    planSnapshots[date] = autoSessionPlan(date, next, byId, entry.swaps);
  }
  // Jours sans séance dont un aliment a été remplacé : nouveau plan, remplacements ré-appliqués.
  // Pas un jour de recharge (plan du jour re-scalé exprès) ni au meal prep fait (boîtes).
  for (const [date, swaps] of Object.entries(next.daySwaps ?? {})) {
    if (!follows(date) || days[date] || isPrepped(next, date) || next.lastRefeedDate === date) continue;
    planSnapshots[date] = applyDaySwaps(templateWithoutSnapshot(date, next), swaps, byId);
  }
  // Meal prep par repas : les boîtes restent, les autres repas suivent la nouvelle cible et
  // absorbent l'écart. Une séance à la main reste figée (son plan sert de base).
  for (const [date, entry] of Object.entries(next.prepDays ?? {})) {
    const boxes = next.planSnapshots?.[date];
    if (isFullPrep(entry) || !boxes || !follows(date) || next.lastRefeedDate === date) continue;
    const base = planWithoutPrep(date, next, entry, byId) ?? templateWithoutSnapshot(date, next);
    planSnapshots[date] = fitAroundBoxes(base, boxes, partialBoxSlots(entry), byId);
  }
  return { ...next, planSnapshots };
}

/** Plan d'une séance du programme : template du jour en séance, remplacements du jour ré-appliqués. */
function autoSessionPlan(
  date: string,
  settings: FullSettings,
  byId: (id: string) => Food | undefined,
  swaps: DaySwap[] | undefined
): PlanTemplateMeal[] {
  return applyDaySwaps(trainingPlan(templateWithoutSnapshot(date, settings), settings, byId), swaps, byId);
}

export const useProfileStore = create<ProfileState>((set, get) => ({
  profile: null,
  settings: null,
  loaded: false,
  async load() {
    const [stored, settings] = await Promise.all([profileRepo.get(), settingsRepo.get()]);
    // Activité renseignée avant que « Mon programme » n'en donne les séances : on aligne.
    const synced = stored ? withProgramSessions(stored, settings?.trainingProgram?.length ?? 0, bmr(stored)) : null;
    if (synced) await profileRepo.put(synced);
    const profile = synced ?? stored;
    set({ profile: profile ?? null, settings: settings ?? null, loaded: true });
  },
  async saveProfile(p) {
    await profileRepo.put(p);
    set({ profile: { ...p, updatedAt: Date.now() } });
  },
  async saveSettings(s) {
    await settingsRepo.put(s);
    set({ settings: s });
  },
  async savePlanTemplate(tpl) {
    const s = get().settings;
    if (!s) return;
    const next = { ...s, planTemplate: tpl };
    await settingsRepo.put(next);
    set({ settings: next });
  },

  async saveWeekdayTemplate(weekday, tpl) {
    const s = get().settings;
    if (!s) return;
    const next: FullSettings = {
      ...s,
      weeklyTemplates: { ...s.weeklyTemplates, [String(weekday)]: tpl }
    };
    await settingsRepo.put(next);
    set({ settings: next });
  },

  async clearWeekdayTemplate(weekday) {
    const s = get().settings;
    if (!s) return;
    const { [String(weekday)]: _removed, ...rest } = s.weeklyTemplates ?? {};
    void _removed;
    const next: FullSettings = { ...s, weeklyTemplates: rest };
    await settingsRepo.put(next);
    set({ settings: next });
  },

  async saveAllWeeklyTemplates(rotation) {
    const s = get().settings;
    if (!s) return;
    const next: FullSettings = { ...s, weeklyTemplates: { ...rotation } };
    await settingsRepo.put(next);
    set({ settings: next });
  },

  async setPantryStock(foodId, grams) {
    const s = get().settings;
    if (!s) return;
    const pantry = { ...(s.pantry ?? {}) };
    if (grams > 0) pantry[foodId] = Math.round(grams);
    else delete pantry[foodId];
    const next: FullSettings = { ...s, pantry };
    await settingsRepo.put(next);
    set({ settings: next });
  },

  async updateShopping(fn) {
    const s = get().settings;
    if (!s) return;
    const cur: ShoppingState = { extras: s.shoppingExtras ?? [], recents: s.shoppingRecents ?? [] };
    const next = fn(cur);
    if (next.extras === cur.extras && next.recents === cur.recents) return;
    const nextSettings: FullSettings = { ...s, shoppingExtras: next.extras, shoppingRecents: next.recents };
    set({ settings: nextSettings });
    await settingsRepo.put(nextSettings);
  },

  async recalcTargetsFromWeight() {
    const { profile, settings } = get();
    if (!profile || !settings) return;
    // Pause diète : la cible est tenue à la maintenance et NE bouge pas sur une pesée.
    // C'est tout l'intérêt du mode (vacances, données peu fiables) : entrer un poids ne
    // doit pas relancer le déficit ni faire sauter les calories du jour.
    if (settings.dietPaused) return;

    // Phase de RÉCUPÉRATION (maintien post-sèche) : on vise la maintenance THÉORIQUE
    // (formule BMR × activité sur le poids courant), PAS la maintenance mesurée. La mesurée
    // est contaminée par la sèche trop dure qu'on quitte (souvent ressortie près du BMR) :
    // s'y caler ferait « récupérer » à son ancien apport de famine, ce qui n'aurait aucun
    // effet. On mange à sa vraie maintenance estimée pour restaurer le métabolisme, et les
    // logs honnêtes de ces 2-3 semaines recaleront la mesurée vers le haut.
    if (settings.recoveryStartedAt != null) {
      await get().applyTargetKcal(Math.round(tdee(profile)));
      return;
    }

    // Signaux du coach : logs alimentaires (toutes dates) + pesées.
    // Imports dynamiques pour éviter un cycle de modules au chargement.
    const [{ useFoodsStore }, { useWeightStore }, { mealsRepo }] = await Promise.all([
      import('./foodsStore'),
      import('./weightStore'),
      import('@/services/repositories')
    ]);
    const byId = useFoodsStore.getState().byId;
    const weights = useWeightStore.getState().weights;
    const meals = await mealsRepo.all();
    const offset = settings.trendAdjustKcal ?? 0;

    const smoothed = smoothedCurrentKg(weights);

    // %MG LISSÉ pour le coach : la lecture d'impédance brute la plus récente est trop bruitée
    // pour piloter les garde-fous (BMR Katch, fourchette de rythme, plafond de déficit, cible
    // protéique). On calcule les cibles sur un %MG moyenné 7 j. Le profil PERSISTÉ garde, lui,
    // le %MG brut (dernière mesure, source de vérité de la balance) — on ne lisse que le calcul.
    const bfSmoothed = profile.bodyFatPct != null ? smoothedBodyFatPct(weights) : null;
    const coachProfile: Profile =
      bfSmoothed != null ? { ...profile, bodyFatPct: bfSmoothed } : profile;

    // Direction : mode explicite si présent, sinon inféré (rétro-compat) du signe du
    // rythme/déficit legacy — déficit ou rythme de perte > 0 → sèche, déficit < 0 →
    // prise de masse, sinon maintien.
    const mode: GoalMode =
      settings.goalMode ??
      (((settings.lossRatePctPerWeek ?? 0) > 0 || (settings.deficitKcal ?? 0) > 0)
        ? 'cut'
        : (settings.deficitKcal ?? 0) < 0
        ? 'bulk'
        : 'maintain');

    // Déficit EFFECTIF, SIGNÉ (positif = déficit / sèche, négatif = surplus / prise). Si
    // un rythme %/sem est configuré (approche science du sport), il est la source de
    // vérité : le déficit kcal en est dérivé sur le poids LISSÉ courant
    // (`déficit = ±rate% × poids × 7700 / 7`) → il se recalibre tout seul à mesure que
    // le poids bouge. En sèche sans rythme, mode legacy piloté par `deficitKcal`.
    const weightForRate = smoothed ?? profile.weightKg;
    const kcalFromRate = (pct: number) => Math.round((pct / 100) * weightForRate * 7700 / 7);
    const deficitRaw =
      mode === 'cut'
        ? (settings.lossRatePctPerWeek != null ? kcalFromRate(settings.lossRatePctPerWeek) : (settings.deficitKcal ?? 400))
        : mode === 'bulk'
        ? -kcalFromRate(settings.gainRatePctPerWeek ?? 0.25)
        : 0;
    // Un rythme %/sem pilote le déficit (à rafraîchir dans le cache `deficitKcal`) :
    // toujours en prise de masse, et en sèche dès qu'un rythme est défini.
    const rateDriven = mode === 'bulk' || (mode === 'cut' && settings.lossRatePctPerWeek != null);

    // Bascule AUTO en maintien quand l'objectif de poids est atteint (sur le poids
    // LISSÉ, pas une pesée isolée). En sèche : poids ≤ objectif ; en prise : poids ≥
    // objectif. Une seule fois : ensuite déficit 0 (+ rythmes 0) persisté → plus de
    // re-bascule.
    // Objectif en %MG : converti en poids (masse maigre constante) sur les valeurs lissées.
    const goalKg = effectiveGoalWeightKg(profile, weights);
    const goalReached =
      goalKg != null && smoothed != null &&
      ((mode === 'cut' && deficitRaw > 0 && smoothed <= goalKg + 0.1) ||
       (mode === 'bulk' && deficitRaw < 0 && smoothed >= goalKg - 0.1));
    const deficit = goalReached ? 0 : deficitRaw;
    const effectiveMode: GoalMode = goalReached ? 'maintain' : mode;
    // 1re atteinte de l'objectif : on persistera la bascule même si la cible bouge peu.
    const firstReach = goalReached && settings.goalReachedAt == null;

    const reco = computeAdaptiveTarget(
      coachProfile, deficit, offset, meals, byId, weights,
      settings.measuredActivityFactor, settings.slowdownGuardEnabled ?? true, effectiveMode,
      settings.allowBelowBmr ?? false
    );

    // Garde anti-emballement : une correction de TENDANCE (±150, relative) ne
    // s'applique qu'une fois tous les 7 jours, sinon elle se cumulerait à chaque
    // pesée. La maintenance MESURÉE (absolue) n'est pas concernée : elle converge.
    const now = Date.now();
    const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
    const guardActive = reco.source === 'trend-nudge' && now - (settings.lastAutoAdjustAt ?? 0) < WEEK_MS;

    // Cible visée : si la correction tendance est en veille (garde hebdo), on
    // garde la cible = formule + offset DÉJÀ acquis (sans le nouvel incrément).
    // Re-clampe au plancher de sécurité : retirer le nudge pourrait repasser dessous.
    // Réutilise le plancher CHOISI par le coach (préservation musculaire en sèche, sinon
    // BMR/absolu). Recalculer un minSafeKcal ici raterait le plancher anti-fonte musculaire
    // et pourrait laisser la cible repasser près du BMR.
    const newKcal = Math.max(reco.floorKcal, guardActive ? reco.targetKcal - reco.nudgeKcal : reco.targetKcal);

    // Protéines calées sur la MASSE MAIGRE et relevées avec le déficit (préservation
    // musculaire) ; lipides sur le poids ; glucides = reste des calories. Calculées
    // AVANT la garde anti-bruit : le %MG (masse maigre) peut faire bouger les protéines
    // même quand les calories, elles, ne bougent pas (ex. maintenance mesurée stable).
    const macros = computeMacrosFromGrams(newKcal, proteinTargetG(coachProfile, deficit), fatTargetG(coachProfile, newKcal));

    // Évite de réécrire profil + plan pour du bruit : on ne s'arrête que si NI les
    // calories (<25 kcal) NI les protéines (<3 g) NI les lipides (<3 g) n'ont bougé
    // notablement — sauf à la 1re atteinte de l'objectif, où l'on doit persister la
    // bascule en maintien. Les lipides comptent aussi : un changement de réglage
    // (g/kg) doit atteindre le plan même quand calories et protéines sont stables.
    const kcalStable = profile.targetKcal != null && Math.abs(newKcal - profile.targetKcal) < 25;
    const proteinStable = profile.targetProteinG != null && Math.abs(macros.protein - profile.targetProteinG) < 3;
    const fatStable = profile.targetFatG != null && Math.abs(macros.fat - profile.targetFatG) < 3;
    if (!firstReach && kcalStable && proteinStable && fatStable) return;
    const updated: Profile = {
      ...profile,
      targetKcal: newKcal,
      targetProteinG: macros.protein,
      targetFatG: macros.fat,
      targetCarbsG: macros.carbs,
      updatedAt: now
    };
    await profileRepo.put(updated);

    // Re-calibre le plan en "protéines-fixes" : les protéines sont calées sur la
    // cible, seuls glucides/lipides flexent pour atteindre les calories.
    // → en sèche plus forte, les protéines restent hautes (ce qu'on veut).
    // La substitution respecte les aliments sélectionnés (settings.selectedFoodIds).
    const scaled = buildScaledPlan(settings, useFoodsStore.getState().foods, byId, newKcal, macros.protein, macros.fat);
    // On ne PERSISTE le nouvel offset (et la date) que si la correction est réellement
    // appliquée maintenant (déclenchée et hors garde hebdo).
    const applyNudge = reco.source === 'trend-nudge' && !guardActive;
    // Calibre le facteur d'activité réel dès qu'une maintenance a été MESURÉE
    // (= reco.maintenanceKcal). Repli personnalisé pour les futurs jours sans logs.
    const measuredFactor = reco.maintenanceKcal != null
      ? Math.max(1.2, Math.min(2.2, reco.maintenanceKcal / bmr(coachProfile)))
      : null;
    // Calibre le facteur d'activité UNIQUEMENT sur une maintenance mesurée crédible. Si la
    // mesure est aberrante (sous-loggage), on EFFACE un éventuel facteur déjà pollué vers le
    // bas → repli sur le niveau d'activité déclaré, ce qui casse la spirale cible-au-BMR.
    const calibrate = measuredFactor != null
      ? { measuredActivityFactor: measuredFactor }
      : reco.measuredImplausible
        ? { measuredActivityFactor: undefined }
        : {};
    // Fige le plan d'aujourd'hui (valeurs courantes) AVANT d'appliquer le rescale, mais
    // uniquement si la journée est déjà entamée : sinon la nouvelle cible s'applique tout
    // de suite. `meals` est déjà chargé plus haut (signaux du coach).
    const todayStarted = isTodayStarted(meals);
    const planSnapshots = freezeTodayPlan(settings, todayStarted);
    // Bascule en maintien : persiste déficit 0 + l'horodate (bilan hebdo + toast
    // l'annoncent). Si déjà basculé (goalReachedAt présent), on ne ré-écrit pas.
    // Suivi de la durée de sèche / prise continue (déclencheurs "diet break" et
    // "mini-cut"). On pose la date de début dès que le déficit/surplus est actif et
    // qu'elle manque (backfill d'une phase déjà en cours), et on l'efface au passage en
    // maintien (ou dans l'autre direction) / à l'atteinte de l'objectif.
    const cutStartPatch =
      deficit > 0
        ? {
            ...(settings.cutStartedAt == null ? { cutStartedAt: now } : {}),
            // Gèle le facteur d'activité de RÉFÉRENCE au 1er relevé mesuré de la sèche
            // (référentiel du détecteur d'adaptation métabolique, cf. cutBaselineFactor).
            // Une seule fois : une fois posé, il ne bouge plus jusqu'à la fin de la sèche.
            ...(settings.cutBaselineFactor == null && measuredFactor != null
              ? { cutBaselineFactor: measuredFactor }
              : {})
          }
        : { cutStartedAt: undefined, cutBaselineFactor: undefined };
    const bulkStartPatch =
      deficit < 0
        ? (settings.bulkStartedAt == null ? { bulkStartedAt: now } : {})
        : { bulkStartedAt: undefined };

    const nextSettings: FullSettings = refreshAutoSessions({
      ...settings,
      weeklyTemplates: scaled,
      planSnapshots,
      ...calibrate,
      ...cutStartPatch,
      ...bulkStartPatch,
      // Rafraîchit le cache `deficitKcal` (signé) avec le déficit/surplus dérivé du
      // rythme %/sem sur le poids courant (garde CoachCard / bilan hebdo cohérents à
      // mesure que le poids bouge). Hors bascule maintien, qui force 0 + rythmes 0.
      ...(rateDriven && !goalReached ? { deficitKcal: deficitRaw } : {}),
      ...(goalReached
        ? { goalMode: 'maintain' as GoalMode, deficitKcal: 0, lossRatePctPerWeek: 0, gainRatePctPerWeek: 0, goalReachedAt: settings.goalReachedAt ?? now, recoveryStartedAt: undefined }
        : {}),
      ...(applyNudge ? { trendAdjustKcal: reco.trendAdjustKcal, lastAutoAdjustAt: now } : {})
    }, byId, todayStarted);
    await settingsRepo.put(nextSettings);
    set({ profile: updated, settings: nextSettings });

    if (firstReach) {
      try {
        const { useUIStore } = await import('./uiStore');
        useUIStore.getState().toast('🎯 Objectif de poids atteint : cible passée en maintien.', 'success');
      } catch { /* toast best-effort */ }
    }
  },

  async applyTargetKcal(kcal) {
    const { profile, settings } = get();
    if (!profile || !settings) return;
    // Plancher de préservation musculaire (formule TDEE comme maintenance de référence) :
    // même garde-fou anti-fonte musculaire que la cible adaptative.
    const floor = muscleSafeFloorKcal(profile, Math.round(tdee(profile)), { allowBelowBmr: settings.allowBelowBmr ?? false });
    // Même plancher « menu tenable » que le coach, calculé sur le déficit visé.
    const wantedDeficit = Math.max(0, Math.round(tdee(profile)) - Math.round(kcal));
    const targetKcal = Math.max(floor, carbFloorKcal(profile, wantedDeficit), Math.round(kcal));
    // Déficit implicite (maintenance − cible) pour calibrer les protéines sur la
    // masse maigre, comme dans recalcTargetsFromWeight.
    const impliedDeficit = Math.max(0, Math.round(tdee(profile)) - targetKcal);
    const macros = computeMacrosFromGrams(targetKcal, proteinTargetG(profile, impliedDeficit), fatTargetG(profile, targetKcal));
    const updated: Profile = {
      ...profile,
      targetKcal,
      targetProteinG: macros.protein,
      targetFatG: macros.fat,
      targetCarbsG: macros.carbs,
      updatedAt: Date.now()
    };
    await profileRepo.put(updated);

    const [{ useFoodsStore }, { mealsRepo }] = await Promise.all([
      import('./foodsStore'),
      import('@/services/repositories')
    ]);
    const fs = useFoodsStore.getState();
    const scaled = buildScaledPlan(settings, fs.foods, fs.byId, targetKcal, macros.protein, macros.fat);
    // Idem : on ne fige la journée en cours que si elle est déjà entamée (sinon la
    // nouvelle cible s'applique immédiatement au menu du jour).
    const todayStarted = isTodayStarted(await mealsRepo.all());
    const planSnapshots = freezeTodayPlan(settings, todayStarted);
    const nextSettings: FullSettings = refreshAutoSessions({ ...settings, weeklyTemplates: scaled, planSnapshots }, fs.byId, todayStarted);
    await settingsRepo.put(nextSettings);
    set({ profile: updated, settings: nextSettings });
  },

  async setSelectedFoods(ids) {
    const { settings } = get();
    if (!settings) return;
    await get().saveSettings({ ...settings, selectedFoodIds: ids });
    await get().rebuildPlan();
  },

  async rebuildPlan() {
    const { profile, settings } = get();
    if (!profile || !settings) return;
    const [{ useFoodsStore }, { mealsRepo }] = await Promise.all([
      import('./foodsStore'),
      import('@/services/repositories')
    ]);
    const fs = useFoodsStore.getState();
    // Cibles courantes : le plan se rebâtit sur les mêmes calories/macros, avec les
    // aliments autorisés et leurs macros À JOUR. Rebuild INCONDITIONNEL (pas de garde
    // anti-bruit) : sélection / macros ont pu changer sans que les cibles bougent.
    const kcal = profile.targetKcal ?? Math.round(tdee(profile));
    const protein = profile.targetProteinG ?? proteinTargetG(profile);
    const fat = profile.targetFatG ?? fatTargetG(profile, kcal);
    const scaled = buildScaledPlan(settings, fs.foods, fs.byId, kcal, protein, fat);
    // On ne fige la journée en cours que si elle est entamée : sinon le changement de
    // sélection s'applique tout de suite au menu du jour (au lieu d'attendre demain).
    const todayStarted = isTodayStarted(await mealsRepo.all());
    const planSnapshots = freezeTodayPlan(settings, todayStarted);
    const next: FullSettings = refreshAutoSessions({ ...settings, weeklyTemplates: scaled, planSnapshots }, fs.byId, todayStarted);
    await settingsRepo.put(next);
    set({ settings: next });
  },

  async setFoodSwap(fromFoodId, toFoodId) {
    const { settings } = get();
    if (!settings || fromFoodId === toFoodId) return;
    const foodSwaps = { ...(settings.foodSwaps ?? {}), [fromFoodId]: toFoodId };
    // Chaîne de remplacements : si l'origine était elle-même la cible d'un autre
    // remplacement (A→B puis B→C), on redirige vers la cible finale au lieu d'empiler.
    for (const [k, v] of Object.entries(foodSwaps)) {
      if (v === fromFoodId) foodSwaps[k] = toFoodId;
    }
    const sel = settings.selectedFoodIds;
    const selectedFoodIds = sel && !sel.includes(toFoodId) ? [...sel, toFoodId] : sel;
    await get().saveSettings({ ...settings, foodSwaps, selectedFoodIds });
    await get().rebuildPlan();
  },

  async setActiveSlots(slots) {
    const { settings } = get();
    if (!settings) return;
    await get().saveSettings({ ...settings, activeSlots: slots });
    await get().rebuildPlan();
  },

  async setAddonAvailable(addonId, available) {
    const { settings } = get();
    if (!settings?.addonFoods) return;
    const addonFoods = settings.addonFoods.map((a) =>
      a.id === addonId ? { ...a, available } : a
    );
    await get().saveSettings({ ...settings, addonFoods });
    await get().rebuildPlan();
  },

  async setAddonVariant(addonId, foodId) {
    const { settings } = get();
    if (!settings?.addonFoods) return;
    const target = settings.addonFoods.find((a) => a.id === addonId);
    // Garde : on n'active qu'une variante DÉCLARÉE (sinon on injecterait un aliment
    // arbitraire dans le plan), et on évite un rebuild inutile si rien ne change.
    if (!target || target.foodId === foodId) return;
    if (!target.variants?.some((v) => v.foodId === foodId)) return;
    const addonFoods = settings.addonFoods.map((a) =>
      a.id === addonId ? { ...a, foodId } : a
    );
    await get().saveSettings({ ...settings, addonFoods });
    await get().rebuildPlan();
  },

  async resumeCut(ratePctPerWeek) {
    const { profile, settings } = get();
    if (!profile || !settings) return;
    const now = Date.now();
    // Déficit dérivé du rythme sur le poids courant (7700 kcal / kg), comme MacroTargetsForm.
    const deficit = Math.round((ratePctPerWeek / 100) * profile.weightKg * 7700 / 7);
    await get().saveSettings({
      ...settings,
      adaptiveTargets: true,
      goalMode: 'cut',
      lossRatePctPerWeek: ratePctPerWeek,
      deficitKcal: deficit,
      // Nouvelle sèche : la récup a rompu la continuité, on repart d'une date fraîche et
      // d'un facteur de référence vierge (il se re-gèlera au 1er relevé de cette sèche).
      cutStartedAt: now,
      cutBaselineFactor: undefined,
      bulkStartedAt: undefined,
      recoveryStartedAt: undefined,
      // Une reprise de sèche lève une éventuelle pause en cours.
      dietPaused: false
    });
    await get().recalcTargetsFromWeight();
  },

  async setDietPaused(paused) {
    const { profile, settings } = get();
    if (!profile || !settings) return;
    await get().saveSettings({ ...settings, dietPaused: paused });
    if (paused) {
      // Tient la cible à la maintenance : mesurée si dispo (plus juste), sinon formule.
      const [{ useFoodsStore }, { useWeightStore }, { mealsRepo }] = await Promise.all([
        import('./foodsStore'),
        import('./weightStore'),
        import('@/services/repositories')
      ]);
      const est = estimateMaintenance(await mealsRepo.all(), useFoodsStore.getState().byId, useWeightStore.getState().weights, MAINTENANCE_WINDOW_DAYS);
      const maintenance = est.ok ? est.tdee : Math.round(tdee(profile));
      await get().applyTargetKcal(maintenance);
    } else {
      // Reprise : on rétablit la cible pilotée par le mode/rythme (déficit à nouveau actif).
      await get().recalcTargetsFromWeight();
    }
  },

  async setExcludedTags(tags) {
    const { settings } = get();
    if (!settings) return;
    const { useFoodsStore } = await import('./foodsStore');
    const byId = useFoodsStore.getState().byId;
    // Purge des remplacements devenus interdits (source OU cible désormais exclue).
    const foodSwaps = { ...(settings.foodSwaps ?? {}) };
    for (const [from, to] of Object.entries(foodSwaps)) {
      if (isExcluded(byId(to), tags) || isExcluded(byId(from), tags)) delete foodSwaps[from];
    }
    await get().saveSettings({ ...settings, excludedTags: tags, foodSwaps });
    await get().rebuildPlan();
  },

  async clearFoodSwap(fromFoodId) {
    const { settings } = get();
    if (!settings?.foodSwaps) return;
    const { [fromFoodId]: _removed, ...foodSwaps } = settings.foodSwaps;
    void _removed;
    await get().saveSettings({ ...settings, foodSwaps });
    await get().rebuildPlan();
  },

  async swapForDay(dateKey, slot, fromFoodId, to) {
    const { settings } = get();
    if (!settings) return;
    const { useFoodsStore } = await import('./foodsStore');
    const byId = useFoodsStore.getState().byId;
    // Part du plan effectif de la date (snapshot existant, sinon template du jour) :
    // on ne réécrit que l'aliment visé, le reste de la journée est préservé tel quel.
    const current = getTemplateForDate(dateKey, settings);
    const next = swapInDayPlan(current, slot, fromFoodId, to, byId);
    const today = todayKey();
    const planSnapshots = { ...(settings.planSnapshots ?? {}) };
    // Purge du passé au passage (même règle que le gel automatique).
    for (const d of Object.keys(planSnapshots)) if (d < today) delete planSnapshots[d];
    planSnapshots[dateKey] = next;
    // Jour de séance : le remplacement est mémorisé pour être ré-appliqué quand le plan est
    // recalculé (ré-ajustement du coach, meal prep décoché). La séance reste suivie par le
    // coach : un remplacement ne la fige plus.
    const days = trainingDaysOf(settings, today);
    const entry = days[dateKey];
    const swap = { slot, from: fromFoodId, to: to.id };
    if (entry) {
      await get().saveSettings({
        ...withTrainingDays(settings, { ...days, [dateKey]: { ...entry, swaps: [...(entry.swaps ?? []), swap] } }),
        planSnapshots
      });
      return;
    }
    // Jour sans séance : mémorisé à part (passé purgé au passage).
    const daySwaps: Record<string, DaySwap[]> = {};
    for (const [d, list] of Object.entries(settings.daySwaps ?? {})) if (d >= today) daySwaps[d] = list;
    daySwaps[dateKey] = [...(daySwaps[dateKey] ?? []), swap];
    await get().saveSettings({ ...settings, planSnapshots, daySwaps });
  },

  async autoRefeedForEstimate(overshootKcal) {
    const { profile, settings } = get();
    if (!profile || !settings) return false;
    // Boîtes du jour déjà prêtes : on ne recalcule pas leur contenu.
    if (isPrepped(settings, todayKey())) return false;
    const ctx = await refeedContext(profile, settings);
    const today = todayKey();
    // La journée en cours est exclue : elle contient justement le repas qu'on évalue.
    const last = lastRecharge(
      ctx.meals.filter((m) => m.date < today), ctx.byId, ctx.maintenanceKcal, ctx.deficit, settings.lastRefeedDate
    );
    const due = shouldAutoRefeed({
      overshootKcal, deficitKcal: ctx.deficit, level: ctx.g.level, recommended: ctx.g.recommended,
      appliedToday: settings.lastRefeedDate === today, last
    });
    if (!due) return false;
    await get().applyRefeedToday();
    return get().settings?.lastRefeedDate === today;
  },

  async applyRefeedToday() {
    const { profile, settings } = get();
    if (!profile || !settings) return;
    const { g, byId } = await refeedContext(profile, settings);
    if (!g.recommended || !g.macros) return;
    const fs = { byId };

    const today = todayKey();
    // Re-scale le plan effectif d'aujourd'hui (mêmes aliments, snapshot ou template) sur les
    // macros de recharge. On ne touche NI la rotation NI les cibles persistées : c'est une
    // déviation d'un seul jour, figée en snapshot du jour et purgée demain.
    // Séance déjà déclarée : la recharge porte sur le plan d'AVANT la séance, puis la
    // séance est ré-appliquée par-dessus (l'annuler ensuite garde la recharge).
    const trainingDays = trainingDaysOf(settings, today);
    const training = trainingDays[today];
    const base = training ? (training.previous ?? templateWithoutSnapshot(today, settings)) : getTemplateForDate(today, settings);
    const scaledDay = scaleRotationToTargets(
      { [today]: base }, g.macros.kcal, g.macros.protein, g.macros.fat, fs.byId
    )[today];

    // Purge le passé, garde le futur, écrase le jour avec le plan de recharge.
    const planSnapshots: Record<string, PlanTemplateMeal[]> = {};
    for (const [date, plan] of Object.entries(settings.planSnapshots ?? {})) {
      if (date > today) planSnapshots[date] = plan;
    }
    planSnapshots[today] = training ? trainingPlan(scaledDay, settings, fs.byId) : scaledDay;
    const next = training ? withTrainingDays(settings, { ...trainingDays, [today]: { previous: scaledDay } }) : settings;
    await get().saveSettings({ ...next, planSnapshots, lastRefeedDate: today });
  },

  async clearRefeedToday() {
    const { settings } = get();
    if (!settings) return;
    const today = todayKey();
    const planSnapshots = { ...(settings.planSnapshots ?? {}) };
    // Retire le snapshot du jour (retour au plan de sèche du template) et purge le passé.
    delete planSnapshots[today];
    for (const d of Object.keys(planSnapshots)) if (d < today) delete planSnapshots[d];
    const { lastRefeedDate: _r, ...restSettings } = settings;
    void _r;
    // Séance déclarée : on la ré-applique sur le plan de sèche retrouvé.
    const trainingDays = trainingDaysOf(settings, today);
    if (trainingDays[today]) {
      const { useFoodsStore } = await import('./foodsStore');
      const byId = useFoodsStore.getState().byId;
      const base = templateWithoutSnapshot(today, settings);
      planSnapshots[today] = trainingPlan(base, settings, byId);
      await get().saveSettings({ ...withTrainingDays(restSettings, { ...trainingDays, [today]: {} }), planSnapshots });
      return;
    }
    await get().saveSettings({ ...restSettings, planSnapshots });
  },

  async applyTraining(date) {
    const { settings } = get();
    if (!settings) return 'noop';
    const today = todayKey();
    // Jour passé : seulement ceux de la semaine en cours (ils comptent dans son plafond).
    if (date < weekStartKey(today)) return 'noop';
    const trainingDays = trainingDaysOf(settings, today);
    if (trainingDays[date] && (date < today || settings.planSnapshots?.[date])) return 'noop';
    // Le programme est un plafond : semaine déjà pleine → il faut en déplacer une.
    if (!trainingDays[date] && !canAddSession(settings.trainingProgram, trainingDays, date)) return 'full';
    const skips = (settings.trainingSkips ?? []).filter((d) => d !== date);
    // Séance faite un jour déjà passé : simplement comptée, son menu n'a plus lieu d'être recalé.
    if (date < today) {
      await get().saveSettings(withTrainingDays(settings, { ...trainingDays, [date]: {} }, skips));
      return 'added';
    }
    const { useFoodsStore } = await import('./foodsStore');
    const byId = useFoodsStore.getState().byId;
    // Plan effectif de ce jour (recharge, remplacement ponctuel… inclus), mémorisé tel quel
    // pour pouvoir le restaurer à l'identique si la séance est annulée. Déclarée à la main,
    // elle est figée avec les quantités du moment : celles du meal prep.
    const previous = settings.planSnapshots?.[date];
    const planSnapshots = futureSnapshots(settings, today);
    const current = getTemplateForDate(date, settings);
    // Jour au meal prep fait : les boîtes restent (journée entière : seule la collation
    // devient le bloc pré-training).
    planSnapshots[date] = withBoxes(settings, date, current, trainingPlan(current, settings, byId), byId);
    await get().saveSettings({ ...withTrainingDays(settings, { ...trainingDays, [date]: { previous } }, skips), planSnapshots });
    return 'added';
  },

  async clearTraining(date) {
    const { settings } = get();
    if (!settings) return;
    const today = todayKey();
    const trainingDays = trainingDaysOf(settings, today);
    const planSnapshots = futureSnapshots(settings, today);
    const previous = trainingDays[date]?.previous;
    if (date < today) {
      // Jour passé : la séance n'est plus comptée, son menu (passé) ne se touche pas.
    } else if (isPrepped(settings, date)) {
      // Boîtes prêtes : elles restent, la collation habituelle revient.
      const { useFoodsStore } = await import('./foodsStore');
      const byId = useFoodsStore.getState().byId;
      planSnapshots[date] = withBoxes(settings, date, getTemplateForDate(date, settings), previous ?? templateWithoutSnapshot(date, settings), byId);
    } else if (previous) planSnapshots[date] = previous;
    else delete planSnapshots[date];
    const { [date]: _t, ...rest } = trainingDays;
    void _t;
    const skips = isProgramDay(settings, date) ? [...(settings.trainingSkips ?? []), date] : settings.trainingSkips;
    await get().saveSettings({ ...withTrainingDays(settings, rest, skips), planSnapshots });
  },

  async moveTraining(from, to, keepBoxes) {
    const { settings } = get();
    if (!settings || from === to) return;
    const today = todayKey();
    const trainingDays = trainingDaysOf(settings, today);
    // Vers un jour passé de la semaine : la séance y a eu lieu (elle y est comptée, sans menu).
    if (!trainingDays[from] || trainingDays[to] || to < weekStartKey(today)) return;
    const { useFoodsStore } = await import('./foodsStore');
    const byId = useFoodsStore.getState().byId;
    const planSnapshots = futureSnapshots(settings, today);

    // Jour quitté : le plan d'avant la séance, ou (boîtes prêtes) le plan de séance avec
    // la collation habituelle remise à la place du bloc pré-training.
    const fromBase = trainingDays[from].previous ?? templateWithoutSnapshot(from, settings);
    // Un jour au meal prep fait garde toujours ses boîtes, quel que soit le choix.
    if (from >= today) {
      const fromCurrent = getTemplateForDate(from, settings);
      if (keepBoxes) planSnapshots[from] = withSlotFrom(fromCurrent, fromBase);
      else if (isPrepped(settings, from)) planSnapshots[from] = withBoxes(settings, from, fromCurrent, fromBase, byId);
      else if (trainingDays[from].previous) planSnapshots[from] = trainingDays[from].previous!;
      else delete planSnapshots[from];
    }
    // Jour d'arrivée : séance complète (menu recalé), ou seulement le bloc dans la collation.
    if (to >= today) {
      const toCurrent = getTemplateForDate(to, settings);
      const toTraining = trainingPlan(toCurrent, settings, byId);
      planSnapshots[to] = keepBoxes ? withSlotFrom(toCurrent, toTraining) : withBoxes(settings, to, toCurrent, toTraining, byId);
    }

    const { [from]: _f, ...rest } = trainingDays;
    void _f;
    const skips = [...(settings.trainingSkips ?? []).filter((d) => d !== to), ...(isProgramDay(settings, from) ? [from] : [])];
    await get().saveSettings({
      ...withTrainingDays(settings, { ...rest, [to]: { previous: settings.planSnapshots?.[to] } }, skips),
      planSnapshots
    });
  },

  async setTrainingProgram(weekdays) {
    const { settings } = get();
    if (!settings) return;
    const program = [...new Set(weekdays)].filter((d) => d >= 1 && d <= 7).sort();
    const today = todayKey();
    const trainingDays = trainingDaysOf(settings, today);
    const planSnapshots = futureSnapshots(settings, today);
    // Séances posées d'office qui ne tombent plus sur un jour du programme : retirées (plan
    // d'avant restauré). Les séances déclarées à la main restent.
    const kept: TrainingDays = {};
    for (const [date, entry] of Object.entries(trainingDays)) {
      if (entry.auto && date >= today && !program.includes(isoWeekday(date))) {
        if (entry.previous) planSnapshots[date] = entry.previous;
        else delete planSnapshots[date];
      } else kept[date] = entry;
    }
    // Nouveau programme : les retraits à venir repartent de zéro.
    const skips = (settings.trainingSkips ?? []).filter((d) => d < today);
    await get().saveSettings({ ...withTrainingDays({ ...settings, trainingProgram: program }, kept, skips), planSnapshots });
    // Le nombre de jours du programme EST le nombre de séances de l'activité (profil) :
    // on l'aligne, et la maintenance suit (mode adaptatif).
    const profile = get().profile;
    const synced = profile ? withProgramSessions(profile, program.length, bmr(profile)) : null;
    if (synced) {
      await get().saveProfile(synced);
      if (get().settings?.adaptiveTargets) await get().recalcTargetsFromWeight();
    }
    await get().syncProgramSessions();
  },

  async syncProgramSessions() {
    const { settings } = get();
    if (!settings || !(settings.trainingProgram?.length)) return;
    const today = todayKey();
    const trainingDays = trainingDaysOf(settings, today);
    const dates = programDatesToSchedule({
      program: settings.trainingProgram, days: trainingDays, skips: settings.trainingSkips,
      today, horizonEnd: programHorizonEnd(today)
    });
    if (dates.length === 0) return;
    const { useFoodsStore } = await import('./foodsStore');
    const byId = useFoodsStore.getState().byId;
    if (useFoodsStore.getState().foods.length === 0) return;
    const planSnapshots = futureSnapshots(settings, today);
    const next = { ...trainingDays };
    for (const date of dates) {
      const current = getTemplateForDate(date, settings);
      // Journée entière préparée : la séance ne suit plus le coach. Par repas : elle le suit.
      next[date] = { previous: settings.planSnapshots?.[date], ...(isFullyPrepped(settings, date) ? {} : { auto: true }) };
      planSnapshots[date] = withBoxes(settings, date, current, trainingPlan(current, settings, byId), byId);
    }
    await get().saveSettings({ ...withTrainingDays(settings, next), planSnapshots });
  },

  async setPrepDone(dates, done) {
    const { settings } = get();
    if (!settings) return;
    const today = todayKey();
    const targets = dates.filter((d) => d >= today && isFullyPrepped(settings, d) !== done);
    if (targets.length === 0) return;
    const { useFoodsStore } = await import('./foodsStore');
    const byId = useFoodsStore.getState().byId;
    const acc = prepAccumulator(settings, today);
    for (const date of targets) changePrep(settings, date, done ? 'all' : [], byId, acc);
    await get().saveSettings({ ...withTrainingDays(settings, acc.trainingDays), planSnapshots: acc.planSnapshots, prepDays: acc.prepDays });
  },

  async setPrepSlots(date, slots) {
    const { settings } = get();
    if (!settings) return;
    const today = todayKey();
    if (date < today) return;
    const { useFoodsStore } = await import('./foodsStore');
    const byId = useFoodsStore.getState().byId;
    const acc = prepAccumulator(settings, today);
    changePrep(settings, date, slots, byId, acc);
    await get().saveSettings({ ...withTrainingDays(settings, acc.trainingDays), planSnapshots: acc.planSnapshots, prepDays: acc.prepDays });
  },

  async setEstimateSurplus(date, kcal, refKcal, loggedKcal) {
    const { settings } = get();
    if (!settings) return;
    // Un surplus ne sert qu'aux jours de report qui suivent : au-delà, on l'oublie.
    const oldest = dayKey(addDays(new Date(), -MAX_CARRY_DAYS));
    if (date < oldest) return;
    const value = Math.max(0, Math.round(kcal));
    const ref = Math.round(refKcal);
    // Journée finie (saisie en retard) : soldée tout de suite sur ce qui a vraiment été mangé.
    const carried = date < todayKey() && loggedKcal != null ? finalSurplus(value, loggedKcal, ref) : value;
    const day = settings.estimateDays?.[date];
    if ((settings.estimateSurplus?.[date] ?? 0) === carried && (value === 0 || (day?.projectedKcal === value && day.refKcal === ref))) return;
    const estimateSurplus: Record<string, number> = {};
    for (const [d, v] of Object.entries(settings.estimateSurplus ?? {})) if (d >= oldest) estimateSurplus[d] = v;
    const estimateDays: NonNullable<FullSettings['estimateDays']> = {};
    for (const [d, v] of Object.entries(settings.estimateDays ?? {})) if (d >= oldest) estimateDays[d] = v;
    if (value > 0) {
      if (carried > 0) estimateSurplus[date] = carried;
      else delete estimateSurplus[date];
      estimateDays[date] = { projectedKcal: value, refKcal: ref };
    } else {
      delete estimateSurplus[date];
      delete estimateDays[date];
    }
    await get().saveSettings({ ...settings, estimateSurplus, estimateDays });
  },

  async finalizeEstimateSurplus() {
    const { settings } = get();
    if (!settings?.estimateDays) return;
    const today = todayKey();
    const past = Object.entries(settings.estimateDays).filter(([d]) => d < today);
    if (past.length === 0) return;
    const [{ useFoodsStore }, { mealsRepo }] = await Promise.all([
      import('./foodsStore'),
      import('@/services/repositories')
    ]);
    const byId = useFoodsStore.getState().byId;
    const estimateSurplus = { ...settings.estimateSurplus };
    let changed = false;
    for (const [date, day] of past) {
      const meals = await mealsRepo.byDate(date);
      const logged = sumMacros(meals.flatMap((m) => m.items).map((it) => macrosForItem(byId(it.foodId), it))).kcal;
      const value = finalSurplus(day.projectedKcal, logged, day.refKcal);
      if ((estimateSurplus[date] ?? 0) === value) continue;
      if (value > 0) estimateSurplus[date] = value;
      else delete estimateSurplus[date];
      changed = true;
    }
    if (changed) await get().saveSettings({ ...get().settings!, estimateSurplus });
  }
}));

/** Template du jour en ignorant un éventuel plan figé pour cette date. */
function templateWithoutSnapshot(dateKey: string, settings: FullSettings): PlanTemplateMeal[] {
  const { [dateKey]: _s, ...others } = settings.planSnapshots ?? {};
  void _s;
  return getTemplateForDate(dateKey, { ...settings, planSnapshots: others });
}

/** Plan de séance du jour, en respectant les exclusions du profil alimentaire. */
function trainingPlan(day: PlanTemplateMeal[], settings: FullSettings, byId: (id: string) => Food | undefined): PlanTemplateMeal[] {
  return buildTrainingDayPlan(day, byId, (id) => isExcluded(byId(id), settings.excludedTags), settings.foodSwaps);
}

interface PrepAccumulator {
  planSnapshots: Record<string, PlanTemplateMeal[]>;
  prepDays: NonNullable<FullSettings['prepDays']>;
  trainingDays: TrainingDays;
}

function prepAccumulator(settings: FullSettings, today: string): PrepAccumulator {
  return { planSnapshots: futureSnapshots(settings, today), prepDays: prepDaysFrom(settings, today), trainingDays: trainingDaysOf(settings, today) };
}

/**
 * Passe le meal prep de `date` à `want` (repas préparés ; `'all'` ou tous ceux du plan =
 * journée entière ; vide = aucun), en écrivant dans `acc`. Les boîtes sont figées telles
 * qu'AFFICHÉES (report de repas estimé compris) : ce sont les quantités cuisinées.
 */
function changePrep(
  settings: FullSettings,
  date: string,
  wantIn: MealSlot[] | 'all',
  byId: (id: string) => Food | undefined,
  acc: PrepAccumulator
): void {
  const entry = settings.prepDays?.[date];
  const current = getTemplateForDate(date, settings);
  const full = isFullPrep(entry);
  const carry = carryOverFor(date, settings.estimateSurplus, planKcal(current, byId), carrySettingsOf(settings), full);
  const shown = applyCarryOver(current, carry, byId, partialBoxSlots(entry));
  const daySlots = shown.filter((m) => m.items.length > 0).map((m) => m.slot);
  const picked = wantIn === 'all' ? daySlots : daySlots.filter((s) => wantIn.includes(s));
  const want: MealSlot[] | 'all' = picked.length > 0 && picked.length === daySlots.length ? 'all' : picked;
  const t = acc.trainingDays[date];
  // Plan figé d'avant la PREMIÈRE coche (restauré si tout est décoché).
  const previous = entry ? entry.previous : settings.planSnapshots?.[date];

  if (want === 'all') {
    if (full) return;
    acc.planSnapshots[date] = shown;
    acc.prepDays[date] = { previous, ...(t?.auto || entry?.wasAuto ? { wasAuto: true } : {}) };
    // Séance posée d'office sur un jour préparé : elle ne suit plus le coach.
    if (t?.auto) acc.trainingDays[date] = { ...t, auto: false };
    return;
  }

  if (want.length === 0) {
    if (!entry) return;
    delete acc.prepDays[date];
    if (t) {
      // Séance du programme : elle retrouve un plan calé sur la cible du moment. Une séance à
      // la main garde son plan.
      if (entry.wasAuto || t.auto) {
        acc.trainingDays[date] = { ...t, auto: true };
        acc.planSnapshots[date] = autoSessionPlan(date, settings, byId, t.swaps);
      }
      return;
    }
    const restored = planWithoutPrep(date, settings, entry, byId);
    if (restored) acc.planSnapshots[date] = restored;
    else delete acc.planSnapshots[date];
    return;
  }

  // Par repas : les boîtes restent, le reste de la journée suit le plan sans meal prep.
  const base = entry ? planWithoutPrep(date, settings, entry, byId) ?? templateWithoutSnapshot(date, settings) : current;
  acc.planSnapshots[date] = fitAroundBoxes(base, shown, want, byId);
  acc.prepDays[date] = { previous, slots: want };
  if (t && entry?.wasAuto) acc.trainingDays[date] = { ...t, auto: true };
}
