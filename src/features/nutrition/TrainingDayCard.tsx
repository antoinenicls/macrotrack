import { useState } from 'react';
import { Button, Card, Sheet, ToggleRow } from '@/components/ui';
import { Dumbbell, Check } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';
import { useProfileStore } from '@/store/profileStore';
import { useUIStore } from '@/store/uiStore';
import { todayKey, parseDayKey, addDays, dayKey } from '@/lib/dates';
import { isTrainingDeclared, moveTargets, trainingDaysOf, weekDates } from '@/lib/trainingDay';
import { haptic } from '@/lib/haptic';
import { isFullPrep } from '@/lib/mealPrep';

/** « aujourd'hui », « demain », sinon le nom du jour (la bande de jours couvre 2 semaines). */
function dayWord(day: string, today: string): string {
  if (day === today) return 'aujourd’hui';
  if (day === dayKey(addDays(parseDayKey(today), 1))) return 'demain';
  return format(parseDayKey(day), 'EEEE', { locale: fr });
}

/**
 * Carte « Séance ce jour ? » de l'onglet Repas (le jour est celui affiché au-dessus) : on déclare la séance le jour même ou à l'avance pour son meal prep, et
 * les jours du programme (Plan › Objectif) sont posés d'office. Un tap → la collation devient
 * le bloc pré-training (galettes de riz + miel + banane), le reste du menu se ré-ajuste
 * (mêmes calories et protéines). Une séance prévue se DÉPLACE sur un autre jour de la
 * semaine ou se retire (semaine chargée, déplacement). Cf. lib/trainingDay.
 *
 * Semaine pleine (plafond du programme) : « Oui » propose de RAMENER ici une autre séance de
 * la semaine, y compris une déjà passée qui n'a pas eu lieu (sinon on reste bloqué le
 * week-end, les jours passés n'ayant plus de carte).
 *
 * Tient sur UNE ligne (icône · texte · action, centrés verticalement).
 */
