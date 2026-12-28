import { type FormEvent, useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { AuthProviders } from '../api/types';
import { ApiError, deviceName, loginLocal, useAuth } from '../auth/store';
import { VersionLine } from '../components/VersionLine';
import { type Messages, useT } from '../i18n';

const KNOWN_LOGIN_ERRORS = [
  'invalid_credentials',
  'account_locked',
  'local_login_disabled',
] as const;
type KnownLoginError = (typeof KNOWN_LOGIN_ERRORS)[number];

function loginErrorMessage(err: unknown, t: Messages): string {
  if (err instanceof ApiError) {
    if ((KNOWN_LOGIN_ERRORS as readonly string[]).includes(err.code)) {
      return t.login.errors[err.code as KnownLoginError];
    }
    return t.login.errors.failed;
  }
  return t.login.errors.network;
}

export function LoginPage() {
  const t = useT();
  const auth = useAuth();
  const navigate = useNavigate();
  const [providers, setProviders] = useState<AuthProviders>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/providers')
      .then((response) => response.json() as Promise<AuthProviders>)
      .then((result) => {
        if (!cancelled) setProviders(result);
      })
      .catch(() => {
        if (!cancelled) setError(t.login.errors.network);
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  if (auth.status === 'signedIn') {
    return <Navigate to="/" replace />;
  }

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await loginLocal(username, password);
      await navigate('/', { replace: true });
    } catch (err) {
      setError(loginErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }

  function startOidcLogin(): void {
    const query = new URLSearchParams({ redirect: '/auth/callback', deviceName: deviceName() });
    window.location.assign(`/api/auth/oidc/login?${query.toString()}`);
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <h1 className="mt-0 mb-1 flex items-center justify-center gap-2 text-2xl font-bold text-primary">
          <img className="size-9" src="/icon.svg" alt="" />
          {t.appName}
        </h1>
        <h2 className="mt-0 mb-6 text-center text-base font-medium text-muted-foreground">
          {t.login.title}
        </h2>
        {providers?.localLogin === true && (
          <form className="flex flex-col gap-3" onSubmit={(event) => void onSubmit(event)}>
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the Input inside is the control. */}
            <label className="flex flex-col gap-1 text-sm text-muted-foreground">
              {t.login.username}
              <Input
                type="text"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </label>
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the Input inside is the control. */}
            <label className="flex flex-col gap-1 text-sm text-muted-foreground">
              {t.login.password}
              <Input
                type="password"
                name="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <Button type="submit" size="lg" className="mt-2 w-full" disabled={busy}>
              {t.login.submit}
            </Button>
          </form>
        )}
        {providers?.localLogin === true && providers.oidc && (
          <div className="my-4 flex items-center gap-3 text-sm text-muted-foreground">
            <span className="h-px flex-1 bg-border" aria-hidden="true" />
            {t.login.or}
            <span className="h-px flex-1 bg-border" aria-hidden="true" />
          </div>
        )}
        {providers?.oidc === true && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="w-full"
            onClick={startOidcLogin}
          >
            {t.login.oidc}
          </Button>
        )}
        {providers !== undefined && !providers.localLogin && !providers.oidc && (
          <p className="mt-0 mb-0 text-sm text-destructive">{t.login.errors.no_methods}</p>
        )}
        {error !== undefined && <p className="mt-3 mb-0 text-sm text-destructive">{error}</p>}
      </div>
      <VersionLine />
    </div>
  );
}
