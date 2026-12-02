import { ENTRY_FLAGS, parseItemLine, splitVariants } from '@drauf/shared';
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Toggle } from '@/components/ui/toggle';
import { cn } from '@/lib/utils';
import type { AddEntryInput, PatchEntryInput } from '../api/lists';
import { fetchSuggestions } from '../api/lists';
import type { EntryView, StoreWithOrder, Suggestion } from '../api/types';
import { useT } from '../i18n';
import {
  amountReplacePatch,
  buildChipGroups,
  type Chip,
  flagsTogglePatch,
  isChipActive,
  variantTogglePatch,
} from '../lib/chips';
import {
  draftFromEntry,
  draftPatch,
  isDraftActive,
  parseDetails,
  serializeDraft,
  toggleDraft,
} from '../lib/details';
import { formatQuantities } from '../lib/entries';
import { ItemIcon } from './ItemIcon';
import { CheckIcon, CloseIcon, PlusIcon } from './icons';

const SUGGEST_DEBOUNCE_MS = 150;

/** Pill-shaped chip; pressed chips fill with the accent colour. */
const CHIP =
  'h-8 min-w-8 rounded-full border border-border bg-card px-3 text-[0.85rem] font-normal pointer-coarse:h-10 pointer-coarse:min-w-10 hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:font-semibold aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/85';
/** The last-used amount or variety, before it is applied. */
const CHIP_HIGHLIGHTED = 'border-primary font-semibold text-primary';
/** Shopping flags ("Dringend", "Angebot" …) in the amber of the list badges. */
const CHIP_FLAG =
  'border-dashed border-amber-700/50 text-amber-700 dark:border-amber-400/50 dark:text-amber-400 aria-pressed:border-solid aria-pressed:border-amber-700 aria-pressed:bg-amber-600/20 aria-pressed:text-amber-700 aria-pressed:hover:bg-amber-600/30 dark:aria-pressed:border-amber-400 dark:aria-pressed:text-amber-400';

function ChipToggle({
  pressed,
  highlighted = false,
  className,
  onTap,
  children,
}: {
  pressed: boolean;
  highlighted?: boolean;
  className?: string;
  onTap: () => void;
  children: ReactNode;
}) {
  return (
    <Toggle
      pressed={pressed}
      onPressedChange={onTap}
      data-highlighted={highlighted && !pressed ? '' : undefined}
      className={cn(CHIP, highlighted && !pressed && CHIP_HIGHLIGHTED, className)}
    >
      {children}
    </Toggle>
  );
}

function ChipGroup({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('flex flex-wrap items-center gap-1.5', className)}>{children}</div>;
}
const DETAILS_PATCH_DEBOUNCE_MS = 500;
/** How long the "Nur dieses Mal · Merken" pill stays offered. */
export const STORE_HINT_MS = 6000;

interface QuickAddProps {
  /** Current entries; the details view reflects the live entry state. */
  entries: EntryView[];
  /** Adds and returns the (possibly merged or local) entry, or undefined on failure. */
  onAdd: (input: AddEntryInput) => Promise<EntryView | undefined>;
  onPatch: (entryId: string, fields: PatchEntryInput) => void;
  /** Household stores; the store chip row only shows when there are any. */
  stores?: StoreWithOrder[];
}

/**
 * One chip per store: tapping sets where to buy the entry, tapping the active
 * one clears it. Same remember rule as the entry editor: an item that had no
 * store when it was added learns the chosen one (corrections within the
 * drawer re-learn), an item that already had one only changes this entry.
 */
