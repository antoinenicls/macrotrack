import { Moon } from 'lucide-react';
import { Card, SegmentedControl } from '@/components/ui';
import { setThemePref, useThemePref, type ThemePref } from '@/lib/theme';

const OPTIONS: { value: ThemePref; label: string }[] = [
  { value: 'system', label: 'Auto' },
  { value: 'light', label: 'Clair' },
  { value: 'dark', label: 'Sombre' },
];

/** Thème de l'app : suit le téléphone, ou force le clair / le sombre. */
export function AppearanceCard() {
  const theme = useThemePref();
  return (
    <Card className="!p-4 space-y-3">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand/10 text-brand">
          <Moon size={20} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">Apparence</span>
          <span className="block text-[13px] text-text-muted leading-snug">
            {theme === 'system' ? 'Suit le mode de ton téléphone' : theme === 'dark' ? 'Toujours sombre' : 'Toujours clair'}
          </span>
        </span>
      </div>
      <SegmentedControl options={OPTIONS} value={theme} onChange={setThemePref} />
    </Card>
  );
}
