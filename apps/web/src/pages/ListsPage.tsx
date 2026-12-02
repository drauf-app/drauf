import { type FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createList, fetchLists } from '../api/lists';
import type { List } from '../api/types';
import { ColorSwatches } from '../components/ColorSwatches';
import { IconPicker } from '../components/IconPicker';
import { ItemIcon } from '../components/ItemIcon';
import { ChevronRightIcon } from '../components/icons';
import { useT } from '../i18n';

function ListRow({ list }: { list: List }) {
  const t = useT();
  const openCount = list.openCount ?? 0;
  const icons = list.previewIcons ?? [];
  const rest = openCount - icons.length;
  return (
    <li>
      <Link
        className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-4 py-3 font-medium text-foreground no-underline hover:bg-muted"
        to={`/lists/${encodeURIComponent(list.id)}`}
      >
        <span
          data-list-dot
          className="size-2.5 shrink-0 rounded-full"
          style={{ background: list.color ?? 'var(--accent)' }}
        />
        {list.icon !== null && (
          <span data-list-icon className="text-xl">
            <ItemIcon icon={list.icon} />
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{list.name}</span>
          <span className="flex items-baseline gap-2 text-xs font-normal text-muted-foreground">
            {openCount === 0
              ? t.lists.emptyList
              : openCount === 1
                ? t.lists.oneItem
                : `${openCount} ${t.lists.manyItems}`}
            {icons.length > 0 && (
              <span data-list-preview className="inline-flex items-center gap-1">
                {icons.map((icon, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: icons can repeat; order is stable.
                  <ItemIcon key={`${icon}-${index}`} icon={icon} />
                ))}
                {rest > 0 ? ` +${rest}` : ''}
              </span>
            )}
          </span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

const LIST_ROWS = 'm-0 mb-4 flex list-none flex-col gap-2 p-0';

export function ListsPage() {
  const t = useT();
  const [lists, setLists] = useState<List[]>();
  const [error, setError] = useState(false);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const [color, setColor] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchLists()
      .then((result) => {
        if (!cancelled) setLists(result);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onCreate(event: FormEvent): Promise<void> {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === '' || busy) {
      return;
    }
    setBusy(true);
    setError(false);
    try {
      const list = await createList({
        name: trimmed,
        ...(icon !== '' ? { icon } : {}),
        ...(color !== '' ? { color } : {}),
      });
      setLists((previous) => [...(previous ?? []), list]);
      setName('');
      setIcon('');
      setColor('');
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  if (lists === undefined) {
    return <p className="text-muted-foreground">{error ? t.common.error : t.common.loading}</p>;
  }

  const active = lists.filter((list) => !list.archived);
  const archived = lists.filter((list) => list.archived);

  return (
    <section>
      <h1 className="mt-1 mb-3 text-3xl font-bold">{t.lists.title}</h1>
      {active.length === 0 && <p className="text-muted-foreground">{t.lists.empty}</p>}
      <ul className={LIST_ROWS}>
        {active.map((list) => (
          <ListRow key={list.id} list={list} />
        ))}
      </ul>
      {archived.length > 0 && (
        <details className="my-4 text-muted-foreground">
          <summary className="mb-2 cursor-pointer">{t.lists.archivedSection}</summary>
          <ul className={LIST_ROWS}>
            {archived.map((list) => (
              <ListRow key={list.id} list={list} />
            ))}
          </ul>
        </details>
      )}
      <form
        className="mt-4 flex flex-row flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3"
        onSubmit={(event) => void onCreate(event)}
      >
        {/* The name gets the full width; icon, colour and submit follow. */}
        <Input
          type="text"
          className="basis-full"
          value={name}
          maxLength={100}
          placeholder={t.lists.newListName}
          aria-label={t.lists.newListName}
          onChange={(event) => setName(event.target.value)}
        />
        <ColorSwatches value={color} onChange={setColor} />
        <IconPicker
          value={icon}
          clearLabel={t.lists.noIcon}
          pickLabel={t.lists.pickIcon}
          onChange={setIcon}
        />
        <Button type="submit" className="ml-auto" disabled={busy}>
          {t.lists.create}
        </Button>
      </form>
      {error && <p className="text-sm text-destructive">{t.common.error}</p>}
    </section>
  );
}
