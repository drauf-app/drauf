import { API_TOKEN_NAME_MAX_LENGTH, API_TOKEN_SCOPES, type ApiTokenScope } from '@drauf/shared';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { changePassword, updateProfile } from '../api/profile';
import { type ApiTokenInfo, createApiToken, listApiTokens, revokeApiToken } from '../api/tokens';
import { ApiError, setCurrentUser, useAuth } from '../auth/store';
import { Avatar } from '../components/Avatar';
import { useT } from '../i18n';

/** Per-user settings behind the header's user link (#98). */
export function ProfilePage() {
  const t = useT();
  const auth = useAuth();
  const user = auth.user;
  if (user === undefined) {
    return null;
  }

  return (
    <section className="mx-auto w-full max-w-xl">
      <h1 className="mt-1 mb-3 text-3xl font-bold">{t.profile.title}</h1>
      <div className="flex min-w-0 items-center gap-4 rounded-lg border border-border bg-card p-4">
        <Avatar name={user.displayName} userId={user.id} url={user.avatarUrl} size="large" />
        <div className="min-w-0">
          <strong className="block truncate text-lg">{user.displayName}</strong>
          <p className="mt-0.5 mb-0 truncate text-sm text-muted-foreground">
            {t.profile.username}: {user.username}
          </p>
        </div>
      </div>
      <DisplayNameForm current={user.displayName} />
      {user.hasPassword && <PasswordForm />}
      <TokensSection />
    </section>
  );
}

/** A section heading below the page title. */
function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="mt-8 mb-2 text-lg font-semibold">{children}</h2>;
}

/** Quiet helper text under a heading. */
function Hint({ children }: { children: ReactNode }) {
  return <p className="mt-0 mb-3 text-sm text-muted-foreground">{children}</p>;
}

/** A form's fields grouped in one card. */
const FORM_CARD = 'flex flex-col gap-3 rounded-lg border border-border bg-card p-4';
/** Stacked field with its caption. */
const FIELD_LABEL = 'flex min-w-0 flex-col gap-1 text-sm text-muted-foreground';
/** Submit button plus the inline status message. */
const ACTIONS = 'flex flex-row flex-wrap items-center gap-3';
const OK_TEXT = 'text-sm text-primary';
const ERROR_TEXT = 'text-sm text-destructive';

const TOKEN_DATE_FORMAT = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