function StoreChipRow({
  entry,
  stores,
  initialPreference,
  onPatch,
}: {
  entry: EntryView;
  stores: StoreWithOrder[];
  /** The item's remembered store when the drawer opened; null = none. */
  initialPreference: string | null;
  onPatch: QuickAddProps['onPatch'];
}) {
  const t = useT();
  const remembers = initialPreference === null;
  // 'remembered' = this tap trained the item; 'once' = a one-off, offering
  // the short-lived "Merken" action; undefined = nothing to say.
  const [hint, setHint] = useState<'remembered' | 'once'>();
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(hideTimer.current), []);

  function show(next: 'remembered' | 'once'): void {
    setHint(next);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setHint(undefined), STORE_HINT_MS);
  }

  function tap(storeId: string): void {
    const next = entry.storeId === storeId ? '' : storeId;
    onPatch(entry.id, { storeId: next, ...(remembers ? { rememberStore: true } : {}) });
    show(remembers ? 'remembered' : 'once');
  }

  function rememberNow(): void {
    // The store is sent along so an in-flight chip patch can never make the
    // server remember the previous store; '' forgets the preference.
    onPatch(entry.id, { storeId: entry.storeId ?? '', rememberStore: true });
    show('remembered');
  }

  return (
    // Its own row, set apart from the amount and variety chips.
    <ChipGroup className="mt-1">
      {stores.map((store) => (
        <ChipToggle key={store.id} pressed={entry.storeId === store.id} onTap={() => tap(store.id)}>
          {store.name}
        </ChipToggle>
      ))}
      {hint === 'remembered' && (
        <span className="text-xs text-muted-foreground" role="status">
          {t.quickAdd.storeRemembered}
        </span>
      )}
      {hint === 'once' && (
        // Short-lived offer after a one-off tap: "Nur dieses Mal · Merken".
        <span
          className="inline-flex items-center gap-1.5 rounded-full border border-border py-0.5 pr-0.5 pl-2.5 text-xs text-muted-foreground"
          role="status"
        >
          {t.quickAdd.storeOnce}
          <Button type="button" size="xs" className="rounded-full" onClick={rememberNow}>
            {t.quickAdd.storeRemember}
          </Button>
        </span>
      )}
    </ChipGroup>
  );
}

function ChipRow({
  chips,
  isActive,
  onTap,
  children,
}: {
  chips: Chip[];
  isActive: (chip: Chip) => boolean;
  onTap: (chip: Chip) => void;
  children?: ReactNode;
}) {
  return (
    <ChipGroup>
      {chips.map((chip) => (
        <ChipToggle
          key={chip.label}
          pressed={isActive(chip)}
          highlighted={chip.highlighted}
          onTap={() => onTap(chip)}
        >
          {chip.label}
        </ChipToggle>
      ))}
      {children}
    </ChipGroup>
  );
}

/** The "+" chip: an inline input that applies custom modifiers (K2). */
function CustomVariantChip({ onApply }: { onApply: (text: string) => void }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');

  if (!editing) {
    return (
      <button
        type="button"
        data-slot="chip-add"
        className={cn(CHIP, 'inline-flex items-center justify-center px-0 text-muted-foreground')}
        aria-label={t.quickAdd.customVariant}
        onClick={() => setEditing(true)}
      >
        <PlusIcon className="size-4" />
      </button>
    );
  }
  return (
    <form
      className="flex flex-row items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        const variant = value.trim();
        if (variant !== '') {
          onApply(variant);
        }
        setEditing(false);
        setValue('');
      }}
    >
      <Input
        type="text"
        className="h-8 w-40 rounded-full pointer-coarse:h-10"
        value={value}
        maxLength={64}
        placeholder={t.quickAdd.customVariant}
        aria-label={t.quickAdd.customVariant}
        // biome-ignore lint/a11y/noAutofocus: the input only appears on an explicit tap.
        autoFocus
        onChange={(event) => setValue(event.target.value)}
      />
      <Button
        type="submit"
        variant="outline"
        size="icon"
        className="size-8 rounded-full pointer-coarse:size-10"
        aria-label={t.quickAdd.applyVariant}
      >
        <CheckIcon />
      </Button>
    </form>
  );
}

/**
 * Details for the just-added entry: amount/variety chips, the fixed flags,
 * and the "Eigene Details bearbeiten" text field — one comma list (count,
 * size, modifiers) parsed live in both directions while it is open.
 */
