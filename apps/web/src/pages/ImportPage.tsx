import { type FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { type ApplyInput, applyImport, type ImportPreview, previewImport } from '../api/import';
import { fetchLists } from '../api/lists';
import { fetchSlots } from '../api/plan';
import type { List, MealSlot } from '../api/types';
import { ApiError } from '../auth/store';
import { MinusIcon, PlusIcon } from '../components/icons';
import { ProxiedImage } from '../components/ProxiedImage';
import { useT } from '../i18n';
import { ingredientLabel, servingsFactor, toApplyItem } from '../lib/import';
import { formatDay, isoDate } from '../lib/week';

/** Rows grouped in one card, separated by hairlines (iOS grouped list). */
const GROUPED_LIST = 'm-0 list-none overflow-hidden rounded-lg border border-border bg-card p-0';
const GROUPED_ROW = 'border-0 border-t border-border first:border-t-0';

function upcomingDays(count: number): string[] {
  const today = new Date();
  return Array.from({ length: count }, (_, index) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + index);
    return isoDate(day);
  });
}

function rememberedListId(): string | undefined {
  try {
    return localStorage.getItem('drauf.last-list') ?? undefined;
  } catch {
    return undefined;
  }
}

export function ImportPage() {
  const t = useT();
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState<ImportPreview>();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [servings, setServings] = useState(1);
  const [lists, setLists] = useState<List[]>([]);
  const [slots, setSlots] = useState<MealSlot[]>([]);
  const [listId, setListId] = useState('');
  const [toList, setToList] = useState(true);
  const [toPlan, setToPlan] = useState(false);
  const [planDate, setPlanDate] = useState(isoDate(new Date()));
  const [slotId, setSlotId] = useState('');

  const days = upcomingDays(14);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchLists(), fetchSlots()])
      .then(([listsResult, slotsResult]) => {
        if (cancelled) {
          return;
        }
        const active = listsResult.filter((list) => !list.archived);
        setLists(active);
        const remembered = rememberedListId();
        setListId(active.find((list) => list.id === remembered)?.id ?? active[0]?.id ?? '');
        const sorted = [...slotsResult].sort((a, b) => a.sortOrder - b.sortOrder);
        setSlots(sorted);
        setSlotId(sorted[0]?.id ?? '');
      })
      .catch(() => {
        if (!cancelled) setError(t.common.error);
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  async function onPreview(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (input.trim() === '' || busy) {
      return;
    }
    setBusy(true);
    setError(undefined);
    setPreview(undefined);
    try {
      const result = await previewImport(input.trim());
      setPreview(result);
      setServings(result.servings ?? 1);
      setSelected(
        new Set(
          result.ingredients.flatMap((ingredient, index) => (ingredient.isStaple ? [] : [index])),
        ),
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'no_provider') {
        setError(t.import.noProvider);
      } else if (err instanceof ApiError && err.code === 'timeout') {
        setError(t.import.timeout);
      } else if (err instanceof ApiError && err.code === 'parse_failed') {
        setError(t.import.parseFailed);
      } else if (err instanceof ApiError) {
        setError(t.import.fetchFailed);
      } else {
        setError(t.login.errors.network);
      }
    } finally {
      setBusy(false);
    }
  }

  function toggleIngredient(index: number): void {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  }

  async function onApply(): Promise<void> {
    if (preview === undefined || busy) {
      return;
    }
    const factor = servingsFactor(preview.servings, servings);
    const items = preview.ingredients
      .filter((_, index) => selected.has(index))
      .map((ingredient) => toApplyItem(ingredient, factor));
    const wantList = toList && listId !== '' && items.length > 0;
    const wantPlan = toPlan;
    if (!wantList && !wantPlan) {
      setError(t.import.nothingSelected);
      return;
    }
    const request: ApplyInput = {
      ...(wantList ? { list: { id: listId, items } } : {}),
      // Provenance for the created portions (#117); with a plan target the
      // server prefers the plan entry's title and date.
      ...(preview.title === null ? {} : { sourceTitle: preview.title }),
      ...(wantPlan
        ? {
            plan: {
              date: planDate,
              // The meal label is optional; days hold any number of entries.
              ...(slotId === '' ? {} : { slotId }),
              link: preview.url,
              ...(preview.title === null ? {} : { title: preview.title }),
              ...(preview.imageUrl === null ? {} : { imageUrl: preview.imageUrl }),
            },
          }
        : {}),
    };
    setBusy(true);
    setError(undefined);
    try {
      await applyImport(request);
      await navigate(wantList ? `/lists/${encodeURIComponent(listId)}` : '/plan');
    } catch {
      setError(t.common.error);
    } finally {
      setBusy(false);
    }
  }

  const factor = preview === undefined ? 1 : servingsFactor(preview.servings, servings);

  return (
    <section>
      <h1 className="mt-1 mb-3 text-3xl font-bold">{t.import.title}</h1>
      <form
        className="mt-3 flex flex-row flex-wrap items-center gap-2"
        onSubmit={(event) => void onPreview(event)}
      >
        <Input
          type="text"
          className="w-auto min-w-0 flex-1"
          value={input}
          maxLength={4096}
          placeholder={t.import.inputPlaceholder}
          aria-label={t.import.inputLabel}
          onChange={(event) => setInput(event.target.value)}
        />
        <Button type="submit" disabled={busy}>
          {t.import.preview}
        </Button>
      </form>
      {error !== undefined && <p className="text-sm text-destructive">{error}</p>}

      {preview !== undefined && (
        <div className="mt-4 flex flex-col gap-3">
          <div className="flex items-start gap-4">
            {preview.imageUrl !== null && (
              <ProxiedImage
                className="size-28 shrink-0 rounded-lg object-cover"
                imageUrl={preview.imageUrl}
              />
            )}
            <div className="min-w-0 flex-1">
              <h2 className="mt-0 mb-2 text-lg font-semibold break-words">
                {preview.title ?? preview.url}
              </h2>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t.import.fewerServings}
                  disabled={servings <= 1}
                  onClick={() => setServings(servings - 1)}
                >
                  <MinusIcon />
                </Button>
                <span className="min-w-24 text-center tabular-nums">
                  {servings} {t.import.servings}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={t.import.moreServings}
                  onClick={() => setServings(servings + 1)}
                >
                  <PlusIcon />
                </Button>
              </div>
            </div>
          </div>

          <h3 className="m-0 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t.import.ingredients}
          </h3>
          <ul className={GROUPED_LIST}>
            {preview.ingredients.map((ingredient, index) => (
              <li key={ingredient.raw} className={GROUPED_ROW}>
                <label className="flex min-h-11 flex-row items-center gap-3 px-3 py-1.5 text-base text-foreground">
                  <input
                    type="checkbox"
                    data-slot="ingredient"
                    className="size-4 shrink-0 accent-primary"
                    checked={selected.has(index)}
                    onChange={() => toggleIngredient(index)}
                  />
                  <span className="min-w-0 break-words">{ingredientLabel(ingredient, factor)}</span>
                </label>
              </li>
            ))}
          </ul>

          <ul className={GROUPED_LIST}>
            <li className={cn('flex flex-col gap-2 px-3 py-1.5', GROUPED_ROW)}>
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the Switch renders the control. */}
              <label className="flex min-h-11 flex-row items-center justify-between gap-3 text-base text-foreground">
                {t.import.toList}
                <Switch checked={toList} onCheckedChange={setToList} />
              </label>
              {toList && (
                <NativeSelect
                  className="mb-1.5 w-full"
                  aria-label={t.import.toList}
                  value={listId}
                  onChange={(event) => setListId(event.target.value)}
                >
                  {lists.map((list) => (
                    <NativeSelectOption key={list.id} value={list.id}>
                      {list.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </li>
            <li className={cn('flex flex-col gap-2 px-3 py-1.5', GROUPED_ROW)}>
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the Switch renders the control. */}
              <label className="flex min-h-11 flex-row items-center justify-between gap-3 text-base text-foreground">
                {t.import.toPlan}
                <Switch checked={toPlan} onCheckedChange={setToPlan} />
              </label>
              {toPlan && (
                <div className="mb-1.5 flex flex-wrap gap-2">
                  <NativeSelect
                    className="min-w-36 flex-1"
                    aria-label={t.import.day}
                    value={planDate}
                    onChange={(event) => setPlanDate(event.target.value)}
                  >
                    {days.map((day) => (
                      <NativeSelectOption key={day} value={day}>
                        {formatDay(day)}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <NativeSelect
                    className="min-w-36 flex-1"
                    aria-label={t.import.slot}
                    value={slotId}
                    onChange={(event) => setSlotId(event.target.value)}
                  >
                    <NativeSelectOption value="">{t.plan.noSlot}</NativeSelectOption>
                    {slots.map((slot) => (
                      <NativeSelectOption key={slot.id} value={slot.id}>
                        {slot.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
              )}
            </li>
          </ul>

          <Button type="button" size="lg" disabled={busy} onClick={() => void onApply()}>
            {t.import.apply}
          </Button>
        </div>
      )}
    </section>
  );
}
