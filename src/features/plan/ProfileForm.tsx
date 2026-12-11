import { useEffect, useState } from 'react';
import { User } from 'lucide-react';
import { CollapsibleCard, NumberInput, HelpHint, SegmentedControl, ToggleRow } from '@/components/ui';
import { useProfileStore } from '@/store/profileStore';
import { useWeightStore } from '@/store/weightStore';
import { fmtKcal, fmtKg, fmtPct } from '@/lib/format';
import { activityFactor, tdee } from '@/lib/nutrition';
import { DAY_TYPE_LABEL, STEPS_BAND_LABEL, nearestActivityLevel } from '@/lib/activity';
import { ACTIVITY_LABEL, type ActivityDetail, type DayType, type StepsBand } from '@/types';

const DAY_TYPES = Object.keys(DAY_TYPE_LABEL) as DayType[];
const STEPS_BANDS = Object.keys(STEPS_BAND_LABEL) as StepsBand[];
const SESSIONS = ['0', '1', '2', '3', '4', '5', '6', '7'];
const SESSION_MIN = [{ value: '45', label: '45 min' }, { value: '60', label: '1 h' }, { value: '90', label: '1 h 30' }];
const CARDIO_MIN = [
  { value: '0', label: 'Aucun' }, { value: '45', label: '< 1 h' },
  { value: '90', label: '1 à 2 h' }, { value: '180', label: '3 h +' }
];

