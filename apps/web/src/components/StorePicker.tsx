import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { StoreWithOrder } from '../api/types';
import { useT } from '../i18n';
import { StoreIcon } from './icons';

interface StorePickerProps {
  stores: StoreWithOrder[];
  /** The list's selected store; null = household order ("Standard"). */
  selectedId: string | null;
  onSelect: (storeId: string | null) => void;
}

/** Radio value for "Standard"; store ids are UUIDs, so it never collides. */
const DEFAULT_VALUE = 'default';

/**
 * The list's store switcher, mirroring the iOS toolbar menu: a storefront
 * button opening "Standard" plus one entry per store. Callers render it only
 * when the household has stores. The selected store's name stays visible on
 * the button, because it decides both the aisle order and which entries move
 * to "Für andere Läden".
 */
export function StorePicker({ stores, selectedId, onSelect }: StorePickerProps) {
  const t = useT();
  const selected = stores.find((store) => store.id === selectedId);
  const current = selected?.id ?? DEFAULT_VALUE;

  function choose(value: unknown): void {
    if (typeof value === 'string' && value !== current) {
      onSelect(value === DEFAULT_VALUE ? null : value);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size={selected === undefined ? 'icon' : 'default'}
            className={cn(
              'aria-expanded:border-primary/40 aria-expanded:text-primary',
              selected !== undefined &&
                'max-w-44 border-primary/40 text-primary hover:text-primary',
            )}
            aria-label={`${t.list.storePicker}: ${selected?.name ?? t.list.storeDefault}`}
          />
        }
      >
        <StoreIcon className="size-5" />
        {selected !== undefined && <span className="truncate">{selected.name}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48" aria-label={t.list.storePicker}>
        <DropdownMenuRadioGroup value={current} onValueChange={choose}>
          <DropdownMenuRadioItem value={DEFAULT_VALUE} closeOnClick>
            {t.list.storeDefault}
          </DropdownMenuRadioItem>
          {stores.map((store) => (
            <DropdownMenuRadioItem key={store.id} value={store.id} closeOnClick>
              {store.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
