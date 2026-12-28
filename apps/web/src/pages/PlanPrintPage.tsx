import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ChevronLeftIcon, ChevronRightIcon, PrintIcon } from '@/components/icons';
import { Button, buttonVariants } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';
import { fetchHousehold, fetchPlanEntries, fetchSlots } from '../api/plan';
import type { HouseholdMember, MealSlot, PlanEntry } from '../api/types';
import { useT } from '../i18n';
import { sourceLabel } from '../lib/source';
import { daysFrom, formatDay, formatWeek } from '../lib/week';

type PrintTemplate = 'week' | 'calendar';

interface PrintSettings {
  template: PrintTemplate;
  /** getDay() value the household week starts with (e.g. 5 = Friday). */
  startDay: number;
  /** 8 covers a "Friday to Friday" week including both Fridays. */
  days: number;
}

const SETTINGS_KEY = 'drauf.print-settings';
const DAY_CHOICES = [7, 8, 14];

function loadSettings(): PrintSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw) as Partial<PrintSettings>;
      return {
        template: parsed.template === 'calendar' ? 'calendar' : 'week',
        startDay:
          typeof parsed.startDay === 'number' && parsed.startDay >= 0 && parsed.startDay <= 6
            ? parsed.startDay
            : 1,
        days: DAY_CHOICES.includes(parsed.days as number) ? (parsed.days as number) : 7,
      };
    }
  } catch {
    // Fall through to the defaults.
  }
  return { template: 'week', startDay: 1, days: 7 };
}

/** Page root: black on white on paper regardless of the screen theme. */
const PRINT_PAGE =
  'mx-auto max-w-[52rem] p-4 text-foreground print:max-w-none print:bg-white print:p-0 print:text-black';
/** Screen-only toolbar, hidden when printing. */
const PRINT_CONTROLS =
  'mb-4 flex flex-wrap items-end gap-x-4 gap-y-2.5 rounded-lg border border-border bg-card px-4 py-3 print:hidden';
const CONTROL_LABEL = 'flex min-w-0 flex-col gap-1 text-xs text-muted-foreground';
const MUTED = 'text-muted-foreground print:text-[#444]';
const CELL = 'border border-border p-1.5 text-left align-top text-[0.8rem] print:border-[#666]';

const WEEKDAY_FORMAT = new Intl.DateTimeFormat('de-DE', { weekday: 'long' });

function weekdayName(day: number): string {
  // 2026-11-01 was a Sunday (getDay() 0); offsetting from it names any weekday.
  return WEEKDAY_FORMAT.format(new Date(2026, 10, 1 + day));
}

/** "Tomatensuppe (Cookidoo)" — the source prints even though paper can't click. */
function entryLabel(entry: PlanEntry | undefined): string {
  if (entry === undefined) {
    return '';
  }
  if (entry.link === null) {
    return entry.text ?? '';
  }
  const source = sourceLabel(entry.link);
  return entry.text === null ? source : `${entry.text} (${source})`;
}

function chunkWeeks(days: string[]): string[][] {
  const chunks: string[][] = [];
  for (let index = 0; index < days.length; index += 7) {
    chunks.push(days.slice(index, index + 7));
  }
  return chunks;
}

