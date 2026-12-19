import { describe, it, expect } from 'vitest';
import type { Food, PlanTemplateMeal } from '@/types';
import { fitAroundBoxes, isFullPrep, preppedSlotsOf } from '../mealPrep';
import { planKcal } from '../estimateRebalance';

const food = (id: string, category: Food['category'], kcal: number): Food => ({
  id, name: id, kcalPer100g: kcal, proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 0, category, isCustom: false, state: 'raw', createdAt: 0
} as Food);
const foods: Record<string, Food> = {
  riz: food('riz', 'glucide', 350),
  poulet: food('poulet', 'proteine', 110),
  huile: food('huile', 'lipide', 900)
};
const byId = (id: string) => foods[id];
const meal = (slot: PlanTemplateMeal['slot'], riz: number): PlanTemplateMeal => ({
  slot, items: [{ foodId: 'riz', grams: riz, cooked: false }, { foodId: 'poulet', grams: 150, cooked: false }]
});

describe('fitAroundBoxes', () => {
  it('garde la boîte telle quelle et compense l’écart sur les autres repas', () => {
    const base = [meal('dejeuner', 60), meal('diner', 60)]; // nouvelle cible : moins de riz
    const boxes = [meal('dejeuner', 80), meal('diner', 80)]; // boîtes cuisinées à l'ancienne cible
    const out = fitAroundBoxes(base, boxes, ['dejeuner'], byId);
    expect(out.find((m) => m.slot === 'dejeuner')).toEqual(boxes[0]);
    // Le dîner porte la baisse du déjeuner en plus de la sienne ; protéines intactes.
    const diner = out.find((m) => m.slot === 'diner')!;
    expect(diner.items[0].grams).toBeLessThan(60);
    expect(diner.items[1].grams).toBe(150);
    expect(Math.abs(planKcal(out, byId) - planKcal(base, byId))).toBeLessThan(15);
  });

  it('ne descend pas sous le plancher de portion', () => {
    const base = [meal('dejeuner', 20), meal('diner', 20)];
    const boxes = [meal('dejeuner', 200)];
    const diner = fitAroundBoxes(base, boxes, ['dejeuner'], byId).find((m) => m.slot === 'diner')!;
    expect(diner.items[0].grams).toBeGreaterThanOrEqual(12);
  });

  it('sans boîte : le plan tel quel', () => {
    const base = [meal('dejeuner', 60)];
    expect(fitAroundBoxes(base, [], ['dejeuner'], byId)).toBe(base);
  });
});

describe('format du meal prep', () => {
  it('sans `slots` = journée entière (ancien format)', () => {
    const plan = [meal('dejeuner', 60), meal('diner', 60)];
    expect(isFullPrep({})).toBe(true);
    expect(preppedSlotsOf({}, plan)).toEqual(['dejeuner', 'diner']);
    expect(isFullPrep({ slots: ['diner'] })).toBe(false);
    expect(preppedSlotsOf(undefined, plan)).toEqual([]);
  });
});
