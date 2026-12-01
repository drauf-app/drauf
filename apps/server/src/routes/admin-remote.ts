import type { FastifyPluginAsync } from 'fastify';
import type { AuthGuards } from '../auth/guard.js';
import type { Database } from '../db/index.js';
import {
  createRemoteDevice,
  deleteRemoteDevice,
  getRemoteDevice,
  listRemoteDevices,
} from '../db/repositories.js';
import type { RemoteDevice } from '../db/schema/types.js';
import { generatePsk, type RemoteService } from '../remote/service.js';

const createBody = {
  type: 'object',
  required: ['name'],
  properties: { name: { type: 'string', minLength: 1, maxLength: 64 } },
  additionalProperties: false,
} as const;

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', minLength: 1, maxLength: 64 } },
  additionalProperties: false,
} as const;

function publicDevice(device: RemoteDevice, remote: RemoteService) {
  return {
    id: device.id,
    name: device.name,
    createdAt: device.createdAt.toISOString(),
    lastSeenAt: device.lastSeenAt?.toISOString() ?? null,
    connected: remote.isConnected(device.id),
  };
}

/**
 * Remote-access administration (#142): status, paired devices, pairing.
 * Session-only (API tokens are refused by the authenticate guard) and
 * admin-only — the pairing payload contains the device's pre-shared key.
 */
export function adminRemoteRoutes(
  remote: RemoteService,
  database: Database,
  guards: AuthGuards,
): FastifyPluginAsync {
  return async (app) => {
    app.addHook('preHandler', guards.authenticate);
    app.addHook('preHandler', guards.requireAdmin);

    app.get('/status', async () => remote.status());

    app.get('/devices', async () => {
      const devices = await listRemoteDevices(database);
      return devices.map((device) => publicDevice(device, remote));
    });

    app.post<{ Body: { name: string } }>(
      '/devices',
      { schema: { body: createBody } },
      async (request, reply) => {
        if (!remote.enabled) {
          return reply.code(409).send({ error: 'remote_disabled' });
        }
        const device = await createRemoteDevice(database, {
          name: request.body.name.trim(),
          psk: generatePsk(),
        });
        // The pairing payload (with the PSK) is returned exactly once, here.
        const pairing = await remote.pairingPayload(device);
        return reply.code(201).send({ device: publicDevice(device, remote), pairing });
      },
    );

    app.delete<{ Params: { id: string } }>(
      '/devices/:id',
      { schema: { params: idParams } },
      async (request, reply) => {
        const device = await getRemoteDevice(database, request.params.id);
        if (device === undefined) {
          return reply.code(404).send({ error: 'not_found' });
        }
        // Drop the live session first so a revoked phone is cut off at once.
        remote.disconnectDevice(device.id);
        await deleteRemoteDevice(database, device.id);
        return reply.code(204).send();
      },
    );
  };
}
