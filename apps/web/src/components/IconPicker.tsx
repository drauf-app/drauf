import { Fragment, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useT } from '../i18n';
import { ICON_KEYWORDS } from '../lib/icon-keywords';
import { useIconRegistry } from '../lib/icon-registry';
import { BUNDLED_EMOJIS, emojiToHex } from '../lib/openmoji';
import { ItemIcon } from './ItemIcon';

interface IconPickerProps {
  /** The picked emoji, or '' for "none"/"automatic". */
  value: string;
  /** Label for the no-icon choice ("Automatisch", "Kein Icon"). */
  clearLabel: string;
  /** Accessible name of the toggle button. */
  pickLabel: string;
  onChange: (icon: string) => void;
}

/** One choice in the grid; the current one is pressed. */
const OPTION =
  'inline-flex min-h-9 min-w-9 cursor-pointer items-center justify-center rounded-md border border-border bg-card px-2 py-1 text-lg hover:bg-muted aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary aria-pressed:ring-inset';

/**
 * A toggle showing the current choice that opens a scrollable grid of the
 * bundled OpenMoji set, the catalogue's own `drauf:` icons (#113) and the
 * instance's own icons (#71); one tap picks and closes. The grid takes the last full row of its flex-wrap parent. Used for
 * item, list and category icons.
 */
export function IconPicker({ value, clearLabel, pickLabel, onChange }: IconPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const t = useT();
  const registry = useIconRegistry();

  function pick(icon: string): void {
    onChange(icon);
    setOpen(false);
  }

  // Bundled emoji and the catalogue pack match their German catalogue
  // keywords (#85); every server-listed icon also matches on its id/key.
  const needle = query.trim().toLowerCase();
  const bundled =
    needle === ''
      ? BUNDLED_EMOJIS
      : BUNDLED_EMOJIS.filter((emoji) =>
          (ICON_KEYWORDS.get(emojiToHex(emoji)) ?? '').includes(needle),
        );
  const listed =
    needle === ''
      ? registry.icons
      : registry.icons.filter(
          (entry) =>
            entry.id.toLowerCase().includes(needle) ||
            (ICON_KEYWORDS.get(entry.id) ?? '').includes(needle),
        );
  const sections = [
    { label: t.common.draufIcons, icons: listed.filter((entry) => entry.id.startsWith('drauf:')) },
    {
      label: t.common.customIcons,
      icons: listed.filter((entry) => !entry.id.startsWith('drauf:')),
    },
  ].filter((section) => section.icons.length > 0);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="min-w-11 px-2.5 text-base font-normal"
        aria-label={pickLabel}
        aria-expanded={open}
        onClick={() => {
          setQuery('');
          setOpen((previous) => !previous);
        }}
      >
        {value === '' ? clearLabel : <ItemIcon icon={value} />}
      </Button>
      {open && (
        <div
          data-icon-picker
          // order-last: the grid opens below the whole row, not between the
          // toggle and its neighbours.
          className="order-last flex max-h-44 basis-full flex-wrap gap-1 overflow-y-auto rounded-lg border border-border bg-background p-1.5"
        >
          <Input
            type="search"
            className="mb-0.5 basis-full"
            value={query}
            placeholder={t.common.searchIcons}
            aria-label={t.common.searchIcons}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button
            type="button"
            data-slot="icon-option"
            className={`${OPTION} text-sm`}
            aria-pressed={value === ''}
            onClick={() => pick('')}
          >
            {clearLabel}
          </button>
          {bundled.map((emoji) => (
            <button
              key={emoji}
              type="button"
              data-slot="icon-option"
              className={OPTION}
              aria-label={emoji}
              aria-pressed={emoji === value}
              onClick={() => pick(emoji)}
            >
              <ItemIcon icon={emoji} />
            </button>
          ))}
          {bundled.length === 0 && sections.length === 0 && (
            <span className="px-0.5 py-1 text-sm text-muted-foreground">
              {t.common.noIconsFound}
            </span>
          )}
          {sections.map((section) => (
            <Fragment key={section.label}>
              <span className="basis-full pt-1 text-xs text-muted-foreground">{section.label}</span>
              {section.icons.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  data-slot="icon-option"
                  className={OPTION}
                  aria-label={entry.id}
                  aria-pressed={entry.id === value}
                  onClick={() => pick(entry.id)}
                >
                  <ItemIcon icon={entry.id} />
                </button>
              ))}
            </Fragment>
          ))}
        </div>
      )}
    </>
  );
}
