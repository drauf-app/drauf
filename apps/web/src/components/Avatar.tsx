/**
 * A user's avatar (#98): the cached IdP picture when there is one, otherwise
 * an initial on a background colored deterministically from the user id, so
 * every account keeps a stable, recognizable color.
 */
export function Avatar({
  name,
  userId,
  url,
  size = 'small',
}: {
  name: string;
  userId: string;
  url: string | null;
  size?: 'small' | 'large';
}) {
  // Small: header and member rows; large: the profile page.
  const className =
    size === 'large'
      ? 'inline-flex size-14 shrink-0 items-center justify-center rounded-full object-cover text-2xl font-semibold text-white select-none'
      : 'inline-flex size-[1.7rem] shrink-0 items-center justify-center rounded-full object-cover text-[0.85rem] font-semibold text-white select-none';
  if (url !== null) {
    // Decorative: the display name is always rendered as text next to it.
    return <img data-avatar className={className} src={url} alt="" aria-hidden="true" />;
  }
  let hash = 0;
  for (const char of userId) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 360;
  }
  return (
    <span
      data-avatar
      className={className}
      aria-hidden="true"
      style={{ backgroundColor: `hsl(${hash} 45% 42%)` }}
    >
      {[...name.trim()][0]?.toUpperCase() ?? '?'}
    </span>
  );
}
