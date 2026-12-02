import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import { useT } from '../i18n';

/** The fixed list colours, in the order of i18n lists.colorNames. */
export const LIST_COLORS: readonly string[] = [
  '#167a47',
  '#2563eb',
  '#0d9488',
  '#d97706',
  '#dc2626',
  '#db2777',
  '#7c3aed',
];

interface ColorSwatchesProps {
  /** The chosen #rrggbb colour, or '' for none. */
  value: string;
  onChange: (color: string) => void;
}

/** A round dot; the pressed one gets a ring in its own colour (#104). */
const SWATCH =
  'relative size-[1.4rem] shrink-0 cursor-pointer rounded-full border border-border p-0 pointer-coarse:size-7 aria-pressed:shadow-[0_0_0_2px_var(--bg),0_0_0_3.5px_var(--swatch-color)]';
/** "No colour": an empty circle crossed by a clean 45° stroke. */
const SWATCH_NONE =
  "overflow-hidden bg-card after:absolute after:-top-[15%] after:left-[calc(50%-0.75px)] after:h-[130%] after:w-[1.5px] after:rotate-45 after:bg-muted-foreground after:content-['']";

/**
 * One labeled row of colour dots for a list; the first option clears the
 * colour. The active dot carries a ring in its own colour (via the
 * --swatch-color custom property), not a generic accent ring (#104).
 */
export function ColorSwatches({ value, onChange }: ColorSwatchesProps) {
  const t = useT();
  return (
    <div className="flex basis-full flex-wrap items-center gap-2">
      <span className="mr-1 text-xs text-muted-foreground">{t.lists.colorLabel}</span>
      <button
        type="button"
        data-slot="color-swatch"
        className={cn(SWATCH, SWATCH_NONE)}
        style={{ '--swatch-color': 'var(--text-muted)' } as CSSProperties}
        aria-label={t.lists.colorNone}
        aria-pressed={value === ''}
        onClick={() => onChange('')}
      />
      {LIST_COLORS.map((color, index) => (
        <button
          key={color}
          type="button"
          data-slot="color-swatch"
          className={SWATCH}
          style={{ background: color, '--swatch-color': color } as CSSProperties}
          aria-label={t.lists.colorNames[index] ?? color}
          aria-pressed={value === color}
          onClick={() => onChange(color)}
        />
      ))}
    </div>
  );
}
