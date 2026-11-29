import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isValidIconId } from '@drauf/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { AuthGuards } from '../auth/guard.js';
import { checkPng, checkSvg, checkWebp, MAX_ICON_BYTES } from '../icons/sanitize.js';
import type { IconsService } from '../icons/service.js';

/** Same grammar the scanner accepts: the filename is the icon key. */
const FILENAME_PATTERN = /^([A-Za-z0-9][A-Za-z0-9._-]{0,47})\.(svg|png|webp)$/;

const fileParams = {
  type: 'object',
  required: ['filename'],
  properties: { filename: { type: 'string', minLength: 1, maxLength: 64 } },
  additionalProperties: false,
} as const;

/**
 * Admin upload and delete for instance icons (#84): raw request bodies
 * written into DATA_DIR/icons, so the scanner, sanitizer, serving route and
 * raster pipeline stay the single source of truth. The same validation the
 * scanner applies runs at upload time, with a clear error instead of a
 * silently skipped file.
 */
export function adminIconRoutes(icons: IconsService, guards: AuthGuards): FastifyPluginAsync {
  return async (app) => {
    app.addHook('preHandler', guards.authenticate);
    app.addHook('preHandler', guards.requireAdmin);

    // Image uploads arrive as raw bytes; no multipart dependency needed.
    app.addContentTypeParser(
      ['application/octet-stream', 'image/svg+xml', 'image/png', 'image/webp'],
      { parseAs: 'buffer', bodyLimit: MAX_ICON_BYTES },
      (_request, body, done) => done(null, body),
    );

    app.put<{ Params: { filename: string } }>(
      '/:filename',
      { schema: { params: fileParams }, bodyLimit: MAX_ICON_BYTES },
      async (request, reply) => {
        const { filename } = request.params;
        const match = FILENAME_PATTERN.exec(filename);
        if (match === null || !isValidIconId(`custom:${match[1]}`) || filename.includes('..')) {
          return reply.code(400).send({ error: 'invalid_name' });
        }
        const content = request.body;
        if (!Buffer.isBuffer(content) || content.length === 0) {
          return reply.code(400).send({ error: 'invalid_file' });
        }
        const ext = match[2] as 'svg' | 'png' | 'webp';
        const check =
          ext === 'svg'
            ? checkSvg(content.toString('utf8'))
            : ext === 'png'
              ? checkPng(content)
              : checkWebp(content);
        if (!check.ok) {
          return reply.code(400).send({ error: 'invalid_file', reason: check.reason });
        }

        // Same key under another extension: refuse up front — the scanner's
        // "first by sorted name wins" rule would otherwise silently shadow
        // whichever file sorts later.
        const key = match[1] as string;
        const existing = [...(await icons.registry()).byFile.values()].find(
          (entry) => entry.id === `custom:${key}` && entry.file !== filename,
        );
        if (existing !== undefined) {
          return reply.code(409).send({ error: 'duplicate_key' });
        }

        await mkdir(icons.dir, { recursive: true });
        await writeFile(join(icons.dir, filename), content);
        icons.invalidate();
        const registry = await icons.registry();
        const icon = registry.byFile.get(filename);
        if (icon === undefined) {
          // The scanner is the final arbiter (e.g. duplicate key).
          await unlink(join(icons.dir, filename)).catch(() => {});
          icons.invalidate();
          return reply.code(409).send({ error: 'duplicate_key' });
        }
        return reply.code(201).send({ ...icon, url: `/icons/custom/${icon.file}` });
      },
    );

    app.delete<{ Params: { filename: string } }>(
      '/:filename',
      { schema: { params: fileParams } },
      async (request, reply) => {
        const registry = await icons.registry();
        const icon = registry.byFile.get(request.params.filename);
        if (icon === undefined) {
          return reply.code(404).send({ error: 'not_found' });
        }
        await unlink(join(icons.dir, icon.file));
        // Drop stale rasters of the removed source (#103 cache).
        try {
          for (const cached of await readdir(join(icons.dir, '.cache'))) {
            if (cached.startsWith(`${icon.file}.`)) {
              await unlink(join(icons.dir, '.cache', cached)).catch(() => {});
            }
          }
        } catch {
          // No cache directory yet.
        }
        icons.invalidate();
        return reply.code(204).send();
      },
    );
  };
}
