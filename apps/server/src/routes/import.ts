import type { CatalogIndex } from '@drauf/catalog';
import { matchProvider, type ProviderContext, type RecipeProvider } from '@drauf/providers';
import { parseItemLine } from '@drauf/shared';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { AuthGuards, AuthUser } from '../auth/guard.js';
import type { CategorizeService } from '../categorize/service.js';
import type { Database } from '../db/index.js';
import { createPlanEntry, getMealSlot, isCategoryLinkedToList } from '../db/repositories.js';
import type { PlanEntry } from '../db/schema/types.js';
import { getHouseholdForMember } from '../households/service.js';
import { DEFAULT_STAPLES, stapleSet } from '../households/staples.js';
import { FetchGuardError, fetchGuarded } from '../import/fetch.js';
import { addItemToList, type EntryView, getEntryView } from '../lists/items.js';
import { getListForMember } from '../lists/service.js';
import type { SettingsService } from '../settings/service.js';
import { listTopic, planTopic, type SyncHub } from '../sync/hub.js';

const previewBody = {
  type: 'object',
  required: ['input'],
  properties: {
    input: { type: 'string', minLength: 1, maxLength: 4096 },
  },
  additionalProperties: false,
} as const;

const applyBody = {
  type: 'object',
  properties: {
    list: {
      type: 'object',
      required: ['id', 'items'],
      properties: {
        id: { type: 'string', maxLength: 64 },
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          items: {
            type: 'object',
            required: ['name'],
            properties: {
              name: { type: 'string', minLength: 1, maxLength: 100 },
              quantity: { type: 'number', exclusiveMinimum: 0, maximum: 1_000_000 },
              unit: { type: 'string', maxLength: 32 },
              note: { type: 'string', maxLength: 500 },
              categoryId: { type: 'string', maxLength: 64 },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    plan: {
      type: 'object',
      required: ['date', 'link'],
      properties: {
        date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        /** Optional meal label; days hold 1..n entries. */
        slotId: { type: 'string', maxLength: 64 },
        title: { type: 'string', maxLength: 200 },
        link: { type: 'string', maxLength: 1024 },
        imageUrl: { type: 'string', maxLength: 1024 },
      },
      additionalProperties: false,
    },
    /** Recipe title for list-only imports (#117); plan imports carry it in plan.title. */
    sourceTitle: { type: 'string', maxLength: 200 },
  },
  additionalProperties: false,
} as const;

const imageQuery = {
  type: 'object',
  required: ['url'],
  properties: {
    url: { type: 'string', minLength: 1, maxLength: 1024 },
  },
  additionalProperties: false,
} as const;

interface PreviewInput {
  input: string;
}

interface ApplyItem {
  name: string;
  quantity?: number;
  unit?: string;
  note?: string;
  categoryId?: string;
}

interface ApplyInput {
  list?: { id: string; items: ApplyItem[] };
  plan?: { date: string; slotId?: string; title?: string; link: string; imageUrl?: string };
  /** Recipe title for list-only imports (#117). */
  sourceTitle?: string;
}

function requireAuthUser(reply: FastifyReply, authUser: AuthUser | undefined): AuthUser {
  if (authUser === undefined) {
    reply.code(401);
    throw new Error('missing auth user');
  }
  return authUser;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function importRoutes(
  database: Database,
  guards: AuthGuards,
  hub: SyncHub,
  providers: RecipeProvider[],
  context: ProviderContext,
  catalog: CatalogIndex,
  categorize: CategorizeService | undefined,
  settings: SettingsService,
): FastifyPluginAsync {
  return async (app) => {
    app.addHook('preHandler', guards.authenticate);

    app.post<{ Body: PreviewInput }>(
      '/preview',
      {
        schema: { body: previewBody },
        config: { rateLimit: { max: 10, timeWindow: 60_000 } },
      },
      async (request, reply) => {
        const auth = requireAuthUser(reply, request.authUser);
        // Runtime toggles (#73): the admin can switch providers off.
        const active: RecipeProvider[] = [];
        for (const provider of providers) {
          if (await settings.providerEnabled(provider.id)) {
            active.push(provider);
          }
        }
        const match = matchProvider(active, request.body.input);
        if (match === undefined) {
          return reply.code(422).send({ error: 'no_provider' });
        }
        // The household's own staples list drives the preselection (falls
        // back to the defaults while the household cannot be resolved).
        const household = await getHouseholdForMember(database, auth.id);
        const staples =
          household === undefined
            ? new Set(DEFAULT_STAPLES.map((name) => name.toLowerCase()))
            : stapleSet(household);
        try {
          const preview = await match.provider.fetch(match.url, context);
          return {
            provider: match.provider.id,
            url: match.url,
            title: preview.title,
            imageUrl: preview.imageUrl,
            servings: preview.servings,
            ingredients: preview.ingredients.map((raw) => {
              const parsed = parseItemLine(raw);
              return {
                raw,
                ...parsed,
                isStaple: staples.has(parsed.name.toLowerCase()),
              };
            }),
          };
        } catch (err) {
          request.log.warn({ err, provider: match.provider.id }, 'recipe preview failed');
          if (err instanceof FetchGuardError) {
            return reply.code(502).send({
              error: err.code,
              ...(err.status === undefined ? {} : { status: err.status }),
            });
          }
          // The page was fetched but the provider could not read it — a
          // layout change, not a network problem (#50).
          return reply.code(502).send({ error: 'parse_failed' });
        }
      },
    );

    app.post<{ Body: ApplyInput }>(
      '/apply',
      {
        schema: { body: applyBody },
        config: { rateLimit: { max: 30, timeWindow: 60_000 } },
      },
      async (request, reply) => {
        const auth = requireAuthUser(reply, request.authUser);
        const { list: listInput, plan: planInput } = request.body;
        if (listInput === undefined && planInput === undefined) {
          return reply.code(400).send({ error: 'list_or_plan_required' });
        }

        // Validate everything before writing anything.
        if (listInput !== undefined) {
          const list = await getListForMember(database, listInput.id, auth.id);
          if (list === undefined) {
            return reply.code(404).send({ error: 'not_found' });
          }
          for (const item of listInput.items) {
            if (
              item.categoryId !== undefined &&
              !(await isCategoryLinkedToList(database, listInput.id, item.categoryId))
            ) {
              return reply.code(400).send({ error: 'invalid_category' });
            }
          }
        }
        let householdId: string | undefined;
        if (planInput !== undefined) {
          const household = await getHouseholdForMember(database, auth.id);
          if (household === undefined) {
            return reply.code(404).send({ error: 'not_found' });
          }
          householdId = household.id;
          if (!isHttpUrl(planInput.link)) {
            return reply.code(400).send({ error: 'invalid_link' });
          }
          if (planInput.imageUrl !== undefined && !isHttpUrl(planInput.imageUrl)) {
            return reply.code(400).send({ error: 'invalid_link' });
          }
          if (planInput.slotId !== undefined && planInput.slotId !== '') {
            const slot = await getMealSlot(database, householdId, planInput.slotId);
            if (slot === undefined) {
              return reply.code(400).send({ error: 'invalid_slot' });
            }
          }
        }

        // The plan entry first (#117): the list portions snapshot its title
        // and date as their provenance.
        let planEntry: PlanEntry | undefined;
        if (planInput !== undefined && householdId !== undefined) {
          planEntry = await createPlanEntry(database, {
            householdId,
            date: planInput.date,
            slotId:
              planInput.slotId === undefined || planInput.slotId === '' ? null : planInput.slotId,
            text: planInput.title?.trim() || null,
            link: planInput.link,
            imageUrl: planInput.imageUrl ?? null,
            cookId: null,
          });
          hub.publish(planTopic(householdId), { type: 'plan.entry.created', data: planEntry });
        }
        const fallbackTitle = request.body.sourceTitle?.trim() || null;
        const source = {
          title: planEntry?.text ?? fallbackTitle,
          date: planEntry?.date ?? null,
        };

        const entries: EntryView[] = [];
        if (listInput !== undefined) {
          for (const item of listInput.items) {
            const { entry, merged } = await addItemToList(
              database,
              listInput.id,
              auth.id,
              { ...item, categoryId: item.categoryId ?? null },
              'recipe',
              catalog,
              source,
            );
            let view = await getEntryView(database, entry, catalog);
            // Optional third guessing tier, out-of-band of the import (#22);
            // the flag tells clients a guess is running (#60).
            if (
              entry.categoryId === null &&
              categorize !== undefined &&
              (await categorize.schedule(entry))
            ) {
              view = { ...view, categorizing: true };
            }
            hub.publish(listTopic(listInput.id), {
              type: merged ? 'entry.updated' : 'entry.created',
              data: view,
            });
            entries.push(view);
          }
        }

        return reply.code(201).send({ entries, ...(planEntry === undefined ? {} : { planEntry }) });
      },
    );

    /** Proxies recipe images so clients never contact third parties (W4). */
    app.get<{ Querystring: { url: string } }>(
      '/image',
      {
        schema: { querystring: imageQuery },
        config: { rateLimit: { max: 60, timeWindow: 60_000 } },
      },
      async (request, reply) => {
        try {
          const result = await fetchGuarded(request.query.url, {
            timeoutMs: 10_000,
            maxBytes: 5 * 1024 * 1024,
            accept: 'image/*',
            allowedContentTypes: ['image/'],
          });
          return reply
            .header('cache-control', 'private, max-age=86400')
            .type(result.contentType)
            .send(result.body);
        } catch (err) {
          request.log.info({ err }, 'image proxy fetch failed');
          return reply.code(502).send({
            error: err instanceof FetchGuardError ? err.code : 'fetch_failed',
          });
        }
      },
    );
  };
}
