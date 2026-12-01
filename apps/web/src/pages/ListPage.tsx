import { normalizeItemName, splitVariants } from '@drauf/shared';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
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
  EditIcon,
  MembersIcon,
  MoreIcon,
  PrintIcon,
  TrashIcon,
} from '../components/icons';
import { QuickAdd } from '../components/QuickAdd';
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
  onDelete: (entry: EntryView) => void;
  onEdit: (entry: EntryView) => void;
}

function EntryRow({ entry, storeName, onToggle, onDelete, onEdit }: EntryRowProps) {
  const t = useT();
  const checked = entry.checkedAt !== null;
  const quantities = formatQuantities(entry.quantities);
  const neededBy = checked ? undefined : neededByDate(entry);
  return (
    <li className={checked ? 'entry checked' : 'entry'}>
      <button
        type="button"
        className="entry-main"
        aria-label={checked ? t.list.uncheckEntry : t.list.checkEntry}
        onClick={() => onToggle(entry)}
      >
        <span className="entry-check" aria-hidden="true">
          {checked ? '✓' : ''}
        </span>
        <span className="entry-text">
          <span className="entry-name">
            {entry.name}
            {entry.variant !== null && <span className="entry-variant"> {entry.variant}</span>}
            {splitVariants(entry.flags).map((flag) => (
              <span key={flag} className="entry-flag">
                {flag}
              </span>
            ))}
            {neededBy !== undefined && (
              <span className="entry-needed">{neededByLabel(neededBy)}</span>
            )}
            {storeName !== undefined && <span className="entry-store">{storeName}</span>}
          </span>
          {entry.note !== null && <span className="entry-note">{entry.note}</span>}
          {entry.categorizing === true && entry.categoryId === null && (
            <span className="categorizing-hint">{t.list.categorizing}</span>
          )}
        </span>
        {quantities !== '' && <span className="entry-quantity">{quantities}</span>}
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label={`${t.list.editEntry}: ${entry.name}`}
        onClick={() => onEdit(entry)}
      >
        ✎
      </button>
    </li>
  );
}

