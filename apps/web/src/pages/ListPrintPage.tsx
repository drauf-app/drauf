import { parseIconId, splitVariants } from '@drauf/shared';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ChevronLeftIcon, PrintIcon } from '@/components/icons';
import { Button, buttonVariants } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { fetchCategories, fetchEntries, fetchList } from '../api/lists';
import { fetchStores } from '../api/stores';
import type { Category, EntryView, ListDetail, StoreWithOrder } from '../api/types';
import { useT } from '../i18n';
import { type CategoryGroup, formatQuantities, groupEntries, recentEntries } from '../lib/entries';
import { fluentUrlForHex } from '../lib/fluent';
import { useIconRegistry } from '../lib/icon-registry';
import { openMojiUrl, openMojiUrlForHex } from '../lib/openmoji';

type ColumnChoice = 'auto' | 1 | 2;

interface ListPrintSettings {
  /** Include the checked items as a muted "Zuletzt gekauft" block. */
  showRecent: boolean;
  columns: ColumnChoice;
}

const SETTINGS_KEY = 'drauf.list-print-settings';
/** From here on a single column would push a weekly shop past one A4 page. */
const TWO_COLUMN_THRESHOLD = 18;

function loadSettings(): ListPrintSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw) as Partial<ListPrintSettings>;
      return {
        showRecent: parsed.showRecent === true,
        columns: parsed.columns === 1 || parsed.columns === 2 ? parsed.columns : 'auto',
      };
    }
  } catch {
    // Fall through to the defaults.
  }
  return { showRecent: false, columns: 'auto' };
}

/** Page root: black on white on paper regardless of the screen theme. */
const PRINT_PAGE =
  'mx-auto max-w-[52rem] p-4 text-foreground print:max-w-none print:bg-white print:p-0 print:text-black';
/** Screen-only toolbar, hidden when printing. */
const PRINT_CONTROLS =
  'mb-4 flex flex-wrap items-end gap-x-4 gap-y-2.5 rounded-lg border border-border bg-card px-4 py-3 print:hidden';
const CONTROL_LABEL = 'flex min-w-0 flex-col gap-1 text-xs text-muted-foreground';
const PRINT_HEADER =
  'mb-3 flex flex-wrap items-baseline gap-x-4 border-0 border-b-2 border-foreground print:border-black';
const GROUP_HEADING =
  'mt-0 mb-1 flex items-center gap-1.5 border-0 border-b border-border pb-0.5 text-[0.85rem] font-semibold text-muted-foreground print:border-[#999] print:text-[#444]';

const DATE_FORMAT = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' });

/** A group costs its items plus one line for the header. */
function groupWeight(group: CategoryGroup): number {
  return group.entries.length + 1;
}

/**
 * Splits the groups into two stacks of roughly equal line count. Rendering
 * two explicit stacks instead of CSS `columns` keeps the print output
 * deterministic: multicol balancing in paged media differs between engines
 * and collapsed to a single column in real print previews.
 */
export function splitGroups(groups: CategoryGroup[]): [CategoryGroup[], CategoryGroup[]] {
  const total = groups.reduce((sum, group) => sum + groupWeight(group), 0);
  const left: CategoryGroup[] = [];
  const right: CategoryGroup[] = [];
  let leftWeight = 0;
  for (const group of groups) {
    if (leftWeight < total / 2) {
      left.push(group);
      leftWeight += groupWeight(group);
    } else {
      right.push(group);
    }
  }
  return [left, right];
}

/**
 * Category icon as a real <img>, not the usual CSS mask: masks paint via
 * background-color, which print dialogs skip by default ("background
 * graphics"), leaving a solid square. The line-art SVGs print fine as images.
 */
function PrintCategoryIcon({ icon }: { icon: string }) {
  const registry = useIconRegistry();
  const ref = parseIconId(icon);
  const url =
    ref.type === 'emoji'
      ? openMojiUrl(ref.emoji)
      : ref.pack === 'openmoji'
        ? openMojiUrlForHex(ref.key)
        : ref.pack === 'fluent'
          ? fluentUrlForHex(ref.key)
          : registry.byId.get(icon)?.url;
  if (url !== undefined) {
    return <img className="size-[1em]" src={url} alt="" aria-hidden="true" />;
  }
  return ref.type === 'emoji' ? ref.emoji : null;
}

