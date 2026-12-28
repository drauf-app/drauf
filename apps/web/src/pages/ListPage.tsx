import { normalizeItemName, splitVariants } from '@drauf/shared';
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import {
  type AddEntryInput,
  addEntry,
  addListMember,
  checkEntry,
  deleteEntry,
  deleteList,
  fetchCategories,
  fetchEntries,
  fetchList,
  type PatchEntryInput,
  patchEntry,
  patchList,
  removeListMember,
} from '../api/lists';
import { fetchHousehold } from '../api/plan';
import { fetchStores } from '../api/stores';
import type {
  Category,
  EntryView,
  HouseholdMember,
  ListDetail,
  StoreWithOrder,
} from '../api/types';
import { ApiError, useAuth } from '../auth/store';
import { Avatar } from '../components/Avatar';
import { ColorSwatches } from '../components/ColorSwatches';
import { EntryEditForm } from '../components/EntryEditForm';
import { IconPicker } from '../components/IconPicker';
import { ItemIcon } from '../components/ItemIcon';
import {
  ArchiveIcon,
  CartIcon,
  CheckIcon,
  EditIcon,
  MembersIcon,
  MoreIcon,
  PrintIcon,
  RowsIcon,
  TilesIcon,
  TrashIcon,
} from '../components/icons';
import { QuickAdd } from '../components/QuickAdd';
import { StorePicker } from '../components/StorePicker';
import { useT } from '../i18n';
import {
  applyListEvent,
  formatQuantities,
  groupEntries,
  neededByDate,
  recentEntries,
  upsertEntry,
} from '../lib/entries';
import { enqueueOp, flushQueue, newLocalEntryId, newOpId, pendingOps } from '../lib/offline';
import { type SyncEvent, useSync } from '../lib/sync';

/** Keep in sync with the i18n list.recentMore wording. */
const RECENT_LIMIT = 20;

/** View toggle items: muted until pressed, then tinted in the accent. */
const VIEW_ITEM =
  'px-2.5 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-primary hover:text-foreground aria-pressed:hover:text-primary';

const NEEDED_WEEKDAY = new Intl.DateTimeFormat('de-DE', { weekday: 'short' });
const NEEDED_DATE = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });

/**
 * "Mi." within a week around today, "03.12." beyond that (#117): the chip
 * says when a recipe needs the item — including a stale past date, which is
 * information, not an alarm.
 */
