import { describe, it, expect } from 'vitest';
import { buildTrainingDayPlan, itemsTotals, PRE_WORKOUT_ITEMS, isTrainingDay, pendingTrainingItems, shoppingDayMeals, DEFAULT_SESSIONS_PER_WEEK, trainingDaysOf, isTrainingDeclared, isoWeekday, weekStartKey, canAddSession, moveTargets, programDatesToSchedule, programHorizonEnd, withSlotFrom, preWorkoutItems } from '../trainingDay';
import { swapInDayPlan } from '../swap';
import { SEED_WEEKLY_ROTATION, scaleRotationToTargets } from '@/data/seedWeeklyRotation';
import { SEED_FOODS } from '@/data/seedFoods';
import type { Food, PlanTemplateMeal } from '@/types';

const byId = (id: string) => SEED_FOODS.find((f) => f.id === id) as Food | undefined;
const all = (day: PlanTemplateMeal[]) => day.flatMap((m) => m.items);
const collation = (day: PlanTemplateMeal[]) => day.find((m) => m.slot === 'collation')!.items;

describe('buildTrainingDayPlan', () => {
  const monday = SEED_WEEKLY_ROTATION['1'];
  const out = buildTrainingDayPlan(monday, byId);

  it('collation = protéines et oléagineux gardés + bloc pré-training aux quantités exactes', () => {
    const ids = collation(out).map((i) => i.foodId);
    expect(ids).toContain('fromage-blanc-0');
    expect(ids).toContain('whey');
    expect(ids).toContain('beurre-cacahuete');
    expect(ids).toContain('amandes');
    expect(ids).not.toContain('fruits-rouges-surgeles');
    for (const b of PRE_WORKOUT_ITEMS) {
      expect(collation(out)).toContainEqual({ ...b, preWorkout: true });
    }
  });

  it('calories et protéines du jour inchangées, lipides seulement un peu réduits', () => {
    const before = itemsTotals(all(monday), byId);
    const after = itemsTotals(all(out), byId);
    expect(Math.abs(after.kcal - before.kcal)).toBeLessThan(40);
    expect(Math.abs(after.protein - before.protein)).toBeLessThan(6);
    expect(after.fat).toBeGreaterThan(before.fat * 0.8);
  });

  // Régression : sur une cible de sèche basse, toute la compensation portait sur les
  // féculents, qui tombaient à 1-8 g (riz, pâtes, flocons).
  it.each([2450, 2200, 1900])('cible %i kcal : aucun féculent ni gras sous 60 %% de sa portion', (kcal) => {
    const scaled = scaleRotationToTargets(SEED_WEEKLY_ROTATION, kcal, 187, Math.round(kcal / 32), byId);
    for (const day of Object.values(scaled)) {
      const tr = buildTrainingDayPlan(day, byId);
      const grams = (d: PlanTemplateMeal[], id: string, slot: string) =>
        d.find((m) => m.slot === slot)?.items.find((i) => i.foodId === id)?.grams ?? 0;
      for (const m of day) {
        if (m.slot === 'collation') continue;
        for (const it of m.items) {
          const cat = byId(it.foodId)?.category;
          if (cat !== 'glucide' && cat !== 'lipide') continue;
          expect(grams(tr, it.foodId, m.slot)).toBeGreaterThanOrEqual(Math.floor(it.grams * 0.55));
        }
      }
      // Calories : égales, ou un léger dépassement quand le plancher ne suffit pas.
      const before = itemsTotals(all(day), byId).kcal;
      const after = itemsTotals(all(tr), byId).kcal;
      expect(after - before).toBeGreaterThan(-40);
      expect(after - before).toBeLessThan(160);
    }
  });

  it("ne gonfle pas l'huile pour compenser les oléagineux retirés", () => {
    const oil = (d: PlanTemplateMeal[]) => all(d).filter((i) => i.foodId === 'huile-olive').reduce((s, i) => s + i.grams, 0);
    expect(oil(out)).toBeLessThanOrEqual(oil(monday) * 1.3);
  });

  it('crée la collation si le jour n’en a pas, et écarte un aliment bloqué', () => {
    const noSnack = monday.filter((m) => m.slot !== 'collation');
    const r = buildTrainingDayPlan(noSnack, byId, (id) => id === 'miel-fleurs');
    const ids = collation(r).map((i) => i.foodId);
    expect(ids).toEqual(['galettes-riz-complet', 'banane']);
  });
});

