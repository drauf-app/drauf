import { type FormEvent, useEffect, useState } from 'react';
import { fetchItemStats, type ItemPurchaseStats, type PatchEntryInput } from '../api/lists';
import type { Category, EntryPortion, EntryView, StoreWithOrder } from '../api/types';
import { type Messages, useT } from '../i18n';
import { formatQuantities } from '../lib/entries';
import { IconPicker } from './IconPicker';

const DAY_MS = 86_400_000;
const SOURCE_DATE = new Intl.DateTimeFormat('de-DE', {
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
});

/** "500 g — Lasagne · Mi., 03.12." — one recipe portion's provenance (#117). */
function sourceLine(t: Messages, portion: EntryPortion): string {
  const amount =
    portion.quantity !== null
      ? formatQuantities([
          {
            unit: portion.unit,
            quantity: portion.quantity,
            ...(portion.count !== null ? { count: portion.count } : {}),
          },
        ])
      : portion.count !== null
        ? `${portion.count} ×`
        : '';
  const title = portion.sourceTitle ?? t.list.edit.fromRecipe;
  const date =
    portion.sourceDate === null
      ? ''
      : SOURCE_DATE.format(new Date(`${portion.sourceDate}T00:00:00`));
  const head = amount === '' ? title : `${amount} — ${title}`;
  return date === '' ? head : `${head} · ${date}`;
}

/** "3× gekauft · zuletzt vor 5 Tagen" — the entry's purchase history (#87). */
function purchaseLine(t: Messages, stats: ItemPurchaseStats): string {
  if (stats.timesBought === 0 || stats.lastBoughtAt === null) {
    return t.list.edit.neverBought;
  }
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(stats.lastBoughtAt)) / DAY_MS));
  const when =
    days === 0
      ? t.list.edit.boughtToday
      : days === 1
        ? t.list.edit.boughtYesterday
        : `${t.list.edit.boughtDaysAgoPrefix} ${days} ${t.list.edit.boughtDaysAgoSuffix}`;
  return `${stats.timesBought}${t.list.edit.boughtTimes} · ${when}`;
}

interface EntryEditFormProps {
  entry: EntryView;
  categories: Category[];
  /** Household stores; the store picker only shows when there are any. */
  stores?: StoreWithOrder[];
  onSave: (fields: PatchEntryInput) => void;
  onCancel: () => void;
  /** Deleting lives here: a deliberate two-step instead of a tiny row icon. */
  onDelete?: () => void;
}

/**
 * Inline editor for one entry. Only changed fields are sent; an emptied
 * quantity clears all portions (unit '' is the API's "no quantity" signal),
 * and a quantity edit replaces merged portions with the one value entered.
 */
