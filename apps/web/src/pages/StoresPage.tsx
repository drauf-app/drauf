import {
  type FormEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  fetchExport,
  fetchStaples,
  type HouseholdStaples,
  resetStaples,
  saveStaples,
} from '../api/households';
import {
  createCategory,
  deleteCategory,
  fetchCategories,
  patchCategory,
  patchCategoryIcon,
} from '../api/lists';
import {
  createStore,
  deleteStore,
  fetchStores,
  renameStore,
  setStoreCategoryOrder,
  setStoreExcludedCategories,
} from '../api/stores';
import type { Category, StoreWithOrder } from '../api/types';
import { IconPicker } from '../components/IconPicker';
import { ItemIcon } from '../components/ItemIcon';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  EditIcon,
  GripIcon,
  ResetIcon,
  TrashIcon,
} from '../components/icons';
import { VersionLine } from '../components/VersionLine';
import { useT } from '../i18n';
import { dropTargetIndex, moveItem } from '../lib/reorder';

/** The store's aisle order, falling back to the household order. */
function orderedCategories(store: StoreWithOrder, categories: Category[]): Category[] {
  const byHousehold = [...categories].sort((a, b) => a.sortOrder - b.sortOrder);
  if (store.categoryOrder.length === 0) {
    return byHousehold;
  }
  const position = new Map(store.categoryOrder.map((id, index) => [id, index]));
  const inStore = byHousehold.filter((category) => position.has(category.id));
  inStore.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
  return [...inStore, ...byHousehold.filter((category) => !position.has(category.id))];
}

/** A section heading below the page title. */
function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="mt-8 mb-2 text-lg font-semibold">{children}</h2>;
}

/** Quiet helper text under a heading. */
function Hint({ children }: { children: ReactNode }) {
  return <p className="mt-0 mb-3 text-sm text-muted-foreground">{children}</p>;
}

/** Name field plus submit in one row, as used for new stores and categories. */
const CREATE_FORM = 'mt-3 flex flex-row flex-wrap items-center gap-2';
/** Rows grouped in one card, separated by hairlines (iOS grouped list). */
const GROUPED_LIST = 'm-0 list-none overflow-hidden rounded-lg border border-border bg-card p-0';
const GROUPED_ROW = 'border-0 border-t border-border first:border-t-0';

interface StoreEditDialogProps {
  store: StoreWithOrder;
  categories: Category[];
  onChanged: (store: StoreWithOrder) => void;
  onError: () => void;
  onClose: () => void;
}