export function TrainingDayCard({ date }: { date: string }) {
  const settings = useProfileStore((s) => s.settings);
  const applyTraining = useProfileStore((s) => s.applyTraining);
  const clearTraining = useProfileStore((s) => s.clearTraining);
  const moveTraining = useProfileStore((s) => s.moveTraining);
  const toast = useUIStore((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [fullOpen, setFullOpen] = useState(false);
  const [keepBoxes, setKeepBoxes] = useState(false);

  if (!settings) return null;
  const today = todayKey();
  const day = date;
  // Jour passé de la semaine : la séance y est seulement COMPTÉE (le menu est derrière nous).
  const past = day < today;
  const active = past ? !!trainingDaysOf(settings, today)[day] : isTrainingDeclared(settings, day, today);
  const weekDays = trainingDaysOf(settings, today);
  const targets = active ? moveTargets(weekDays, day, today) : [];
  // Semaine pleine : les autres séances de la semaine, passées comprises, à ramener ici.
  const sources = active ? [] : weekDates(day).filter((d) => d !== day && weekDays[d]);
  const programCount = settings.trainingProgram?.length ?? 0;
  // Meal prep fait ce jour : les boîtes ne bougent jamais (le choix ne se pose pas).
  const prepped = !!settings.prepDays?.[day];
  const prepNote = isFullPrep(settings.prepDays?.[day])
    ? 'Repas préparés ce jour : tes boîtes ne bougent pas, seule la collation pré-training change de jour.'
    : 'Repas préparés ce jour : tes boîtes ne bougent pas, les autres repas sont recalés.';

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  };

  const add = () => run(async () => {
    haptic('selection');
    const r = await applyTraining(day);
    if (r === 'full') { setKeepBoxes(false); setFullOpen(true); }
    else if (r === 'added') toast(past ? '🏋️ Séance comptée.' : '🏋️ Séance ajoutée : ta collation passe en pré-training.', 'success');
  });
  const remove = () => run(async () => {
    haptic('light');
    await clearTraining(day);
    setEditOpen(false);
    toast(past ? 'Séance retirée.' : 'Séance retirée : collation habituelle rétablie.', 'info');
  });
  const move = (to: string) => run(async () => {
    haptic('selection');
    await moveTraining(day, to, keepBoxes);
    setEditOpen(false);
    toast(`Séance déplacée ${dayWord(to, today) === 'demain' ? 'à demain' : `au ${format(parseDayKey(to), 'EEEE d', { locale: fr })}`}.`, 'success');
  });
  const bringHere = (from: string) => run(async () => {
    haptic('selection');
    await moveTraining(from, day, keepBoxes);
    setFullOpen(false);
    toast(`🏋️ Séance ramenée ${dayWord(day, today) === 'aujourd’hui' ? 'à aujourd’hui' : dayWord(day, today) === 'demain' ? 'à demain' : `au ${format(parseDayKey(day), 'EEEE d', { locale: fr })}`}.`, 'success');
  });

  const keepBoxesRow = (
    <ToggleRow
      label="Repas déjà cuisinés"
      description={keepBoxes
        ? 'Tes boîtes ne bougent pas : seule la collation pré-training change de jour.'
        : 'Les quantités des deux jours se recalculent pour la séance.'}
      checked={keepBoxes}
      onToggle={() => { haptic('selection'); setKeepBoxes((k) => !k); }}
    />
  );
  const dayButton = (d: string, onPick: (d: string) => void) => (
    <button
      key={d}
      type="button"
      disabled={busy}
      onClick={() => onPick(d)}
      className="pressable flex min-h-[56px] flex-col items-center justify-center rounded-2xl border border-border bg-surface disabled:opacity-40"
    >
      <span className="text-[11px] font-medium uppercase text-text-muted">{format(parseDayKey(d), 'EEE', { locale: fr }).slice(0, 3)}</span>
      <span className="text-base font-bold leading-tight">{format(parseDayKey(d), 'd')}</span>
    </button>
  );

  return (
    <Card className="!p-4" style={active ? { backgroundColor: 'rgb(var(--c-brand-soft))', border: '1px solid rgba(0, 96, 223, 0.25)' } : undefined}>
      <div className="flex items-center gap-3">
        <span className="shrink-0 rounded-2xl p-2.5" style={{ backgroundColor: 'rgba(0, 96, 223, 0.10)', color: 'rgb(var(--c-brand-ink))' }}>
          {active ? <Check size={20} strokeWidth={2.5} /> : <Dumbbell size={20} />}
        </span>
        <div className="flex-1 min-w-0">
          {/* Espace insécable avant « ? » : le point d'interrogation ne part jamais seul à la ligne. */}
          {/* Textes volontairement COURTS pour tenir chacun sur une ligne sans être coupés. */}
          <div className="text-sm font-semibold leading-tight">
            {past ? (active ? 'Séance faite' : 'Séance faite ?') : active ? 'Séance prévue' : 'Séance ce jour ?'}
          </div>
          <div className="text-xs text-text-muted mt-0.5">
            {past ? (active ? 'Comptée dans ta semaine' : 'Compte-la dans ta semaine') : active ? 'Collation pré-training' : 'Galettes, miel, banane'}
          </div>
        </div>
        {active ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => { haptic('light'); setKeepBoxes(false); setEditOpen(true); }}
            className="shrink-0 h-9 px-3 rounded-xl text-sm font-medium disabled:opacity-40 tap active:opacity-70"
            style={{ backgroundColor: 'rgb(var(--c-surface))', color: 'rgb(var(--c-text))', border: '1px solid rgba(0, 96, 223, 0.25)' }}
          >
            Modifier
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void add()}
            className="shrink-0 h-9 px-4 rounded-xl text-sm font-semibold text-white bg-brand active:bg-brand/80 disabled:opacity-40 tap"
          >
            Oui
          </button>
        )}
      </div>

      <Sheet open={editOpen} onClose={() => setEditOpen(false)} title={`Séance ${format(parseDayKey(day), 'EEEE d MMMM', { locale: fr })}`}>
        <div className="space-y-5 pb-2">
          <section className="space-y-3">
            <h3 className="section-label">Déplacer à</h3>
            {/* Avant les jours : toucher un jour déplace aussitôt, le choix doit être fait d'abord. */}
            {targets.length > 0 && prepped && (
              <p className="rounded-xl bg-alt px-3.5 py-3 text-[13px] text-text-muted leading-snug">
                {prepNote}
              </p>
            )}
            {targets.length > 0 && !prepped && keepBoxesRow}
            {targets.length > 0 ? (
              <div className="grid grid-cols-4 gap-2">
                {targets.map((d) => dayButton(d, (to) => void move(to)))}
              </div>
            ) : (
              <p className="text-[13px] text-text-muted">Aucun autre jour libre cette semaine.</p>
            )}
          </section>
          <Button variant="danger" block disabled={busy} onClick={() => void remove()}>
            Retirer cette séance
          </Button>
        </div>
      </Sheet>

      <Sheet open={fullOpen} onClose={() => setFullOpen(false)} title="Semaine complète">
        <section className="space-y-3 pb-2">
          <p className="text-[13px] text-text-muted leading-snug">
            Tes {programCount} séances sont posées. Ramène ici celle que tu n’as pas faite ou que tu décales :
          </p>
          {prepped && (
            <p className="rounded-xl bg-alt px-3.5 py-3 text-[13px] text-text-muted leading-snug">
              {prepNote}
            </p>
          )}
          {!prepped && keepBoxesRow}
          <div className="grid grid-cols-4 gap-2">
            {sources.map((d) => dayButton(d, (from) => void bringHere(from)))}
          </div>
        </section>
      </Sheet>
    </Card>
  );
}
