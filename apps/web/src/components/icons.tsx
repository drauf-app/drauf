import type { ReactNode } from 'react';

/**
 * Small mono UI icons, hand-drawn strokes painted in currentColor — the same
 * design language as the item line art, with no icon library (strict CSP).
 * Decorative only: every usage carries its own text label.
 */
interface IconProps {
  /** Extra classes, e.g. Tailwind sizing inside shadcn/ui components. */
  className?: string | undefined;
}

function Icon({ children, className }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className === undefined ? 'ui-icon' : `ui-icon ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function MoreIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <circle cx="5" cy="12" r="1.9" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.9" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.9" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function EditIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M4 20l1.4-4.6L16.8 4a2.1 2.1 0 0 1 3 0l.2.2a2.1 2.1 0 0 1 0 3L8.6 18.6 4 20z" />
    </Icon>
  );
}

export function MembersIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.4 19.2c0-3 2.6-4.7 5.6-4.7s5.6 1.7 5.6 4.7" />
      <circle cx="16.8" cy="9.2" r="2.6" />
      <path d="M16.2 14.7c2.6.3 4.6 1.8 4.6 4.1" />
    </Icon>
  );
}

export function PrintIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M7 8V3h10v5" />
      <rect x="4" y="8" width="16" height="7" rx="2" />
      <rect x="7" y="15" width="10" height="6" />
    </Icon>
  );
}

export function ArchiveIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <rect x="3" y="4" width="18" height="4" rx="1" />
      <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8" />
      <path d="M10 12.5h4" />
    </Icon>
  );
}

export function CartIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <circle cx="9.5" cy="20" r="1.4" />
      <circle cx="17.5" cy="20" r="1.4" />
      <path d="M3 4h2.2l2.3 11.2a1 1 0 0 0 1 .8h8.9a1 1 0 0 0 1-.8L20.5 8H6" />
    </Icon>
  );
}

export function StoreIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M4 9.5 5.5 4h13L20 9.5" />
      <path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0" />
      <path d="M5.5 12.2V20h13v-7.8" />
      <path d="M10 20v-4.5h4V20" />
    </Icon>
  );
}

export function CheckIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Icon>
  );
}

export function MenuIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M4.5 7h15M4.5 12h15M4.5 17h15" />
    </Icon>
  );
}

export function CloseIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
    </Icon>
  );
}

export function MinusIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M5.5 12h13" />
    </Icon>
  );
}

export function PlusIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M12 5.5v13M5.5 12h13" />
    </Icon>
  );
}

export function ChevronUpIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M6 14.5l6-6 6 6" />
    </Icon>
  );
}

/** Six dots: the handle that drags a row. */
export function GripIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <circle cx="9" cy="6" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="15" cy="6" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="9" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="9" cy="18" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="15" cy="18" r="1.4" fill="currentColor" stroke="none" />
    </Icon>
  );
}

/** A counter-clockwise arrow: back to the default. */
export function ResetIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
      <path d="M4.5 4.5v4h4" />
    </Icon>
  );
}

export function ChevronDownIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M6 9.5l6 6 6-6" />
    </Icon>
  );
}

export function ChevronLeftIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M14.5 6l-6 6 6 6" />
    </Icon>
  );
}

export function ChevronRightIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M9.5 6l6 6-6 6" />
    </Icon>
  );
}

export function TrashIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M4 7h16" />
      <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
      <path d="M6.2 7l.9 12.1a1 1 0 0 0 1 .9h7.8a1 1 0 0 0 1-.9L17.8 7" />
      <path d="M10 11v6M14 11v6" />
    </Icon>
  );
}

export function RowsIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <path d="M8.5 6.5H20M8.5 12H20M8.5 17.5H20" />
      <circle cx="4.5" cy="6.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="4.5" cy="12" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="4.5" cy="17.5" r="1.1" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function TilesIcon({ className }: IconProps = {}) {
  return (
    <Icon className={className}>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </Icon>
  );
}
