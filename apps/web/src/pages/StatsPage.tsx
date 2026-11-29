import { type ReactNode, useEffect, useState } from 'react';
import { fetchStats, type HouseholdStats } from '../api/stats';
import { useT } from '../i18n';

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
    <ul className="stat-bars">
      {rows.map((row) => (
        <li key={row.key}>
          <span className="stat-label">{row.label}</span>
          <span className="stat-bar" aria-hidden="true">
            <span className="stat-bar-fill" style={{ width: `${(row.value / max) * 100}%` }} />
          </span>
          <span className="stat-value">{row.value}</span>
          {row.hint !== undefined && <span className="stat-hint">{row.hint}</span>}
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
    return <p className="error">{t.common.error}</p>;
  }
  if (stats === undefined) {
    return <p className="placeholder">{t.common.loading}</p>;
  }

  const topItems = period === '30d' ? stats.shopping.topItems30d : stats.shopping.topItems;

  return (
    <section>
      <h1>{t.stats.title}</h1>

      <h2>{t.stats.shoppingSection}</h2>
      {stats.shopping.totalPurchases === 0 ? (
        <p className="placeholder">{t.stats.emptyShopping}</p>
      ) : (
        <>
          {stats.shopping.since !== null && (
            <p className="stat-since">
              {t.stats.since} {DATE_FORMAT.format(new Date(stats.shopping.since))} ·{' '}
              {stats.shopping.totalPurchases}
              {t.stats.purchasesSuffix}
            </p>
          )}
          <div className="stat-card">
            <div className="stat-card-head">
              <h3>{t.stats.topItems}</h3>
              <select
                aria-label={t.stats.period}
                value={period}
                onChange={(event) => setPeriod(event.target.value as '30d' | 'all')}
              >
                <option value="30d">{t.stats.period30}</option>
                <option value="all">{t.stats.periodAll}</option>
              </select>
            </div>
            {topItems.length === 0 ? (
              <p className="placeholder">{t.stats.emptyPeriod}</p>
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
          <div className="stat-card">
            <h3>{t.stats.byCategory}</h3>
            <BarList
              rows={stats.shopping.byCategory.map((row) => ({
                key: row.name ?? '∅',
                label: row.name ?? t.stats.uncategorized,
                value: row.count,
              }))}
            />
          </div>
          <div className="stat-card">
            <h3>{t.stats.byWeekday}</h3>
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

      <h2>{t.stats.cookingSection}</h2>
      {stats.cooking.topRecipes.length === 0 ? (
        <p className="placeholder">{t.stats.emptyCooking}</p>
      ) : (
        <>
          <div className="stat-card">
            <h3>{t.stats.topRecipes}</h3>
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
            <div className="stat-card">
              <h3>{t.stats.byCook}</h3>
              <BarList
                rows={stats.cooking.byCook.map((cook) => ({
                  key: cook.userId,
                  label: cook.displayName,
                  value: cook.count,
                }))}
              />
            </div>
          )}
          <p className="stat-since">
            {stats.cooking.distinctRecipes30d} {t.stats.variety}
          </p>
        </>
      )}
    </section>
  );
}