/** API tokens for integrations (#97): create, one-time reveal, revoke. */
function TokensSection() {
  const t = useT();
  const [tokens, setTokens] = useState<ApiTokenInfo[]>([]);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<ApiTokenScope[]>([]);
  const [revealed, setRevealed] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listApiTokens()
      .then(setTokens)
      .catch(() => setFailed(true));
  }, []);

  function toggleScope(scope: ApiTokenScope, checked: boolean): void {
    setScopes((current) =>
      checked ? [...current, scope] : current.filter((entry) => entry !== scope),
    );
  }

  async function onCreate(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setFailed(false);
    try {
      const { token, ...info } = await createApiToken(name.trim(), scopes);
      setTokens((current) => [...current, info]);
      setRevealed({ name: info.name, token });
      setCopied(false);
      setName('');
      setScopes([]);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function onRevoke(id: string): Promise<void> {
    setFailed(false);
    try {
      await revokeApiToken(id);
      setTokens((current) => current.filter((token) => token.id !== id));
    } catch {
      setFailed(true);
    }
  }

  async function onCopy(token: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      // Clipboard unavailable (permissions, http): the token stays selectable.
    }
  }

  return (
    <section>
      <SectionTitle>{t.profile.tokens.title}</SectionTitle>
      <Hint>{t.profile.tokens.intro}</Hint>

      {revealed !== null && (
        <div className="mb-4 flex flex-col gap-2 rounded-lg border border-primary bg-card p-4">
          <strong className="min-w-0 break-words">
            {t.profile.tokens.revealTitle}: {revealed.name}
          </strong>
          <p className="m-0 text-sm text-muted-foreground">{t.profile.tokens.revealHint}</p>
          <code className="rounded-md bg-muted p-2 font-mono text-sm break-all select-all">
            {revealed.token}
          </code>
          <div className={ACTIONS}>
            <Button type="button" variant="secondary" onClick={() => void onCopy(revealed.token)}>
              {t.profile.tokens.copy}
            </Button>
            <Button type="button" variant="outline" onClick={() => setRevealed(null)}>
              {t.profile.tokens.done}
            </Button>
            {copied && <span className={OK_TEXT}>{t.profile.tokens.copied}</span>}
          </div>
        </div>
      )}

      {tokens.length === 0 ? (
        <p className="mt-0 mb-3 text-sm text-muted-foreground">{t.profile.tokens.empty}</p>
      ) : (
        <ul className="m-0 mb-4 list-none overflow-hidden rounded-lg border border-border bg-card p-0">
          {tokens.map((token) => (
            <li
              key={token.id}
              className="flex items-center gap-3 border-0 border-t border-border px-4 py-3 first:border-t-0"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <strong className="truncate">{token.name}</strong>
                <span data-token-scopes="" className="text-sm text-muted-foreground">
                  {token.scopes.map((scope) => t.profile.tokens.scopeLabels[scope]).join(', ')}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t.profile.tokens.created} {TOKEN_DATE_FORMAT.format(new Date(token.createdAt))}
                  {' · '}
                  {t.profile.tokens.lastUsed}{' '}
                  {token.lastUsedAt === null
                    ? t.profile.tokens.never
                    : TOKEN_DATE_FORMAT.format(new Date(token.lastUsedAt))}
                </span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="shrink-0 text-destructive"
                onClick={() => void onRevoke(token.id)}
              >
                {t.profile.tokens.revoke}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <form className={FORM_CARD} onSubmit={(event) => void onCreate(event)}>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the Input inside is the control. */}
        <label className={FIELD_LABEL}>
          {t.profile.tokens.name}
          <Input
            type="text"
            value={name}
            maxLength={API_TOKEN_NAME_MAX_LENGTH}
            placeholder={t.profile.tokens.namePlaceholder}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
          <legend className="mb-1 p-0 text-sm text-muted-foreground">
            {t.profile.tokens.scopes}
          </legend>
          {API_TOKEN_SCOPES.map((scope) => (
            <label
              key={scope}
              className="flex min-h-9 cursor-pointer flex-row items-center gap-2 text-sm text-foreground pointer-coarse:min-h-11"
            >
              <input
                type="checkbox"
                data-slot="token-scope"
                className="size-4 shrink-0 accent-primary"
                checked={scopes.includes(scope)}
                onChange={(event) => toggleScope(scope, event.target.checked)}
              />
              {t.profile.tokens.scopeLabels[scope]}
            </label>
          ))}
        </fieldset>
        <div className={ACTIONS}>
          <Button type="submit" disabled={name.trim() === '' || scopes.length === 0 || busy}>
            {t.profile.tokens.create}
          </Button>
          {failed && <span className={ERROR_TEXT}>{t.common.error}</span>}
        </div>
      </form>
    </section>
  );
}

function DisplayNameForm({ current }: { current: string }) {
  const t = useT();
  const [name, setName] = useState(current);
  const [message, setMessage] = useState<'saved' | 'error' | null>(null);
  const [busy, setBusy] = useState(false);
  const changed = name.trim() !== current && name.trim() !== '';

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const user = await updateProfile(name.trim());
      setCurrentUser(user);
      setName(user.displayName);
      setMessage('saved');
    } catch {
      setMessage('error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={cn(FORM_CARD, 'mt-4')} onSubmit={(event) => void onSubmit(event)}>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the Input inside is the control. */}
      <label className={FIELD_LABEL}>
        {t.profile.displayName}
        <Input
          type="text"
          value={name}
          maxLength={128}
          onChange={(event) => {
            setName(event.target.value);
            setMessage(null);
          }}
        />
      </label>
      <div className={ACTIONS}>
        <Button type="submit" disabled={!changed || busy}>
          {t.common.save}
        </Button>
        {message === 'saved' && <span className={OK_TEXT}>{t.profile.saved}</span>}
        {message === 'error' && <span className={ERROR_TEXT}>{t.common.error}</span>}
      </div>
    </form>
  );
}

function PasswordForm() {
  const t = useT();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setMessage(null);
    setChanged(false);
    if (next !== repeat) {
      setMessage(t.profile.password.mismatch);
      return;
    }
    setBusy(true);
    try {
      await changePassword(current, next);
      setCurrent('');
      setNext('');
      setRepeat('');
      setChanged(true);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      const known = t.profile.password.errors[code as keyof typeof t.profile.password.errors];
      setMessage(known ?? t.common.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <SectionTitle>{t.profile.password.title}</SectionTitle>
      <form className={FORM_CARD} onSubmit={(event) => void onSubmit(event)}>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the Input inside is the control. */}
        <label className={FIELD_LABEL}>
          {t.profile.password.current}
          <Input
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
          />
        </label>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the Input inside is the control. */}
        <label className={FIELD_LABEL}>
          {t.profile.password.new}
          <Input
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(event) => setNext(event.target.value)}
          />
        </label>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the Input inside is the control. */}
        <label className={FIELD_LABEL}>
          {t.profile.password.repeat}
          <Input
            type="password"
            autoComplete="new-password"
            value={repeat}
            onChange={(event) => setRepeat(event.target.value)}
          />
        </label>
        <div className={ACTIONS}>
          <Button type="submit" disabled={current === '' || next === '' || repeat === '' || busy}>
            {t.profile.password.submit}
          </Button>
          {changed && <span className={OK_TEXT}>{t.profile.password.changed}</span>}
          {message !== null && <span className={ERROR_TEXT}>{message}</span>}
        </div>
      </form>
    </section>
  );
}