describe('liste de courses : séances à prévoir', () => {
  it('reconnaît une journée de séance à son bloc pré-training', () => {
    expect(isTrainingDay(SEED_WEEKLY_ROTATION['1'])).toBe(false);
    expect(isTrainingDay(buildTrainingDayPlan(SEED_WEEKLY_ROTATION['1'], byId))).toBe(true);
  });

  it('prévoit le bloc pour les séances restantes seulement', () => {
    const items = pendingTrainingItems(3, 1);
    expect(items).toEqual(PRE_WORKOUT_ITEMS.map((it) => ({ ...it, grams: it.grams * 2 })));
    expect(pendingTrainingItems(3, 3)).toEqual([]);
    expect(pendingTrainingItems(2, 4)).toEqual([]);
    expect(pendingTrainingItems(0, 0)).toEqual([]);
  });

  it('aucune séance supposée tant que rien n’est réglé', () => {
    expect(DEFAULT_SESSIONS_PER_WEEK).toBe(0);
    expect(pendingTrainingItems(DEFAULT_SESSIONS_PER_WEEK, 0)).toEqual([]);
  });

  it('n’ajoute jamais un aliment exclu du profil', () => {
    const items = pendingTrainingItems(2, 0, (id) => id === 'miel-fleurs');
    expect(items.map((it) => it.foodId)).toEqual(['galettes-riz-complet', 'banane']);
  });
});

describe('shoppingDayMeals — la liste compte le plan, pas le log', () => {
  const plan: PlanTemplateMeal[] = [
    { slot: 'dejeuner', items: [{ foodId: 'riz-basmati', grams: 80, cooked: false }] },
    { slot: 'collation', items: [{ foodId: 'skyr', grams: 150, cooked: false }] }
  ];

  it('ignore un aliment mangé hors plan', () => {
    const logged = [{ items: [{ foodId: 'pizza-surgelee' }, { foodId: 'riz-basmati' }] }];
    expect(shoppingDayMeals(plan, logged)).toBe(plan);
  });

  it('compte un jour entamé en entier (plan complet, pas seulement le loggé)', () => {
    const logged = [{ items: [{ foodId: 'riz-basmati' }] }];
    expect(all(shoppingDayMeals(plan, logged))).toHaveLength(2);
  });

  it('jour sans log : le plan tel quel', () => {
    expect(shoppingDayMeals(plan, [])).toBe(plan);
  });

  it('séance faite mais absente du plan : le bloc est ajouté dans la collation', () => {
    const logged = [{ items: PRE_WORKOUT_ITEMS }];
    const day = shoppingDayMeals(plan, logged);
    expect(isTrainingDay(day)).toBe(true);
    expect(collation(day).map((it) => it.foodId)).toEqual(['skyr', ...PRE_WORKOUT_ITEMS.map((it) => it.foodId)]);
    expect(plan[1].items).toHaveLength(1); // plan d'origine intact
  });

  it('séance faite, sans collation au plan : une collation est créée', () => {
    const day = shoppingDayMeals([plan[0]], [{ items: PRE_WORKOUT_ITEMS }]);
    expect(collation(day)).toHaveLength(PRE_WORKOUT_ITEMS.length);
  });

  it('séance déjà dans le plan : rien en double', () => {
    const training = buildTrainingDayPlan(SEED_WEEKLY_ROTATION['1'], byId);
    expect(shoppingDayMeals(training, [{ items: PRE_WORKOUT_ITEMS }])).toBe(training);
  });

  it('bloc ajouté sans les aliments exclus', () => {
    const day = shoppingDayMeals(plan, [{ items: PRE_WORKOUT_ITEMS }], (id) => id === 'miel-fleurs');
    expect(all(day).some((it) => it.foodId === 'miel-fleurs')).toBe(false);
  });
});

describe('trainingDaysOf / isTrainingDeclared — séances à l’avance (meal prep)', () => {
  const today = '2026-11-28';
  const plan = [{ slot: 'collation' as const, items: [{ foodId: 'x', grams: 10, cooked: false }] }];

  it('garde la semaine en cours (passé compris, pour le plafond) et la suite, écarte avant', () => {
    const r = trainingDaysOf({ trainingDays: { '2026-11-22': {}, '2026-11-24': {}, '2026-11-28': {}, '2026-11-30': {} } }, today);
    expect(Object.keys(r).sort()).toEqual(['2026-11-24', '2026-11-28', '2026-11-30']);
  });

  it('reprend l’ancien format (une seule séance) sans la perdre', () => {
    const r = trainingDaysOf({ trainingDay: { date: today, previous: plan } }, today);
    expect(r[today]).toEqual({ previous: plan });
  });

  it('déclarée seulement si le plan de ce jour est bien figé', () => {
    const s = { trainingDays: { '2026-11-30': {} }, planSnapshots: { '2026-11-30': plan } };
    expect(isTrainingDeclared(s, '2026-11-30', today)).toBe(true);
    expect(isTrainingDeclared({ trainingDays: { '2026-11-30': {} } }, '2026-11-30', today)).toBe(false);
    expect(isTrainingDeclared(s, '2026-11-29', today)).toBe(false);
  });
});