/** Dialog editing one store: its name and its category (aisle) order. */
function StoreEditDialog({ store, categories, onChanged, onError, onClose }: StoreEditDialogProps) {
  const t = useT();
  const [name, setName] = useState(store.name);
  const [drag, setDrag] = useState<{ from: number; to: number }>();
  const listRef = useRef<HTMLOListElement>(null);
  // Row midpoints captured at drag start: the preview reorders the DOM, so
  // live positions would drift under the pointer.
  const midpoints = useRef<number[]>([]);
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const ordered = orderedCategories(store, categories);

  function run(action: () => Promise<void>): void {
    action().catch(onError);
  }

  function saveOrder(from: number, to: number): void {
    if (from === to) {
      return;
    }
    const ids = moveItem(
      ordered.map((category) => category.id),
      from,
      to,
    );
    run(async () => {
      onChanged(await setStoreCategoryOrder(store.id, ids));
    });
  }

  function move(index: number, delta: number): void {
    const target = index + delta;
    if (target < 0 || target >= ordered.length) {
      return;
    }
    saveOrder(index, target);
  }

  const saveOrderRef = useRef(saveOrder);
  saveOrderRef.current = saveOrder;
  const dragCleanup = useRef<(() => void) | undefined>(undefined);
  // A drag may outlive the dialog (close mid-drag): drop the listeners.
  useEffect(() => () => dragCleanup.current?.(), []);

  /**
   * The preview reorders the DOM, which cancels pointer capture on the
   * handle — so the drag is tracked with window-level listeners, registered
   * synchronously here so even the fastest drag never misses its events.
   */
  function startDrag(index: number, event: ReactPointerEvent<HTMLButtonElement>): void {
    const list = listRef.current;
    if (list === null || dragCleanup.current !== undefined) {
      return;
    }
    event.preventDefault();
    midpoints.current = [...list.querySelectorAll('li')].map((row) => {
      const rect = row.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    dragRef.current = { from: index, to: index };
    setDrag(dragRef.current);

    const onMove = (moveEvent: PointerEvent) => {
      const current = dragRef.current;
      if (current === undefined) {
        return;
      }
      moveEvent.preventDefault();
      const to = dropTargetIndex(midpoints.current, current.from, moveEvent.clientY);
      if (to !== current.to) {
        dragRef.current = { from: current.from, to };
        setDrag(dragRef.current);
      }
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      dragCleanup.current = undefined;
    };
    const onUp = () => {
      const current = dragRef.current;
      dragRef.current = undefined;
      setDrag(undefined);
      cleanup();
      if (current !== undefined) {
        saveOrderRef.current(current.from, current.to);
      }
    };
    const onCancel = () => {
      dragRef.current = undefined;
      setDrag(undefined);
      cleanup();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    dragCleanup.current = cleanup;
  }

  function saveName(): void {
    const trimmed = name.trim();
    if (trimmed === '' || trimmed === store.name) {
      return;
    }
    run(async () => {
      onChanged(await renameStore(store.id, trimmed));
    });
  }

  // Every way out (Fertig, Escape, outside tap, ×) keeps a changed name.
  function close(): void {
    saveName();
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent closeLabel={t.quickAdd.close}>
        <DialogTitle className="pr-8">{store.name}</DialogTitle>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the Input inside is the control. */}
        <label className="flex flex-col gap-1 text-sm text-muted-foreground">
          {t.stores.name}
          <Input
            type="text"
            value={name}
            maxLength={100}
            onChange={(event) => setName(event.target.value)}
            onBlur={saveName}
          />
        </label>
        <h3 className="m-0 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t.stores.orderTitle}
        </h3>
        <ol className="m-0 flex list-none flex-col p-0" ref={listRef}>
          {(drag === undefined ? ordered : moveItem(ordered, drag.from, drag.to)).map(
            (category, index) => {
              const carried = !store.excludedCategoryIds.includes(category.id);
              return (
                <li
                  key={category.id}
                  data-dragging={drag !== undefined && index === drag.to ? '' : undefined}
                  // A category the store doesn't carry stays visible, parked.
                  className={cn(
                    'flex items-center gap-1.5 border-0 border-b border-border py-0.5 last:border-b-0',
                    'data-dragging:rounded-lg data-dragging:border data-dragging:border-primary data-dragging:bg-primary/8',
                    !carried && 'opacity-55',
                  )}
                >
                  <button
                    type="button"
                    data-slot="drag-handle"
                    // Pointer dragging: the browser must not read it as a scroll.
                    className="flex size-9 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground"
                    tabIndex={-1}
                    aria-hidden="true"
                    onPointerDown={(event) => startDrag(index, event)}
                  >
                    <GripIcon className="size-4" />
                  </button>
                  <input
                    type="checkbox"
                    data-slot="carries"
                    className="size-4 shrink-0 accent-primary"
                    checked={carried}
                    aria-label={`${t.stores.carries}: ${category.name}`}
                    onChange={(event) => {
                      const next = event.target.checked
                        ? store.excludedCategoryIds.filter((id) => id !== category.id)
                        : [...store.excludedCategoryIds, category.id];
                      run(async () => {
                        onChanged(await setStoreExcludedCategories(store.id, next));
                      });
                    }}
                  />
                  <span data-category-name className="min-w-0 flex-1 truncate text-sm">
                    {category.icon !== null && (
                      <>
                        <ItemIcon icon={category.icon} />{' '}
                      </>
                    )}
                    {category.name}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${t.stores.moveUp}: ${category.name}`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ChevronUpIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${t.stores.moveDown}: ${category.name}`}
                    disabled={index === ordered.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ChevronDownIcon />
                  </Button>
                </li>
              );
            },
          )}
        </ol>
        <div className="flex justify-end">
          <Button onClick={close}>{t.stores.done}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The household's staples (salt, oil, …): ingredients the recipe import
 * does not preselect. Editing always saves the full list; removing the
 * custom list brings the defaults back.
 */
function StaplesSection() {
  const t = useT();
  const [data, setData] = useState<HouseholdStaples>();
  const [error, setError] = useState(false);
  const [name, setName] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchStaples()
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function run(action: () => Promise<HouseholdStaples>): void {
    setError(false);
    action()
      .then(setData)
      .catch(() => setError(true));
  }

  function onAdd(event: FormEvent): void {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === '' || data === undefined) {
      return;
    }
    setName('');
    run(() => saveStaples([...data.staples, trimmed]));
  }

  return (
    <>
      <SectionTitle>{t.staples.title}</SectionTitle>
      <Hint>{t.staples.intro}</Hint>
      {data === undefined ? (
        <p className="text-muted-foreground">{error ? t.common.error : t.common.loading}</p>
      ) : (
        <>
          {data.staples.length === 0 && <p className="text-muted-foreground">{t.staples.empty}</p>}
          {/* A wrapping row of removable pills. */}
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {data.staples.map((staple) => (
              <li
                key={staple}
                className="inline-flex items-center gap-0.5 rounded-full border border-border bg-card py-0.5 pr-0.5 pl-3 text-sm"
              >
                {staple}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="rounded-full text-muted-foreground"
                  aria-label={`${t.staples.remove}: ${staple}`}
                  onClick={() => run(() => saveStaples(data.staples.filter((s) => s !== staple)))}
                >
                  <CloseIcon />
                </Button>
              </li>
            ))}
          </ul>
          <form className={CREATE_FORM} onSubmit={onAdd}>
            <Input
              type="text"
              className="w-auto min-w-0 flex-1"
              value={name}
              maxLength={100}
              placeholder={t.staples.newStaple}
              aria-label={t.staples.newStaple}
              onChange={(event) => setName(event.target.value)}
            />
            <Button type="submit">{t.staples.add}</Button>
            {data.custom && (
              <Button type="button" variant="outline" onClick={() => run(resetStaples)}>
                {t.staples.reset}
              </Button>
            )}
          </form>
          {error && <p className="text-sm text-destructive">{t.common.error}</p>}
        </>
      )}
    </>
  );
}

/** Backup: downloads the household's JSON export as a file. */
function ExportSection() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function onDownload(): Promise<void> {
    setBusy(true);
    setError(false);
    try {
      const data = await fetchExport();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `drauf-export-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SectionTitle>{t.backup.title}</SectionTitle>
      <Hint>{t.backup.intro}</Hint>
      <Button variant="outline" disabled={busy} onClick={() => void onDownload()}>
        {t.backup.download}
      </Button>
      {error && <p className="text-sm text-destructive">{t.common.error}</p>}
    </>
  );
}

interface CategoriesSectionProps {
  categories: Category[];
  onChanged: (category: Category) => void;
  onCreated: (category: Category) => void;
  onDeleted: (categoryId: string) => void;
  onError: () => void;
}

/**
 * Household categories: icons (#71) plus create, rename, reorder and delete
 * (#114). The base set is renameable but not deletable (L5); the order set
 * here is the household default that new stores inherit.
 */
function CategoriesSection({
  categories,
  onChanged,
  onCreated,
  onDeleted,
  onError,
}: CategoriesSectionProps) {
  const t = useT();
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string }>();
  const ordered = [...categories].sort((a, b) => a.sortOrder - b.sortOrder);

  function handleMove(index: number, delta: -1 | 1): void {
    const row = ordered[index];
    const neighbor = ordered[index + delta];
    if (row === undefined || neighbor === undefined) {
      return;
    }
    Promise.all([
      patchCategory(row.id, { sortOrder: neighbor.sortOrder }),
      patchCategory(neighbor.id, { sortOrder: row.sortOrder }),
    ])
      .then((changed) => {
        for (const category of changed) {
          onChanged(category);
        }
      })
      .catch(onError);
  }

  function handleRenameSave(event: FormEvent): void {
    event.preventDefault();
    if (editing === undefined) {
      return;
    }
    const trimmed = editing.name.trim();
    setEditing(undefined);
    if (trimmed === '') {
      return;
    }
    patchCategory(editing.id, { name: trimmed }).then(onChanged).catch(onError);
  }

  function handleDeleteCategory(category: Category): void {
    if (!window.confirm(t.stores.deleteCategoryConfirm)) {
      return;
    }
    deleteCategory(category.id)
      .then(() => onDeleted(category.id))
      .catch(onError);
  }

  function handleCreate(event: FormEvent): void {
    event.preventDefault();
    const trimmed = newName.trim();
    if (trimmed === '') {
      return;
    }
    createCategory(trimmed)
      .then((category) => {
        onCreated(category);
        setNewName('');
      })
      .catch(onError);
  }

  return (
    <section>
      <SectionTitle>{t.stores.categoriesTitle}</SectionTitle>
      <ul className={GROUPED_LIST}>
        {ordered.map((category, index) => (
          // flex-wrap: an opened icon picker takes the full row below.
          <li
            key={category.id}
            className={cn('flex flex-wrap items-center gap-2 px-2.5 py-1.5', GROUPED_ROW)}
          >
            <IconPicker
              value={category.icon ?? ''}
              clearLabel={t.stores.iconAuto}
              pickLabel={`${t.stores.pickIcon}: ${category.name}`}
              onChange={(icon) => {
                patchCategoryIcon(category.id, icon).then(onChanged).catch(onError);
              }}
            />
            {editing?.id === category.id ? (
              <form
                className="flex min-w-0 flex-1 flex-row flex-wrap items-center gap-2"
                onSubmit={handleRenameSave}
              >
                <Input
                  type="text"
                  className="w-auto min-w-32 flex-1"
                  value={editing.name}
                  maxLength={100}
                  aria-label={t.stores.name}
                  // biome-ignore lint/a11y/noAutofocus: the form only appears on an explicit edit action.
                  autoFocus
                  onChange={(event) => setEditing({ id: category.id, name: event.target.value })}
                />
                <Button type="submit" size="sm">
                  {t.common.save}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setEditing(undefined)}
                >
                  {t.common.cancel}
                </Button>
              </form>
            ) : (
              <>
                <span className="min-w-0 flex-1 truncate">{category.name}</span>
                <span className="ml-auto flex">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground"
                    aria-label={`${t.stores.moveCategoryUp}: ${category.name}`}
                    disabled={index === 0}
                    onClick={() => handleMove(index, -1)}
                  >
                    <ChevronUpIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground"
                    aria-label={`${t.stores.moveCategoryDown}: ${category.name}`}
                    disabled={index === ordered.length - 1}
                    onClick={() => handleMove(index, 1)}
                  >
                    <ChevronDownIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground"
                    aria-label={`${t.stores.edit}: ${category.name}`}
                    onClick={() => setEditing({ id: category.id, name: category.name })}
                  >
                    <EditIcon />
                  </Button>
                  {category.key === null && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-destructive"
                      aria-label={`${t.stores.delete}: ${category.name}`}
                      onClick={() => handleDeleteCategory(category)}
                    >
                      <TrashIcon />
                    </Button>
                  )}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      <form className={CREATE_FORM} onSubmit={handleCreate}>
        <Input
          type="text"
          className="w-auto min-w-0 flex-1"
          value={newName}
          maxLength={100}
          placeholder={t.stores.newCategoryName}
          aria-label={t.stores.newCategoryName}
          onChange={(event) => setNewName(event.target.value)}
        />
        <Button type="submit" aria-label={t.stores.createCategory}>
          {t.stores.create}
        </Button>
      </form>
    </section>
  );
}

export function StoresPage() {
  const t = useT();
  const [stores, setStores] = useState<StoreWithOrder[]>();
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState(false);
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchStores(), fetchCategories()])
      .then(([storesResult, categoriesResult]) => {
        if (!cancelled) {
          setStores(storesResult);
          setCategories(categoriesResult);
        }
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function run(action: () => Promise<void>): void {
    setError(false);
    action().catch(() => setError(true));
  }

  function replaceStore(changed: StoreWithOrder): void {
    setStores((previous) =>
      (previous ?? []).map((item) => (item.id === changed.id ? changed : item)),
    );
  }

  function handleReset(store: StoreWithOrder): void {
    run(async () => {
      replaceStore(await setStoreCategoryOrder(store.id, []));
    });
  }

  function handleDelete(store: StoreWithOrder): void {
    if (!window.confirm(t.stores.deleteConfirm)) {
      return;
    }
    run(async () => {
      await deleteStore(store.id);
      setStores((previous) => (previous ?? []).filter((item) => item.id !== store.id));
    });
  }

  async function onCreate(event: FormEvent): Promise<void> {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === '') {
      return;
    }
    setError(false);
    try {
      const store = await createStore(trimmed);
      setStores((previous) => [...(previous ?? []), store]);
      setName('');
    } catch {
      setError(true);
    }
  }

  if (stores === undefined) {
    return <p className="text-muted-foreground">{error ? t.common.error : t.common.loading}</p>;
  }

  const editingStore = stores.find((store) => store.id === editingId);

  return (
    <section>
      <h1 className="mt-1 mb-2 text-3xl font-bold">{t.stores.title}</h1>
      <Hint>{t.stores.intro}</Hint>
      {stores.length === 0 && <p className="text-muted-foreground">{t.stores.empty}</p>}
      {stores.length > 0 && (
        <ul className={GROUPED_LIST}>
          {stores.map((store) => (
            <li
              key={store.id}
              className={cn('flex items-center gap-1 py-1.5 pr-1.5 pl-4', GROUPED_ROW)}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-semibold">{store.name}</span>
                <span className="text-xs text-muted-foreground">
                  {store.categoryOrder.length === 0 ? t.stores.defaultOrder : t.stores.customOrder}
                </span>
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground"
                aria-label={`${t.stores.edit}: ${store.name}`}
                title={t.stores.edit}
                onClick={() => setEditingId(store.id)}
              >
                <EditIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground"
                aria-label={`${t.stores.reset}: ${store.name}`}
                title={t.stores.reset}
                disabled={store.categoryOrder.length === 0}
                onClick={() => handleReset(store)}
              >
                <ResetIcon />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="text-destructive"
                aria-label={`${t.stores.delete}: ${store.name}`}
                title={t.stores.delete}
                onClick={() => handleDelete(store)}
              >
                <TrashIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form className={CREATE_FORM} onSubmit={(event) => void onCreate(event)}>
        <Input
          type="text"
          className="w-auto min-w-0 flex-1"
          value={name}
          maxLength={100}
          placeholder={t.stores.newStoreName}
          aria-label={t.stores.newStoreName}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit">{t.stores.create}</Button>
      </form>
      {error && <p className="text-sm text-destructive">{t.common.error}</p>}
      <CategoriesSection
        categories={categories}
        onChanged={(changed) =>
          setCategories((previous) =>
            previous.map((item) => (item.id === changed.id ? changed : item)),
          )
        }
        onCreated={(created) => setCategories((previous) => [...previous, created])}
        onDeleted={(categoryId) =>
          setCategories((previous) => previous.filter((item) => item.id !== categoryId))
        }
        onError={() => setError(true)}
      />
      <StaplesSection />
      <ExportSection />
      <VersionLine />
      {editingStore !== undefined && (
        <StoreEditDialog
          store={editingStore}
          categories={categories}
          onChanged={replaceStore}
          onError={() => setError(true)}
          onClose={() => setEditingId(undefined)}
        />
      )}
    </section>
  );
}
