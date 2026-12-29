import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalogIconsDir, loadCatalog } from '@drauf/catalog';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkSvg, MAX_ICON_BYTES } from '../src/icons/sanitize.js';
import { createLocalUser } from '../src/users/service.js';
import { createTestApp, type TestApp } from './helpers.js';

const PASSWORD = 'correct-horse-battery';

const MONO_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><path fill="#000" d="M0 0h1v1z"/></svg>';
const COLOR_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg"><circle fill="#e11" stroke="black" r="4"/></svg>';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

interface Manifest {
  defaultPack: string;
  packs: Array<{ id: string; kind: string; source: string }>;
  icons: Array<{ id: string; kind: string; url: string }>;
}

/** The instance's own icons; the bundled `drauf` pack is always listed first. */
function customIcons(manifest: Manifest) {
  return manifest.icons.filter((icon) => icon.id.startsWith('custom:'));
}

describe('instance icons (#71)', () => {
  let dir: string;
  let ctx: TestApp;
  let user: { token: string };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'drauf-icons-'));
    ctx = await createTestApp({ iconsDir: dir });
    const created = await createLocalUser(ctx.database, {
      username: 'christian',
      password: PASSWORD,
      displayName: 'christian',
      isAdmin: true, // The pack test flips the icons.pack admin setting.
    });
    if (!created.ok) throw new Error('fixture user not created');
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'christian', password: PASSWORD },
    });
    user = { token: (login.json() as { accessToken: string }).accessToken };
  });

  afterEach(async () => {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  });

  function getManifest(headers: Record<string, string> = {}) {
    return ctx.app.inject({
      method: 'GET',
      url: '/api/icons',
      headers: { authorization: `Bearer ${user.token}`, ...headers },
    });
  }

  it('lists volume icons with auto-detected kind and serves them', async () => {
    await writeFile(join(dir, 'spices.svg'), MONO_SVG);
    await writeFile(join(dir, 'tomato.svg'), COLOR_SVG);
    await writeFile(join(dir, 'herbs.png'), PNG);

    const manifest = (await getManifest()).json() as Manifest;
    expect(manifest.defaultPack).toBe('openmoji');
    expect(manifest.packs.map((pack) => pack.id)).toEqual([
      'openmoji',
      'fluent',
      'drauf',
      'custom',
    ]);
    expect(customIcons(manifest)).toEqual([
      {
        id: 'custom:herbs',
        kind: 'color',
        url: '/icons/custom/herbs.png',
        rasterUrl: '/icons/custom/herbs.png?format=png&size=64',
      },
      {
        id: 'custom:spices',
        kind: 'mono',
        url: '/icons/custom/spices.svg',
        rasterUrl: '/icons/custom/spices.svg?format=png&size=64',
      },
      {
        id: 'custom:tomato',
        kind: 'color',
        url: '/icons/custom/tomato.svg',
        rasterUrl: '/icons/custom/tomato.svg?format=png&size=64',
      },
    ]);

    // The files themselves are public (Bearer auth cannot ride on <img>).
    const served = await ctx.app.inject({ method: 'GET', url: '/icons/custom/spices.svg' });
    expect(served.statusCode).toBe(200);
    expect(served.headers['content-type']).toBe('image/svg+xml');
    expect(served.headers['content-security-policy']).toContain('sandbox');
    expect(served.headers['content-disposition']).toBe('attachment');
    expect(served.body).toBe(MONO_SVG);
  });

  it('requires auth for the manifest but not for the files', async () => {
    await writeFile(join(dir, 'spices.svg'), MONO_SVG);
    const unauthenticated = await ctx.app.inject({ method: 'GET', url: '/api/icons' });
    expect(unauthenticated.statusCode).toBe(401);
    const file = await ctx.app.inject({ method: 'GET', url: '/icons/custom/spices.svg' });
    expect(file.statusCode).toBe(200);
  });

  it('keeps rejected and unknown files invisible to manifest and serving', async () => {
    await writeFile(
      join(dir, 'evil.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    await writeFile(
      join(dir, 'handler.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><path fill="#000"/></svg>',
    );
    await writeFile(
      join(dir, 'external.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://evil.example/x.svg#a"/></svg>',
    );
    await writeFile(join(dir, 'fake.png'), Buffer.from('not a png'));
    await writeFile(join(dir, 'big.svg'), `<svg>${'x'.repeat(MAX_ICON_BYTES)}</svg>`);
    await writeFile(join(dir, 'bad name!.svg'), MONO_SVG);
    await writeFile(join(dir, 'notes.txt'), 'not an icon');

    const manifest = (await getManifest()).json() as Manifest;
    expect(customIcons(manifest)).toEqual([]);
    for (const url of ['/icons/custom/evil.svg', '/icons/custom/fake.png']) {
      const served = await ctx.app.inject({ method: 'GET', url });
      expect(served.statusCode).toBe(404);
    }
  });

  it('never serves paths outside the registry', async () => {
    await writeFile(join(dir, 'spices.svg'), MONO_SVG);
    for (const url of [
      '/icons/custom/..%2Fspices.svg',
      '/icons/custom/%2e%2e%2fdrauf.db',
      '/icons/custom/missing.svg',
    ]) {
      const served = await ctx.app.inject({ method: 'GET', url });
      expect(served.statusCode).toBe(404);
    }
  });

  it('answers unchanged manifests with 304 via ETag', async () => {
    await writeFile(join(dir, 'spices.svg'), MONO_SVG);
    const first = await getManifest();
    expect(first.statusCode).toBe(200);
    const etag = first.headers.etag as string;
    expect(etag).toBeTruthy();
    const second = await getManifest({ 'if-none-match': etag });
    expect(second.statusCode).toBe(304);
  });

  it('reflects the icons.pack setting as defaultPack, busting the ETag (#83)', async () => {
    const before = await getManifest();
    const etag = before.headers.etag as string;
    const switched = await ctx.app.inject({
      method: 'PUT',
      url: '/api/admin/settings',
      headers: { authorization: `Bearer ${user.token}` },
      payload: { key: 'icons.pack', value: 'fluent' },
    });
    expect(switched.statusCode).toBe(200);

    const after = await getManifest({ 'if-none-match': etag });
    expect(after.statusCode).toBe(200); // The old ETag no longer matches.
    expect((after.json() as Manifest).defaultPack).toBe('fluent');
  });
  it('serves PNG rasters of SVG icons for native clients (#103)', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 72"><path fill="none" stroke="currentColor" stroke-width="2" d="M10 10h52v52z"/></svg>';
    await writeFile(join(dir, 'jar.svg'), svg);

    const raster = await ctx.app.inject({
      method: 'GET',
      url: '/icons/custom/jar.svg?format=png&size=64',
    });
    expect(raster.statusCode).toBe(200);
    expect(raster.headers['content-type']).toBe('image/png');
    // PNG magic bytes, IHDR width = requested size.
    expect([...raster.rawPayload.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(raster.rawPayload.readUInt32BE(16)).toBe(64);

    const big = await ctx.app.inject({
      method: 'GET',
      url: '/icons/custom/jar.svg?format=png&size=128',
    });
    expect(big.rawPayload.readUInt32BE(16)).toBe(128);

    // The raster carries its own ETag, distinct from the SVG's, and honors
    // conditional requests.
    const original = await ctx.app.inject({ method: 'GET', url: '/icons/custom/jar.svg' });
    expect(raster.headers.etag).not.toBe(original.headers.etag);
    const conditional = await ctx.app.inject({
      method: 'GET',
      url: '/icons/custom/jar.svg?format=png&size=64',
      headers: { 'if-none-match': String(raster.headers.etag) },
    });
    expect(conditional.statusCode).toBe(304);

    // Cached on disk under icons/.cache, which the scanner ignores.
    const cached = await readdir(join(dir, '.cache'));
    expect(cached.some((name) => name.startsWith('jar.svg.') && name.endsWith('.64.png'))).toBe(
      true,
    );
    const manifest = (await getManifest()).json() as Manifest;
    expect(customIcons(manifest).map((icon) => icon.id)).toEqual(['custom:jar']);
  });

  it('rejects raster sizes off the whitelist', async () => {
    await writeFile(join(dir, 'spices.svg'), MONO_SVG);
    const response = await ctx.app.inject({
      method: 'GET',
      url: '/icons/custom/spices.svg?format=png&size=48',
    });
    expect(response.statusCode).toBe(400);
  });

  it('answers format=png for stored png icons with the file unchanged', async () => {
    await writeFile(join(dir, 'herbs.png'), PNG);
    const response = await ctx.app.inject({
      method: 'GET',
      url: '/icons/custom/herbs.png?format=png&size=64',
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect([...response.rawPayload]).toEqual([...PNG]);
  });
});

describe('bundled catalogue icon pack (#113)', () => {
  let dir: string;
  let ctx: TestApp;
  let token: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'drauf-icons-'));
    ctx = await createTestApp({ iconsDir: dir });
    const created = await createLocalUser(ctx.database, {
      username: 'christian',
      password: PASSWORD,
      displayName: 'christian',
    });
    if (!created.ok) throw new Error('fixture user not created');
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'christian', password: PASSWORD },
    });
    token = (login.json() as { accessToken: string }).accessToken;
  });

  afterEach(async () => {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function manifest(): Promise<Manifest> {
    const response = await ctx.app.inject({
      method: 'GET',
      url: '/api/icons',
      headers: { authorization: `Bearer ${token}` },
    });
    return response.json() as Manifest;
  }

  it('lists every pack icon as mono, ahead of instance icons, and serves it', async () => {
    await writeFile(join(dir, 'becher.svg'), MONO_SVG); // Same key, other pack: no clash.
    const icons = (await manifest()).icons;
    const own = icons.filter((icon) => icon.id.startsWith('drauf:'));
    const files = (await readdir(catalogIconsDir())).filter((file) => file.endsWith('.svg'));
    expect(own.map((icon) => icon.id).sort()).toEqual(
      files.map((file) => `drauf:${file.slice(0, -'.svg'.length)}`).sort(),
    );
    expect(own.every((icon) => icon.kind === 'mono')).toBe(true);
    expect(icons.at(-1)?.id).toBe('custom:becher');

    const served = await ctx.app.inject({ method: 'GET', url: '/icons/drauf/becher.svg' });
    expect(served.statusCode).toBe(200);
    expect(served.headers['content-type']).toBe('image/svg+xml');
    expect(served.headers['content-security-policy']).toContain('sandbox');
    expect(served.body).toBe(await readFile(join(catalogIconsDir(), 'becher.svg'), 'utf8'));
  });

  it('resolves every catalogue item icon of the pack', async () => {
    const listed = new Set((await manifest()).icons.map((icon) => icon.id));
    const used = loadCatalog()
      .map((item) => item.icon)
      .filter((icon) => icon.startsWith('drauf:'));
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((icon) => !listed.has(icon))).toEqual([]);
  });

  it('rasterizes pack icons into the data volume, not the read-only image', async () => {
    const raster = await ctx.app.inject({
      method: 'GET',
      url: '/icons/drauf/mehl.svg?format=png&size=64',
    });
    expect(raster.statusCode).toBe(200);
    expect(raster.headers['content-type']).toBe('image/png');
    expect(raster.rawPayload.readUInt32BE(16)).toBe(64);
    const cached = await readdir(join(dir, '.cache', 'drauf'));
    expect(cached.some((name) => name.startsWith('mehl.svg.'))).toBe(true);
    // The cache subfolder never shows up as an instance icon.
    expect(customIcons(await manifest())).toEqual([]);
  });

  it('serves nothing outside the pack', async () => {
    for (const url of ['/icons/drauf/missing.svg', '/icons/drauf/..%2Fdata%2Fmilch.json']) {
      const served = await ctx.app.inject({ method: 'GET', url });
      expect(served.statusCode).toBe(404);
    }
  });
});