function DetailsView({
  entry,
  suggestion,
  stores,
  onPatch,
}: {
  entry: EntryView;
  suggestion: Suggestion | undefined;
  stores: StoreWithOrder[];
  onPatch: QuickAddProps['onPatch'];
}) {
  const t = useT();
  const groups = buildChipGroups(suggestion);
  // A plain add stamps the item's remembered store, so the freshly added
  // entry's store stands in where no suggestion says it (free text). A
  // catalogue suggestion has no household row, hence no preference.
  const [initialPreference] = useState<string | null>(() =>
    suggestion === undefined ? entry.storeId : (suggestion.preferredStoreId ?? null),
  );
  // undefined = the text field is closed; otherwise it is the source of truth.
  const [raw, setRaw] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = useRef<() => void>(() => {});
  const draft = raw === undefined ? undefined : parseDetails(raw);

  flush.current = () => {
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
      if (raw !== undefined) {
        const patch = draftPatch(entry, parseDetails(raw));
        if (Object.keys(patch).length > 0) {
          onPatch(entry.id, patch);
        }
      }
    }
  };
  // Pending edits must not get lost when the drawer moves on or closes.
  useEffect(() => () => flush.current(), []);

  function schedulePatch(nextRaw: string): void {
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
    }
    timer.current = setTimeout(() => {
      timer.current = undefined;
      const patch = draftPatch(entry, parseDetails(nextRaw));
      if (Object.keys(patch).length > 0) {
        onPatch(entry.id, patch);
      }
    }, DETAILS_PATCH_DEBOUNCE_MS);
  }

  function updateRaw(next: string): void {
    setRaw(next);
    schedulePatch(next);
  }

  function chipTap(chip: Chip): void {
    if (draft !== undefined) {
      updateRaw(serializeDraft(toggleDraft(draft, chip)));
      return;
    }
    onPatch(
      entry.id,
      chip.patch.variant !== undefined
        ? variantTogglePatch(entry, chip.patch.variant)
        : amountReplacePatch(entry, chip, isChipActive(entry, chip)),
    );
  }

  function applyCustom(text: string): void {
    // Merging through the draft splits typed comma lists into modifiers.
    const merged = parseDetails(`${serializeDraft(draftFromEntry(entry))}, ${text}`);
    const patch = draftPatch(entry, merged);
    if (Object.keys(patch).length > 0) {
      onPatch(entry.id, patch);
    }
  }

  const isActive = (chip: Chip) =>
    draft !== undefined ? isDraftActive(draft, chip) : isChipActive(entry, chip);
  const entryFlags = splitVariants(entry.flags);

  return (
    // Inline padding keeps focus rings inside this scroll container visible.
    <div className="flex max-h-[55dvh] flex-col gap-2.5 overflow-y-auto p-[3px] pb-2.5">
      <div className="flex items-baseline gap-2 font-semibold">
        {entry.icon !== null && (
          <span className="text-xl">
            <ItemIcon icon={entry.icon} />
          </span>
        )}
        <span className="min-w-0">
          {entry.name}
          {entry.variant !== null && (
            <span className="text-sm font-normal text-muted-foreground"> {entry.variant}</span>
          )}
        </span>
        <span className="ml-auto font-normal text-muted-foreground tabular-nums">
          {formatQuantities(entry.quantities)}
        </span>
      </div>
      {entry.note !== null && (
        <div data-drawer-note className="text-sm text-muted-foreground">
          <ItemIcon icon="📝" /> {entry.note}
        </div>
      )}
      {entry.note === null && suggestion?.lastNote != null && (
        <button
          type="button"
          data-slot="note-suggestion"
          className="self-start rounded-full border border-dashed border-border px-3 py-1 text-left text-sm text-muted-foreground hover:bg-muted"
          onClick={() => onPatch(entry.id, { note: suggestion.lastNote as string })}
        >
          <ItemIcon icon="📝" /> {t.quickAdd.lastNote}: „{suggestion.lastNote}“
        </button>
      )}

      {raw !== undefined ? (
        <div className="flex gap-2">
          <Input
            type="text"
            className="flex-1"
            value={raw}
            maxLength={200}
            aria-label={t.quickAdd.detailsField}
            // biome-ignore lint/a11y/noAutofocus: the field only appears on an explicit tap.
            autoFocus
            onChange={(event) => updateRaw(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t.quickAdd.closeDetails}
            onClick={() => {
              flush.current();
              setRaw(undefined);
            }}
          >
            <CheckIcon />
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="self-start px-0 text-[0.85rem]"
          onClick={() => setRaw(serializeDraft(draftFromEntry(entry)))}
        >
          {t.quickAdd.editDetails}
        </Button>
      )}

      <ChipRow chips={groups.counts} isActive={isActive} onTap={chipTap} />
      {groups.sizes.length > 0 && (
        <ChipRow chips={groups.sizes} isActive={isActive} onTap={chipTap} />
      )}
      <ChipRow chips={groups.varieties} isActive={isActive} onTap={chipTap}>
        {raw === undefined && <CustomVariantChip onApply={applyCustom} />}
      </ChipRow>
      {stores.length > 0 && (
        <StoreChipRow
          entry={entry}
          stores={stores}
          initialPreference={initialPreference}
          onPatch={onPatch}
        />
      )}
      <ChipGroup>
        {ENTRY_FLAGS.map((flag) => (
          <ChipToggle
            key={flag}
            pressed={entryFlags.includes(flag)}
            className={CHIP_FLAG}
            onTap={() => onPatch(entry.id, flagsTogglePatch(entry, flag))}
          >
            {flag}
          </ChipToggle>
        ))}
      </ChipGroup>
    </div>
  );
}

