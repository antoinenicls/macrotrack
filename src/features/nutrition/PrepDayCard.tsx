import { useState } from 'react';
import { Package, Check } from 'lucide-react';
import { Card } from '@/components/ui';
import type { MealSlot } from '@/types';
import { useProfileStore } from '@/store/profileStore';
import { useUIStore } from '@/store/uiStore';
import { getTemplateForDate } from '@/lib/templates';
import { preppedSlotsOf } from '@/lib/mealPrep';
import { haptic } from '@/lib/haptic';

const GREEN = '#10B981';

const SHORT: Record<MealSlot, string> = {
  'petit-dej': 'Petit-déj',
  'dejeuner': 'Déjeuner',
  'diner': 'Dîner',
  'collation': 'Collation'
};

/**
 * Carte « Meal prep » d'un jour de l'onglet Repas (aujourd'hui ou à venir) : on coche les
 * REPAS cuisinés. Leurs quantités sont figées (ni le coach ni un report ne les changent) ;
 * les autres repas suivent la cible et absorbent l'écart, la liste de courses ne compte
 * plus les repas préparés. Tous cochés = journée entière (une séance n'y déplace que la
 * collation). Cf. profileStore.setPrepSlots, lib/mealPrep.
 */
export function PrepDayCard({ date }: { date: string }) {
  const settings = useProfileStore((s) => s.settings);
  const setPrepSlots = useProfileStore((s) => s.setPrepSlots);
  const toast = useUIStore((s) => s.toast);
  const [busy, setBusy] = useState(false);
  if (!settings) return null;
  const plan = getTemplateForDate(date, settings);
  const daySlots = plan.filter((m) => m.items.length > 0).map((m) => m.slot);
  if (daySlots.length === 0) return null;
  const picked = preppedSlotsOf(settings.prepDays?.[date], plan);
  const all = daySlots.every((s) => picked.includes(s));
  const some = picked.length > 0;

  const save = async (slots: MealSlot[]) => {
    setBusy(true);
    try { await setPrepSlots(date, slots); } finally { setBusy(false); }
  };
  const toggleSlot = (slot: MealSlot) => {
    const on = picked.includes(slot);
    haptic(on ? 'light' : 'selection');
    void save(on ? picked.filter((s) => s !== slot) : [...picked, slot]);
  };
  const toggleAll = async () => {
    haptic(all ? 'light' : 'success');
    await save(all ? [] : daySlots);
    toast(all ? 'Meal prep décoché : le menu suit de nouveau ta cible.' : '📦 Meal prep fait : quantités bloquées.', all ? 'info' : 'success');
  };

  return (
    <Card className="!p-4 space-y-3" style={some ? { backgroundColor: 'rgb(var(--c-success-soft))', border: '1px solid rgba(16, 185, 129, 0.3)' } : undefined}>
      <div className="flex items-center gap-3">
        <span className="shrink-0 rounded-2xl p-2.5" style={{ backgroundColor: 'rgba(16, 185, 129, 0.12)', color: GREEN }}>
          {all ? <Check size={20} strokeWidth={2.5} /> : <Package size={20} />}
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold leading-tight">{some ? 'Repas préparés' : 'Meal prep fait ?'}</div>
          <div className="text-xs text-text-muted mt-0.5">
            {all ? 'Quantités bloquées' : some ? 'Le reste suit ta cible' : 'Coche les repas cuisinés'}
          </div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void toggleAll()}
          className={all
            ? 'shrink-0 h-9 px-3 rounded-xl text-sm font-medium disabled:opacity-40 tap active:opacity-70'
            : 'shrink-0 h-9 px-4 rounded-xl text-sm font-semibold text-white disabled:opacity-40 tap'}
          style={all
            ? { backgroundColor: 'rgb(var(--c-surface))', color: 'rgb(var(--c-text))', border: '1px solid rgba(16, 185, 129, 0.3)' }
            : { backgroundColor: GREEN }}
        >
          {all ? 'Annuler' : 'Tout'}
        </button>
      </div>
      {daySlots.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Repas préparés">
          {daySlots.map((slot) => {
            const on = picked.includes(slot);
            return (
              <button
                key={slot}
                type="button"
                disabled={busy}
                aria-pressed={on}
                onClick={() => toggleSlot(slot)}
                className="flex-auto h-9 px-3 rounded-xl text-[13px] font-medium inline-flex items-center justify-center gap-1 disabled:opacity-40 tap"
                style={on
                  ? { backgroundColor: GREEN, color: '#fff' }
                  : { backgroundColor: 'rgb(var(--c-surface))', color: 'rgb(var(--c-text))', border: '1px solid rgb(var(--c-border))' }}
              >
                {on && <Check size={14} strokeWidth={3} />}
                {SHORT[slot]}
              </button>
            );
          })}
        </div>
      )}
    </Card>
  );
}
