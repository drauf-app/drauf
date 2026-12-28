import { generate } from 'lean-qr';
import { toSvgDataURL } from 'lean-qr/extras/svg';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  fetchRemoteDevices,
  fetchRemoteStatus,
  pairRemoteDevice,
  type RemoteDevice,
  type RemotePairing,
  type RemoteStatus,
  revokeRemoteDevice,
  type TurnHealth,
} from '../api/remote';
import { useT } from '../i18n';
import { TrashIcon } from './icons';

/** Rows of the settings card, matching the settings page. */
const ROW =
  'm-0 flex min-h-11 flex-row items-center justify-between gap-3 border-0 border-t border-border px-4 py-2.5 text-base text-foreground first:border-t-0';
const MUTED = 'text-xs text-muted-foreground italic';

type Tone = 'online' | 'offline' | 'failing';

/** Status pill: a dot plus label, tinted from its text colour. */
function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      data-tone={tone}
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold whitespace-nowrap',
        tone === 'online' && 'bg-primary/12 text-primary dark:bg-primary/20',
        tone === 'offline' && 'bg-muted text-muted-foreground',
        tone === 'failing' && 'bg-destructive/10 text-destructive dark:bg-destructive/20',
      )}
    >
      <span aria-hidden="true" className="size-2 rounded-full bg-current" />
      {children}
    </span>
  );
}

/**
 * TURN relaying (#147): without it, phones on mobile data behind carrier NAT
 * cannot connect, while home WiFi keeps working. A failing credential mint
 * used to show up only in the server log.
 */
function TurnRow({ turn }: { turn: TurnHealth }) {
  const t = useT();
  const label = {
    ok: t.settings.remoteTurnOk,
    unknown: t.settings.remoteTurnUnknown,
    unconfigured: t.settings.remoteTurnUnconfigured,
    failing: t.settings.remoteTurnFailing,
  }[turn.state];
  const tone: Tone =
    turn.state === 'ok' ? 'online' : turn.state === 'failing' ? 'failing' : 'offline';
  return (
    <>
      <p className={ROW}>
        <span className="min-w-0">{t.settings.remoteTurn}</span>
        <StatusPill tone={tone}>{label}</StatusPill>
      </p>
      {turn.state === 'failing' && (
        <p className="m-0 px-4 pb-3 text-sm text-destructive" role="alert">
          {t.settings.remoteTurnFailingHint}
          {turn.lastError !== null && (
            <>
              {' '}
              <code className="break-words">{turn.lastError}</code>
              {turn.lastErrorAt !== null && ` (${new Date(turn.lastErrorAt).toLocaleString()})`}
            </>
          )}
        </p>
      )}
    </>
  );
}

/**
 * Remote-access section of the admin settings (#142): relay status, paired
 * devices, and pairing via QR code. The QR payload carries the device's
 * pre-shared key and is rendered exactly once, right after pairing; it never
 * leaves the page except through the camera that scans it.
 */