describe('svg sanitizer', () => {
  it('detects mono vs color including style attributes', () => {
    expect(checkSvg(MONO_SVG)).toEqual({ ok: true, kind: 'mono' });
    expect(checkSvg(COLOR_SVG)).toEqual({ ok: true, kind: 'color' });
    expect(checkSvg('<svg><path style="fill:none;stroke:currentColor" d="M0 0"/></svg>')).toEqual({
      ok: true,
      kind: 'mono',
    });
    expect(checkSvg('<svg><path style="fill:#ff0000" d="M0 0"/></svg>')).toEqual({
      ok: true,
      kind: 'color',
    });
  });

  it('accepts XML declarations, comments and fragment references', () => {
    const svg = '<?xml version="1.0"?><!-- hi --><svg><use href="#part"/><path fill="#000"/></svg>';
    expect(checkSvg(svg)).toEqual({ ok: true, kind: 'mono' });
  });

  it('rejects script vectors and external references', () => {
    const bad = [
      '<svg><script/></svg>',
      '<svg onload="x"></svg>',
      '<svg><a href="javascript:alert(1)">x</a></svg>',
      '<svg><foreignObject/></svg>',
      '<svg><image href="#x"/></svg>',
      '<!DOCTYPE svg []><svg/>',
      '<svg><style>@import url(evil)</style></svg>',
      '<svg><use xlink:href="https://evil.example/#x"/></svg>',
      '<svg><path style="fill:url(https://evil.example)"/></svg>',
      'plain text',
    ];
    for (const svg of bad) {
      expect(checkSvg(svg).ok, svg).toBe(false);
    }
  });
});
