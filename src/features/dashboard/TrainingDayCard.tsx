import { useState } from 'react';
import { Card } from '@/components/ui';
import { Dumbbell, Check } from 'lucide-react';
import { useProfileStore } from '@/store/profileStore';
import { useUIStore } from '@/store/uiStore';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { todayKey, parseDayKey, addDays, dayKey } from '@/lib/dates';
import { isTrainingDeclared } from '@/lib/trainingDay';
import { haptic } from '@/lib/haptic';

/**
 * Carte « Séance aujourd'hui ? » (ou « demain ? », « jeudi ? » sur un jour à venir de
 * l'onglet Repas) : les jours d'entraînement ne sont pas fixes, on déclare la séance le
 * jour même ou à l'avance pour son meal prep. Un tap → la collation devient le bloc
 * pré-training (galettes de riz + miel + banane), le reste du menu se ré-ajuste (mêmes
 * calories et protéines). Annulable. Cf. lib/trainingDay, applyTraining.
 *
 * Tient sur UNE ligne (icône · texte · action, centrés verticalement) pour rester visible
 * sur l'accueil sans scroll, juste sous « À faire aujourd'hui ».
 */
export function TrainingDayCard({ date }: { date?: string }) {
  const settings = useProfileStore((s) => s.settings);
  const applyTraining = useProfileStore((s) => s.applyTraining);
  const clearTraining = useProfileStore((s) => s.clearTraining);
  const toast = useUIStore((s) => s.toast);
  const [busy, setBusy] = useState(false);

  if (!settings) return null;
  const today = todayKey();
  const day = date ?? today;
  const active = isTrainingDeclared(settings, day, today);
  // « aujourd'hui », « demain », sinon le nom du jour (la bande de jours couvre 2 semaines).
  const when = day === today ? 'aujourd’hui'
    : day === dayKey(addDays(parseDayKey(today), 1)) ? 'demain'
    : format(parseDayKey(day), 'EEEE', { locale: fr });

  const run = async (fn: () => Promise<void>, msg: string, tone: 'success' | 'info') => {
    setBusy(true);
    try {
      await fn();
      toast(msg, tone);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="!p-4" style={active ? { backgroundColor: '#F0F7FF', border: '1px solid rgba(0, 96, 223, 0.25)' } : undefined}>
      <div className="flex items-center gap-3">
        <span className="shrink-0 rounded-2xl p-2.5" style={{ backgroundColor: 'rgba(0, 96, 223, 0.10)', color: '#0060DF' }}>
          {active ? <Check size={20} strokeWidth={2.5} /> : <Dumbbell size={20} />}
        </span>
        <div className="flex-1 min-w-0">
          {/* Espace insécable avant « ? » : le point d'interrogation ne part jamais seul à la ligne. */}
          {/* Textes volontairement COURTS pour tenir chacun sur une ligne sans être coupés. */}
          <div className="text-sm font-semibold leading-tight">
            {active ? 'Séance prévue' : `Séance ${when} ?`}
          </div>
          <div className="text-xs text-text-muted mt-0.5">
            {active ? 'Collation pré-training' : 'Galettes, miel, banane'}
          </div>
        </div>
        {active ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => { haptic('light'); void run(() => clearTraining(day), 'Séance annulée : collation habituelle rétablie.', 'info'); }}
            className="shrink-0 h-9 px-3 rounded-xl text-sm font-medium disabled:opacity-40 tap active:opacity-70"
            style={{ backgroundColor: '#FFFFFF', color: '#374151', border: '1px solid rgba(0, 96, 223, 0.25)' }}
          >
            Annuler
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => { haptic('selection'); void run(() => applyTraining(day), `🏋️ Séance ${when} : ta collation passe en pré-training.`, 'success'); }}
            className="shrink-0 h-9 px-4 rounded-xl text-sm font-semibold text-white bg-brand active:bg-brand/80 disabled:opacity-40 tap"
          >
            Oui
          </button>
        )}
      </div>
    </Card>
  );
}