export function RemoteAccess() {
  const t = useT();
  const [status, setStatus] = useState<RemoteStatus>();
  const [devices, setDevices] = useState<RemoteDevice[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [pairing, setPairing] = useState<{ name: string; payload: RemotePairing }>();

  useEffect(() => {
    let cancelled = false;
    fetchRemoteStatus()
      .then((result) => {
        if (cancelled) {
          return;
        }
        setStatus(result);
        if (result.enabled) {
          void fetchRemoteDevices().then((list) => {
            if (!cancelled) setDevices(list);
          });
        }
      })
      .catch(() => {
        // Older server or request failure: show nothing rather than noise.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (status === undefined) {
    return null;
  }

  async function onPair(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const deviceName = name.trim();
    if (deviceName === '') {
      return;
    }
    setError(false);
    setBusy(true);
    try {
      const created = await pairRemoteDevice(deviceName);
      setPairing({ name: created.device.name, payload: created.pairing });
      setDevices(await fetchRemoteDevices());
      setName('');
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  function onRevoke(device: RemoteDevice): void {
    if (!window.confirm(t.settings.remoteRevokeConfirm)) {
      return;
    }
    setError(false);
    revokeRemoteDevice(device.id)
      .then(() => fetchRemoteDevices())
      .then(setDevices)
      .catch(() => setError(true));
  }

  return (
    <>
      <h2 className="mt-8 mb-2 text-lg font-semibold">{t.settings.remoteSection}</h2>
      {!status.enabled ? (
        <p className="mt-0 mb-3 text-sm text-muted-foreground">{t.settings.remoteDisabled}</p>
      ) : (
        <div className="mb-5 overflow-hidden rounded-lg border border-border bg-card">
          <p className={ROW}>
            <span className="min-w-0">{t.settings.remoteRelay}</span>
            <StatusPill tone={status.signal === 'registered' ? 'online' : 'offline'}>
              {status.signal === 'registered'
                ? t.settings.remoteRelayConnected
                : t.settings.remoteRelayConnecting}
            </StatusPill>
          </p>
          {status.turn !== undefined && <TurnRow turn={status.turn} />}

          {devices.length === 0 ? (
            <p className={cn(ROW, 'text-muted-foreground')}>{t.settings.remoteNoDevices}</p>
          ) : (
            <ul className="m-0 list-none border-0 border-t border-border p-0 first:border-t-0">
              {devices.map((device) => (
                <li key={device.id} className={cn(ROW, 'pr-2')}>
                  <span className="flex min-w-0 flex-col items-start gap-1">
                    <span className="max-w-full truncate">{device.name}</span>
                    {device.connected ? (
                      <StatusPill tone="online">{t.settings.remoteConnected}</StatusPill>
                    ) : (
                      <span className={MUTED}>
                        {device.lastSeenAt === null
                          ? t.settings.remoteNeverSeen
                          : `${t.settings.remoteLastSeen} ${new Date(device.lastSeenAt).toLocaleDateString()}`}
                      </span>
                    )}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-destructive"
                    onClick={() => onRevoke(device)}
                    aria-label={`${t.settings.remoteRevoke}: ${device.name}`}
                  >
                    <TrashIcon />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <form
            className="m-0 flex flex-row flex-wrap items-center gap-2 border-0 border-t border-border px-4 py-3"
            onSubmit={(event) => void onPair(event)}
          >
            <Input
              type="text"
              className="w-auto min-w-0 flex-1"
              value={name}
              maxLength={64}
              placeholder={t.settings.remoteDeviceName}
              aria-label={t.settings.remoteDeviceName}
              onChange={(event) => setName(event.target.value)}
            />
            <Button type="submit" disabled={busy || name.trim() === ''}>
              {t.settings.remotePairAction}
            </Button>
          </form>

          {pairing !== undefined && (
            <div className="flex flex-col items-start gap-2.5 border-0 border-t border-border px-4 py-3 text-base text-foreground">
              <p className="m-0">
                <strong>{pairing.name}</strong> — {t.settings.remoteScanHint}
              </p>
              <img
                src={toSvgDataURL(generate(JSON.stringify(pairing.payload)), {
                  on: '#000000',
                  off: '#ffffff',
                  pad: 4,
                })}
                alt={`${t.settings.remoteQrAlt}: ${pairing.name}`}
                width={240}
                height={240}
                // The quiet zone must stay light in dark mode too, or scanners fail.
                className="rounded-lg bg-white"
              />
              <p className="m-0 text-sm text-muted-foreground">{t.settings.remoteQrOnce}</p>
              <Button variant="outline" onClick={() => setPairing(undefined)}>
                {t.settings.remoteQrDone}
              </Button>
            </div>
          )}

          {error && <p className="m-0 px-4 pb-3 text-sm text-destructive">{t.common.error}</p>}
        </div>
      )}
    </>
  );
}