describe('programme d’entraînement : jours fixes, plafond, déplacements', () => {
  // Samedi 28 nov. 2026 ; semaine du lundi 23 au dimanche 29.
  const today = '2026-11-28';

  it('jours ISO et début de semaine', () => {
    expect(isoWeekday('2026-11-23')).toBe(1);
    expect(isoWeekday('2026-11-29')).toBe(7);
    expect(weekStartKey(today)).toBe('2026-11-23');
    expect(programHorizonEnd(today)).toBe('2026-12-06');
  });

  it('pose les jours du programme d’aujourd’hui à la fin de la semaine prochaine', () => {
    const r = programDatesToSchedule({ program: [1, 3, 6], days: {}, skips: [], today, horizonEnd: programHorizonEnd(today) });
    expect(r).toEqual(['2026-11-28', '2026-11-30', '2026-12-02', '2026-12-05']);
  });

  it('un jour retiré n’est pas reposé', () => {
    const r = programDatesToSchedule({ program: [1, 3, 6], days: {}, skips: ['2026-12-02'], today, horizonEnd: programHorizonEnd(today) });
    expect(r).not.toContain('2026-12-02');
  });

  it('séance déplacée : la semaine est pleine, le jour habituel n’est pas reposé', () => {
    // Programme lun/mer (2 séances) ; lundi 30 déplacé au mardi 1 → mercredi 2 reste, pas de 3e.
    const days = { '2026-12-01': {} };
    const r = programDatesToSchedule({ program: [1, 3], days, skips: ['2026-11-30'], today, horizonEnd: programHorizonEnd(today) });
    expect(r).toEqual(['2026-12-02']);
  });

  it('plafond : on peut en faire moins, jamais plus que le programme', () => {
    const full = { '2026-11-23': {}, '2026-11-25': {}, '2026-11-27': {} };
    expect(canAddSession([1, 3, 5], full, today)).toBe(false);
    expect(canAddSession([1, 3, 5], { '2026-11-23': {} }, today)).toBe(true);
    expect(canAddSession(undefined, full, today)).toBe(true);
  });

  it('déplacement : même semaine, jour libre', () => {
    const days = { '2026-11-30': {}, '2026-12-02': {} };
    expect(moveTargets(days, '2026-11-30', '2026-11-30')).toEqual(['2026-12-01', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  });

  it('déplacement : un jour passé de la semaine en cours est proposé (séance faite ce jour-là), pas la semaine d’avant', () => {
    const days = { '2026-12-05': {} };
    expect(moveTargets(days, '2026-12-05', '2026-12-05')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-06']);
    expect(moveTargets({ '2026-11-29': {} }, '2026-11-29', '2026-12-05')).toEqual([]);
  });

  it('boîtes prêtes : seule la collation change', () => {
    const plan = [
      { slot: 'dejeuner' as const, items: [{ foodId: 'riz', grams: 60, cooked: false }] },
      { slot: 'collation' as const, items: [{ foodId: 'galettes-riz-complet', grams: 30, cooked: false }] }
    ];
    const base = [{ slot: 'collation' as const, items: [{ foodId: 'skyr', grams: 150, cooked: false }] }];
    const r = withSlotFrom(plan, base);
    expect(r.find((m) => m.slot === 'dejeuner')!.items[0].grams).toBe(60);
    expect(r.find((m) => m.slot === 'collation')!.items[0].foodId).toBe('skyr');
    expect(withSlotFrom(plan, []).some((m) => m.slot === 'collation')).toBe(false);
  });
});

describe('bloc pré-training : alternatives', () => {
  const foods = new Map(SEED_FOODS.map((f) => [f.id, { ...f, createdAt: 0 }]));
  const resolve = (id: string) => foods.get(id);

  it('galettes remplacées durablement par le rice pudding ESN : à calories égales, toujours un jour de séance', () => {
    const block = preWorkoutItems(resolve, { 'galettes-riz-complet': 'rice-pudding-esn' });
    const pudding = block.find((it) => it.foodId === 'rice-pudding-esn')!;
    expect(pudding.preWorkout).toBe(true);
    expect(block.some((it) => it.foodId === 'galettes-riz-complet')).toBe(false);
    // 30 g de galettes ≈ 115 kcal → ~32 g de rice pudding.
    expect(Math.abs(pudding.grams * 3.65 - 30 * 3.85)).toBeLessThan(6);
    expect(isTrainingDay([{ items: block }])).toBe(true);
  });

  it('le rice pudding mangé hors séance ne fait pas un jour de séance', () => {
    expect(isTrainingDay([{ items: [{ foodId: 'rice-pudding-esn', grams: 40, cooked: false }] }])).toBe(false);
  });

  it('remplacement « juste ce jour-là » dans le bloc : il reste marqué', () => {
    const plan = [{ slot: 'collation' as const, items: preWorkoutItems(resolve) }];
    const out = swapInDayPlan(plan, 'collation', 'galettes-riz-complet', resolve('rice-pudding-esn')!, resolve);
    expect(isTrainingDay(out)).toBe(true);
    expect(out[0].items.find((it) => it.foodId === 'rice-pudding-esn')?.preWorkout).toBe(true);
  });
});