function itemRow(entry: EntryView, checked: boolean) {
  const quantities = formatQuantities(entry.quantities);
  const extras = [entry.variant ?? '', ...splitVariants(entry.flags)]
    .filter((part) => part !== '')
    .join(' · ');
  return (
    <div key={entry.id} className="flex items-baseline gap-2.5 py-[0.22rem]">
      {/* A real square to tick with a pen; ~4mm on paper, on the first line. */}
      <span
        className="mt-[0.2rem] inline-flex size-4 shrink-0 items-center justify-center self-start rounded-[2px] border-[1.5px] border-foreground text-[0.7rem] print:border-black"
        aria-hidden="true"
      >
        {checked ? '✓' : ''}
      </span>
      <span className="min-w-0 flex-1">
        {entry.name}
        {extras !== '' && (
          <span className="text-muted-foreground print:text-[#444]"> {extras}</span>
        )}
        {entry.note !== null && (
          <span className="block text-[0.8rem] text-muted-foreground print:text-[#444]">
            {entry.note}
          </span>
        )}
      </span>
      {quantities !== '' && <span className="whitespace-nowrap tabular-nums">{quantities}</span>}
    </div>
  );
}

export function ListPrintPage() {
  const t = useT();
  const params = useParams<{ id: string }>();
  const listId = params.id ?? '';
  const [settings, setSettings] = useState<ListPrintSettings>(loadSettings);
  /** undefined = not touched yet, the list's default store applies. */
  const [storeChoice, setStoreChoice] = useState<string | null>();
  const [list, setList] = useState<ListDetail>();
  const [entries, setEntries] = useState<EntryView[]>();
  const [categories, setCategories] = useState<Category[]>([]);
  const [stores, setStores] = useState<StoreWithOrder[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);

  function updateSettings(patch: Partial<ListPrintSettings>): void {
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
    Promise.all([fetchList(listId), fetchEntries(listId), fetchCategories(), fetchStores()])
      .then(([listResult, entriesResult, categoriesResult, storesResult]) => {
        if (!cancelled) {
          setList(listResult);
          setEntries(entriesResult);
          setCategories(categoriesResult);
          setStores(storesResult);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [listId]);

  if (loadFailed) {
    return <p className="p-4 text-sm text-destructive">{t.common.error}</p>;
  }
  if (list === undefined || entries === undefined) {
    return <p className="p-4 text-muted-foreground">{t.common.loading}</p>;
  }

  const storeId = storeChoice === undefined ? list.defaultStoreId : storeChoice;
  const selectedStore = stores.find((store) => store.id === storeId);
  const groups = groupEntries(
    entries,
    categories,
    selectedStore?.categoryOrder,
    selectedStore?.excludedCategoryIds,
    selectedStore?.id,
  );
  const carriedGroups = groups.filter((group) => group.excluded !== true && !group.elsewhere);
  const excludedGroups = groups.filter((group) => group.excluded === true);
  const elsewhereGroups = groups.filter((group) => group.elsewhere === true);
  const recent = recentEntries(entries);
  const openCount = groups.reduce((sum, group) => sum + group.entries.length, 0);
  const columnCount =
    settings.columns === 'auto' ? (openCount >= TWO_COLUMN_THRESHOLD ? 2 : 1) : settings.columns;

  function renderGroup(group: CategoryGroup) {
    return (
      <section
        key={group.category?.id ?? 'uncategorized'}
        data-print-group
        className="mb-3.5 break-inside-avoid"
      >
        <h2 className={GROUP_HEADING}>
          {group.category?.icon != null && <PrintCategoryIcon icon={group.category.icon} />}
          {group.category?.name ?? t.list.uncategorized}
        </h2>
        {group.entries.map((entry) => itemRow(entry, false))}
      </section>
    );
  }

  return (
    <div className={PRINT_PAGE}>
      <style>{'@page { size: A4 portrait; margin: 12mm; }'}</style>

      <div className={PRINT_CONTROLS}>
        <Link
          to={`/lists/${listId}`}
          className={cn(buttonVariants({ variant: 'outline' }), 'text-foreground no-underline')}
        >
          <ChevronLeftIcon />
          {t.list.print.back}
        </Link>
        {stores.length > 0 && (
          // biome-ignore lint/a11y/noLabelWithoutControl: the NativeSelect inside is the control.
          <label className={CONTROL_LABEL}>
            {t.list.storePicker}
            <NativeSelect
              value={storeId ?? ''}
              onChange={(event) =>
                setStoreChoice(event.target.value === '' ? null : event.target.value)
              }
            >
              <NativeSelectOption value="">{t.list.householdOrder}</NativeSelectOption>
              {stores.map((store) => (
                <NativeSelectOption key={store.id} value={store.id}>
                  {store.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        )}
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the NativeSelect inside is the control. */}
        <label className={CONTROL_LABEL}>
          {t.list.print.columns}
          <NativeSelect
            value={String(settings.columns)}
            onChange={(event) =>
              updateSettings({
                columns:
                  event.target.value === 'auto' ? 'auto' : (Number(event.target.value) as 1 | 2),
              })
            }
          >
            <NativeSelectOption value="auto">{t.list.print.columnsAuto}</NativeSelectOption>
            <NativeSelectOption value="1">1</NativeSelectOption>
            <NativeSelectOption value="2">2</NativeSelectOption>
          </NativeSelect>
        </label>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the Switch renders the control. */}
        <label className="flex min-h-9 flex-row items-center gap-2 text-sm text-foreground">
          <Switch
            checked={settings.showRecent}
            onCheckedChange={(checked) => updateSettings({ showRecent: checked })}
          />
          {t.list.print.showRecent}
        </label>
        <Button className="ml-auto" onClick={() => window.print()}>
          <PrintIcon />
          {t.list.print.action}
        </Button>
      </div>

      <header className={PRINT_HEADER}>
        <h1 className="mt-0 mb-1 text-2xl font-bold">{list.name}</h1>
        <span className="text-muted-foreground print:text-[#444]">
          {[selectedStore?.name, DATE_FORMAT.format(new Date())]
            .filter((part) => part !== undefined)
            .join(' · ')}
        </span>
      </header>

      {openCount === 0 && <p className="text-muted-foreground">{t.list.empty}</p>}
      {columnCount === 2 ? (
        // Two explicit stacks, not CSS multicol: column balancing in paged media
        // is engine-dependent and collapsed to one column in real print previews.
        <div data-print-list className="grid grid-cols-2 gap-x-10">
          {splitGroups(carriedGroups).map((column, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: exactly two stable columns.
            <div key={index} data-print-column className="min-w-0">
              {column.map(renderGroup)}
            </div>
          ))}
        </div>
      ) : (
        <div data-print-list>{carriedGroups.map(renderGroup)}</div>
      )}

      {excludedGroups.length > 0 && (
        <section data-print-excluded className="mt-5">
          <h2 className="mt-0 mb-1.5 border-0 border-b border-dashed border-border pb-0.5 text-[0.85rem] font-medium text-muted-foreground italic print:border-[#999] print:text-[#444]">
            {t.list.notInStore}
          </h2>
          {excludedGroups.map(renderGroup)}
        </section>
      )}

      {elsewhereGroups.length > 0 && (
        <section data-print-excluded className="mt-5">
          <h2 className="mt-0 mb-1.5 border-0 border-b border-dashed border-border pb-0.5 text-[0.85rem] font-medium text-muted-foreground italic print:border-[#999] print:text-[#444]">
            {t.list.otherStores}
          </h2>
          {elsewhereGroups.map(renderGroup)}
        </section>
      )}

      {settings.showRecent && recent.length > 0 && (
        <section className="mt-6 text-muted-foreground print:text-[#444]">
          <h2 className={GROUP_HEADING}>{t.list.recent}</h2>
          {recent.map((entry) => itemRow(entry, true))}
        </section>
      )}
    </div>
  );
}
