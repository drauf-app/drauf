import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useMediaQuery } from '@/lib/media';
import { cn } from '@/lib/utils';
import { logout, useAuth } from '../auth/store';
import { useT } from '../i18n';
import { Avatar } from './Avatar';

const TAB =
  'inline-flex h-9 shrink-0 items-center rounded-lg px-3 font-medium text-muted-foreground no-underline hover:text-foreground pointer-coarse:h-11';
const TAB_ACTIVE = 'bg-primary/14 text-primary hover:text-primary';
/** The current page, when it is one of the menu's links. */
const MENU_LINK = 'aria-[current=page]:font-semibold aria-[current=page]:text-primary';

/**
 * The app header. Phones show the two everyday tabs (lists, plan); the
 * other pages sit in the avatar menu, next to profile and logout. From `lg`
 * up all tabs fit in the header and the menu keeps profile and logout.
 */
export function Layout() {
  const t = useT();
  const auth = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // Tailwind's `lg`: wide enough for every tab in the header. The menu
  // leaves its copies out then (not just hidden, so arrow keys skip them).
  const allTabsFit = useMediaQuery('(min-width: 64rem)');

  async function onLogout(): Promise<void> {
    await logout();
    await navigate('/login', { replace: true });
  }

  const secondary = [
    { to: '/stores', label: t.nav.stores },
    { to: '/import', label: t.nav.import },
    { to: '/stats', label: t.nav.stats },
    ...(auth.user?.isAdmin === true ? [{ to: '/settings', label: t.nav.settings }] : []),
  ];
  const tabClass = ({ isActive }: { isActive: boolean }) => cn(TAB, isActive && TAB_ACTIVE);
  const onLists = pathname === '/' || pathname.startsWith('/lists/');

  return (
    <div className="app">
      {/* Above positioned content (tiles), below the drawer backdrop (z-5). */}
      <header className="sticky top-0 z-4 flex items-center gap-2 border-0 border-b border-border bg-card px-3 py-2 pt-[calc(0.5rem+env(safe-area-inset-top,0px))] sm:gap-4 sm:px-4">
        <span className="inline-flex shrink-0 items-center gap-2 text-xl font-bold text-primary">
          <img className="size-[1.5em]" src="/icon.svg" alt="" />
          {/* The logo alone carries the brand on phones. */}
          <span className="hidden sm:inline">{t.appName}</span>
        </span>
        <nav className="flex min-w-0 flex-1 gap-1">
          {/* A single list belongs to this tab too, unlike the other tabs' routes. */}
          <Link
            to="/"
            className={tabClass({ isActive: onLists })}
            aria-current={onLists ? 'page' : undefined}
          >
            {t.nav.lists}
          </Link>
          <NavLink to="/plan" className={tabClass}>
            {t.nav.plan}
          </NavLink>
          {secondary.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={(state) => cn(tabClass(state), 'hidden lg:inline-flex')}
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                className="shrink-0 gap-2 px-1.5 font-normal text-muted-foreground sm:px-2"
                aria-label={t.nav.menu}
              />
            }
          >
            {auth.user !== undefined && (
              <>
                <Avatar
                  name={auth.user.displayName}
                  userId={auth.user.id}
                  url={auth.user.avatarUrl}
                />
                <span className="hidden max-w-40 truncate sm:inline">{auth.user.displayName}</span>
              </>
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-48">
            {!allTabsFit && (
              <>
                {secondary.map((link) => (
                  <DropdownMenuItem
                    key={link.to}
                    className={MENU_LINK}
                    render={<NavLink to={link.to} />}
                  >
                    {link.label}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
              </>
            )}
            {auth.user !== undefined && (
              <DropdownMenuItem className={MENU_LINK} render={<NavLink to="/profile" />}>
                {t.profile.title}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => void onLogout()}>{t.common.logout}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}
