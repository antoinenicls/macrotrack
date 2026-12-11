import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { ActivityDetail, Profile } from '@/types';
import { detailFactor, nearestActivityLevel, withProgramSessions } from '@/lib/activity';
import { activityFactor, bmr, tdee } from '@/lib/nutrition';
import { computeAdaptiveTarget, referenceTdeeForDrop } from '@/lib/coach';
import { BASE_PROFILE, profileWith } from './fixtures';

const BMR = bmr(BASE_PROFILE); // Katch-McArdle, 84,85 kg à 15 % MG ≈ 1 927,8

const DESK_LIFTER: ActivityDetail = {
  dayType: 'seated', steps: '5to8k', sessionsPerWeek: 4, sessionMin: 60, cardioMinPerWeek: 0
};

describe('Facteur d’activité détaillé', () => {
  it('additionne journée, pas et séances', () => {
    // pas : (6 500 − 3 500) × 0,0004 × 84,85 = 101,8 kcal
    // muscu : 4 × 1 h × 3,5 × 84,85 / 7 = 169,7 kcal
    // facteur = 1,2 + 271,5 / 1 927,85 = 1,341
    expect(detailFactor(DESK_LIFTER, BMR, 84.85)).toBeCloseTo(1.341, 3);
  });

  it('un métier physique ou plus de pas dépense plus', () => {
    const base = detailFactor(DESK_LIFTER, BMR, 84.85);
    expect(detailFactor({ ...DESK_LIFTER, dayType: 'standing' }, BMR, 84.85)).toBeGreaterThan(base);
    expect(detailFactor({ ...DESK_LIFTER, dayType: 'physical' }, BMR, 84.85))
      .toBeGreaterThan(detailFactor({ ...DESK_LIFTER, dayType: 'standing' }, BMR, 84.85));
    expect(detailFactor({ ...DESK_LIFTER, steps: 'gt12k' }, BMR, 84.85)).toBeGreaterThan(base);
    expect(detailFactor({ ...DESK_LIFTER, cardioMinPerWeek: 90 }, BMR, 84.85)).toBeGreaterThan(base);
    expect(detailFactor({ ...DESK_LIFTER, sessionMin: 90 }, BMR, 84.85)).toBeGreaterThan(base);
  });

  it('reste entre 1,2 et 2,2', () => {
    const none: ActivityDetail = { dayType: 'seated', steps: 'lt5k', sessionsPerWeek: 0, sessionMin: 60, cardioMinPerWeek: 0 };
    expect(detailFactor(none, BMR, 84.85)).toBeGreaterThanOrEqual(1.2);
    const max: ActivityDetail = { dayType: 'physical', steps: 'gt12k', sessionsPerWeek: 7, sessionMin: 90, cardioMinPerWeek: 1200 };
    expect(detailFactor(max, BMR, 84.85)).toBe(2.2);
  });

  it('remplace le niveau unique dans la maintenance et le coach', () => {
    const p = profileWith({ activityDetail: DESK_LIFTER });
    expect(activityFactor(p)).toBeCloseTo(1.341, 3);
    expect(tdee(p)).toBeCloseTo(BMR * 1.341, 0);
    expect(referenceTdeeForDrop(p)).toBe(Math.round(BMR * 1.341));
    // Sans pesées ni logs, la cible du coach part de cette maintenance.
    const reco = computeAdaptiveTarget(p, 400, 0, [], () => undefined, []);
    expect(reco.targetKcal).toBe(Math.round(BMR * 1.341 - 400));
  });

  it('donne le niveau le plus proche de l’ancienne échelle', () => {
    expect(nearestActivityLevel(1.341)).toBe('light');
    expect(nearestActivityLevel(1.2)).toBe('sedentary');
    expect(nearestActivityLevel(1.65)).toBe('active');
    expect(nearestActivityLevel(2.2)).toBe('very-active');
  });
});

describe('Séances alignées sur « Mon programme »', () => {
  it('prend le nombre de jours du programme', () => {
    const p = profileWith({ activityDetail: { ...DESK_LIFTER, sessionsPerWeek: 2 }, activity: 'sedentary' });
    const synced = withProgramSessions(p, 5, BMR)!;
    expect(synced.activityDetail).toEqual({ ...DESK_LIFTER, sessionsPerWeek: 5 });
    expect(synced.activity).toBe(nearestActivityLevel(detailFactor(synced.activityDetail!, BMR, p.weightKg)));
    expect(synced.goalWeightKg).toBe(p.goalWeightKg);
  });

  it('ne touche à rien sans programme, sans activité renseignée ou déjà aligné', () => {
    expect(withProgramSessions(profileWith({ activityDetail: DESK_LIFTER }), 0, BMR)).toBeNull();
    expect(withProgramSessions(BASE_PROFILE, 4, BMR)).toBeNull();
    expect(withProgramSessions(profileWith({ activityDetail: DESK_LIFTER }), 4, BMR)).toBeNull();
  });
});

