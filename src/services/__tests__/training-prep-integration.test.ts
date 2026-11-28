import { describe, it, expect, beforeEach, vi } from 'vitest';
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
});
