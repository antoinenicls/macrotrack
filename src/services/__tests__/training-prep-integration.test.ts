import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { PlanTemplateMeal } from '@/types';
import { addDays, dayKey } from '@/lib/dates';

/* =========================================================================
 *  Intégration (IndexedDB simulée) : programme de séances, déplacement, meal prep.
 *  Base réelle seedée (aliments + rotation), aucun mock de plan.
 * ========================================================================= */

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
});
afterEach(() => { vi.useRealTimers(); });

async function boot() {
  const { ensureSeeded } = await import('@/services/seed');
  await ensureSeeded();
  const { useFoodsStore } = await import('@/store/foodsStore');
  const { useProfileStore } = await import('@/store/profileStore');
  await useFoodsStore.getState().load();
  await useProfileStore.getState().load();
  return useProfileStore;
}

const slot = (plan: PlanTemplateMeal[] | undefined, s: PlanTemplateMeal['slot']) =>
  JSON.stringify(plan?.find((m) => m.slot === s)?.items ?? []);
const hasBlock = (plan: PlanTemplateMeal[] | undefined) =>
  !!plan?.some((m) => m.items.some((it) => it.foodId === 'galettes-riz-complet'));

/** Lundi et mardi de la semaine prochaine : toujours à venir, dans la même semaine. */
function nextPair(): { a: string; b: string; isoA: number } {
  const d = new Date();
  const toMonday = ((8 - (d.getDay() === 0 ? 7 : d.getDay())) % 7) || 7;
  return { a: dayKey(addDays(d, toMonday)), b: dayKey(addDays(d, toMonday + 1)), isoA: 1 };
}

describe('programme + meal prep', () => {
  it('le programme pose la séance, un meal prep la fige, un déplacement ne change que la collation', async () => {
    const store = await boot();
    const { a, b, isoA } = nextPair();

    await store.getState().setTrainingProgram([isoA]);
    let s = store.getState().settings!;
    expect(s.trainingDays?.[a]?.auto).toBe(true);
    expect(hasBlock(s.planSnapshots?.[a])).toBe(true);

    // Meal prep des deux jours : quantités figées, la séance ne suit plus le coach.
    await store.getState().setPrepDone([a, b], true);
    s = store.getState().settings!;
    expect(Object.keys(s.prepDays ?? {}).sort()).toEqual([a, b].sort());
    expect(s.trainingDays?.[a]?.auto).toBe(false);
    const lunchA = slot(s.planSnapshots?.[a], 'dejeuner');
    const lunchB = slot(s.planSnapshots?.[b], 'dejeuner');

    // Déplacement sans cocher « Repas déjà cuisinés » : les jours préparés gardent leurs boîtes.
    await store.getState().moveTraining(a, b, false);
    s = store.getState().settings!;
    expect(hasBlock(s.planSnapshots?.[a])).toBe(false);
    expect(hasBlock(s.planSnapshots?.[b])).toBe(true);
    expect(slot(s.planSnapshots?.[a], 'dejeuner')).toBe(lunchA);
    expect(slot(s.planSnapshots?.[b], 'dejeuner')).toBe(lunchB);
    expect(s.trainingSkips).toContain(a);
  });

  it('plafond du programme : on peut retirer, pas dépasser', async () => {
    const store = await boot();
    const { a, b, isoA } = nextPair();
    await store.getState().setTrainingProgram([isoA]);
    expect(await store.getState().applyTraining(b)).toBe('full');
    await store.getState().clearTraining(a);
    const s = store.getState().settings!;
    expect(s.trainingDays?.[a]).toBeUndefined();
    expect(s.trainingSkips).toContain(a);
    // Retirée : elle n'est pas reposée d'office.
    await store.getState().syncProgramSessions();
    expect(store.getState().settings!.trainingDays?.[a]).toBeUndefined();
  });

  it('décocher le meal prep rend la séance du programme au coach', async () => {
    const store = await boot();
    const { a, isoA } = nextPair();
    await store.getState().setTrainingProgram([isoA]);
    await store.getState().setPrepDone([a], true);
    await store.getState().setPrepDone([a], false);
    const s = store.getState().settings!;
    expect(s.prepDays?.[a]).toBeUndefined();
    expect(s.trainingDays?.[a]?.auto).toBe(true);
    expect(hasBlock(s.planSnapshots?.[a])).toBe(true);
  });

  it('semaine pleine le samedi : une séance passée non faite se ramène sur le week-end', async () => {
    // Lundi 30/11/2026 : programme du lundi au vendredi, posé d'office.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T09:00:00'));
    const store = await boot();
    await store.getState().setTrainingProgram([1, 2, 3, 4, 5]);
    expect(Object.keys(store.getState().settings!.trainingDays ?? {})).toContain('2026-12-04');

    // Samedi : la semaine est pleine, mais la séance de mardi n'a pas eu lieu.
    vi.setSystemTime(new Date('2026-12-05T09:00:00'));
    const sat = '2026-12-05';
    expect(await store.getState().applyTraining(sat)).toBe('full');
    await store.getState().moveTraining('2026-12-01', sat, false);
    let s = store.getState().settings!;
    expect(s.trainingDays?.[sat]).toBeDefined();
    expect(s.trainingDays?.['2026-12-01']).toBeUndefined();
    expect(hasBlock(s.planSnapshots?.[sat])).toBe(true);
    // Les autres séances passées restent comptées, et mardi n'est pas reposé d'office.
    expect(Object.keys(s.trainingDays ?? {}).filter((d) => d < sat).sort()).toEqual(['2026-11-30', '2026-12-02', '2026-12-03', '2026-12-04']);
    await store.getState().syncProgramSessions();
    s = store.getState().settings!;
    expect(s.trainingDays?.['2026-12-01']).toBeUndefined();
    expect(await store.getState().applyTraining('2026-12-06')).toBe('full');
  });
});

