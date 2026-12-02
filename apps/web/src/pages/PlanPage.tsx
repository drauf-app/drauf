import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';
import {
  createPlanEntry,
  deletePlanEntry,
  fetchHousehold,
  fetchPlanEntries,
  fetchRecipeSuggestions,
  fetchSlots,
  type PlanEntryPatch,
  patchPlanEntry,
  type RecipeSuggestion,
} from '../api/plan';
import type { HouseholdMember, MealSlot, PlanEntry } from '../api/types';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  PrintIcon,
  TrashIcon,
} from '../components/icons';
import { useT } from '../i18n';
import { applyPlanEvent } from '../lib/plan-events';
import { sourceLabel } from '../lib/source';
import { type SyncEvent, useSync } from '../lib/sync';
import { formatDay, formatLastCooked, formatWeek, isoDate, weekDays } from '../lib/week';

function isUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/**
 * Entries sort by their label's configured order (Frühstück before
 * Abendessen), unlabeled last, ties by creation time.
 */
function sortDayEntries(entries: PlanEntry[], slots: MealSlot[]): PlanEntry[] {
  const order = new Map(slots.map((slot) => [slot.id, slot.sortOrder]));
  return [...entries].sort((a, b) => {
    const byLabel =
      (a.slotId === null ? Number.MAX_SAFE_INTEGER : (order.get(a.slotId) ?? 0)) -
      (b.slotId === null ? Number.MAX_SAFE_INTEGER : (order.get(b.slotId) ?? 0));
    return byLabel !== 0 ? byLabel : a.createdAt.localeCompare(b.createdAt);
  });
}

interface EditorProps {
  date: string;
  entry: PlanEntry | undefined;
  days: string[];
  slots: MealSlot[];
  members: HouseholdMember[];
  onClose: () => void;
  onSaved: (entry: PlanEntry, previousId?: string) => void;
  onDeleted: (entry: PlanEntry) => void;
}

