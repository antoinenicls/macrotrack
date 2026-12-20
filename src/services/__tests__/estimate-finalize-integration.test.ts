import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { addDays, dayKey, todayKey } from '@/lib/dates';
import { EATEN_OUT_FOOD_ID, estimateFor } from '@/data/eatenOut';

/* =========================================================================
 *  Intégration (IndexedDB simulée) : le surplus d'un repas estimé, projeté pendant la
 *  journée (repas restants supposés mangés), est soldé une fois la journée finie.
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

const yesterday = () => dayKey(addDays(new Date(), -1));

async function logEstimate(date: string) {
  const { mealsRepo } = await import('@/services/repositories');
  await mealsRepo.put({
    id: 'l', date, slot: 'dejeuner', createdAt: 0,
    items: [{ foodId: EATEN_OUT_FOOD_ID, grams: 0, cooked: false, estimate: estimateFor('main-copieux') }]
  });
  return estimateFor('main-copieux').kcal;
}

describe('report d’un repas estimé, journée finie', () => {
  it('dîner sauté : le surplus d’hier est ramené au dépassement réel', async () => {
    const store = await boot();
    const d = yesterday();
    const logged = await logEstimate(d);
    // Pendant la journée : 444 projetés, référence 90 kcal sous ce qui a été mangé.
    await store.getState().setEstimateSurplus(d, 444, logged - 90);
    await store.getState().finalizeEstimateSurplus();

    const s = store.getState().settings!;
    expect(s.estimateSurplus?.[d]).toBe(90);
    // Projection conservée : un repas logué en retard sera pris en compte au prochain solde.
    expect(s.estimateDays?.[d]).toEqual({ projectedKcal: 444, refKcal: logged - 90 });
    const { settingsRepo } = await import('@/services/repositories');
    expect((await settingsRepo.get())!.estimateSurplus?.[d]).toBe(90);
  });

  it('journée mangée en entier : le surplus projeté reste', async () => {
    const store = await boot();
    const d = yesterday();
    const logged = await logEstimate(d);
    await store.getState().setEstimateSurplus(d, 300, logged - 500);
    await store.getState().finalizeEstimateSurplus();
    expect(store.getState().settings!.estimateSurplus?.[d]).toBe(300);
  });

  it('la journée en cours n’est pas soldée', async () => {
    const store = await boot();
    const d = todayKey();
    await store.getState().setEstimateSurplus(d, 444, 1867);
    await store.getState().finalizeEstimateSurplus();
    expect(store.getState().settings!.estimateSurplus?.[d]).toBe(444);
  });

  it('un surplus enregistré avant cette mise à jour (sans référence) n’est pas touché', async () => {
    const store = await boot();
    const d = yesterday();
    const settings = store.getState().settings!;
    await store.getState().saveSettings({ ...settings, estimateSurplus: { [d]: 250 } });
    await store.getState().finalizeEstimateSurplus();
    expect(store.getState().settings!.estimateSurplus?.[d]).toBe(250);
  });

  it('repas estimé saisi en retard sur hier : reporté aussitôt, ramené au dépassement réel', async () => {
    const store = await boot();
    const d = yesterday();
    const logged = await logEstimate(d);
    await store.getState().setEstimateSurplus(d, 444, logged - 300, logged);
    const s = store.getState().settings!;
    expect(s.estimateSurplus?.[d]).toBe(300);
    expect(s.estimateDays?.[d]).toEqual({ projectedKcal: 444, refKcal: logged - 300 });
    // Le solde suivant ne change rien.
    await store.getState().finalizeEstimateSurplus();
    expect(store.getState().settings!.estimateSurplus?.[d]).toBe(300);
  });

  it('hier sans dépassement réel : rien n’est reporté', async () => {
    const store = await boot();
    const d = yesterday();
    const logged = await logEstimate(d);
    await store.getState().setEstimateSurplus(d, 444, logged + 50, logged);
    expect(store.getState().settings!.estimateSurplus?.[d]).toBeUndefined();
  });

  it('jour sorti de la fenêtre de report : ignoré', async () => {
    const store = await boot();
    const d = dayKey(addDays(new Date(), -10));
    await store.getState().setEstimateSurplus(d, 444, 1500, 2500);
    expect(store.getState().settings!.estimateSurplus?.[d]).toBeUndefined();
  });
});