describe('séances des jours passés de la semaine', () => {
  it('une séance ramenée sur samedi par erreur se remet sur mardi, où elle a eu lieu', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T09:00:00'));
    const store = await boot();
    await store.getState().setTrainingProgram([1, 2, 3, 4, 5]);

    vi.setSystemTime(new Date('2026-12-05T09:00:00'));
    const sat = '2026-12-05', tue = '2026-12-01';
    await store.getState().moveTraining(tue, sat, false);
    expect(hasBlock(store.getState().settings!.planSnapshots?.[sat])).toBe(true);

    // Retour en arrière : la séance repart sur mardi (passé), samedi retrouve son menu.
    await store.getState().moveTraining(sat, tue, false);
    const s = store.getState().settings!;
    expect(s.trainingDays?.[tue]).toBeDefined();
    expect(s.trainingDays?.[sat]).toBeUndefined();
    expect(hasBlock(s.planSnapshots?.[sat])).toBe(false);
    expect(s.planSnapshots?.[tue]).toBeUndefined();
    expect(s.trainingSkips ?? []).not.toContain(tue);
    // Semaine de nouveau pleine (5/5) : samedi ne peut pas en recevoir une de plus.
    expect(await store.getState().applyTraining(sat)).toBe('full');
  });

  it('une séance faite un jour passé se compte, et se retire', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T09:00:00'));
    const store = await boot();
    const mon = '2026-11-30';
    expect(await store.getState().applyTraining(mon)).toBe('added');
    expect(store.getState().settings!.trainingDays?.[mon]).toEqual({});
    await store.getState().clearTraining(mon);
    expect(store.getState().settings!.trainingDays?.[mon]).toBeUndefined();
    // Semaine précédente : hors d'atteinte.
    expect(await store.getState().applyTraining('2026-11-29')).toBe('noop');
  });
});

describe('remplacement « juste ce jour-là » : le jour suit toujours le coach', () => {
  /** Premier féculent d'un repas, et un autre féculent de la base pour le remplacer. */
  async function pickSwap(plan: PlanTemplateMeal[] | undefined, s: PlanTemplateMeal['slot']) {
    const { useFoodsStore } = await import('@/store/foodsStore');
    const fs = useFoodsStore.getState();
    const items = plan?.find((m) => m.slot === s)?.items ?? [];
    const from = items.find((it) => fs.byId(it.foodId)?.category === 'glucide')!.foodId;
    const to = fs.foods.find((f) => f.category === 'glucide' && f.id !== from && !items.some((it) => it.foodId === f.id))!;
    return { from, to };
  }
  const ids = (plan: PlanTemplateMeal[] | undefined, s: PlanTemplateMeal['slot']) =>
    (plan?.find((m) => m.slot === s)?.items ?? []).map((it) => it.foodId);

  it('jour de séance : le remplacement ne fige plus la séance, il suit un nouveau calcul de cible', async () => {
    const store = await boot();
    const { a, isoA } = nextPair();
    await store.getState().setTrainingProgram([isoA]);
    let s = store.getState().settings!;
    const { from, to } = await pickSwap(s.planSnapshots?.[a], 'diner');

    await store.getState().swapForDay(a, 'diner', from, to);
    s = store.getState().settings!;
    expect(s.trainingDays?.[a]?.auto).toBe(true);
    expect(s.trainingDays?.[a]?.swaps).toEqual([{ slot: 'diner', from, to: to.id }]);
    const before = slot(s.planSnapshots?.[a], 'diner');

    await store.getState().applyTargetKcal(store.getState().profile!.targetKcal! - 300);
    s = store.getState().settings!;
    expect(hasBlock(s.planSnapshots?.[a])).toBe(true);
    expect(ids(s.planSnapshots?.[a], 'diner')).toContain(to.id);
    expect(ids(s.planSnapshots?.[a], 'diner')).not.toContain(from);
    expect(slot(s.planSnapshots?.[a], 'diner')).not.toBe(before); // quantités recalculées
  });

  it('jour sans séance : le remplacement est gardé et suit un nouveau calcul de cible', async () => {
    const store = await boot();
    const { b } = nextPair();
    let s = store.getState().settings!;
    const { getTemplateForDate } = await import('@/lib/templates');
    const { from, to } = await pickSwap(getTemplateForDate(b, s), 'diner');

    await store.getState().swapForDay(b, 'diner', from, to);
    s = store.getState().settings!;
    expect(s.daySwaps?.[b]).toEqual([{ slot: 'diner', from, to: to.id }]);
    const before = slot(s.planSnapshots?.[b], 'diner');

    await store.getState().applyTargetKcal(store.getState().profile!.targetKcal! - 300);
    s = store.getState().settings!;
    expect(ids(s.planSnapshots?.[b], 'diner')).toContain(to.id);
    expect(ids(s.planSnapshots?.[b], 'diner')).not.toContain(from);
    expect(slot(s.planSnapshots?.[b], 'diner')).not.toBe(before);
    // Les autres repas du jour sont ceux de la nouvelle rotation.
    expect(slot(s.planSnapshots?.[b], 'dejeuner')).toBe(slot(s.weeklyTemplates?.['2'], 'dejeuner'));
  });
});

