import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { logout, useAuth } from '../auth/store';
import { useT } from '../i18n';
import { Avatar } from './Avatar';
import { MenuIcon } from './icons';

const TAB =
  'inline-flex h-9 shrink-0 items-center rounded-lg px-3 font-medium text-muted-foreground no-underline hover:text-foreground pointer-coarse:h-11';
const TAB_ACTIVE = 'bg-primary/14 text-primary hover:text-primary';
/** The current page, when it is one of the menu's links. */
const MENU_LINK = 'aria-[current=page]:font-semibold aria-[current=page]:text-primary';

/**
 * The app header. Below `lg` the two everyday tabs (lists, plan) stay in the
 * header and the ☰ menu lists every page; from `lg` up all tabs fit and the
 * ☰ menu goes away. The avatar menu holds the account: profile and logout.
 */
export function Layout() {
  const t = useT();
  const auth = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  async function onLogout(): Promise<void> {
    await logout();
    await navigate('/login', { replace: true });
  }

  // A single list belongs to the lists page too, unlike the other routes.
  const onLists = pathname === '/' || pathname.startsWith('/lists/');
  const pages = [
    { to: '/plan', label: t.nav.plan },
    { to: '/stores', label: t.nav.stores },
    { to: '/import', label: t.nav.import },
    { to: '/stats', label: t.nav.stats },
    ...(auth.user?.isAdmin === true ? [{ to: '/settings', label: t.nav.settings }] : []),
  ];
  const tabClass = ({ isActive }: { isActive: boolean }) => cn(TAB, isActive && TAB_ACTIVE);

  return (
    <div className="flex min-h-dvh flex-col">
      {/* Above positioned content (tiles), below the drawer backdrop (z-5). */}
      <header className="sticky top-0 z-4 flex items-center gap-1.5 border-0 border-b border-border bg-card px-2 py-2 pt-[calc(0.5rem+env(safe-area-inset-top,0px))] sm:gap-3 sm:px-4">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground lg:hidden"
                aria-label={t.nav.menu}
              />
            }
          >
            <MenuIcon className="size-5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-auto min-w-48">
            <DropdownMenuItem
              className={MENU_LINK}
              render={<Link to="/" aria-current={onLists ? 'page' : undefined} />}
            >
              {t.nav.lists}
            </DropdownMenuItem>
            {pages.map((page) => (
              <DropdownMenuItem
                key={page.to}
                className={MENU_LINK}
                render={<NavLink to={page.to} />}
              >
                {page.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="inline-flex shrink-0 items-center gap-2 text-xl font-bold text-primary">
          <img className="size-[1.5em]" src="/icon.svg" alt="" />
          {/* The logo alone carries the brand on phones. */}
          <span className="hidden sm:inline">{t.appName}</span>
        </span>
        <nav className="flex min-w-0 flex-1 gap-1">
          <Link
            to="/"
            className={tabClass({ isActive: onLists })}
            aria-current={onLists ? 'page' : undefined}
          >
            {t.nav.lists}
          </Link>
          {pages.map((page, index) => (
            <NavLink
              key={page.to}
              to={page.to}
              // The plan stays a tab on phones; the rest only fits from `lg` up.
              className={(state) => cn(tabClass(state), index > 0 && 'hidden lg:inline-flex')}
            >
              {page.label}
            </NavLink>
          ))}
        </nav>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                className="shrink-0 gap-2 px-1.5 font-normal text-muted-foreground sm:px-2"
                aria-label={t.nav.account}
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
          <DropdownMenuContent align="end" className="w-auto min-w-40">
            {auth.user !== undefined && (
              <DropdownMenuItem className={MENU_LINK} render={<NavLink to="/profile" />}>
                {t.profile.title}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => void onLogout()}>{t.common.logout}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {/* The weekly plan gets the full width: the week reads at a glance. */}
      <main className="mx-auto w-full max-w-[44rem] flex-1 p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] has-[>[data-plan-page]]:max-w-[90rem]">
        <Outlet />
      </main>
    </div>
  );
}
