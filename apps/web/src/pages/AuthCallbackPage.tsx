import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { exchangeOidcCode } from '../auth/store';
import { useT } from '../i18n';

/** Landing page for the server's OIDC callback redirect (?login_code=…). */
export function AuthCallbackPage() {
  const t = useT();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    // The login code is one-time; guard against StrictMode's double effect.
    if (started.current) {
      return;
    }
    started.current = true;
    const code = new URLSearchParams(window.location.search).get('login_code');
    if (code === null) {
      void navigate('/login', { replace: true });
      return;
    }
    exchangeOidcCode(code)
      .then(() => navigate('/', { replace: true }))
      .catch(() => setFailed(true));
  }, [navigate]);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background p-4">
      {failed ? (
        <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
          <p className="m-0 text-sm text-destructive">{t.authCallback.failed}</p>
          <Link
            to="/login"
            className={cn(buttonVariants({ variant: 'outline' }), 'text-foreground no-underline')}
          >
            {t.authCallback.backToLogin}
          </Link>
        </div>
      ) : (
        <p className="m-0 text-muted-foreground">{t.authCallback.completing}</p>
      )}
    </div>
  );
}