describe('Profils d’avant (sans activité détaillée)', () => {
  it('gardent exactement leur facteur', () => {
    expect(activityFactor(BASE_PROFILE)).toBe(1.5);
    expect(tdee(BASE_PROFILE)).toBeCloseTo(BMR * 1.5, 6);
    expect(tdee(profileWith({ activity: 'sedentary' }))).toBeCloseTo(BMR * 1.2, 6);
    expect(referenceTdeeForDrop(BASE_PROFILE)).toBe(Math.round(bmr(BASE_PROFILE) * 1.5));
  });
});

describe('Stockage IndexedDB', () => {
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    vi.resetModules();
  });

  it('un profil enregistré avant la mise à jour se relit sans perte et garde sa maintenance', async () => {
    const { profileRepo } = await import('@/services/repositories');
    const old: Profile = {
      ...BASE_PROFILE, name: 'Élève', goalWeightKg: 78, useBodyFat: true, activity: 'active',
      targetKcal: 2400, targetProteinG: 180, targetFatG: 70, targetCarbsG: 260
    };
    await profileRepo.put(old);

    const read = await profileRepo.get();
    expect(read).toBeDefined();
    const { updatedAt: _a, ...readRest } = read!;
    const { updatedAt: _b, ...oldRest } = old;
    expect(readRest).toEqual(oldRest);
    expect(read!.activityDetail).toBeUndefined();
    expect(tdee(read!)).toBeCloseTo(BMR * 1.725, 6);
  });

  it('répondre aux questions ajoute l’activité sans toucher au reste du profil', async () => {
    const { profileRepo } = await import('@/services/repositories');
    const old: Profile = { ...BASE_PROFILE, goalWeightKg: 78, targetKcal: 2400, targetProteinG: 180 };
    await profileRepo.put(old);

    const before = (await profileRepo.get())!;
    await profileRepo.put({ ...before, activityDetail: DESK_LIFTER, activity: 'light' });
    const after = (await profileRepo.get())!;

    expect(after.activityDetail).toEqual(DESK_LIFTER);
    expect(after.activity).toBe('light');
    expect(after.goalWeightKg).toBe(78);
    expect(after.targetKcal).toBe(2400);
    expect(after.targetProteinG).toBe(180);
    expect(after.bodyFatPct).toBe(15);
    expect(after.weightKg).toBe(84.85);
  });

  it('changer « Mon programme » met à jour les séances du profil', async () => {
    const { ensureSeeded } = await import('@/services/seed');
    await ensureSeeded();
    const { profileRepo } = await import('@/services/repositories');
    const seeded = (await profileRepo.get())!;
    await profileRepo.put({ ...seeded, activityDetail: { ...DESK_LIFTER, sessionsPerWeek: 2 } });
    const { useFoodsStore } = await import('@/store/foodsStore');
    const { useProfileStore } = await import('@/store/profileStore');
    await useFoodsStore.getState().load();
    await useProfileStore.getState().load();

    await useProfileStore.getState().setTrainingProgram([1, 3, 5]);
    expect(useProfileStore.getState().profile!.activityDetail!.sessionsPerWeek).toBe(3);
    expect((await profileRepo.get())!.activityDetail!.sessionsPerWeek).toBe(3);

    // Programme vidé : le profil garde son dernier nombre.
    await useProfileStore.getState().setTrainingProgram([]);
    expect((await profileRepo.get())!.activityDetail!.sessionsPerWeek).toBe(3);
  });

  it('au démarrage, une activité renseignée avant le programme est alignée sans rien perdre', async () => {
    const { ensureSeeded } = await import('@/services/seed');
    await ensureSeeded();
    const { profileRepo, settingsRepo } = await import('@/services/repositories');
    const seeded = (await profileRepo.get())!;
    await profileRepo.put({ ...seeded, goalWeightKg: 75, activityDetail: { ...DESK_LIFTER, sessionsPerWeek: 2 } });
    const settings = (await settingsRepo.get())!;
    await settingsRepo.put({ ...settings, trainingProgram: [1, 2, 4, 6] });

    const { useProfileStore } = await import('@/store/profileStore');
    await useProfileStore.getState().load();
    const stored = (await profileRepo.get())!;
    expect(stored.activityDetail).toEqual({ ...DESK_LIFTER, sessionsPerWeek: 4 });
    expect(stored.goalWeightKg).toBe(75);
    expect(stored.targetKcal).toBe(seeded.targetKcal);
  });
});
