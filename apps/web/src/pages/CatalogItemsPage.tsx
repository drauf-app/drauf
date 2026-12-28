import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import {
  type AdminCatalogItem,
  type AdminCatalogItemPatch,
  deleteCatalogItem,
  fetchCatalogItems,
  patchCatalogItem,
} from '../api/catalog-admin';
import { fetchCategories } from '../api/lists';
import { fetchStores } from '../api/stores';
import type { Category, StoreWithOrder } from '../api/types';
import { IconPicker } from '../components/IconPicker';
import { ItemIcon } from '../components/ItemIcon';
import { EditIcon, TrashIcon } from '../components/icons';
import { useT } from '../i18n';

const PAGE_SIZE = 50;
/** Rows grouped in one card, separated by hairlines (iOS grouped list). */
const GROUPED_LIST = 'm-0 list-none overflow-hidden rounded-lg border border-border bg-card p-0';
const GROUPED_ROW = 'border-0 border-t border-border first:border-t-0';
const UPDATED_FORMAT = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium' });

/**
 * Admin editor for the household's learned/custom items (#111): the rows
 * behind quick-add suggestions and guessed categories. Renames merge into an
 * existing row server-side, so fixing a typo folds its history into the
 * correct spelling.
 */
export function CatalogItemsPage() {
  const t = useT();
  const [items, setItems] = useState<AdminCatalogItem[]>();
  const [total, setTotal] = useState(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [stores, setStores] = useState<StoreWithOrder[]>([]);
  const [q, setQ] = useState('');
  const [customOnly, setCustomOnly] = useState(false);
  const [editing, setEditing] = useState<{ nameNormalized: string; name: string; icon: string }>();
  const [actionFailed, setActionFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchCategories()
      .then((result) => {
        if (!cancelled) setCategories(result);
      })
      .catch(() => {});
    // Tolerant: without stores the editor simply has no store column.
    fetchStores()
      .then((result) => {
        if (!cancelled) setStores(result);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      () => {
        fetchCatalogItems({ q, custom: customOnly, limit: PAGE_SIZE })
          .then((page) => {
            if (!cancelled) {
              setItems(page.items);
              setTotal(page.total);
            }
          })
          .catch(() => {
            if (!cancelled) setActionFailed(true);
          });
      },
      q === '' ? 0 : 250,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q, customOnly]);

  function loadMore(): void {
    fetchCatalogItems({ q, custom: customOnly, offset: items?.length ?? 0, limit: PAGE_SIZE })
      .then((page) => {
        setItems((previous) => [...(previous ?? []), ...page.items]);
        setTotal(page.total);
      })
      .catch(() => setActionFailed(true));
  }

  function reload(): void {
    fetchCatalogItems({ q, custom: customOnly, limit: PAGE_SIZE })
      .then((page) => {
        setItems(page.items);
        setTotal(page.total);
      })
      .catch(() => setActionFailed(true));
  }

  function apply(nameNormalized: string, patch: AdminCatalogItemPatch, refetch = false): void {
    setActionFailed(false);
    patchCatalogItem(nameNormalized, patch)
      .then((updated) => {
        if (refetch) {
          // A rename may have merged two rows; rebuild the list.
          reload();
        } else {
          setItems((previous) =>
            (previous ?? []).map((item) =>
              item.nameNormalized === nameNormalized ? updated : item,
            ),
          );
        }
      })
      .catch(() => setActionFailed(true));
  }

  function handleDelete(item: AdminCatalogItem): void {
    if (!window.confirm(t.catalogItems.deleteConfirm)) {
      return;
    }
    setActionFailed(false);
    deleteCatalogItem(item.nameNormalized)
      .then(() => {
        setItems((previous) =>
          (previous ?? []).filter((row) => row.nameNormalized !== item.nameNormalized),
        );
        setTotal((previous) => previous - 1);
      })
      .catch(() => setActionFailed(true));
  }

  function handleEditSave(item: AdminCatalogItem): void {
    if (editing === undefined) {
      return;
    }
    const patch: AdminCatalogItemPatch = {};
    const name = editing.name.trim();
    if (name !== '' && name !== item.name) {
      patch.name = name;
    }
    if (editing.icon !== (item.icon ?? '')) {
      patch.icon = editing.icon;
    }
    setEditing(undefined);
    if (Object.keys(patch).length === 0) {
      return;
    }
    apply(item.nameNormalized, patch, patch.name !== undefined);
  }

  if (items === undefined) {
    return <p className="text-muted-foreground">{t.common.loading}</p>;
  }

  function row(item: AdminCatalogItem) {
    if (editing?.nameNormalized === item.nameNormalized) {
      return (
        <li key={item.nameNormalized} className={cn('px-2.5 py-2', GROUPED_ROW)}>
          {/* flex-wrap: an opened icon picker takes the full row below. */}
          <form
            className="flex flex-row flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              handleEditSave(item);
            }}
          >
            <IconPicker
              value={editing.icon}
              clearLabel={t.catalogItems.iconAuto}
              pickLabel={t.catalogItems.pickIcon}
              onChange={(icon) => setEditing({ ...editing, icon })}
            />
            <Input
              type="text"
              className="w-auto min-w-40 flex-1"
              value={editing.name}
              maxLength={100}
              aria-label={t.catalogItems.name}
              autoFocus
              onChange={(event) => setEditing({ ...editing, name: event.target.value })}
            />
            <Button type="submit" size="sm">
              {t.common.save}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing(undefined)}>
              {t.common.cancel}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setEditing(undefined);
                apply(item.nameNormalized, { clearVariants: true, clearLastUsed: true });
              }}
            >
              {t.catalogItems.resetLearned}
            </Button>
          </form>
        </li>
      );
    }
    return (
      <li
        key={item.nameNormalized}
        className={cn('flex flex-wrap items-center gap-2 py-1.5 pr-1.5 pl-3', GROUPED_ROW)}
      >
        <span className="inline-flex w-6 shrink-0 justify-center" aria-hidden="true">
          {item.icon !== null && <ItemIcon icon={item.icon} />}
        </span>
        <span className="flex min-w-40 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2 font-medium">
            <span className="truncate">{item.name}</span>
            {item.custom && (
              <Badge variant="outline" className="font-normal text-muted-foreground">
                {t.catalogItems.customBadge}
              </Badge>
            )}
          </span>
          <span className="text-xs text-muted-foreground">
            {item.count}
            {t.catalogItems.usedSuffix} · {UPDATED_FORMAT.format(new Date(item.updatedAt))}
            {item.variants.length > 0 && <> · {item.variants.join(' · ')}</>}
          </span>
        </span>
        {/* Phones: edit and delete next to the name, the selects on their own
            line below; from sm up everything shares one line. */}
        <span className="order-last flex min-w-0 basis-full items-center gap-1 pl-8 sm:order-none sm:ml-auto sm:basis-auto sm:pl-0">
          <NativeSelect
            className="min-w-0 flex-1 sm:max-w-44 sm:flex-none"
            aria-label={`${t.catalogItems.category}: ${item.name}`}
            value={item.categoryId ?? ''}
            onChange={(event) =>
              apply(item.nameNormalized, {
                categoryId: event.target.value === '' ? null : event.target.value,
              })
            }
          >
            <NativeSelectOption value="">{t.catalogItems.noCategory}</NativeSelectOption>
            {categories.map((category) => (
              <NativeSelectOption key={category.id} value={category.id}>
                {category.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {stores.length > 0 && (
            <NativeSelect
              className="min-w-0 flex-1 sm:max-w-40 sm:flex-none"
              aria-label={`${t.catalogItems.store}: ${item.name}`}
              value={item.storeId ?? ''}
              onChange={(event) =>
                apply(item.nameNormalized, {
                  storeId: event.target.value === '' ? null : event.target.value,
                })
              }
            >
              <NativeSelectOption value="">{t.catalogItems.anyStore}</NativeSelectOption>
              {stores.map((store) => (
                <NativeSelectOption key={store.id} value={store.id}>
                  {store.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          )}
        </span>
        <span className="ml-auto flex items-center sm:order-last sm:ml-0">
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground"
            aria-label={`${t.catalogItems.edit}: ${item.name}`}
            onClick={() =>
              setEditing({
                nameNormalized: item.nameNormalized,
                name: item.name,
                icon: item.icon ?? '',
              })
            }
          >
            <EditIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="text-destructive"
            aria-label={`${t.catalogItems.delete}: ${item.name}`}
            onClick={() => handleDelete(item)}
          >
            <TrashIcon />
          </Button>
        </span>
      </li>
    );
  }

  return (
    <section>
      <h1 className="mt-1 mb-3 text-3xl font-bold">{t.catalogItems.title}</h1>
      <p className="mt-0 mb-3 text-sm text-muted-foreground">{t.catalogItems.intro}</p>

      <div className="my-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Input
          type="search"
          className="w-auto min-w-48 flex-1"
          value={q}
          placeholder={t.catalogItems.searchPlaceholder}
          aria-label={t.catalogItems.searchPlaceholder}
          onChange={(event) => setQ(event.target.value)}
        />
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the Switch renders the control. */}
        <label className="flex min-h-11 flex-row items-center gap-3 text-sm text-foreground">
          <Switch checked={customOnly} onCheckedChange={setCustomOnly} />
          {t.catalogItems.customOnly}
        </label>
      </div>

      {actionFailed && <p className="text-sm text-destructive">{t.common.error}</p>}
      {items.length === 0 && <p className="text-muted-foreground">{t.catalogItems.empty}</p>}
      {items.length > 0 && <ul className={GROUPED_LIST}>{items.map(row)}</ul>}

      {items.length < total && (
        <Button type="button" variant="outline" className="mt-3" onClick={loadMore}>
          {t.catalogItems.loadMore}
        </Button>
      )}
    </section>
  );
}
