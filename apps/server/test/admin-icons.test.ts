import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_ICON_BYTES } from '../src/icons/sanitize.js';
import { createLocalUser } from '../src/users/service.js';
import { createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'correct-horse-battery';
const MONO_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><path fill="#000" d="M0 0h1v1z"/></svg>';
const SCRIPT_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';

describe('admin icon upload (#84)', () => {
  let dir: string;
  let ctx: TestApp;
  let admin: { token: string };
  let member: { token: string };

  async function loginUser(username: string, isAdmin: boolean) {
    const created = await createLocalUser(ctx.database, {
      username,
      password: PASSWORD,
      displayName: username,
      isAdmin,
    });
    if (!created.ok) throw new Error('fixture user not created');
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username, password: PASSWORD },
    });
    return { token: (login.json() as { accessToken: string }).accessToken };
  }

  function as(user: { token: string }) {
    return { authorization: `Bearer ${user.token}` };
  }

  function putIcon(filename: string, body: string | Buffer, user = admin) {
    return ctx.app.inject({
      method: 'PUT',
      url: `/api/admin/icons/${encodeURIComponent(filename)}`,
      headers: { ...as(user), 'content-type': 'application/octet-stream' },
      payload: body,
    });
  }

  async function manifestIds(): Promise<string[]> {
    const response = await ctx.app.inject({
      method: 'GET',
      url: '/api/icons',
      headers: as(admin),
    });
    // Instance icons only; the bundled `drauf` pack is always listed too.
    return (response.json() as { icons: Array<{ id: string }> }).icons
      .map((icon) => icon.id)
      .filter((id) => id.startsWith('custom:'));
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'drauf-admin-icons-'));
    ctx = await createTestApp({ iconsDir: dir });
    admin = await loginUser('christian', true);
    member = await loginUser('kathrin', false);
  });

  afterEach(async () => {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('is admin- and session-only', async () => {
    const anonymous = await ctx.app.inject({
      method: 'PUT',
      url: '/api/admin/icons/jar.svg',
      headers: { 'content-type': 'application/octet-stream' },
      payload: MONO_SVG,
    });
    expect(anonymous.statusCode).toBe(401);
    expect((await putIcon('jar.svg', MONO_SVG, member)).statusCode).toBe(403);

    const minted = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/tokens',
      headers: as(admin),
      payload: { name: 't', scopes: ['catalog:read'] },
    });
    const { token } = minted.json() as { token: string };
    const viaToken = await ctx.app.inject({
      method: 'PUT',
      url: '/api/admin/icons/jar.svg',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
      payload: MONO_SVG,
    });
    expect(viaToken.statusCode).toBe(403);
  });

  it('uploads through the scanner pipeline and serves immediately', async () => {
    const response = await putIcon('jar.svg', MONO_SVG);
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      id: 'custom:jar',
      kind: 'mono',
      url: '/icons/custom/jar.svg',
    });

    // No TTL wait: the upload invalidates the scan cache.
    expect(await manifestIds()).toEqual(['custom:jar']);
    const served = await ctx.app.inject({ method: 'GET', url: '/icons/custom/jar.svg' });
    expect(served.statusCode).toBe(200);
    expect(served.body).toBe(MONO_SVG);
  });

  it('rejects what the scanner would reject, with a clear error', async () => {
    const script = await putIcon('evil.svg', SCRIPT_SVG);
    expect(script.statusCode).toBe(400);
    expect((script.json() as { error: string }).error).toBe('invalid_file');
    expect(
      (await ctx.app.inject({ method: 'GET', url: '/icons/custom/evil.svg' })).statusCode,
    ).toBe(404);

    const badName = await putIcon('bad name!.svg', MONO_SVG);
    expect(badName.statusCode).toBe(400);
    expect((badName.json() as { error: string }).error).toBe('invalid_name');

    const oversize = await putIcon('big.svg', Buffer.alloc(MAX_ICON_BYTES + 1, 0x20));
    expect(oversize.statusCode).toBe(413);
  });

  it('refuses a second extension for the same key and cleans up', async () => {
    expect((await putIcon('jar.svg', MONO_SVG)).statusCode).toBe(201);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const duplicate = await putIcon('jar.png', png);
    expect(duplicate.statusCode).toBe(409);
    expect(await manifestIds()).toEqual(['custom:jar']);
    expect((await ctx.app.inject({ method: 'GET', url: '/icons/custom/jar.png' })).statusCode).toBe(
      404,
    );
  });

  it('deletes an icon from manifest and serving', async () => {
    await putIcon('jar.svg', MONO_SVG);
    const removed = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/admin/icons/jar.svg',
      headers: as(admin),
    });
    expect(removed.statusCode).toBe(204);
    expect(await manifestIds()).toEqual([]);
    expect((await ctx.app.inject({ method: 'GET', url: '/icons/custom/jar.svg' })).statusCode).toBe(
      404,
    );
    const again = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/admin/icons/jar.svg',
      headers: as(admin),
    });
    expect(again.statusCode).toBe(404);
  });
});
