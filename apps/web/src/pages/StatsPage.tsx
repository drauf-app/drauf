import { type ReactNode, useEffect, useState } from 'react';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';
import { fetchStats, type HouseholdStats } from '../api/stats';
import { useT } from '../i18n';

/** One chart: a card with a small heading. */
const CARD = 'mb-3 rounded-lg border border-border bg-card px-4 py-3';
const CARD_TITLE = 'mt-0 mb-2 text-[0.95rem] font-semibold';
const SECTION_TITLE = 'mt-8 mb-2 text-lg font-semibold';
const HINT = 'mt-0 mb-3 text-sm text-muted-foreground';

const DATE_FORMAT = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' });

interface BarRow {
  key: string;
  label: ReactNode;
  value: number;
  hint?: string;
}

/** Ranked horizontal bars — plain divs, no chart library (strict CSP). */
function BarList({ rows }: { rows: BarRow[] }) {
  const max = Math.max(...rows.map((row) => row.value), 1);
  return (
    <ul data-stat-bars="" className="m-0 flex list-none flex-col gap-1.5 p-0">
      {rows.map((row) => (
        <li
          key={row.key}
          className="grid grid-cols-[minmax(7rem,1fr)_2fr_auto] items-center gap-x-2.5 text-sm"
        >
          <span className="truncate [&_a]:text-primary">{row.label}</span>
          <span className="h-2.5 overflow-hidden rounded-full bg-primary/12" aria-hidden="true">
            <span
              data-stat-bar-fill=""
              className="block h-full rounded-[inherit] bg-primary"
              style={{ width: `${(row.value / max) * 100}%` }}
            />
          </span>
          <span className="min-w-[2ch] text-right tabular-nums">{row.value}</span>
          {row.hint !== undefined && (
            <span className="col-span-full text-xs text-muted-foreground">{row.hint}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Shopping and cooking insights (#89); aggregates come from the server. */
export function StatsPage() {
  const t = useT();
  const [stats, setStats] = useState<HouseholdStats>();
  const [failed, setFailed] = useState(false);
  const [period, setPeriod] = useState<'30d' | 'all'>('30d');

  useEffect(() => {
    let cancelled = false;
    fetchStats()
      .then((result) => {
        if (!cancelled) setStats(result);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (failed) {
    return <p className="text-sm text-destructive">{t.common.error}</p>;
  }
  if (stats === undefined) {
    return <p className="text-muted-foreground">{t.common.loading}</p>;
  }

  const topItems = period === '30d' ? stats.shopping.topItems30d : stats.shopping.topItems;

  return (
    <section>
      <h1 className="mt-1 mb-3 text-3xl font-bold">{t.stats.title}</h1>

      <h2 className={SECTION_TITLE}>{t.stats.shoppingSection}</h2>
      {stats.shopping.totalPurchases === 0 ? (
        <p className={HINT}>{t.stats.emptyShopping}</p>
      ) : (
        <>
          {stats.shopping.since !== null && (
            <p className={HINT}>
              {t.stats.since} {DATE_FORMAT.format(new Date(stats.shopping.since))} ·{' '}
              {stats.shopping.totalPurchases}
              {t.stats.purchasesSuffix}
            </p>
          )}
          <div className={CARD}>
            <div className="mb-2 flex items-center justify-between gap-2.5">
              <h3 className={cn(CARD_TITLE, 'mb-0')}>{t.stats.topItems}</h3>
              <NativeSelect
                size="sm"
                aria-label={t.stats.period}
                value={period}
                onChange={(event) => setPeriod(event.target.value as '30d' | 'all')}
              >
                <NativeSelectOption value="30d">{t.stats.period30}</NativeSelectOption>
                <NativeSelectOption value="all">{t.stats.periodAll}</NativeSelectOption>
              </NativeSelect>
            </div>
            {topItems.length === 0 ? (
              <p className="m-0 text-sm text-muted-foreground">{t.stats.emptyPeriod}</p>
            ) : (
              <BarList
                rows={topItems.map((item) => ({
                  key: item.nameNormalized,
                  label: item.name,
                  value: item.timesBought,
                }))}
              />
            )}
          </div>
          <div className={CARD}>
            <h3 className={CARD_TITLE}>{t.stats.byCategory}</h3>
            <BarList
              rows={stats.shopping.byCategory.map((row) => ({
                key: row.name ?? '∅',
                label: row.name ?? t.stats.uncategorized,
                value: row.count,
              }))}
            />
          </div>
          <div className={CARD}>
            <h3 className={CARD_TITLE}>{t.stats.byWeekday}</h3>
            <BarList
              rows={stats.shopping.byWeekday.map((count, index) => ({
                key: t.stats.weekdays[index] ?? String(index),
                label: t.stats.weekdays[index] ?? '',
                value: count,
              }))}
            />
          </div>
        </>
      )}

      <h2 className={SECTION_TITLE}>{t.stats.cookingSection}</h2>
      {stats.cooking.topRecipes.length === 0 ? (
        <p className={HINT}>{t.stats.emptyCooking}</p>
      ) : (
        <>
          <div className={CARD}>
            <h3 className={CARD_TITLE}>{t.stats.topRecipes}</h3>
            <BarList
              rows={stats.cooking.topRecipes.map((recipe) => ({
                key: recipe.link ?? recipe.label,
                label:
                  recipe.link === null ? (
                    recipe.label
                  ) : (
                    <a href={recipe.link} target="_blank" rel="noreferrer">
                      {recipe.label}
                    </a>
                  ),
                value: recipe.count,
                hint: `${t.stats.lastCooked} ${DATE_FORMAT.format(new Date(recipe.lastCookedAt))}`,
              }))}
            />
          </div>
          {stats.cooking.byCook.length > 0 && (
            <div className={CARD}>
              <h3 className={CARD_TITLE}>{t.stats.byCook}</h3>
              <BarList
                rows={stats.cooking.byCook.map((cook) => ({
                  key: cook.userId,
                  label: cook.displayName,
                  value: cook.count,
                }))}
              />
            </div>
          )}
          <p className={HINT}>
            {stats.cooking.distinctRecipes30d} {t.stats.variety}
          </p>
        </>
      )}
    </section>
  );
}