/** Tile variant of an entry: tap checks off, corner buttons edit/delete. */
function EntryTile({ entry, storeName, onToggle, onDelete, onEdit }: EntryRowProps) {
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
  return (
    <li className={checked ? 'tile checked' : 'tile'}>
      <button
        type="button"
        className="tile-main"
        aria-label={
          checked ? `${t.list.uncheckEntry}: ${entry.name}` : `${t.list.checkEntry}: ${entry.name}`
        }
        onClick={() => onToggle(entry)}
      >
        <span className="tile-icon" aria-hidden="true">
          {checked ? '✓' : entry.icon !== null ? <ItemIcon icon={entry.icon} /> : ''}
        </span>
        <span className="tile-name">{entry.name}</span>
        {meta !== '' && <span className="tile-meta">{meta}</span>}
        {entry.note !== null && (
          <span className="tile-note">
            <ItemIcon icon="📝" /> {entry.note}
          </span>
        )}
        {entry.categorizing === true && entry.categoryId === null && (
          <span className="categorizing-hint">{t.list.categorizing}</span>
        )}
        {entry.flags !== null && (
          <span className="tile-flags">
            {splitVariants(entry.flags).map((flag) => (
              <span key={flag} className="entry-flag">
                {flag}
              </span>
            ))}
          </span>
        )}
      </button>
      <span className="tile-actions">
        <button
          type="button"
          className="icon-button"
          aria-label={`${t.list.editEntry}: ${entry.name}`}
          onClick={() => onEdit(entry)}
        >
          ✎
        </button>
      </span>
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
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    function onPointerDown(event: PointerEvent): void {
      if (menuRef.current !== null && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);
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
        <p className="error">{t.list.notFound}</p>
        <Link to="/">{t.list.backToLists}</Link>
      </section>
    );
  }
  if (list === undefined || entries === undefined) {
    return <p className="placeholder">{t.common.loading}</p>;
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
        <li key={entry.id} className="entry entry-editing">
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
        onDelete={handleDelete}
        onEdit={(target) => setEditingId(target.id)}
      />
    );
  }

  const entriesClass = listView === 'tiles' ? 'entries tiles' : 'entries';

  return (
    <section className="list-page">
      <header className="list-header">
        {editing === undefined ? (
          <h1>
            {list.icon !== null && (
              <span className="list-icon">
                <ItemIcon icon={list.icon} />
              </span>
            )}
            {list.name}
          </h1>
        ) : (
          <form className="rename-form" onSubmit={handleListSave}>
            <IconPicker
              value={editing.icon}
              clearLabel={t.lists.noIcon}
              pickLabel={t.lists.pickIcon}
              onChange={(icon) => setEditing({ ...editing, icon })}
            />
            <input
              type="text"
              value={editing.name}
              maxLength={100}
              aria-label={t.list.listName}
              // biome-ignore lint/a11y/noAutofocus: the form only appears on an explicit edit action.
              autoFocus
              onChange={(event) => setEditing({ ...editing, name: event.target.value })}
            />
            <button type="submit">{t.common.save}</button>
            <ColorSwatches
              value={editing.color}
              onChange={(color) => setEditing({ ...editing, color })}
            />
          </form>
        )}
        {stores.length > 0 && (
          <select
            className="store-picker"
            aria-label={t.list.storePicker}
            value={list.defaultStoreId ?? ''}
            onChange={(event) => handleStoreChange(event.target.value)}
          >
            <option value="">{t.list.householdOrder}</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        )}
        <div className="view-toggle">
          <button
            type="button"
            className={listView === 'rows' ? 'active' : undefined}
            aria-label={t.list.viewRows}
            aria-pressed={listView === 'rows'}
            onClick={() => switchView('rows')}
          >
            ☰
          </button>
          <button
            type="button"
            className={listView === 'tiles' ? 'active' : undefined}
            aria-label={t.list.viewTiles}
            aria-pressed={listView === 'tiles'}
            onClick={() => switchView('tiles')}
          >
            ▦
          </button>
        </div>
        <div className="menu-wrap" ref={menuRef}>
          <button
            type="button"
            className="menu-trigger"
            aria-label={t.list.menu}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((previous) => !previous)}
          >
            <MoreIcon />
          </button>
          {menuOpen && (
            <div className="menu" role="menu" aria-label={t.list.menu}>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setEditing({ name: list.name, icon: list.icon ?? '', color: list.color ?? '' });
                }}
              >
                <EditIcon />
                {t.list.rename}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setShowMembers((previous) => !previous);
                }}
              >
                <MembersIcon />
                {t.list.members}
              </button>
              <Link
                role="menuitem"
                to={`/lists/${listId}/print`}
                onClick={() => setMenuOpen(false)}
              >
                <PrintIcon />
                {t.list.print.action}
              </Link>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  handleArchive();
                }}
              >
                <ArchiveIcon />
                {list.archived ? t.list.unarchive : t.list.archive}
              </button>
              {auth.user?.id === list.ownerId && (
                <>
                  <hr className="menu-separator" />
                  <button
                    type="button"
                    role="menuitem"
                    className="danger"
                    onClick={() => {
                      setMenuOpen(false);
                      handleDeleteList();
                    }}
                  >
                    <TrashIcon />
                    {t.list.delete}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </header>

      {showMembers && (
        <section className="list-members">
          {householdMembers.map((member) => {
            const isMember = list.members.some((user) => user.userId === member.userId);
            const isOwner = member.userId === list.ownerId;
            // The API enforces owner-only too; others see the panel read-only.
            const canEdit = auth.user?.id === list.ownerId && !isOwner;
            return (
              <label key={member.userId} className="list-member">
                <input
                  type="checkbox"
                  checked={isMember}
                  disabled={!canEdit}
                  aria-label={`${t.list.memberToggle}: ${member.displayName}`}
                  onChange={() => handleMemberToggle(member.userId, isMember)}
                />
                <Avatar name={member.displayName} userId={member.userId} url={member.avatarUrl} />
                <span>{member.displayName}</span>
                {isOwner && <span className="list-member-owner">{t.list.owner}</span>}
              </label>
            );
          })}
        </section>
      )}

      {actionFailed && <p className="error">{t.common.error}</p>}

      {groups.length === 0 && (
        <div className="list-empty">
          <CartIcon />
          <p className="list-empty-title">
            {entries.length === 0 ? t.list.emptyTitle : t.list.allDoneTitle}
          </p>
          <p className="list-empty-hint">
            {entries.length === 0 ? t.list.emptyHint : t.list.allDoneHint}
          </p>
        </div>
      )}
      {carriedGroups.map((group) => (
        <div key={group.category?.id ?? 'uncategorized'} className="category-group">
          <h2>
            {group.category?.icon != null && (
              <>
                <ItemIcon icon={group.category.icon} />{' '}
              </>
            )}
            {group.category?.name ?? t.list.uncategorized}
          </h2>
          <ul className={entriesClass}>{group.entries.map(renderEntry)}</ul>
        </div>
      ))}

      {[
        { key: 'excluded', heading: t.list.notInStore, items: excludedGroups },
        { key: 'elsewhere', heading: t.list.otherStores, items: elsewhereGroups },
      ].map(
        (block) =>
          block.items.length > 0 && (
            <section key={block.key} className="excluded-block">
              {/* The grouping carries the doubt; the entries stay fully usable. */}
              <h2 className="excluded-heading">{block.heading}</h2>
              {block.items.map((group) => (
                <div
                  key={group.category?.id ?? 'uncategorized'}
                  className={`category-group ${block.key}`}
                >
                  <h2>
                    {group.category?.icon != null && (
                      <>
                        <ItemIcon icon={group.category.icon} />{' '}
                      </>
                    )}
                    {group.category?.name ?? t.list.uncategorized}
                  </h2>
                  <ul className={entriesClass}>{group.entries.map(renderEntry)}</ul>
                </div>
              ))}
            </section>
          ),
      )}

      {recent.length > 0 && (
        <details className="recent">
          <summary>
            {t.list.recent} <span className="recent-count">({recent.length})</span>
          </summary>
          <ul className={entriesClass}>{recent.slice(0, RECENT_LIMIT).map(renderEntry)}</ul>
          {recent.length > RECENT_LIMIT && <p className="recent-more">{t.list.recentMore}</p>}
        </details>
      )}

      <QuickAdd entries={entries} onAdd={handleAdd} onPatch={setFields} stores={stores} />
    </section>
  );
}