describe('meal prep par repas', () => {
  async function kcalOf(plan: PlanTemplateMeal[] | undefined) {
    const { useFoodsStore } = await import('@/store/foodsStore');
    const { planKcal } = await import('@/lib/estimateRebalance');
    return planKcal(plan ?? [], useFoodsStore.getState().byId);
  }
  async function planOf(date: string) {
    const { useProfileStore } = await import('@/store/profileStore');
    const { getTemplateForDate } = await import('@/lib/templates');
    return getTemplateForDate(date, useProfileStore.getState().settings!);
  }

  it('déjeuner préparé, cible baissée : la boîte ne bouge pas, le reste absorbe la baisse', async () => {
    const store = await boot();
    const { b } = nextPair();
    const before = await planOf(b);
    const lunch = slot(before, 'dejeuner');
    const kcalBefore = await kcalOf(before);

    await store.getState().setPrepSlots(b, ['dejeuner']);
    let s = store.getState().settings!;
    expect(s.prepDays?.[b]?.slots).toEqual(['dejeuner']);
    expect(slot(await planOf(b), 'dejeuner')).toBe(lunch);

    await store.getState().applyTargetKcal(store.getState().profile!.targetKcal! - 200);
    s = store.getState().settings!;
    const after = await planOf(b);
    expect(slot(after, 'dejeuner')).toBe(lunch);
    // La journée suit la nouvelle rotation (à l'arrondi des portions près), pas l'ancienne.
    const rotation = s.weeklyTemplates!['2'];
    expect(Math.abs((await kcalOf(after)) - (await kcalOf(rotation)))).toBeLessThan(40);
    expect(await kcalOf(after)).toBeLessThan(kcalBefore - 120);
    // Les repas non préparés, eux, ont suivi.
    expect(slot(after, 'diner')).not.toBe(slot(before, 'diner'));
  });

  it('tous les repas cochés = journée entière ; décocher rend le jour à la cible', async () => {
    const store = await boot();
    const { b } = nextPair();
    const slots = (await planOf(b)).filter((m) => m.items.length > 0).map((m) => m.slot);
    await store.getState().setPrepSlots(b, slots);
    expect(store.getState().settings!.prepDays?.[b]).toBeDefined();
    expect(store.getState().settings!.prepDays?.[b]?.slots).toBeUndefined();

    await store.getState().setPrepSlots(b, slots.filter((x) => x !== 'diner'));
    expect(store.getState().settings!.prepDays?.[b]?.slots).not.toContain('diner');

    await store.getState().setPrepSlots(b, []);
    const s = store.getState().settings!;
    expect(s.prepDays?.[b]).toBeUndefined();
    expect(s.planSnapshots?.[b]).toBeUndefined();
  });

  it('ancien format (journée entière, sans `slots`) : relu tel quel, rien ne bouge au changement de cible', async () => {
    const store = await boot();
    const { b } = nextPair();
    const frozen = await planOf(b);
    // Réglages tels qu'écrits par la version précédente.
    const s0 = store.getState().settings!;
    await store.getState().saveSettings({ ...s0, planSnapshots: { ...s0.planSnapshots, [b]: frozen }, prepDays: { [b]: {} } });

    await store.getState().applyTargetKcal(store.getState().profile!.targetKcal! - 300);
    const s = store.getState().settings!;
    expect(s.prepDays?.[b]).toEqual({});
    expect(JSON.stringify(s.planSnapshots?.[b])).toBe(JSON.stringify(frozen));
  });
});
