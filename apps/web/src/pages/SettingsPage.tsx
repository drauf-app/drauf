import { type FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { deleteIcon, uploadIcon } from '../api/admin-icons';
import { fetchSettings, type InstanceSetting, updateSetting } from '../api/settings';
import { fetchVersion, releasesUrl, type ServerVersion } from '../api/version';
import { ApiError, apiJson } from '../auth/store';
import { ItemIcon } from '../components/ItemIcon';
import { CloseIcon } from '../components/icons';
import { RemoteAccess } from '../components/RemoteAccess';
import { useT } from '../i18n';
import { refreshIconRegistry, useIconRegistry } from '../lib/icon-registry';

const PROVIDER_PREFIX = 'import.provider.';

/** Settings grouped in one card, one row per setting (iOS grouped list). */
const GROUP = 'mb-5 overflow-hidden rounded-lg border border-border bg-card';
const ROW =
  'm-0 flex min-h-11 flex-row items-center justify-between gap-3 border-0 border-t border-border px-4 py-2.5 text-base text-foreground first:border-t-0';
/** The setting's name with an optional "locked" hint below it. */
const ROW_LABEL = 'flex min-w-0 flex-col gap-0.5';
const LOCKED = 'text-xs text-muted-foreground italic';
const SECTION_TITLE = 'mt-8 mb-2 text-lg font-semibold';

function providerLabel(setting: InstanceSetting): string {
  const id = setting.key.slice(PROVIDER_PREFIX.length);
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/**
 * Admin-managed runtime settings (#73). Environment-pinned settings render
 * disabled with a hint — the environment stays the single source of truth
 * for anything it sets.
 */
export function SettingsPage() {
  const t = useT();
  const registry = useIconRegistry();
  const [settings, setSettings] = useState<InstanceSetting[]>();
  const [error, setError] = useState(false);
  const [iconFile, setIconFile] = useState<File>();
  const [iconKey, setIconKey] = useState('');
  const [iconBusy, setIconBusy] = useState(false);
  const [iconError, setIconError] = useState<string>();
  const [version, setVersion] = useState<ServerVersion>();
  const [update, setUpdate] = useState<UpdateState>();
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchVersion().then((result) => {
      if (!cancelled) setVersion(result);
    });
    apiJson<UpdateState>('/api/admin/settings/update-check')
      .then((state) => {
        if (!cancelled) setUpdate(state);
      })
      .catch(() => {});
    fetchSettings()
      .then((result) => {
        if (!cancelled) setSettings(result);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function save(key: string, value: boolean | string): void {
    setError(false);
    updateSetting(key, value)
      .then((updated) => {
        setSettings((previous) =>
          (previous ?? []).map((item) => (item.key === updated.key ? updated : item)),
        );
        if (key === 'icons.pack') {
          // Icons on this page (and everywhere) follow the new pack right away.
          void refreshIconRegistry();
        }
      })
      .catch(() => setError(true));
  }

  function iconErrorMessage(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.status === 413) {
        return t.settings.iconsErrors.too_large;
      }
      const known = t.settings.iconsErrors[err.code as keyof typeof t.settings.iconsErrors];
      if (known !== undefined) {
        return known;
      }
    }
    return t.common.error;
  }

  async function onIconUpload(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = event.currentTarget;
    if (iconFile === undefined || iconKey.trim() === '') {
      return;
    }
    const ext = (iconFile.name.split('.').pop() ?? '').toLowerCase();
    const key = iconKey.trim();
    // The filename is the icon key: replacing changes what every assigned
    // item shows, so ask first (#84).
    if (
      registry.icons.some((icon) => icon.id === `custom:${key}`) &&
      !window.confirm(t.settings.iconsReplaceConfirm)
    ) {
      return;
    }
    setIconError(undefined);
    setIconBusy(true);
    try {
      await uploadIcon(`${key}.${ext}`, iconFile);
      await refreshIconRegistry();
      setIconFile(undefined);
      setIconKey('');
      form.reset();
    } catch (err) {
      setIconError(iconErrorMessage(err));
    } finally {
      setIconBusy(false);
    }
  }

  function onIconDelete(iconUrl: string): void {
    if (!window.confirm(t.settings.iconsDeleteConfirm)) {
      return;
    }
    const filename = iconUrl.split('/').pop() ?? '';
    setIconError(undefined);
    deleteIcon(filename)
      .then(() => refreshIconRegistry())
      .catch((err) => setIconError(iconErrorMessage(err)));
  }

  if (settings === undefined) {
    return (
      <p className={error ? 'text-sm text-destructive' : 'text-muted-foreground'}>
        {error ? t.common.error : t.common.loading}
      </p>
    );
  }

  const providers = settings.filter((setting) => setting.key.startsWith(PROVIDER_PREFIX));
  const updatesToggle = settings.find((setting) => setting.key === 'updates.check');

  function checkNow(): void {
    setChecking(true);
    apiJson<UpdateState>('/api/admin/settings/update-check', { method: 'POST' })
      .then(setUpdate)
      .catch(() => setError(true))
      .finally(() => setChecking(false));
  }
  const categorizeEnabled = settings.find((setting) => setting.key === 'categorize.enabled');
  const categorizeModel = settings.find((setting) => setting.key === 'categorize.model');
  const iconsPack = settings.find((setting) => setting.key === 'icons.pack');

  function renderToggle(setting: InstanceSetting, label: string) {
    const locked = setting.envLock !== undefined;
    return (
      // biome-ignore lint/a11y/noLabelWithoutControl: the Switch renders the control.
      <label key={setting.key} className={ROW}>
        <span className={ROW_LABEL}>
          {label}
          {locked && <span className={LOCKED}>{t.settings.lockedByEnv}</span>}
        </span>
        <Switch
          checked={setting.effective === true}
          disabled={locked}
          onCheckedChange={(checked) => save(setting.key, checked)}
        />
      </label>
    );
  }

  return (
    <section>
      <h1 className="mt-1 mb-3 text-3xl font-bold">{t.settings.title}</h1>
      <p className="mt-0 mb-3 text-sm text-muted-foreground">{t.settings.intro}</p>

      <h2 className={SECTION_TITLE}>{t.settings.importSection}</h2>
      <div className={GROUP}>
        {providers.map((setting) => renderToggle(setting, providerLabel(setting)))}
      </div>

      <h2 className={SECTION_TITLE}>{t.settings.categorizeSection}</h2>
      {categorizeEnabled !== undefined && categorizeEnabled.envLock === false ? (
        <p className="mt-0 mb-3 text-sm text-muted-foreground">
          {t.settings.categorizeUnconfigured}
        </p>
      ) : (
        <div className={GROUP}>
          {categorizeEnabled !== undefined &&
            renderToggle(categorizeEnabled, t.settings.categorizeEnabled)}
          {categorizeModel !== undefined && (
            // biome-ignore lint/a11y/noLabelWithoutControl: the Input inside is the control.
            <label className={`${ROW} flex-wrap`}>
              <span className={ROW_LABEL}>
                {t.settings.categorizeModel}
                {categorizeModel.envLock !== undefined && (
                  <span className={LOCKED}>{t.settings.lockedByEnv}</span>
                )}
              </span>
              <Input
                type="text"
                className="w-auto min-w-0 max-w-56 flex-1"
                defaultValue={String(categorizeModel.effective)}
                maxLength={100}
                disabled={categorizeModel.envLock !== undefined}
                onBlur={(event) => {
                  const value = event.target.value.trim();
                  if (value !== '' && value !== String(categorizeModel.effective)) {
                    save(categorizeModel.key, value);
                  }
                }}
              />
            </label>
          )}
        </div>
      )}

      {iconsPack !== undefined && (
        <>
          <h2 className={SECTION_TITLE}>{t.settings.iconsSection}</h2>
          <div className={GROUP}>
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the select inside is the control. */}
            <label className={ROW}>
              <span className={ROW_LABEL}>
                {t.settings.iconsPack}
                {iconsPack.envLock !== undefined && (
                  <span className={LOCKED}>{t.settings.lockedByEnv}</span>
                )}
              </span>
              <NativeSelect
                value={String(iconsPack.effective)}
                disabled={iconsPack.envLock !== undefined}
                onChange={(event) => save(iconsPack.key, event.target.value)}
              >
                {(iconsPack.values ?? []).map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {t.settings.packNames[value as keyof typeof t.settings.packNames] ?? value}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>

            <form
              className="m-0 flex flex-col gap-2 border-0 border-t border-border px-4 py-3 text-base text-foreground"
              onSubmit={(event) => void onIconUpload(event)}
            >
              <span>{t.settings.iconsUpload}</span>
              <div className="flex flex-row flex-wrap items-center gap-2">
                <Input
                  type="file"
                  className="w-full min-w-0 file:mr-3 sm:w-auto sm:flex-1"
                  accept=".svg,.png,.webp"
                  aria-label={t.settings.iconsFile}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    setIconFile(file);
                    if (file !== undefined && iconKey === '') {
                      setIconKey(
                        file.name
                          .replace(/\.(svg|png|webp)$/i, '')
                          .replaceAll(/[^A-Za-z0-9._-]/g, '-')
                          .replace(/^[^A-Za-z0-9]+/, ''),
                      );
                    }
                  }}
                />
                <Input
                  type="text"
                  className="w-auto min-w-0 flex-1 sm:max-w-44"
                  value={iconKey}
                  maxLength={48}
                  placeholder={t.settings.iconsKey}
                  aria-label={t.settings.iconsKey}
                  pattern="[A-Za-z0-9][A-Za-z0-9._-]*"
                  onChange={(event) => setIconKey(event.target.value)}
                />
                <Button type="submit" disabled={iconBusy}>
                  {t.settings.iconsUploadAction}
                </Button>
              </div>
              {iconError !== undefined && (
                <p className="m-0 text-sm text-destructive">{iconError}</p>
              )}
            </form>

            {registry.icons.length === 0 ? (
              <p className={`${ROW} text-muted-foreground`}>{t.settings.iconsEmpty}</p>
            ) : (
              <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 border-0 border-t border-border px-4 py-2 pr-2">
                {registry.icons.map((icon) => (
                  <li key={icon.id} className="flex min-w-0 items-center gap-1.5">
                    <ItemIcon icon={icon.id} />
                    <code className="truncate text-xs text-muted-foreground">{icon.id}</code>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-destructive"
                      aria-label={`${t.settings.iconsDelete}: ${icon.id}`}
                      onClick={() => onIconDelete(icon.url)}
                    >
                      <CloseIcon />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      <h2 className={SECTION_TITLE}>{t.settings.catalogSection}</h2>
      <div className={GROUP}>
        <p className={ROW}>
          <span className="min-w-0">{t.settings.catalogIntro}</span>
          <Link to="/settings/items" className="shrink-0 font-medium text-primary">
            {t.settings.catalogLink}
          </Link>
        </p>
      </div>

      <RemoteAccess />

      <h2 className={SECTION_TITLE}>{t.settings.updatesSection}</h2>
      <div className={GROUP}>
        {version !== undefined && (
          <p className={ROW}>
            <span>{t.settings.versionLabel}</span>
            <a
              className="text-primary"
              href={releasesUrl(version.version)}
              target="_blank"
              rel="noreferrer"
            >
              {version.version}
              {version.commit !== null ? ` (${version.commit.slice(0, 7)})` : ''}
            </a>
          </p>
        )}
        {updatesToggle !== undefined && renderToggle(updatesToggle, t.settings.updatesToggle)}
        <div className={`${ROW} flex-wrap`}>
          <Button variant="outline" disabled={checking} onClick={checkNow}>
            {t.settings.checkNow}
          </Button>
          {update?.result != null &&
            (update.result.updateAvailable ? (
              <a
                className="text-sm font-semibold text-primary"
                href={update.result.latestUrl}
                target="_blank"
                rel="noreferrer"
              >
                {update.result.latestVersion} {t.settings.updateAvailable}
              </a>
            ) : (
              <span className={LOCKED}>{t.settings.upToDate}</span>
            ))}
        </div>
      </div>

      {error && <p className="text-sm text-destructive">{t.common.error}</p>}
    </section>
  );
}

interface UpdateState {
  enabled: boolean;
  result: {
    currentVersion: string;
    latestVersion: string;
    latestUrl: string;
    updateAvailable: boolean;
    checkedAt: string;
  } | null;
}