function EntryEditor({
  date,
  entry,
  days,
  slots,
  members,
  onClose,
  onSaved,
  onDeleted,
}: EditorProps) {
  const t = useT();
  const [value, setValue] = useState(entry?.link ?? entry?.text ?? '');
  const [cookId, setCookId] = useState(entry?.cookId ?? '');
  const [targetDate, setTargetDate] = useState(date);
  const [targetSlot, setTargetSlot] = useState(entry?.slotId ?? '');
  const [error, setError] = useState<string>();
  // Cooked-recipes memory (#88): previously planned meals as type-ahead.
  const [suggestions, setSuggestions] = useState<RecipeSuggestion[]>([]);
  const [picked, setPicked] = useState<RecipeSuggestion>();
  const [highlighted, setHighlighted] = useState(-1);

  const query = value.trim();
  useEffect(() => {
    if (query.length < 2 || isUrl(query) || query === picked?.text) {
      setSuggestions([]);
      setHighlighted(-1);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      fetchRecipeSuggestions(query)
        .then((result) => {
          if (!cancelled) {
            setSuggestions(result);
            setHighlighted(-1);
          }
        })
        .catch(() => {
          // Suggestions are a convenience; typing stays the source of truth.
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, picked]);

  function pick(suggestion: RecipeSuggestion): void {
    setPicked(suggestion);
    setValue(suggestion.text);
    setSuggestions([]);
    setHighlighted(-1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (suggestions.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlighted((previous) => (previous + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted((previous) => (previous <= 0 ? suggestions.length - 1 : previous - 1));
    } else if (event.key === 'Escape') {
      // Close only the suggestion list; the dialog's own Escape stays out.
      event.stopPropagation();
      setSuggestions([]);
      setHighlighted(-1);
    } else if (event.key === 'Enter' && highlighted >= 0) {
      event.preventDefault();
      const target = suggestions[highlighted];
      if (target !== undefined) {
        pick(target);
      }
    }
  }

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const trimmed = value.trim();
    if (trimmed === '') {
      return;
    }
    setError(undefined);
    // A picked suggestion carries its recipe link and image along (#88).
    const fromMemory = picked !== undefined && trimmed === picked.text ? picked : undefined;
    const content = isUrl(trimmed)
      ? { link: trimmed, text: '' }
      : {
          text: trimmed,
          link: fromMemory?.link ?? '',
          ...(fromMemory?.imageUrl == null ? {} : { imageUrl: fromMemory.imageUrl }),
        };
    try {
      if (entry === undefined) {
        const created = await createPlanEntry({
          date: targetDate,
          ...(targetSlot === '' ? {} : { slotId: targetSlot }),
          ...(isUrl(trimmed)
            ? { link: trimmed }
            : {
                text: trimmed,
                ...(fromMemory?.link == null ? {} : { link: fromMemory.link }),
                ...(fromMemory?.imageUrl == null ? {} : { imageUrl: fromMemory.imageUrl }),
              }),
          ...(cookId === '' ? {} : { cookId }),
        });
        onSaved(created);
      } else {
        const patch: PlanEntryPatch = {
          ...content,
          date: targetDate,
          // '' clears the label back to "none".
          slotId: targetSlot,
          cookId,
        };
        onSaved(await patchPlanEntry(entry.id, patch), entry.id);
      }
      onClose();
    } catch {
      setError(t.common.error);
    }
  }

  function handleDelete(): void {
    if (entry === undefined) {
      return;
    }
    deletePlanEntry(entry.id)
      .then(() => {
        onDeleted(entry);
        onClose();
      })
      .catch(() => setError(t.common.error));
  }

  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) {
          return;
        }
        // Escape first closes an open suggestion list, then the dialog.
        if (details.reason === 'escape-key' && suggestions.length > 0) {
          details.cancel();
          setSuggestions([]);
          setHighlighted(-1);
          return;
        }
        onClose();
      }}
    >
      <DialogContent initialFocus={inputRef} closeLabel={t.common.cancel}>
        <DialogTitle className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {formatDay(date)}
        </DialogTitle>
        <form className="flex min-w-0 flex-col gap-2.5" onSubmit={(event) => void onSubmit(event)}>
          <Input
            ref={inputRef}
            type="text"
            value={value}
            maxLength={500}
            placeholder={t.plan.entryPlaceholder}
            aria-label={t.plan.entryPlaceholder}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={onKeyDown}
          />
          {suggestions.length > 0 && (
            <ul
              className="m-0 flex max-h-44 list-none flex-col gap-0.5 overflow-y-auto rounded-lg border border-border bg-background p-1"
              aria-label={t.plan.recipeSuggestions}
            >
              {suggestions.map((suggestion, index) => (
                <li key={suggestion.text}>
                  <button
                    type="button"
                    data-slot="plan-suggestion"
                    data-highlighted={index === highlighted ? '' : undefined}
                    className="flex w-full cursor-pointer items-baseline gap-2.5 rounded-md border border-transparent px-2 py-1.5 text-left hover:bg-muted data-highlighted:border-primary data-highlighted:bg-card"
                    onClick={() => pick(suggestion)}
                  >
                    <span className="min-w-0 flex-1 truncate">{suggestion.text}</span>
                    <span className="text-sm whitespace-nowrap text-muted-foreground">
                      {formatLastCooked(suggestion.lastCookedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <NativeSelect
            className="w-full"
            aria-label={t.plan.cook}
            value={cookId}
            onChange={(event) => setCookId(event.target.value)}
          >
            <NativeSelectOption value="">{t.plan.noCook}</NativeSelectOption>
            {members.map((member) => (
              <NativeSelectOption key={member.userId} value={member.userId}>
                {member.displayName}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <NativeSelect
            className="w-full"
            aria-label={t.plan.moveSlot}
            value={targetSlot}
            onChange={(event) => setTargetSlot(event.target.value)}
          >
            <NativeSelectOption value="">{t.plan.noSlot}</NativeSelectOption>
            {slots.map((slot) => (
              <NativeSelectOption key={slot.id} value={slot.id}>
                {slot.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {entry !== undefined && (
            <NativeSelect
              className="w-full"
              aria-label={t.plan.moveDay}
              value={targetDate}
              onChange={(event) => setTargetDate(event.target.value)}
            >
              {(days.includes(entry.date) ? days : [entry.date, ...days]).map((day) => (
                <NativeSelectOption key={day} value={day}>
                  {formatDay(day)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
          {error !== undefined && <p className="m-0 text-sm text-destructive">{error}</p>}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Button type="submit">{t.common.save}</Button>
            <Button type="button" variant="outline" onClick={onClose}>
              {t.common.cancel}
            </Button>
            {entry !== undefined && (
              // Icon only, like the entry editor's, so the row fits a phone.
              <Button
                type="button"
                variant="destructive"
                size="icon"
                className="ml-auto"
                aria-label={t.plan.delete}
                title={t.plan.delete}
                onClick={handleDelete}
              >
                <TrashIcon className="size-5" />
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface EditorTarget {
  date: string;
  /** undefined = adding a new entry on that day. */
  entryId?: string;
}

export function PlanPage() {
  const t = useT();
  const [offset, setOffset] = useState(0);
  const [slots, setSlots] = useState<MealSlot[]>();
  const [entries, setEntries] = useState<PlanEntry[]>();
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [editor, setEditor] = useState<EditorTarget>();
  const [loadFailed, setLoadFailed] = useState(false);

  const days = weekDays(offset);
  const from = days[0] ?? '';
  const to = days[6] ?? '';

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

  useSync({ plan: true }, (_topic, event: SyncEvent) => {
    setEntries((previous) =>
      previous === undefined
        ? previous
        : applyPlanEvent({ entries: previous, slots: [] }, event).entries,
    );
    setSlots((previous) =>
      previous === undefined
        ? previous
        : applyPlanEvent({ entries: [], slots: previous }, event).slots,
    );
  });

  useEffect(() => {
    let cancelled = false;
    setEntries(undefined);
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
    return <p className="text-sm text-destructive">{t.common.error}</p>;
  }
  if (slots === undefined || entries === undefined) {
    return <p className="text-muted-foreground">{t.common.loading}</p>;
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
  const slotNames = new Map(slots.map((slot) => [slot.id, slot.name]));

  function handleSaved(saved: PlanEntry, previousId?: string): void {
    setEntries((previous) => [
      ...(previous ?? []).filter((item) => item.id !== (previousId ?? saved.id)),
      saved,
    ]);
  }

  function handleDeleted(deleted: PlanEntry): void {
    setEntries((previous) => (previous ?? []).filter((item) => item.id !== deleted.id));
  }

  return (
    // data-plan-page widens the page container: the week reads at a glance.
    <section data-plan-page>
      <header className="mt-1 mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="m-0 text-3xl font-bold">{t.plan.title}</h1>
        {/* Phones: the week controls get their own row under the title. */}
        <div className="flex basis-full flex-wrap items-center gap-2 sm:flex-1 sm:basis-auto">
          <Button
            variant="outline"
            size="icon"
            aria-label={t.plan.previousWeek}
            onClick={() => setOffset(offset - 1)}
          >
            <ChevronLeftIcon />
          </Button>
          <Button variant="outline" onClick={() => setOffset(0)} disabled={offset === 0}>
            {t.plan.thisWeek}
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t.plan.nextWeek}
            onClick={() => setOffset(offset + 1)}
          >
            <ChevronRightIcon />
          </Button>
          <span className="text-sm whitespace-nowrap text-muted-foreground">
            {formatWeek(days)}
          </span>
          <Link
            className={cn(
              buttonVariants({ variant: 'outline' }),
              'ml-auto text-foreground no-underline',
            )}
            to="/plan/print"
            aria-label={t.plan.print.action}
          >
            <PrintIcon />
            <span className="hidden sm:inline">{t.plan.print.action}</span>
          </Link>
        </div>
      </header>

      {/* One card per day; on wide screens the days become columns. */}
      <div className="flex flex-col gap-3 min-[900px]:grid min-[900px]:grid-cols-[repeat(auto-fit,minmax(180px,1fr))]">
        {days.map((day) => {
          const dayEntries = sortDayEntries(byDay.get(day) ?? [], slots);
          return (
            <div
              key={day}
              data-today={day === isoDate(new Date()) ? '' : undefined}
              className="group/day flex flex-col rounded-lg border border-border bg-card px-2.5 pt-2 pb-1 data-today:border-primary"
            >
              <h2 className="m-0 border-0 border-b border-border pb-1.5 text-xs font-semibold text-muted-foreground group-data-today/day:text-primary">
                {formatDay(day)}
              </h2>
              <div className="flex flex-1 flex-col">
                {dayEntries.map((entry) => {
                  const label = entry.slotId === null ? undefined : slotNames.get(entry.slotId);
                  return (
                    <div
                      key={entry.id}
                      className="flex flex-wrap items-start border-0 border-t border-border first:border-t-0"
                    >
                      <button
                        type="button"
                        data-slot="plan-entry"
                        className="flex min-w-0 flex-[1_1_100%] cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-1 py-2 text-left hover:bg-background"
                        onClick={() => setEditor({ date: day, entryId: entry.id })}
                      >
                        {label !== undefined && (
                          <span className="shrink-0 rounded-full border border-border px-1.5 text-[0.7rem] whitespace-nowrap text-muted-foreground">
                            {label}
                          </span>
                        )}
                        {/* Label and cook share the top row, the title sits below;
                            the DOM keeps the title before the cook for screen readers. */}
                        <span className="order-3 w-full wrap-anywhere">
                          {entry.text ?? (entry.link === null ? '' : sourceLabel(entry.link))}
                        </span>
                        {entry.cookId !== null && (
                          <span className="order-2 ml-auto text-xs whitespace-nowrap text-primary">
                            {cookNames.get(entry.cookId) ?? ''}
                          </span>
                        )}
                      </button>
                      {entry.link !== null && (
                        <a
                          className="ml-auto pr-1 pb-1.5 text-xs whitespace-nowrap text-primary no-underline"
                          href={entry.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={t.plan.openLink}
                        >
                          ({sourceLabel(entry.link)})
                        </a>
                      )}
                    </div>
                  );
                })}
                <button
                  type="button"
                  data-slot="plan-add"
                  className={cn(
                    'mt-auto flex cursor-pointer items-center justify-center rounded-md p-1.5 text-muted-foreground hover:bg-background hover:text-foreground pointer-coarse:p-2.5',
                    dayEntries.length > 0 && 'rounded-t-none border-0 border-t border-border',
                  )}
                  aria-label={`${t.plan.addEntry}: ${formatDay(day)}`}
                  onClick={() => setEditor({ date: day })}
                >
                  <PlusIcon className="size-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {editor !== undefined && (
        <EntryEditor
          // Remount per target so the fields reset cleanly between entries.
          key={editor.entryId ?? `new-${editor.date}`}
          date={editor.date}
          entry={entries.find((item) => item.id === editor.entryId)}
          days={days}
          slots={slots}
          members={members}
          onClose={() => setEditor(undefined)}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
        />
      )}
    </section>
  );
}
