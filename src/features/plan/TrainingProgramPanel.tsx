import { Dumbbell } from 'lucide-react';
import { CollapsibleCard } from '@/components/ui';
import { useProfileStore } from '@/store/profileStore';
import { useUIStore } from '@/store/uiStore';
import { haptic } from '@/lib/haptic';

const DAYS: { iso: number; short: string; long: string }[] = [
  { iso: 1, short: 'L', long: 'lun' },
  { iso: 2, short: 'M', long: 'mar' },
  { iso: 3, short: 'M', long: 'mer' },
  { iso: 4, short: 'J', long: 'jeu' },
  { iso: 5, short: 'V', long: 'ven' },
  { iso: 6, short: 'S', long: 'sam' },
  { iso: 7, short: 'D', long: 'dim' }
];
const LONG_NAME = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

/**
 * Programme d'entraînement : les jours habituels des séances. Ils sont posés d'office
 * (collation pré-training + menu recalé) jusqu'à la fin de la semaine prochaine, et leur
 * nombre est le plafond de la semaine : une séance se déplace ou se retire depuis l'onglet
 * Repas, mais on n'en ajoute pas au-delà du programme. Cf. lib/trainingDay.
 */
export function TrainingProgramPanel() {
  const settings = useProfileStore((s) => s.settings);
  const setTrainingProgram = useProfileStore((s) => s.setTrainingProgram);
  const toast = useUIStore((s) => s.toast);
  if (!settings) return null;

  const program = settings.trainingProgram ?? [];
  const summary = program.length === 0
    ? 'Aucun jour fixe'
    : `${program.length} séance${program.length > 1 ? 's' : ''} · ${program.map((d) => DAYS[d - 1].long).join(', ')}`;

  const toggle = (iso: number) => {
    haptic('selection');
    const on = program.includes(iso);
    const next = on ? program.filter((d) => d !== iso) : [...program, iso];
    void setTrainingProgram(next).then(() => {
      toast(on ? `Plus de séance le ${LONG_NAME[iso - 1]}` : `Séance chaque ${LONG_NAME[iso - 1]}`, 'success');
    });
  };

  return (
    <CollapsibleCard title="Mon programme" icon={<Dumbbell size={20} />} summary={summary}>
      <div className="space-y-3">
        <div role="group" aria-label="Jours de séance" className="grid grid-cols-7 gap-1.5">
          {DAYS.map((d) => {
            const on = program.includes(d.iso);
            return (
              <button
                key={d.iso}
                type="button"
                aria-pressed={on}
                aria-label={LONG_NAME[d.iso - 1]}
                onClick={() => toggle(d.iso)}
                className={[
                  'pressable aspect-square rounded-full text-[15px] font-bold transition-colors',
                  on ? 'bg-brand text-white' : 'bg-alt text-text-muted'
                ].join(' ')}
              >
                {d.short}
              </button>
            );
          })}
        </div>
        <p className="text-[13px] text-text-muted leading-snug">
          Posées d'office chaque semaine. Un empêchement : déplace ou retire la séance dans Repas.
        </p>
      </div>
    </CollapsibleCard>
  );
}
