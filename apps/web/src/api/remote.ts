import { apiFetch, apiJson } from '../auth/store';

/** Remote access for the iOS app (#142); admin, session-only. */

export interface RemoteStatus {
  enabled: boolean;
  running: boolean;
  signal: 'stopped' | 'connecting' | 'registered' | 'waiting';
  instanceId: string | null;
  connectedDevices: number;
  /** TURN credential health (#147); absent on older servers. */
  turn?: TurnHealth;
}

export interface TurnHealth {
  state: 'unconfigured' | 'unknown' | 'ok' | 'failing';
  lastMintAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
}

export interface RemoteDevice {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
  connected: boolean;
}

/** QR payload; contains the device's pre-shared key, shown exactly once. */
export interface RemotePairing {
  v: number;
  type: string;
  instance: string;
  device: string;
  psk: string;
  signalUrl: string;
  iceServers: { urls: string[]; username?: string; credential?: string }[];
}

export function fetchRemoteStatus(): Promise<RemoteStatus> {
  return apiJson<RemoteStatus>('/api/admin/remote/status');
}

export function fetchRemoteDevices(): Promise<RemoteDevice[]> {
  return apiJson<RemoteDevice[]>('/api/admin/remote/devices');
}

export function pairRemoteDevice(
  name: string,
): Promise<{ device: RemoteDevice; pairing: RemotePairing }> {
  return apiJson<{ device: RemoteDevice; pairing: RemotePairing }>('/api/admin/remote/devices', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export async function revokeRemoteDevice(id: string): Promise<void> {
  await apiFetch(`/api/admin/remote/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
