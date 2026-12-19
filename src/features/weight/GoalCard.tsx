import { useEffect, useRef, useState } from 'react';
import { Card, NumberInput, ProgressBar, SegmentedControl } from '@/components/ui';
import { Flag } from 'lucide-react';
import { useProfileStore } from '@/store/profileStore';
import { useWeightStore } from '@/store/weightStore';
import { projectGoal, smoothedBodyFatPct, smoothedCurrentKg, weightForBodyFat } from '@/lib/trend';
import { fmtKg, fmtDelta } from '@/lib/format';
import { formatShortDate } from '@/lib/dates';

type GoalKind = 'kg' | 'bf';

/**
 * Objectif + projection d'atteinte (ETA) basée sur la tendance hebdo. On vise un poids, ou
 * un %MG (si suivi) : il est alors converti en poids à masse maigre constante, sur le poids
 * et le %MG lissés, et recalculé à chaque pesée (cf. lib/trend.effectiveGoalWeightKg).
 * Stocké dans le profil ; la saisie est débouncée.
 */
export function GoalCard() {
  const profile = useProfileStore((s) => s.profile);
  const save = useProfileStore((s) => s.saveProfile);
  const weights = useWeightStore((s) => s.weights);

  const tracksBf = profile?.useBodyFat !== false;
  const [kind, setKind] = useState<GoalKind>(tracksBf && profile?.goalBodyFatPct != null ? 'bf' : 'kg');
  const [goal, setGoal] = useState<number | ''>(profile?.goalWeightKg ?? '');
  const [bfGoal, setBfGoal] = useState<number | ''>(profile?.goalBodyFatPct ?? '');
  const first = useRef(true);

  // Sauvegarde débouncée (on ignore le 1er render pour ne pas réécrire à l'identique).
  // Viser un %MG garde le poids cible saisi, pour pouvoir y revenir.
  useEffect(() => {
    if (!profile) return;
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => {
      const bf = kind === 'bf' && typeof bfGoal === 'number' && bfGoal >= 3 && bfGoal <= 50 ? bfGoal : undefined;
      save({ ...profile, goalWeightKg: typeof goal === 'number' ? goal : undefined, goalBodyFatPct: bf });
    }, 400);
    return () => clearTimeout(t);
  }, [goal, bfGoal, kind]);

  if (!profile) return null;

  const kg = smoothedCurrentKg(weights);
  const bf = smoothedBodyFatPct(weights);
  const fromBf = kind === 'bf' && typeof bfGoal === 'number' && kg != null && bf != null
    ? weightForBodyFat(kg, bf, bfGoal)
    : null;
  const target = kind === 'bf' ? fromBf : typeof goal === 'number' ? goal : null;
  const proj = target != null ? projectGoal(weights, target) : null;

  return (
    <Card className="space-y-3">
      <div className="flex items-center gap-2">
        <Flag size={16} className="text-brand" />
        <h3 className="font-semibold">Objectif</h3>
      </div>

      {tracksBf && (
        <SegmentedControl<GoalKind>
          options={[{ value: 'kg', label: 'Poids' }, { value: 'bf', label: 'Masse grasse' }]}
          value={kind}
          onChange={setKind}
        />
      )}

      {kind === 'kg' ? (
        <NumberInput label="Poids cible" value={goal} onChange={setGoal} suffix="kg" step={0.1} />
      ) : (
        <>
          <NumberInput label="Masse grasse cible" value={bfGoal} onChange={setBfGoal} suffix="%" step={0.5} />
          <p className="text-xs text-text-muted">
            {kg == null || bf == null
              ? 'Ajoute ton % de masse grasse à une pesée pour calculer le poids visé.'
              : fromBf != null
                ? <>Soit <span className="font-semibold text-text">≈ {fmtKg(fromBf)}</span> en gardant ta masse maigre (aujourd'hui {bf.toFixed(1).replace('.', ',')} %). Recalculé à chaque pesée.</>
                : <>Aujourd'hui : {bf.toFixed(1).replace('.', ',')} %.</>}
          </p>
        </>
      )}

      {proj && (
        proj.reached ? (
          <p className="text-sm text-success font-medium">🎯 Objectif atteint, bravo !</p>
        ) : (
          <div className="space-y-2">
            <ProgressBar value={proj.progress} max={1} color="#5b8cff" height={8} showOverflow={false} />
            <div className="grid grid-cols-3 gap-2 text-center">
              <Mini label="Restant" value={fmtKg(proj.remainingKg)} />
              <Mini label="Rythme" value={proj.weeklyKgPerWeek != null ? `${fmtDelta(proj.weeklyKgPerWeek)}/sem` : '–'} />
              <Mini label="Échéance" value={proj.etaDate ? formatShortDate(proj.etaDate) : '–'} />
            </div>
            <p className="text-xs text-text-muted text-center">
              {proj.onTrack && proj.weeksRemaining != null
                ? <>À ce rythme : objectif atteint dans ~{Math.round(proj.weeksRemaining)} semaine{Math.round(proj.weeksRemaining) > 1 ? 's' : ''}.</>
                : <>Ta tendance actuelle ne va pas vers ta cible : ajuste tes calories ou attends plus de pesées.</>}
            </p>
          </div>
        )
      )}
    </Card>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] uppercase text-text-muted">{label}</div>
      <div className="text-sm font-semibold mt-0.5">{value}</div>
    </div>
  );
}
