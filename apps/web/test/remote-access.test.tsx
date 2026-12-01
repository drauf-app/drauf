import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RemoteAccess } from '../src/components/RemoteAccess';
import { fakeResponse, stubFetch } from './fake-fetch';

const status = {
  enabled: true,
  running: true,
  signal: 'registered',
  instanceId: 'i'.repeat(22),
  connectedDevices: 0,
};

const pairing = {
  v: 1,
  type: 'drauf-remote',
  instance: 'i'.repeat(22),
  device: 'device-1',
  psk: 'k'.repeat(43),
  signalUrl: 'wss://relay.example/v1',
  iceServers: [{ urls: ['stun:stun.example:3478'] }],
};

describe('RemoteAccess (#142)', () => {
  it('explains itself when the feature is off', async () => {
    stubFetch((url) => {
      if (url === '/api/admin/remote/status')
        return fakeResponse(200, { ...status, enabled: false, instanceId: null });
      return undefined;
    });
    render(<RemoteAccess />);
    expect(await screen.findByText(/REMOTE_ENABLED/)).toBeDefined();
  });

  it('renders nothing when the status request fails', async () => {
    stubFetch(() => undefined);
    const { container } = render(<RemoteAccess />);
    await screen.findByText('Fernzugriff (iOS-App)', undefined, { timeout: 50 }).catch(() => {});
    expect(container.textContent).toBe('');
  });

  it('pairs a device and shows the QR code exactly once', async () => {
    const posts: string[] = [];
    let devices: unknown[] = [];
    stubFetch((url, init) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/admin/remote/status') return fakeResponse(200, status);
      if (url === '/api/admin/remote/devices' && method === 'GET')
        return fakeResponse(200, devices);
      if (url === '/api/admin/remote/devices' && method === 'POST') {
        posts.push(String(init?.body));
        devices = [
          {
            id: 'device-1',
            name: 'Testphone',
            createdAt: '2026-12-01T10:00:00.000Z',
            lastSeenAt: null,
            connected: false,
          },
        ];
        return fakeResponse(201, { device: devices[0], pairing });
      }
      return undefined;
    });
    render(<RemoteAccess />);
    const user = userEvent.setup();

    expect(await screen.findByText('Noch keine gekoppelten Geräte.')).toBeDefined();

    await user.type(await screen.findByLabelText(/Gerätename/), 'Testphone');
    await user.click(screen.getByRole('button', { name: 'Gerät koppeln' }));

    expect(JSON.parse(posts[0] ?? '{}')).toEqual({ name: 'Testphone' });
    const qr = (await screen.findByAltText(/Kopplungs-QR-Code: Testphone/)) as HTMLImageElement;
    expect(qr.src.startsWith('data:image/svg+xml')).toBe(true);
    expect(screen.getByText(/nur einmal angezeigt/)).toBeDefined();

    // The name shows in the device list and above the QR code.
    expect(screen.getAllByText('Testphone').length).toBe(2);
    await user.click(screen.getByRole('button', { name: 'Fertig' }));
    expect(screen.queryByAltText(/Kopplungs-QR-Code/)).toBeNull();
  });

  it('revokes a device after confirmation', async () => {
    const deletes: string[] = [];
    let devices: unknown[] = [
      {
        id: 'device-1',
        name: 'Altes iPad',
        createdAt: '2026-12-01T10:00:00.000Z',
        lastSeenAt: '2026-12-01T11:00:00.000Z',
        connected: true,
      },
    ];
    stubFetch((url, init) => {
      const method = init?.method ?? 'GET';
      if (url === '/api/admin/remote/status') return fakeResponse(200, status);
      if (url === '/api/admin/remote/devices' && method === 'GET')
        return fakeResponse(200, devices);
      if (url === '/api/admin/remote/devices/device-1' && method === 'DELETE') {
        deletes.push(url);
        devices = [];
        return fakeResponse(204, null);
      }
      return undefined;
    });
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
    render(<RemoteAccess />);
    const user = userEvent.setup();

    // One "Verbunden" pill for the relay, one for the connected device.
    expect(await screen.findAllByText('Verbunden')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Entfernen: Altes iPad' }));
    expect(deletes).toEqual(['/api/admin/remote/devices/device-1']);
    expect(await screen.findByText('Noch keine gekoppelten Geräte.')).toBeDefined();
  });

  describe('TURN health (#147)', () => {
    function stubStatus(turn: unknown) {
      stubFetch((url) => {
        if (url === '/api/admin/remote/status') return fakeResponse(200, { ...status, turn });
        if (url === '/api/admin/remote/devices') return fakeResponse(200, []);
        return undefined;
      });
    }

    it('shows a failing mint with its cause and what to check', async () => {
      stubStatus({
        state: 'failing',
        lastMintAt: null,
        lastError: 'credential mint failed with status 401',
        lastErrorAt: '2026-12-01T12:00:00.000Z',
      });
      render(<RemoteAccess />);

      expect(await screen.findByText('Fehler')).toBeDefined();
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('REMOTE_TURN_CF_API_TOKEN');
      expect(alert.textContent).toContain('credential mint failed with status 401');
    });

    it('shows a healthy relay without any warning', async () => {
      stubStatus({
        state: 'ok',
        lastMintAt: '2026-12-01T12:00:00.000Z',
        lastError: null,
        lastErrorAt: null,
      });
      render(<RemoteAccess />);

      expect(await screen.findByText('Bereit')).toBeDefined();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('leaves the row out for servers that do not report it', async () => {
      stubFetch((url) => {
        if (url === '/api/admin/remote/status') return fakeResponse(200, status);
        if (url === '/api/admin/remote/devices') return fakeResponse(200, []);
        return undefined;
      });
      render(<RemoteAccess />);

      expect(await screen.findByText('Noch keine gekoppelten Geräte.')).toBeDefined();
      expect(screen.queryByText('TURN-Relay (Mobilfunk)')).toBeNull();
    });
  });
});