export function PlanPrintPage() {
  const t = useT();
  const [settings, setSettings] = useState<PrintSettings>(loadSettings);
  const [offset, setOffset] = useState(0);
  const [slots, setSlots] = useState<MealSlot[]>();
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [entries, setEntries] = useState<PlanEntry[]>();
  const [loadFailed, setLoadFailed] = useState(false);

  const days = daysFrom(settings.startDay, offset, settings.days);
  const from = days[0] ?? '';
  const to = days[days.length - 1] ?? '';

  function updateSettings(patch: Partial<PrintSettings>): void {
    setSettings((previous) => {
      const next = { ...previous, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // Settings then last only for this visit.
      }
      return next;
    });
  }

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchSlots(), fetchHousehold()])
      .then(([slotsResult, household]) => {
        if (!cancelled) {
          setSlots([...slotsResult].sort((a, b) => a.sortOrder - b.sortOrder));
          setMembers(household.members);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchPlanEntries(from, to)
      .then((result) => {
        if (!cancelled) setEntries(result);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [from, to]);

  if (loadFailed) {
    return <p className="p-4 text-sm text-destructive">{t.common.error}</p>;
  }
  if (slots === undefined || entries === undefined) {
    return <p className="p-4 text-muted-foreground">{t.common.loading}</p>;
  }

  const byDay = new Map<string, PlanEntry[]>();
  for (const entry of entries) {
    const group = byDay.get(entry.date);
    if (group === undefined) {
      byDay.set(entry.date, [entry]);
    } else {
      group.push(entry);
    }
  }
  const cookNames = new Map(members.map((member) => [member.userId, member.displayName]));
  const slotOrder = new Map(slots.map((slot) => [slot.id, slot.sortOrder]));
  const slotNames = new Map(slots.map((slot) => [slot.id, slot.name]));

  function dayEntries(day: string): PlanEntry[] {
    return [...(byDay.get(day) ?? [])].sort((a, b) => {
      const byLabel =
        (a.slotId === null ? Number.MAX_SAFE_INTEGER : (slotOrder.get(a.slotId) ?? 0)) -
        (b.slotId === null ? Number.MAX_SAFE_INTEGER : (slotOrder.get(b.slotId) ?? 0));
      return byLabel !== 0 ? byLabel : a.createdAt.localeCompare(b.createdAt);
    });
  }

  /**
   * Calendar cells are narrow: there label, entry and cook stack instead of the
   * fixed-width flex row, and the dotted write-in line is dropped (cells
   * already have borders).
   */
  function row(entry: PlanEntry, inCalendar = false) {
    const cook = entry.cookId === null ? undefined : cookNames.get(entry.cookId);
    const label = entry.slotId === null ? '' : (slotNames.get(entry.slotId) ?? '');
    return (
      <div
        key={entry.id}
        data-print-slot
        className={inCalendar ? 'block pb-1.5' : 'flex items-baseline gap-3 py-1'}
      >
        {/* Rendered even when empty so every entry line starts at the same x. */}
        <span
          data-print-slot-name
          className={cn(MUTED, inCalendar ? 'block text-[0.7rem]' : 'w-32 shrink-0 text-[0.85rem]')}
        >
          {label}
        </span>
        <span
          className={
            inCalendar
              ? 'block'
              : 'min-h-[1.2em] min-w-0 flex-1 border-0 border-b border-dotted border-border print:border-[#999]'
          }
        >
          {entryLabel(entry)}
        </span>
        {cook !== undefined && (
          <span
            className={cn(MUTED, 'text-[0.85rem]', inCalendar ? 'block' : 'whitespace-nowrap')}
          >{`${t.plan.print.cookPrefix} ${cook}`}</span>
        )}
      </div>
    );
  }

  return (
    <div className={PRINT_PAGE}>
      <style>{`@page { size: A4 ${settings.template === 'calendar' ? 'landscape' : 'portrait'}; margin: 12mm; }`}</style>

      <div className={PRINT_CONTROLS}>
        <Link
          to="/plan"
          className={cn(buttonVariants({ variant: 'outline' }), 'text-foreground no-underline')}
        >
          <ChevronLeftIcon />
          {t.plan.print.back}
        </Link>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the NativeSelect inside is the control. */}
        <label className={CONTROL_LABEL}>
          {t.plan.print.template}
          <NativeSelect
            value={settings.template}
            onChange={(event) => updateSettings({ template: event.target.value as PrintTemplate })}
          >
            <NativeSelectOption value="week">{t.plan.print.templateWeek}</NativeSelectOption>
            <NativeSelectOption value="calendar">
              {t.plan.print.templateCalendar}
            </NativeSelectOption>
          </NativeSelect>
        </label>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the NativeSelect inside is the control. */}
        <label className={CONTROL_LABEL}>
          {t.plan.print.startOfWeek}
          <NativeSelect
            value={settings.startDay}
            onChange={(event) => updateSettings({ startDay: Number(event.target.value) })}
          >
            {[1, 2, 3, 4, 5, 6, 0].map((day) => (
              <NativeSelectOption key={day} value={day}>
                {weekdayName(day)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the NativeSelect inside is the control. */}
        <label className={CONTROL_LABEL}>
          {t.plan.print.daysCount}
          <NativeSelect
            value={settings.days}
            onChange={(event) => updateSettings({ days: Number(event.target.value) })}
          >
            {DAY_CHOICES.map((choice) => (
              <NativeSelectOption key={choice} value={choice}>
                {choice}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label={t.plan.print.previous}
            onClick={() => setOffset(offset - 1)}
          >
            <ChevronLeftIcon />
          </Button>
          <Button variant="outline" onClick={() => setOffset(0)} disabled={offset === 0}>
            {t.plan.print.today}
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t.plan.print.next}
            onClick={() => setOffset(offset + 1)}
          >
            <ChevronRightIcon />
          </Button>
        </div>
        <Button className="ml-auto" onClick={() => window.print()}>
          <PrintIcon />
          {t.plan.print.action}
        </Button>
      </div>

      <header className="mb-3 flex flex-wrap items-baseline gap-x-4 border-0 border-b-2 border-foreground print:border-black">
        <h1 className="mt-0 mb-1 text-2xl font-bold">{t.plan.print.title}</h1>
        <span className={MUTED}>{formatWeek(days)}</span>
      </header>

      {settings.template === 'week' ? (
        <div>
          {days.map((day) => (
            <section key={day} className="mb-3.5 break-inside-avoid">
              <h2 className="mt-0 mb-1 border-0 border-b border-border text-base font-semibold print:border-[#999]">
                {formatDay(day)}
              </h2>
              {dayEntries(day).map((entry) => row(entry))}
            </section>
          ))}
        </div>
      ) : (
        chunkWeeks(days).map((week) => (
          <table key={week[0]} className="mb-4 w-full table-fixed border-collapse">
            <thead>
              <tr>
                {week.map((day) => (
                  <th key={day} className={cn(CELL, 'bg-background print:bg-[#f0f0f0]')}>
                    {formatDay(day)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {week.map((day) => (
                  <td key={day} className={cn(CELL, 'h-[3.2rem]')}>
                    {dayEntries(day).map((entry) => row(entry, true))}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        ))
      )}
    </div>
  );
}