export function EntryEditForm({
  entry,
  categories,
  stores = [],
  onSave,
  onCancel,
  onDelete,
}: EntryEditFormProps) {
  const t = useT();
  const firstQuantity = entry.quantities[0];
  const [name, setName] = useState(entry.name);
  const [quantity, setQuantity] = useState(
    firstQuantity === undefined ? '' : String(firstQuantity.quantity),
  );
  const [unit, setUnit] = useState(firstQuantity?.unit ?? '');
  const [count, setCount] = useState(
    firstQuantity?.count === undefined ? '' : String(firstQuantity.count),
  );
  const [variant, setVariant] = useState(entry.variant ?? '');
  const [note, setNote] = useState(entry.note ?? '');
  const [categoryId, setCategoryId] = useState(entry.categoryId ?? '');
  // '' = any store.
  const [storeId, setStoreId] = useState(entry.storeId ?? '');
  /** undefined = untouched, the default below applies. */
  const [rememberChoice, setRememberChoice] = useState<boolean>();
  // '' = automatic (whatever the catalogue matcher resolves).
  const [icon, setIcon] = useState(entry.icon ?? '');
  const [stats, setStats] = useState<ItemPurchaseStats>();

  // The item's remembered store; undefined while unknown (loading, old server).
  const preferredStoreId =
    stats?.preferredStoreId === undefined ? undefined : (stats.preferredStoreId ?? '');
  // Remembering only matters when it would change the preference.
  const canRemember = stores.length > 0 && storeId !== (preferredStoreId ?? entry.storeId ?? '');
  // The first assignment trains the item; with a preference in place a
  // different store is a one-off ("this time somewhere else").
  const remember = rememberChoice ?? preferredStoreId === '';

  useEffect(() => {
    let cancelled = false;
    fetchItemStats(entry.name)
      .then((result) => {
        if (!cancelled) setStats(result);
      })
      .catch(() => {
        // The editor works without the history line.
      });
    return () => {
      cancelled = true;
    };
  }, [entry.name]);

  function onSubmit(event: FormEvent): void {
    event.preventDefault();
    const fields: PatchEntryInput = {};
    const trimmedName = name.trim();
    if (trimmedName !== '' && trimmedName !== entry.name) {
      fields.name = trimmedName;
    }
    if (variant.trim() !== (entry.variant ?? '')) {
      fields.variant = variant.trim();
    }
    if (note.trim() !== (entry.note ?? '')) {
      fields.note = note.trim();
    }
    if (categoryId !== (entry.categoryId ?? '')) {
      fields.categoryId = categoryId;
    }
    if (storeId !== (entry.storeId ?? '')) {
      fields.storeId = storeId; // '' = any store
    }
    if (canRemember && remember) {
      fields.rememberStore = true;
    }
    if (icon !== (entry.icon ?? '')) {
      fields.icon = icon; // '' = back to the catalogue match
    }
    const parsedQuantity = Number(quantity.trim().replace(',', '.'));
    const parsedCount = Number(count.trim());
    const countValid =
      count.trim() !== '' && Number.isInteger(parsedCount) && parsedCount >= 1 && parsedCount <= 99;
    const amountChanged =
      quantity.trim() !== (firstQuantity === undefined ? '' : String(firstQuantity.quantity)) ||
      unit.trim() !== (firstQuantity?.unit ?? '') ||
      count.trim() !== (firstQuantity?.count === undefined ? '' : String(firstQuantity.count));
    if (amountChanged) {
      if (quantity.trim() === '' && !countValid) {
        if (firstQuantity !== undefined) {
          fields.unit = ''; // clears all portions
        }
      } else if (quantity.trim() === '') {
        fields.count = parsedCount; // a bare pack count ("3")
      } else if (Number.isFinite(parsedQuantity) && parsedQuantity > 0) {
        fields.quantity = parsedQuantity;
        fields.unit = unit.trim();
        if (countValid) {
          fields.count = parsedCount;
        }
      }
    }
    if (Object.keys(fields).length === 0) {
      onCancel();
      return;
    }
    onSave(fields);
  }

  const recipePortions = entry.portions.filter(
    (portion) =>
      portion.origin === 'recipe' && (portion.sourceTitle !== null || portion.sourceDate !== null),
  );

  return (
    <form className="entry-edit" onSubmit={onSubmit}>
      {stats !== undefined && <p className="entry-edit-stats">{purchaseLine(t, stats)}</p>}
      {recipePortions.length > 0 && (
        <ul className="entry-edit-sources">
          {recipePortions.map((portion) => (
            <li key={portion.id}>{sourceLine(t, portion)}</li>
          ))}
        </ul>
      )}
      <label className="entry-edit-wide">
        {t.list.edit.name}
        <input
          type="text"
          value={name}
          maxLength={100}
          required
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label>
        {t.list.edit.count}
        <input
          type="text"
          inputMode="numeric"
          value={count}
          maxLength={2}
          onChange={(event) => setCount(event.target.value)}
        />
      </label>
      <label>
        {t.list.edit.quantity}
        <input
          type="text"
          inputMode="decimal"
          value={quantity}
          maxLength={10}
          onChange={(event) => setQuantity(event.target.value)}
        />
      </label>
      <label>
        {t.list.edit.unit}
        <input
          type="text"
          value={unit}
          maxLength={32}
          onChange={(event) => setUnit(event.target.value)}
        />
      </label>
      <label>
        {t.list.edit.variant}
        <input
          type="text"
          value={variant}
          maxLength={64}
          onChange={(event) => setVariant(event.target.value)}
        />
      </label>
      <label>
        {t.list.edit.category}
        <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
          <option value="">{t.list.uncategorized}</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
      </label>
      {stores.length > 0 && (
        <label>
          {t.list.edit.store}
          <select value={storeId} onChange={(event) => setStoreId(event.target.value)}>
            <option value="">{t.list.edit.anyStore}</option>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {canRemember && (
        <label className="entry-edit-wide entry-edit-check">
          <input
            type="checkbox"
            checked={remember}
            onChange={(event) => setRememberChoice(event.target.checked)}
          />
          {t.list.edit.rememberStore}
        </label>
      )}
      <label className="entry-edit-wide">
        {t.list.edit.note}
        <input
          type="text"
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <div className="entry-edit-wide entry-edit-icon">
        <span className="entry-edit-icon-label">{t.list.edit.icon}</span>
        <IconPicker
          value={icon}
          clearLabel={t.list.edit.iconAuto}
          pickLabel={t.list.edit.iconPick}
          onChange={setIcon}
        />
      </div>
      <div className="entry-edit-actions">
        <button type="submit" className="primary">
          {t.common.save}
        </button>
        <button type="button" onClick={onCancel}>
          {t.common.cancel}
        </button>
        {onDelete !== undefined && (
          <button type="button" className="danger" onClick={onDelete}>
            {t.list.deleteEntry}
          </button>
        )}
      </div>
    </form>
  );
}
