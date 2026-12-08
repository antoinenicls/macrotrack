import { useState } from 'react';
import { Package, Check } from 'lucide-react';
import { Card } from '@/components/ui';
import { useProfileStore } from '@/store/profileStore';
import { useUIStore } from '@/store/uiStore';
import { haptic } from '@/lib/haptic';

const GREEN = '#10B981';

/**
 * Carte « Meal prep » d'un jour de l'onglet Repas (aujourd'hui ou à venir) : on coche quand
 * les repas du jour sont cuisinés. Les quantités sont alors figées (ni le coach ni un report
 * ne les changent plus), une séance n'y déplace que la collation, et la liste de courses ne
 * compte plus ce jour. Cf. profileStore.setPrepDone.
 */
export function PrepDayCard({ date }: { date: string }) {
  const settings = useProfileStore((s) => s.settings);
  const setPrepDone = useProfileStore((s) => s.setPrepDone);
  const toast = useUIStore((s) => s.toast);
  const [busy, setBusy] = useState(false);
  if (!settings) return null;
  const done = !!settings.prepDays?.[date];

  const toggle = async () => {
    haptic(done ? 'light' : 'success');
    setBusy(true);
    try {
      await setPrepDone([date], !done);
      toast(done ? 'Meal prep décoché : le menu suit de nouveau ta cible.' : '📦 Meal prep fait : quantités bloquées.', done ? 'info' : 'success');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="!p-4" style={done ? { backgroundColor: 'rgb(var(--c-success-soft))', border: '1px solid rgba(16, 185, 129, 0.3)' } : undefined}>
      <div className="flex items-center gap-3">
        <span className="shrink-0 rounded-2xl p-2.5" style={{ backgroundColor: 'rgba(16, 185, 129, 0.12)', color: GREEN }}>
          {done ? <Check size={20} strokeWidth={2.5} /> : <Package size={20} />}
        </span>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold leading-tight">{done ? 'Repas préparés' : 'Meal prep fait ?'}</div>
          <div className="text-xs text-text-muted mt-0.5">{done ? 'Quantités bloquées' : 'Bloque les quantités'}</div>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void toggle()}
          className={done
            ? 'shrink-0 h-9 px-3 rounded-xl text-sm font-medium disabled:opacity-40 tap active:opacity-70'
            : 'shrink-0 h-9 px-4 rounded-xl text-sm font-semibold text-white disabled:opacity-40 tap'}
          style={done
            ? { backgroundColor: 'rgb(var(--c-surface))', color: 'rgb(var(--c-text))', border: '1px solid rgba(16, 185, 129, 0.3)' }
            : { backgroundColor: GREEN }}
        >
          {done ? 'Annuler' : 'Oui'}
        </button>
      </div>
    </Card>
  );
}