export function ProfileForm() {
  const profile = useProfileStore((s) => s.profile);
  const settings = useProfileStore((s) => s.settings);
  const save = useProfileStore((s) => s.saveProfile);
  const recalc = useProfileStore((s) => s.recalcTargetsFromWeight);
  const weights = useWeightStore((s) => s.weights);

  // Poids ET masse grasse affichés = dernière pesée (onglet Poids), sinon la valeur
  // du profil. Ce sont des données DÉRIVÉES : on ne les édite pas ici, elles suivent
  // toujours la pesée (le %MG se saisit dans l'onglet Poids, au moment de la pesée).
  const currentWeightKg = weights.length
    ? weights.reduce((a, b) => (b.date > a.date ? b : a)).kg
    : profile?.weightKg;
  const withBf = weights.filter((w) => w.bodyFatPct != null);
  const currentBodyFatPct = withBf.length
    ? withBf.reduce((a, b) => (b.date > a.date ? b : a)).bodyFatPct
    : profile?.bodyFatPct;

  const [age, setAge] = useState<number | ''>(profile?.ageYears ?? '');
  const [height, setHeight] = useState<number | ''>(profile?.heightCm ?? '');
  // Activité détaillée : rien n'est choisi tant que l'utilisateur n'a pas répondu (un
  // profil d'avant garde son ancien niveau jusque-là). Durée et cardio ont un défaut.
  const d0 = profile?.activityDetail;
  const [dayType, setDayType] = useState<DayType | null>(d0?.dayType ?? null);
  const [steps, setSteps] = useState<StepsBand | null>(d0?.steps ?? null);
  const [sessions, setSessions] = useState<number | null>(d0?.sessionsPerWeek ?? null);
  const [sessionMin, setSessionMin] = useState<number>(d0?.sessionMin ?? 60);
  const [cardioMin, setCardioMin] = useState<number>(d0?.cardioMinPerWeek ?? 0);
  // Avec des jours fixes dans « Mon programme », c'est lui qui donne le nombre de séances
  // (le store aligne aussi le profil quand le programme change).
  const programDays = settings?.trainingProgram?.length ?? 0;
  const sessionsCount = programDays > 0 ? programDays : sessions;
  const detail: ActivityDetail | null = dayType && steps && sessionsCount != null
    ? { dayType, steps, sessionsPerWeek: sessionsCount, sessionMin, cardioMinPerWeek: cardioMin }
    : null;

  const useBf = profile?.useBodyFat !== false;

  // Active / désactive le suivi de la masse grasse. En OFF : on efface le %MG du
  // profil (les formules basculent sur Mifflin-St Jeor / protéines sur poids total) et
  // on masque la saisie. En ON : on remet la dernière %MG connue des pesées si dispo.
  const toggleUseBodyFat = async () => {
    if (!profile) return;
    const next = !useBf;
    const restored = next ? currentBodyFatPct : undefined;
    await save({
      ...profile,
      useBodyFat: next,
      ...(next ? (restored != null ? { bodyFatPct: restored } : {}) : { bodyFatPct: undefined })
    });
    if (settings?.adaptiveTargets) await recalc();
  };

  useEffect(() => {
    if (!profile) return;
    const t = setTimeout(async () => {
      const next = {
        ...profile,
        ageYears: typeof age === 'number' ? age : profile.ageYears,
        heightCm: typeof height === 'number' ? height : profile.heightCm,
        // weightKg et bodyFatPct ne sont PAS édités ici : pilotés par la dernière pesée.
        weightKg: profile.weightKg
      };
      // Activité : enregistrée seulement une fois les questions répondues. `activity`
      // suit le niveau le plus proche (repère lisible, sauvegardes).
      await save(detail
        ? { ...next, activityDetail: detail, activity: nearestActivityLevel(activityFactor({ ...next, activityDetail: detail })) }
        : next);
      // Mode adaptatif : âge/taille/activité changent le TDEE → on recalcule
      // les cibles et on re-scale le plan pour qu'il reste cohérent. En mode
      // cible fixe, on ne touche à rien (l'utilisateur a figé ses calories).
      if (settings?.adaptiveTargets) await recalc();
    }, 350);
    return () => clearTimeout(t);
  }, [age, height, dayType, steps, sessions, sessionMin, cardioMin]);

  if (!profile) return null;

  // Estimation affichée en direct, avec l'âge et la taille en cours de saisie.
  const live = {
    ...profile,
    ageYears: typeof age === 'number' ? age : profile.ageYears,
    heightCm: typeof height === 'number' ? height : profile.heightCm,
    ...(detail ? { activityDetail: detail } : {})
  };
  const liveFactor = activityFactor(live);
  const levelLabel = ACTIVITY_LABEL[detail ? nearestActivityLevel(liveFactor) : profile.activity].split(' (')[0];

  return (
    <CollapsibleCard
      title="Mon profil"
      icon={<User size={18} />}
      summary={[
        typeof age === 'number' ? `${age} ans` : null,
        typeof height === 'number' ? `${height} cm` : null,
        currentWeightKg != null ? fmtKg(currentWeightKg) : null,
        useBf && currentBodyFatPct != null ? `${fmtPct(currentBodyFatPct)} MG` : null,
        levelLabel
      ].filter(Boolean).join(' · ')}
    >
      <HelpHint>
        Sert à calculer ta dépense calorique (TDEE) et tes cibles macros.
      </HelpHint>

      <div className="grid grid-cols-2 gap-3">
        <NumberInput label="Âge"    value={age}    onChange={setAge}    suffix="ans" />
        <NumberInput label="Taille" value={height} onChange={setHeight} suffix="cm" />
        <div>
          <span className="block text-sm text-text-muted mb-1.5">Poids actuel</span>
          <div className="w-full h-12 px-3 rounded-xl bg-surface border border-border flex items-center text-text">
            {currentWeightKg != null ? fmtKg(currentWeightKg) : '–'}
          </div>
          <span className="block text-xs text-text-muted mt-1">Dernière pesée</span>
        </div>
        {useBf && (
          <div>
            <span className="block text-sm text-text-muted mb-1.5">Masse grasse</span>
            <div className="w-full h-12 px-3 rounded-xl bg-surface border border-border flex items-center text-text">
              {currentBodyFatPct != null ? fmtPct(currentBodyFatPct) : '–'}
            </div>
            <span className="block text-xs text-text-muted mt-1">Dernière pesée</span>
          </div>
        )}
      </div>
      <HelpHint>
        {useBf
          ? 'Poids et masse grasse viennent de ta dernière pesée : pour les modifier, va dans l\'onglet Poids et enregistre une pesée (le % MG y est optionnel). Pèse-toi le matin à jeun.'
          : 'Le poids vient de ta dernière pesée (onglet Poids). Suivi de la masse grasse désactivé : les calculs se basent sur ton poids, ta taille et ton âge. Pèse-toi le matin à jeun.'}
      </HelpHint>

      {/* Toggle : suivre ou non la masse grasse (élèves sans balance à impédance) */}
      <ToggleRow
        label="Suivre la masse grasse (%MG)"
        checked={useBf}
        onToggle={toggleUseBodyFat}
        description={useBf
          ? 'Activé : BMR plus précis (Katch-McArdle), protéines calées sur la masse maigre, rythme adapté à ta sécheresse.'
          : 'Désactivé : pas besoin de balance à impédance. Formules standard (Mifflin-St Jeor), protéines sur le poids total.'}
      />

      <div className="space-y-3">
        <span className="block text-sm font-semibold text-text">Activité</span>
        <div>
          <span className="block text-sm text-text-muted mb-1.5">Ta journée, hors sport</span>
          <SegmentedControl
            options={DAY_TYPES.map((v) => ({ value: v, label: DAY_TYPE_LABEL[v] }))}
            value={dayType}
            onChange={setDayType}
          />
          <HelpHint>Assise : bureau. Debout : vente, enseignement. Physique : BTP, manutention.</HelpHint>
        </div>
        <div>
          <span className="block text-sm text-text-muted mb-1.5">Pas par jour, en moyenne</span>
          <SegmentedControl
            options={STEPS_BANDS.map((v) => ({ value: v, label: STEPS_BAND_LABEL[v] }))}
            value={steps}
            onChange={setSteps}
          />
        </div>
        <div>
          <span className="block text-sm text-text-muted mb-1.5">Séances de muscu par semaine</span>
          {programDays > 0 ? (
            <p className="text-sm text-text">
              <span className="font-semibold">{programDays}</span>, d'après Mon programme
            </p>
          ) : (
            <SegmentedControl
              options={SESSIONS.map((v) => ({ value: v, label: v }))}
              value={sessions != null ? String(sessions) : null}
              onChange={(v) => setSessions(Number(v))}
            />
          )}
        </div>
        {sessionsCount != null && sessionsCount > 0 && (
          <div>
            <span className="block text-sm text-text-muted mb-1.5">Durée d'une séance</span>
            <SegmentedControl options={SESSION_MIN} value={String(sessionMin)} onChange={(v) => setSessionMin(Number(v))} />
          </div>
        )}
        <div>
          <span className="block text-sm text-text-muted mb-1.5">Cardio par semaine</span>
          <SegmentedControl options={CARDIO_MIN} value={String(cardioMin)} onChange={(v) => setCardioMin(Number(v))} />
        </div>
        <HelpHint>
          {detail
            ? `Maintenance estimée : ${fmtKcal(Math.round(tdee(live)))}. Le coach l'affine ensuite avec tes pesées.`
            : `Actuel : ${levelLabel}. Réponds aux questions pour affiner ta maintenance.`}
        </HelpHint>
      </div>
    </CollapsibleCard>
  );
}
