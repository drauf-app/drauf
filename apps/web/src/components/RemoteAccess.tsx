import { generate } from 'lean-qr';
import { toSvgDataURL } from 'lean-qr/extras/svg';
import { type FormEvent, useEffect, useState } from 'react';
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
  const tone = turn.state === 'ok' ? 'online' : turn.state === 'failing' ? 'failing' : 'offline';
  return (
    <>
      <p className="setting-row">
        <span className="setting-label">{t.settings.remoteTurn}</span>
        <span className={`remote-status ${tone}`}>{label}</span>
      </p>
      {turn.state === 'failing' && (
        <p className="remote-turn-error" role="alert">
          {t.settings.remoteTurnFailingHint}
          {turn.lastError !== null && (
            <>
              {' '}
              <code>{turn.lastError}</code>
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
      <h2>{t.settings.remoteSection}</h2>
      {!status.enabled ? (
        <p className="placeholder">{t.settings.remoteDisabled}</p>
      ) : (
        <div className="settings-group">
          <p className="setting-row">
            <span className="setting-label">{t.settings.remoteRelay}</span>
            <span
              className={`remote-status ${status.signal === 'registered' ? 'online' : 'offline'}`}
            >
              {status.signal === 'registered'
                ? t.settings.remoteRelayConnected
                : t.settings.remoteRelayConnecting}
            </span>
          </p>
          {status.turn !== undefined && <TurnRow turn={status.turn} />}

          {devices.length === 0 ? (
            <p className="placeholder">{t.settings.remoteNoDevices}</p>
          ) : (
            <ul className="remote-devices">
              {devices.map((device) => (
                <li key={device.id} className="setting-row">
                  <span className="setting-label">
                    {device.name}
                    {device.connected ? (
                      <span className="remote-status online">{t.settings.remoteConnected}</span>
                    ) : (
                      <span className="setting-locked">
                        {device.lastSeenAt === null
                          ? t.settings.remoteNeverSeen
                          : `${t.settings.remoteLastSeen} ${new Date(device.lastSeenAt).toLocaleDateString()}`}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => onRevoke(device)}
                    aria-label={`${t.settings.remoteRevoke}: ${device.name}`}
                  >
                    {t.settings.remoteRevoke}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <form className="remote-pair" onSubmit={(event) => void onPair(event)}>
            <input
              type="text"
              value={name}
              maxLength={64}
              placeholder={t.settings.remoteDeviceName}
              aria-label={t.settings.remoteDeviceName}
              onChange={(event) => setName(event.target.value)}
            />
            <button type="submit" className="primary" disabled={busy || name.trim() === ''}>
              {t.settings.remotePairAction}
            </button>
          </form>

          {pairing !== undefined && (
            <div className="remote-qr">
              <p>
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
              />
              <p className="placeholder">{t.settings.remoteQrOnce}</p>
              <button type="button" onClick={() => setPairing(undefined)}>
                {t.settings.remoteQrDone}
              </button>
            </div>
          )}

          {error && <p className="error">{t.common.error}</p>}
        </div>
      )}
    </>
  );
}
