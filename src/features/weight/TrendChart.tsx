import { useMemo } from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import type { TrendPoint } from '@/lib/trend';
import { formatShortDate } from '@/lib/dates';

/** Couleurs des séries — exportées pour que les légendes restent synchro. */
export const TREND_CHART_COLORS = {
  raw: 'rgb(229 100 92)',  // corail — mesure brute (bruit hydrique)
  avg: 'rgb(var(--c-brand-ink))'    // #0060DF (plus clair en sombre) — tendance lissée : le signal, donc la couleur de marque
};

interface Props {
  /** Points datés déjà lissés (via buildTrend / buildValueTrend). */
  data: TrendPoint[];
  /** Unité affichée dans le tooltip ('kg', '%', …). */
  unit: string;
  /** Décimales du tooltip. */
  decimals?: number;
  /** Marge (dans l'unité) ajoutée autour du min/max pour l'axe Y. */
  domainPad?: number;
  rawColor?: string;
  avgColor?: string;
  /** Libellés du tooltip pour chaque série. */
  rawLabel?: string;
  avgLabel?: string;
  /**
   * Graphiques partageant le même `syncId` : glisser le doigt sur l'un déplace le curseur
   * (et l'infobulle) au même jour sur les autres. Synchro par index → les séries doivent
   * couvrir les mêmes dates (cas de buildTrend / buildValueTrend sur une même plage).
   */
  syncId?: string;
}

const MUTED = 'rgb(var(--c-text-muted))';
/** Pas « ronds » possibles pour l'axe Y, du plus fin au plus large. */
const NICE_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10];
/** Nombre de graduations visées sur l'axe Y (4 à 5 lignes : lisible sans encombrer). */
const TARGET_Y_TICKS = 4;
/** Nombre de dates sous l'axe X : début, fin, et deux repères entre les deux. */
const X_TICKS = 4;

/**
 * Axe Y aux valeurs RONDES : le domaine laissé à recharts (« min − marge ») tombait sur
 * des graduations comme 84,2349, illisibles et coupées. On choisit le plus petit pas rond
 * qui donne au plus ~TARGET_Y_TICKS intervalles, et on cale le domaine sur ses multiples.
 */
export function niceYAxis(values: number[], pad: number): { domain: [number, number]; ticks: number[]; decimals: number } | null {
  if (values.length === 0) return null;
  const lo = Math.min(...values) - pad;
  const hi = Math.max(...values) + pad;
  const step = NICE_STEPS.find((s) => (hi - lo) / s <= TARGET_Y_TICKS) ?? NICE_STEPS[NICE_STEPS.length - 1];
  const start = Math.floor(lo / step) * step;
  const end = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  const decimals = step >= 1 ? 0 : 1;
  return { domain: [ticks[0], ticks[ticks.length - 1]], ticks, decimals };
}

/** Dates affichées sous l'axe X : la première, la dernière, et des repères régulièrement espacés. */
function xTicks(data: TrendPoint[]): string[] {
  if (data.length <= X_TICKS) return data.map((p) => p.date);
  const out: string[] = [];
  for (let i = 0; i < X_TICKS; i++) out.push(data[Math.round((i * (data.length - 1)) / (X_TICKS - 1))].date);
  return [...new Set(out)];
}

/**
 * Courbe d'évolution générique (poids, masse grasse…) : mesure brute + tendance lissée.
 * Les trous (jours sans mesure) ne sont pas reliés pour la série brute.
 */
export function TrendChart({
  data,
  unit,
  decimals = 2,
  domainPad = 0.5,
  rawColor = TREND_CHART_COLORS.raw,
  avgColor = TREND_CHART_COLORS.avg,
  rawLabel = 'Mesure',
  avgLabel = 'Tendance',
  syncId
}: Props) {
  const surface = 'rgb(var(--c-surface))';
  const border = 'rgb(var(--c-border))';

  const y = useMemo(() => {
    const values = data.flatMap((p) => [p.raw, p.avg]).filter((v): v is number => v != null);
    return niceYAxis(values, domainPad);
  }, [data, domainPad]);
  const dates = useMemo(() => xTicks(data), [data]);
  const first = dates[0];
  const last = dates[dates.length - 1];

  return (
    <div className="w-full h-56">
      <ResponsiveContainer>
        <LineChart data={data} syncId={syncId} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="rgb(var(--c-track) / var(--track-alpha))" vertical={false} />
          <XAxis
            dataKey="date"
            ticks={dates}
            interval={0}
            tickLine={false}
            axisLine={false}
            height={24}
            // La première date s'aligne à gauche, la dernière à droite : centrées, elles
            // débordaient du graphique et étaient coupées.
            tick={({ x, y: ty, payload }: { x: number; y: number; payload: { value: string } }) => (
              <text
                x={x}
                y={ty + 12}
                fill={MUTED}
                fontSize={11}
                textAnchor={payload.value === first ? 'start' : payload.value === last ? 'end' : 'middle'}
              >
                {formatShortDate(payload.value)}
              </text>
            )}
          />
          <YAxis
            domain={y?.domain ?? ['auto', 'auto']}
            ticks={y?.ticks}
            tickFormatter={(v: number) => v.toFixed(y?.decimals ?? 1)}
            tick={{ fill: MUTED, fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={y && y.decimals > 0 ? 40 : 32}
          />
          <Tooltip
            contentStyle={{ background: surface, border: `1px solid ${border}`, borderRadius: 12, fontSize: 12, boxShadow: '0 4px 16px -4px rgba(21,25,44,0.10)' }}
            labelStyle={{ color: MUTED }}
            labelFormatter={(d: string) => formatShortDate(d)}
            formatter={((v: unknown, name: unknown) => {
              if (v == null) return '–';
              const num = typeof v === 'number' ? v : Number(v);
              return [`${num.toFixed(decimals)} ${unit}`, name === 'raw' ? rawLabel : avgLabel];
            }) as never}
          />
          <Line type="monotone" dataKey="raw" stroke={rawColor} strokeWidth={2} dot={{ r: 2, fill: rawColor }} connectNulls={false} />
          <Line type="monotone" dataKey="avg" stroke={avgColor} strokeWidth={2.5} dot={false} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