/**
 * The quick-add drawer: typing opens it over the list with suggestion tiles;
 * picking one (or submitting free text) adds the entry immediately and shows
 * its details, whose chips adjust the entry in place. The input stays ready
 * for the next article the whole time.
 */
export function QuickAdd({ entries, onAdd, onPatch, stores = [] }: QuickAddProps) {
  const t = useT();
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  // Keyboard highlight in the suggestions (combobox-style); -1 = none.
  const [highlight, setHighlight] = useState(-1);
  const [details, setDetails] = useState<{ entryId: string; suggestion: Suggestion | undefined }>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const requestSeq = useRef(0);

  // The entry may change under the drawer (chip patches, live sync, deletes).
  const detailsEntry =
    details === undefined ? undefined : entries.find((entry) => entry.id === details.entryId);

  function stopPendingFetch(): void {
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
    }
    requestSeq.current += 1;
  }

  function close(): void {
    stopPendingFetch();
    setOpen(false);
    setDetails(undefined);
    setValue('');
    setSuggestions([]);
    setHighlight(-1);
  }

  function updateValue(next: string): void {
    setValue(next);
    setOpen(true);
    if (next.trim() !== '') {
      setDetails(undefined);
    }
    stopPendingFetch();
    setHighlight(-1);
    const query = next.trim();
    if (query === '') {
      setSuggestions([]);
      return;
    }
    const seq = requestSeq.current;
    timer.current = setTimeout(() => {
      fetchSuggestions(query)
        .then((result) => {
          if (requestSeq.current === seq) {
            setSuggestions(result);
            setHighlight(-1);
          }
        })
        .catch(() => {
          if (requestSeq.current === seq) {
            setSuggestions([]);
            setHighlight(-1);
          }
        });
    }, SUGGEST_DEBOUNCE_MS);
  }

  async function added(input: AddEntryInput, suggestion: Suggestion | undefined): Promise<void> {
    stopPendingFetch();
    setValue('');
    setSuggestions([]);
    setHighlight(-1);
    const entry = await onAdd(input);
    if (entry !== undefined) {
      setDetails({ entryId: entry.id, suggestion });
      setOpen(true);
    }
  }

  async function pick(suggestion: Suggestion): Promise<void> {
    await added(
      {
        name: suggestion.name,
        ...(suggestion.categoryId !== null ? { categoryId: suggestion.categoryId } : {}),
      },
      suggestion,
    );
  }

  async function submitFreeText(event: FormEvent): Promise<void> {
    event.preventDefault();
    const parsed = parseItemLine(value);
    if (parsed.name.trim() === '') {
      return;
    }
    await added(
      {
        name: parsed.name,
        ...(parsed.quantity !== undefined ? { quantity: parsed.quantity } : {}),
        ...(parsed.unit !== undefined ? { unit: parsed.unit } : {}),
      },
      undefined,
    );
  }

  const showDetails = open && detailsEntry !== undefined;
  const suggesting = open && !showDetails && suggestions.length > 0;

  // Keep the highlighted tile in view when the suggestion grid scrolls.
  useEffect(() => {
    if (highlight < 0) {
      return;
    }
    const option = document.getElementById(`quick-add-option-${highlight}`);
    if (option !== null && typeof option.scrollIntoView === 'function') {
      option.scrollIntoView({ block: 'nearest' });
    }
  }, [highlight]);

  /**
   * Combobox-style keyboard access (focus stays in the input): Up/Down move
   * the highlight through the tiles, Enter adds the highlighted suggestion.
   * Left/Right stay untouched so the caret keeps working. Without a
   * highlight, Enter falls through to the free-text submit.
   */
  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>): void {
    if (!open) {
      return;
    }
    if (event.key === 'ArrowDown' && suggesting) {
      event.preventDefault();
      setHighlight((current) => (current + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp' && suggesting) {
      event.preventDefault();
      setHighlight((current) => (current <= 0 ? suggestions.length - 1 : current - 1));
    } else if (event.key === 'Enter' && suggesting && highlight >= 0) {
      event.preventDefault();
      const suggestion = suggestions[highlight];
      if (suggestion !== undefined) {
        void pick(suggestion);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (suggesting && highlight >= 0) {
        setHighlight(-1);
      } else {
        close();
      }
    }
  }

  return (
    <>
      {open && (
        <button
          type="button"
          data-slot="drawer-backdrop"
          className="fixed inset-0 z-5 bg-black/35"
          aria-label={t.quickAdd.close}
          onClick={close}
        />
      )}
      {/* A bottom sheet; its children share the page's reading width. */}
      <div
        data-quick-add
        className="fixed inset-x-0 bottom-0 z-6 rounded-t-2xl border-0 border-t border-border bg-card px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))] shadow-[0_-8px_28px_rgb(0_0_0/12%)] *:mx-auto *:max-w-2xl"
      >
        {showDetails && detailsEntry !== undefined && (
          <DetailsView
            key={detailsEntry.id}
            entry={detailsEntry}
            suggestion={details?.suggestion}
            stores={stores}
            onPatch={onPatch}
          />
        )}
        {suggesting && (
          <div
            className="mb-2.5 grid max-h-[45dvh] grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-1.5 overflow-y-auto p-[3px]"
            id="quick-add-suggestions"
            role="listbox"
            aria-label={t.quickAdd.suggestions}
          >
            {suggestions.map((suggestion, index) => (
              <button
                key={suggestion.name}
                type="button"
                data-slot="suggestion"
                className="flex h-full w-full flex-col items-center gap-0.5 rounded-lg border border-border bg-background px-1 py-2.5 hover:bg-muted aria-selected:border-primary aria-selected:ring-1 aria-selected:ring-primary aria-selected:ring-inset"
                role="option"
                id={`quick-add-option-${index}`}
                aria-selected={index === highlight}
                onClick={() => void pick(suggestion)}
              >
                {/* One fixed icon slot keeps every tile on the same rhythm. */}
                <span className="flex h-11.5 items-center justify-center text-[2.6rem] leading-none">
                  {suggestion.icon !== null ? <ItemIcon icon={suggestion.icon} /> : ''}
                </span>
                <span className="line-clamp-2 text-center text-[0.85rem] leading-tight font-semibold wrap-break-word hyphens-auto">
                  {suggestion.name}
                </span>
              </button>
            ))}
          </div>
        )}
        <form
          className="flex flex-row items-center gap-2"
          onSubmit={(event) => void submitFreeText(event)}
        >
          <Input
            type="text"
            className="flex-1"
            value={value}
            maxLength={100}
            placeholder={showDetails ? t.quickAdd.nextArticle : t.quickAdd.placeholder}
            aria-label={showDetails ? t.quickAdd.nextArticle : t.quickAdd.placeholder}
            autoComplete="off"
            role="combobox"
            aria-expanded={suggesting}
            aria-controls="quick-add-suggestions"
            aria-autocomplete="list"
            aria-activedescendant={
              suggesting && highlight >= 0 ? `quick-add-option-${highlight}` : undefined
            }
            onFocus={() => setOpen(true)}
            onChange={(event) => updateValue(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <Button type="submit" className="px-4 text-base font-semibold">
            {t.quickAdd.add}
          </Button>
          {open && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="text-muted-foreground"
              aria-label={t.quickAdd.close}
              onClick={close}
            >
              <CloseIcon className="size-5" />
            </Button>
          )}
        </form>
      </div>
    </>
  );
}
