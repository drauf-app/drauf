import { useEffect, useRef, useState } from 'react';
import type { StoreWithOrder } from '../api/types';
import { useT } from '../i18n';
import { CheckIcon, StoreIcon } from './icons';

interface StorePickerProps {
  stores: StoreWithOrder[];
  /** The list's selected store; null = household order ("Standard"). */
  selectedId: string | null;
  onSelect: (storeId: string | null) => void;
}

/**
 * The list's store switcher, mirroring the iOS toolbar menu: a storefront
 * button opening "Standard" plus one entry per store. Callers render it only
 * when the household has stores. The selected store's name stays visible on
 * the button, because it decides both the aisle order and which entries move
 * to "Für andere Läden".
 */
export function StorePicker({ stores, selectedId, onSelect }: StorePickerProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const selected = stores.find((store) => store.id === selectedId);

  useEffect(() => {
    if (!open) {
      return;
    }
    function onPointerDown(event: PointerEvent): void {
      if (wrapRef.current !== null && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  function choose(storeId: string | null): void {
    setOpen(false);
    if (storeId !== (selected?.id ?? null)) {
      onSelect(storeId);
    }
  }

  const options: Array<{ id: string | null; name: string }> = [
    { id: null, name: t.list.storeDefault },
    ...stores.map((store) => ({ id: store.id, name: store.name })),
  ];

  return (
    <div className="store-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={
          selected === undefined
            ? 'menu-trigger store-trigger'
            : 'menu-trigger store-trigger selected'
        }
        aria-label={`${t.list.storePicker}: ${selected?.name ?? t.list.storeDefault}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}
      >
        <StoreIcon />
        {selected !== undefined && <span className="store-trigger-name">{selected.name}</span>}
      </button>
      {open && (
        <div className="menu store-menu" role="menu" aria-label={t.list.storePicker}>
          {options.map((option) => {
            const checked = option.id === (selected?.id ?? null);
            return (
              <button
                key={option.id ?? 'default'}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                onClick={() => choose(option.id)}
              >
                <span className="store-menu-check">{checked && <CheckIcon />}</span>
                {option.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