function neededByLabel(date: string): string {
  const target = new Date(`${date}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86_400_000);
  return Math.abs(diffDays) <= 6 ? NEEDED_WEEKDAY.format(target) : NEEDED_DATE.format(target);
}

/** Thrown Response/ApiError = the server answered; anything else = offline. */
function isOfflineError(err: unknown): boolean {
  return !(err instanceof ApiError);
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Placeholder entry shown until the queued offline add reaches the server. */
function localEntryView(listId: string, input: AddEntryInput): EntryView {
  return {
    id: newLocalEntryId(),
    listId,
    name: input.name.trim().replace(/\s+/g, ' '),
    nameNormalized: normalizeItemName(input.name),
    variant: input.variant ?? null,
    flags: null,
    note: input.note ?? null,
    categoryId: input.categoryId ?? null,
    // The server stamps the item's remembered store on replay.
    storeId: null,
    fieldTimes: null,
    checkedAt: null,
    checkedById: null,
    createdAt: nowIso(),
    quantities:
      input.quantity === undefined ? [] : [{ unit: input.unit ?? null, quantity: input.quantity }],
    portions: [],
    icon: null,
  };
}

/** Local mirror of the server's portion replacement for offline amount edits. */
function localQuantities(patch: PatchEntryInput): EntryView['quantities'] {
  const quantity = patch.quantity ?? null;
  const count = patch.count ?? null;
  const unit = patch.unit === '' || patch.unit === undefined ? null : patch.unit;
  if (quantity !== null) {
    return count !== null && count > 1
      ? [{ unit, quantity, count }]
      : [{ unit, quantity: (count ?? 1) * quantity }];
  }
  if (count !== null) {
    return [{ unit: null, quantity: count }];
  }
  return [];
}

/** Mirrors a queued entry.setFields locally while offline ('' clears a field). */
function patchEntryLocally(entry: EntryView, patch: PatchEntryInput): EntryView {
  const cleared = (value: string | undefined) => (value === '' ? null : value);
  const hasAmount =
    patch.quantity !== undefined || patch.unit !== undefined || patch.count !== undefined;
  return {
    ...entry,
    ...(patch.name === undefined || patch.name === '' ? {} : { name: patch.name }),
    ...(patch.variant === undefined ? {} : { variant: cleared(patch.variant) ?? null }),
    ...(patch.flags === undefined ? {} : { flags: cleared(patch.flags) ?? null }),
    ...(patch.note === undefined ? {} : { note: cleared(patch.note) ?? null }),
    ...(patch.categoryId === undefined ? {} : { categoryId: cleared(patch.categoryId) ?? null }),
    ...(patch.storeId === undefined ? {} : { storeId: cleared(patch.storeId) ?? null }),
    ...(patch.icon === undefined ? {} : { icon: cleared(patch.icon) ?? null }),
    ...(hasAmount ? { quantities: localQuantities(patch) } : {}),
  };
}

interface EntryRowProps {
  entry: EntryView;
  /** The entry's store, when it is bound to one other than the selected store. */
  storeName?: string | undefined;
  onToggle: (entry: EntryView) => void;
  onEdit: (entry: EntryView) => void;
}

/** Shopping flag ("Angebot"): an amber pill, hidden once the item is bought. */
function FlagBadge({ flag }: { flag: string }) {
  return (
    <Badge
      data-flag=""
      className="h-auto bg-amber-600/15 px-1.5 py-0 align-middle text-[0.7rem] font-semibold text-amber-700 dark:text-amber-400"
    >
      {flag}
    </Badge>
  );
}

/** Small outlined pill after the name: "needed by" date or another store. */
function MetaBadge({ children, dashed }: { children: ReactNode; dashed?: boolean }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'h-auto px-1.5 py-0 align-middle text-[0.7rem] font-normal text-muted-foreground',
        dashed === true && 'border-dashed',
      )}
    >
      {children}
    </Badge>
  );
}

function CategorizingHint() {
  const t = useT();
  return (
    <span className="animate-pulse text-xs text-muted-foreground italic motion-reduce:animate-none">
      {t.list.categorizing}
    </span>
  );
}

function EntryRow({ entry, storeName, onToggle, onEdit }: EntryRowProps) {
  const t = useT();
  const checked = entry.checkedAt !== null;
  const quantities = formatQuantities(entry.quantities);
  const neededBy = checked ? undefined : neededByDate(entry);
  return (
    <li
      data-entry=""
      data-checked={checked ? '' : undefined}
      className="flex items-center rounded-lg border border-border bg-card pr-1"
    >
      <button
        type="button"
        data-slot="entry-toggle"
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-label={checked ? t.list.uncheckEntry : t.list.checkEntry}
        onClick={() => onToggle(entry)}
      >
        <span
          aria-hidden="true"
          className={cn(
            'flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-border text-primary-foreground',
            checked && 'border-primary bg-primary',
          )}
        >
          {checked && <CheckIcon className="size-4" />}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <span
              data-entry-name=""
              className={cn(checked && 'text-muted-foreground line-through')}
            >
              {entry.name}
            </span>
            {entry.variant !== null && (
              <span data-variant="" className="text-sm text-muted-foreground">
                {entry.variant}
              </span>
            )}
            {!checked &&
              splitVariants(entry.flags).map((flag) => <FlagBadge key={flag} flag={flag} />)}
            {neededBy !== undefined && <MetaBadge>{neededByLabel(neededBy)}</MetaBadge>}
            {storeName !== undefined && <MetaBadge dashed>{storeName}</MetaBadge>}
          </span>
          {entry.note !== null && (
            <span className="text-sm text-muted-foreground">{entry.note}</span>
          )}
          {entry.categorizing === true && entry.categoryId === null && <CategorizingHint />}
        </span>
        {quantities !== '' && (
          <span data-quantity="" className="ml-auto text-muted-foreground tabular-nums">
            {quantities}
          </span>
        )}
      </button>
      <Button
        variant="ghost"
        size="icon"
        className="text-muted-foreground hover:bg-accent hover:text-primary"
        aria-label={`${t.list.editEntry}: ${entry.name}`}
        onClick={() => onEdit(entry)}
      >
        <EditIcon className="size-[18px]" />
      </Button>
    </li>
  );
}

/** Tile variant of an entry: tap checks off, the corner button edits. */
function EntryTile({ entry, storeName, onToggle, onEdit }: EntryRowProps) {
  const t = useT();
  const checked = entry.checkedAt !== null;
  const quantities = formatQuantities(entry.quantities);
  const neededBy = checked ? undefined : neededByDate(entry);
  const meta = [
    quantities,
    entry.variant ?? '',
    neededBy === undefined ? '' : neededByLabel(neededBy),
    storeName ?? '',
  ]
    .filter((part) => part !== '')
    .join(' · ');
  // Tinted card (#96): the mono icons paint in currentColor, so the same
  // line art renders light-on-green at tile size.
  return (
    <li
      data-entry=""
      data-checked={checked ? '' : undefined}
      className={cn(
        'relative flex rounded-lg bg-(--tile-bg) text-(--tile-fg)',
        checked && 'opacity-55 saturate-50',
      )}
    >
      <button
        type="button"
        data-slot="tile-toggle"
        className="flex min-w-0 flex-1 cursor-pointer flex-col items-center gap-1 rounded-lg px-2 pt-2.5 pb-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-label={
          checked ? `${t.list.uncheckEntry}: ${entry.name}` : `${t.list.checkEntry}: ${entry.name}`
        }
        onClick={() => onToggle(entry)}
      >
        {/* One fixed icon slot: every tile shares the same vertical rhythm. */}
        <span
          className="flex h-[2.9rem] items-center justify-center text-[2.6rem] leading-none"
          aria-hidden="true"
        >
          {checked ? (
            <CheckIcon className="size-9" />
          ) : entry.icon !== null ? (
            <ItemIcon icon={entry.icon} />
          ) : null}
        </span>
        <span
          className={cn(
            'line-clamp-2 text-center text-sm leading-tight font-semibold [overflow-wrap:break-word] hyphens-auto',
            checked && 'line-through',
          )}
        >
          {entry.name}
        </span>
        {meta !== '' && (
          <span className="max-w-full truncate text-xs text-(--tile-fg-muted)">{meta}</span>
        )}
        {entry.note !== null && (
          <span className="max-w-full truncate text-xs text-(--tile-fg-muted)">
            <ItemIcon icon="📝" /> {entry.note}
          </span>
        )}
        {entry.categorizing === true && entry.categoryId === null && <CategorizingHint />}
        {entry.flags !== null && !checked && (
          <span className="flex flex-wrap justify-center gap-1">
            {splitVariants(entry.flags).map((flag) => (
              <FlagBadge key={flag} flag={flag} />
            ))}
          </span>
        )}
      </button>
      {/* Out of the card's visual weight: faint until hovered, always tappable. */}
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute top-0.5 right-0.5 text-(--tile-fg) opacity-60 hover:bg-white/20 hover:text-(--tile-fg) hover:opacity-100 focus-visible:opacity-100 pointer-coarse:size-9"
        aria-label={`${t.list.editEntry}: ${entry.name}`}
        onClick={() => onEdit(entry)}
      >
        <EditIcon className="size-3.5" />
      </Button>
    </li>
  );
}

function loadListView(): 'rows' | 'tiles' {
  try {
    return localStorage.getItem('drauf.list-view') === 'tiles' ? 'tiles' : 'rows';
  } catch {
    return 'rows';
  }
}

export function ListPage() {
  const t = useT();
  const auth = useAuth();
  const navigate = useNavigate();
  const params = useParams<{ id: string }>();
  const listId = params.id ?? '';

  const [list, setList] = useState<ListDetail>();
  const [entries, setEntries] = useState<EntryView[]>();
  const [categories, setCategories] = useState<Category[]>([]);
  const [stores, setStores] = useState<StoreWithOrder[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);
  const [householdMembers, setHouseholdMembers] = useState<HouseholdMember[]>([]);
  const [showMembers, setShowMembers] = useState(false);
  const keepFocusAfterMenu = useRef(false);
  const [editing, setEditing] = useState<{ name: string; icon: string; color: string }>();
  const [editingId, setEditingId] = useState<string>();
  const [listView, setListView] = useState<'rows' | 'tiles'>(loadListView);

  function switchView(view: 'rows' | 'tiles'): void {
    setListView(view);
    try {
      localStorage.setItem('drauf.list-view', view);
    } catch {
      // The choice then lasts only for this visit.
    }
  }

  const reload = useCallback(async () => {
    const [listResult, entriesResult, categoriesResult, storesResult] = await Promise.all([
      fetchList(listId),
      fetchEntries(listId),
      fetchCategories(),
      fetchStores(),
    ]);
    setList(listResult);
    setEntries(entriesResult);
    setCategories(categoriesResult);
    setStores(storesResult);
  }, [listId]);

  useEffect(() => {
    // Tolerant: the members panel degrades without household data (#129).
    let cancelled = false;
    fetchHousehold()
      .then((household) => {
        if (!cancelled) setHouseholdMembers(household.members);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    reload().catch(() => {
      if (!cancelled) setNotFound(true);
    });
    // Replay offline work, then refetch so local placeholders are replaced
    // by the server's merged entries.
    const flushAndReload = () => {
      const hadWork = pendingOps().length > 0;
      void flushQueue().then((drained) => {
        if (drained && hadWork && !cancelled) {
          void reload().catch(() => {});
        }
      });
    };
    flushAndReload();
    const onFocus = () => {
      void reload().catch(() => {});
      flushAndReload();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', flushAndReload);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', flushAndReload);
    };
  }, [reload]);

  // Remembered for the recipe import's list preselection.
  useEffect(() => {
    try {
      localStorage.setItem('drauf.last-list', listId);
    } catch {
      // Preselection is a convenience only.
    }
  }, [listId]);

  useSync({ lists: [listId] }, (_topic, event: SyncEvent) => {
    if (event.type === 'list.deleted' || event.type === 'evicted') {
      void navigate('/', { replace: true });
      return;
    }
    if (event.type === 'list.updated') {
      setList((previous) =>
        previous === undefined ? previous : { ...previous, ...(event.data as Partial<ListDetail>) },
      );
      return;
    }
    setEntries((previous) => (previous === undefined ? previous : applyListEvent(previous, event)));
  });

  // Any state-changing call that fails shows one retryable error line.
  function run(action: () => Promise<void>): void {
    setActionFailed(false);
    action().catch(() => setActionFailed(true));
  }

  function applyView(view: EntryView): void {
    setEntries((previous) => upsertEntry(previous ?? [], view));
  }

  async function handleAdd(input: AddEntryInput): Promise<EntryView | undefined> {
    setActionFailed(false);
    try {
      const view = await addEntry(listId, input);
      applyView(view);
      return view;
    } catch (err) {
      if (!isOfflineError(err)) {
        setActionFailed(true);
        return undefined;
      }
      // Offline (L10): keep a placeholder and queue the add for replay.
      const local = localEntryView(listId, input);
      applyView(local);
      enqueueOp({
        id: newOpId(),
        type: 'entry.add',
        time: nowIso(),
        localEntryId: local.id,
        data: { listId, ...input },
      });
      return local;
    }
  }

  /**
   * Field edit, applied optimistically so rapid chip taps compose against
   * the fresh state; the server view reconciles, offline queues the op.
   */
  function setFields(entryId: string, fields: PatchEntryInput): void {
    setActionFailed(false);
    setEntries((previous) =>
      (previous ?? []).map((item) =>
        item.id === entryId ? patchEntryLocally(item, fields) : item,
      ),
    );
    void (async () => {
      try {
        applyView(await patchEntry(listId, entryId, fields));
      } catch (err) {
        if (!isOfflineError(err)) {
          // The optimistic change may be wrong now: fall back to the server.
          setActionFailed(true);
          void reload().catch(() => {});
          return;
        }
        enqueueOp({
          id: newOpId(),
          type: 'entry.setFields',
          time: nowIso(),
          data: { listId, entryId, fields },
        });
      }
    })();
  }

  function handleToggle(entry: EntryView): void {
    const check = entry.checkedAt === null;
    setActionFailed(false);
    void (async () => {
      try {
        applyView(await checkEntry(listId, entry.id, check));
      } catch (err) {
        if (!isOfflineError(err)) {
          setActionFailed(true);
          return;
        }
        enqueueOp({
          id: newOpId(),
          type: check ? 'entry.check' : 'entry.uncheck',
          time: nowIso(),
          data: { listId, entryId: entry.id },
        });
        applyView({ ...entry, checkedAt: check ? nowIso() : null });
      }
    })();
  }

  function handleDelete(entry: EntryView): void {
    setActionFailed(false);
    void (async () => {
      try {
        await deleteEntry(listId, entry.id);
      } catch (err) {
        if (!isOfflineError(err)) {
          setActionFailed(true);
          return;
        }
        enqueueOp({
          id: newOpId(),
          type: 'entry.delete',
          time: nowIso(),
          data: { listId, entryId: entry.id },
        });
      }
      setEntries((previous) => (previous ?? []).filter((item) => item.id !== entry.id));
    })();
  }

  function handleEditSave(entry: EntryView, fields: PatchEntryInput): void {
    setEditingId(undefined);
    setFields(entry.id, fields);
  }

  function handleListSave(event: FormEvent): void {
    event.preventDefault();
    if (editing === undefined || list === undefined) {
      return;
    }
    const name = editing.name.trim();
    const patch = {
      ...(name !== '' && name !== list.name ? { name } : {}),
      // '' clears icon / colour back to "none" on the server.
      ...(editing.icon !== (list.icon ?? '') ? { icon: editing.icon } : {}),
      ...(editing.color !== (list.color ?? '') ? { color: editing.color } : {}),
    };
    if (Object.keys(patch).length > 0) {
      run(async () => {
        const updated = await patchList(listId, patch);
        setList((previous) => (previous === undefined ? previous : { ...previous, ...updated }));
      });
    }
    setEditing(undefined);
  }

  function handleArchive(): void {
    if (list === undefined) {
      return;
    }
    run(async () => {
      const updated = await patchList(listId, { archived: !list.archived });
      setList((previous) => (previous === undefined ? previous : { ...previous, ...updated }));
    });
  }

  function handleStoreChange(storeId: string): void {
    run(async () => {
      const updated = await patchList(listId, {
        defaultStoreId: storeId === '' ? null : storeId,
      });
      setList((previous) => (previous === undefined ? previous : { ...previous, ...updated }));
    });
  }

  function handleMemberToggle(userId: string, isMember: boolean): void {
    // Optimistic: the checkbox is controlled by list.members, so without
    // this it snaps back until the refetch lands — reading as "nothing
    // happened" even though the write succeeded.
    const source = householdMembers.find((member) => member.userId === userId);
    setList((previous) =>
      previous === undefined
        ? previous
        : {
            ...previous,
            members: isMember
              ? previous.members.filter((user) => user.userId !== userId)
              : [
                  ...previous.members,
                  {
                    userId,
                    username: source?.username ?? '',
                    displayName: source?.displayName ?? '',
                    avatarUrl: source?.avatarUrl ?? null,
                  },
                ],
          },
    );
    run(async () => {
      try {
        if (isMember) {
          await removeListMember(listId, userId);
        } else {
          await addListMember(listId, userId);
        }
      } finally {
        // The server's truth wins either way: confirms the optimistic
        // state on success, reverts it on failure.
        setList(await fetchList(listId));
      }
    });
  }

  function handleDeleteList(): void {
    if (!window.confirm(t.list.deleteConfirm)) {
      return;
    }
    run(async () => {
      await deleteList(listId);
      await navigate('/', { replace: true });
    });
  }

  if (notFound) {
    return (
      <section>
        <p className="text-sm text-destructive">{t.list.notFound}</p>
        <Link to="/">{t.list.backToLists}</Link>
      </section>
    );
  }
  if (list === undefined || entries === undefined) {
    return <p className="text-muted-foreground">{t.common.loading}</p>;
  }

  const selectedStore = stores.find((store) => store.id === list.defaultStoreId);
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
  const storeNames = new Map(stores.map((store) => [store.id, store.name]));

  function renderEntry(entry: EntryView) {
    if (entry.id === editingId) {
      return (
        <li
          key={entry.id}
          className="col-span-full rounded-lg border border-border bg-card px-3 py-2.5"
        >
          <EntryEditForm
            entry={entry}
            categories={categories}
            stores={stores}
            onSave={(fields) => handleEditSave(entry, fields)}
            onCancel={() => setEditingId(undefined)}
            onDelete={() => {
              setEditingId(undefined);
              handleDelete(entry);
            }}
          />
        </li>
      );
    }
    const Renderer = listView === 'tiles' ? EntryTile : EntryRow;
    // Bound to the selected store is the expected case; only a different
    // (or, without a selection, any) store is worth a chip.
    const storeName =
      entry.storeId != null && entry.storeId !== selectedStore?.id
        ? storeNames.get(entry.storeId)
        : undefined;
    return (
      <Renderer
        key={entry.id}
        entry={entry}
        storeName={storeName}
        onToggle={handleToggle}
        onEdit={(target) => setEditingId(target.id)}
      />
    );
  }

  const view = listView === 'tiles' ? 'tiles' : 'rows';
  const entriesClass =
    listView === 'tiles'
      ? 'm-0 grid list-none grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-2 p-0'
      : 'm-0 flex list-none flex-col gap-1.5 p-0';
  const isOwner = auth.user?.id === list.ownerId;

  function renderGroup(group: (typeof groups)[number], muted = false) {
    return (
      <div key={group.category?.id ?? 'uncategorized'}>
        <h2
          className={cn(
            'mt-4 mb-1.5 flex items-center gap-1.5 text-[0.8rem] font-semibold tracking-wide text-muted-foreground uppercase',
            muted && 'opacity-75',
          )}
        >
          {group.category?.icon != null && <ItemIcon icon={group.category.icon} />}
          {group.category?.name ?? t.list.uncategorized}
        </h2>
        <ul data-view={view} className={entriesClass}>
          {group.entries.map(renderEntry)}
        </ul>
      </div>
    );
  }

  return (
    // Bottom padding leaves room for the sticky quick-add bar.
    <section className="pb-28">
      {/* Phones: toolbar on top, the title below at full width (an iOS large
          title). From sm up: one row, title first. */}
      <header className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        {editing === undefined ? (
          <h1 className="order-last m-0 flex min-w-0 basis-full items-center gap-2 text-3xl leading-tight font-bold tracking-tight [overflow-wrap:anywhere] sm:order-none sm:flex-1 sm:basis-auto">
            {list.icon !== null && (
              <span data-list-icon="" className="inline-flex">
                <ItemIcon icon={list.icon} />
              </span>
            )}
            {list.name}
          </h1>
        ) : (
          <form
            className="order-last flex basis-full flex-wrap items-center gap-2 sm:order-none sm:flex-1 sm:basis-auto"
            onSubmit={handleListSave}
          >
            <IconPicker
              value={editing.icon}
              clearLabel={t.lists.noIcon}
              pickLabel={t.lists.pickIcon}
              onChange={(icon) => setEditing({ ...editing, icon })}
            />
            <Input
              type="text"
              className="w-auto min-w-40 flex-1"
              value={editing.name}
              maxLength={100}
              aria-label={t.list.listName}
              // biome-ignore lint/a11y/noAutofocus: the form only appears on an explicit edit action.
              autoFocus
              onChange={(event) => setEditing({ ...editing, name: event.target.value })}
            />
            <Button type="submit">{t.common.save}</Button>
            <ColorSwatches
              value={editing.color}
              onChange={(color) => setEditing({ ...editing, color })}
            />
          </form>
        )}
        <div className="ml-auto flex items-center gap-2">
          {stores.length > 0 && (
            <StorePicker
              stores={stores}
              selectedId={selectedStore?.id ?? null}
              onSelect={(storeId) => handleStoreChange(storeId ?? '')}
            />
          )}
          <ToggleGroup
            variant="outline"
            spacing={0}
            value={[listView]}
            onValueChange={(values) => {
              // Tapping the pressed item would empty the group; a view stays set.
              const next = values[0];
              if (next === 'rows' || next === 'tiles') switchView(next);
            }}
          >
            <ToggleGroupItem value="rows" aria-label={t.list.viewRows} className={VIEW_ITEM}>
              <RowsIcon className="size-5" />
            </ToggleGroupItem>
            <ToggleGroupItem value="tiles" aria-label={t.list.viewTiles} className={VIEW_ITEM}>
              <TilesIcon className="size-5" />
            </ToggleGroupItem>
          </ToggleGroup>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="outline"
                  size="icon"
                  className="aria-expanded:border-primary/40 aria-expanded:text-primary"
                  aria-label={t.list.menu}
                />
              }
            >
              <MoreIcon className="size-5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-auto min-w-52"
              aria-label={t.list.menu}
              // "Bearbeiten" focuses the name field; don't pull focus back.
              finalFocus={() => {
                const keep = !keepFocusAfterMenu.current;
                keepFocusAfterMenu.current = false;
                return keep;
              }}
            >
              <DropdownMenuItem
                onClick={() => {
                  keepFocusAfterMenu.current = true;
                  setEditing({ name: list.name, icon: list.icon ?? '', color: list.color ?? '' });
                }}
              >
                <EditIcon />
                {t.list.rename}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setShowMembers((previous) => !previous)}>
                <MembersIcon />
                {t.list.members}
              </DropdownMenuItem>
              <DropdownMenuItem render={<Link to={`/lists/${listId}/print`} />}>
                <PrintIcon />
                {t.list.print.action}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleArchive}>
                <ArchiveIcon />
                {list.archived ? t.list.unarchive : t.list.archive}
              </DropdownMenuItem>
              {isOwner && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={handleDeleteList}>
                    <TrashIcon />
                    {t.list.delete}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {showMembers && (
        // Share a list per household member (#129, L2).
        <section className="mb-3 flex flex-col rounded-lg border border-border bg-card">
          {householdMembers.map((member) => {
            const isMember = list.members.some((user) => user.userId === member.userId);
            const isListOwner = member.userId === list.ownerId;
            // The API enforces owner-only too; others see the panel read-only.
            const canEdit = isOwner && !isListOwner;
            return (
              <label
                key={member.userId}
                className="flex flex-row items-center gap-3 border-0 border-t border-border px-3 py-2 text-[0.95rem] text-foreground first:border-t-0"
              >
                <Avatar name={member.displayName} userId={member.userId} url={member.avatarUrl} />
                <span className="flex-1">
                  {member.displayName}
                  {isListOwner && (
                    <span className="ml-2 text-xs text-muted-foreground">{t.list.owner}</span>
                  )}
                </span>
                <input
                  type="checkbox"
                  data-slot="member-toggle"
                  className="size-5 accent-primary disabled:opacity-50"
                  checked={isMember}
                  disabled={!canEdit}
                  aria-label={`${t.list.memberToggle}: ${member.displayName}`}
                  onChange={() => handleMemberToggle(member.userId, isMember)}
                />
              </label>
            );
          })}
        </section>
      )}

      {actionFailed && <p className="text-sm text-destructive">{t.common.error}</p>}

      {groups.length === 0 && (
        // Centered, like the iOS "Alles erledigt" view.
        <div className="mt-14 mb-12 flex flex-col items-center text-center text-muted-foreground">
          <CartIcon className="size-12 opacity-55" />
          <p className="mt-3.5 mb-0.5 text-[1.05rem] font-semibold text-foreground">
            {entries.length === 0 ? t.list.emptyTitle : t.list.allDoneTitle}
          </p>
          <p className="m-0">{entries.length === 0 ? t.list.emptyHint : t.list.allDoneHint}</p>
        </div>
      )}
      {carriedGroups.map((group) => renderGroup(group))}

      {[
        { key: 'excluded', heading: t.list.notInStore, items: excludedGroups },
        { key: 'elsewhere', heading: t.list.otherStores, items: elsewhereGroups },
      ].map(
        (block) =>
          block.items.length > 0 && (
            // The grouping carries the doubt (#115): muted headings over a
            // dashed rule, while the entries stay fully usable.
            <section
              key={block.key}
              className="mt-6 border-0 border-t border-dashed border-border pt-2.5"
            >
              <h2 className="m-0 text-sm font-medium text-muted-foreground italic">
                {block.heading}
              </h2>
              {block.items.map((group) => renderGroup(group, true))}
            </section>
          ),
      )}

      {recent.length > 0 && (
        <details data-recent="" className="mt-6 text-muted-foreground">
          <summary className="mb-2 cursor-pointer">
            {t.list.recent} <span className="text-[0.85em]">({recent.length})</span>
          </summary>
          <ul data-view={view} className={entriesClass}>
            {recent.slice(0, RECENT_LIMIT).map(renderEntry)}
          </ul>
          {recent.length > RECENT_LIMIT && (
            <p className="mt-2 mb-0 text-[0.8rem]">{t.list.recentMore}</p>
          )}
        </details>
      )}

      <QuickAdd entries={entries} onAdd={handleAdd} onPatch={setFields} stores={stores} />
    </section>
  );
}
