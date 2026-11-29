import { matchProvider, type ProviderContext, type RecipeProvider } from '@drauf/providers';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { AuthGuards, AuthUser } from '../auth/guard.js';
import type { Database } from '../db/index.js';
import {
  createMealSlot,
  createPlanEntry,
  deleteMealSlot,
  deletePlanEntry,
  getMealSlot,
  getPlanEntry,
  isHouseholdMember,
  listCookedPlanEntries,
  listHouseholdMemberUsers,
  listMealSlots,
  listPlanEntries,
  updateMealSlot,
  updatePlanEntry,
} from '../db/repositories.js';
import { getHouseholdForMember } from '../households/service.js';
import { recipeSuggestions } from '../plan/recipes.js';
import type { SettingsService } from '../settings/service.js';
import { planTopic, type SyncHub } from '../sync/hub.js';

const DATE_PATTERN = '^\\d{4}-\\d{2}-\\d{2}$';
/** Longest range one query may span, in whole days. */
const MAX_RANGE_DAYS = 92;

const slotBody = {
  type: 'object',
  required: ['name'],
  properties: { name: { type: 'string', minLength: 1, maxLength: 100 } },
  additionalProperties: false,
} as const;

const slotPatchBody = {
  type: 'object',
  minProperties: 1,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 100 },
    sortOrder: { type: 'integer', minimum: 0, maximum: 1_000_000 },
  },
  additionalProperties: false,
} as const;

const entryBody = {
  type: 'object',
  required: ['date'],
  properties: {
    date: { type: 'string', pattern: DATE_PATTERN },
    /** Optional meal label; '' = none. */
    slotId: { type: 'string', maxLength: 64 },
    text: { type: 'string', maxLength: 500 },
    link: { type: 'string', maxLength: 1024 },
    imageUrl: { type: 'string', maxLength: 1024 },
    cookId: { type: 'string', maxLength: 64 },
  },
  additionalProperties: false,
} as const;

const entryPatchBody = {
  type: 'object',
  minProperties: 1,
  properties: {
    date: { type: 'string', pattern: DATE_PATTERN },
    slotId: { type: 'string', maxLength: 64 },
    text: { type: 'string', maxLength: 500 },
    link: { type: 'string', maxLength: 1024 },
    imageUrl: { type: 'string', maxLength: 1024 },
    cookId: { type: 'string', maxLength: 64 },
  },
  additionalProperties: false,
} as const;

const rangeQuery = {
  type: 'object',
  required: ['from', 'to'],
  properties: {
    from: { type: 'string', pattern: DATE_PATTERN },
    to: { type: 'string', pattern: DATE_PATTERN },
  },
  additionalProperties: false,
} as const;

const recipesQuery = {
  type: 'object',
  properties: {
    q: { type: 'string', maxLength: 100 },
    limit: { type: 'integer', minimum: 1, maximum: 20, default: 8 },
  },
  additionalProperties: false,
} as const;

const slotParams = {
  type: 'object',
  required: ['slotId'],
  properties: { slotId: { type: 'string', maxLength: 64 } },
} as const;

const entryParams = {
  type: 'object',
  required: ['entryId'],
  properties: { entryId: { type: 'string', maxLength: 64 } },
} as const;

interface SlotInput {
  name: string;
}

interface SlotPatchInput {
  name?: string;
  sortOrder?: number;
}

interface EntryInput {
  date: string;
  slotId: string;
  text?: string;
  link?: string;
  imageUrl?: string;
  cookId?: string;
}

interface EntryPatchInput extends Partial<EntryInput> {}

interface RangeInput {
  from: string;
  to: string;
}

function requireAuthUser(reply: FastifyReply, authUser: AuthUser | undefined): AuthUser {
  if (authUser === undefined) {
    reply.code(401);
    throw new Error('missing auth user');
  }
  return authUser;
}

function isValidDate(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

function isValidLink(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** '' clears an optional field; undefined leaves it untouched. */
function normalized(value: string | undefined): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function planRoutes(
  database: Database,
  guards: AuthGuards,
  hub: SyncHub,
  providers: RecipeProvider[],
  providerContext: ProviderContext,
  settings: SettingsService,
): FastifyPluginAsync {
  return async (app) => {
    // API tokens with the matching plan:read / plan:write scope may call this group (#97).
    app.addHook('preHandler', guards.forArea('plan'));

    /**
     * Link preview (W4): a provider-matching link fills in title and image
     * when the entry has none. Every failure degrades to the bare link.
     */
    async function previewForLink(link: string): Promise<{ text?: string; imageUrl?: string }> {
      const active: RecipeProvider[] = [];
      for (const provider of providers) {
        if (await settings.providerEnabled(provider.id)) {
          active.push(provider);
        }
      }
      const match = matchProvider(active, link);
      if (match === undefined) {
        return {};
      }
      try {
        const preview = await match.provider.fetch(match.url, providerContext);
        return {
          ...(preview.title === null ? {} : { text: preview.title }),
          ...(preview.imageUrl === null || !isValidLink(preview.imageUrl)
            ? {}
            : { imageUrl: preview.imageUrl }),
        };
      } catch {
        return {};
      }
    }

    async function household(reply: FastifyReply, auth: AuthUser) {
      const result = await getHouseholdForMember(database, auth.id);
      if (result === undefined) {
        await reply.code(404).send({ error: 'not_found' });
      }
      return result;
    }

    app.get('/slots', async (request, reply) => {
      const auth = requireAuthUser(reply, request.authUser);
      const home = await household(reply, auth);
      if (home === undefined) return reply;
      return listMealSlots(database, home.id);
    });

    app.post<{ Body: SlotInput }>(
      '/slots',
      { schema: { body: slotBody } },
      async (request, reply) => {
        const auth = requireAuthUser(reply, request.authUser);
        const home = await household(reply, auth);
        if (home === undefined) return reply;
        const existing = await listMealSlots(database, home.id);
        const maxOrder = existing.reduce((max, slot) => Math.max(max, slot.sortOrder), 0);
        const slot = await createMealSlot(database, {
          householdId: home.id,
          name: request.body.name.trim(),
          sortOrder: maxOrder + 10,
        });
        hub.publish(planTopic(home.id), { type: 'slot.created', data: slot });
        return reply.code(201).send(slot);
      },
    );

    app.patch<{ Params: { slotId: string }; Body: SlotPatchInput }>(
      '/slots/:slotId',
      { schema: { params: slotParams, body: slotPatchBody } },
      async (request, reply) => {
        const auth = requireAuthUser(reply, request.authUser);
        const home = await household(reply, auth);
        const slot =
          home === undefined
            ? undefined
            : await getMealSlot(database, home.id, request.params.slotId);
        if (home === undefined || slot === undefined) {
          return reply.code(404).send({ error: 'not_found' });
        }
        const patch = {
          ...(request.body.name === undefined ? {} : { name: request.body.name.trim() }),
          ...(request.body.sortOrder === undefined ? {} : { sortOrder: request.body.sortOrder }),
        };
        await updateMealSlot(database, slot.id, patch);
        const updated = { ...slot, ...patch };
        hub.publish(planTopic(home.id), { type: 'slot.updated', data: updated });
        return updated;
      },
    );

    app.delete<{ Params: { slotId: string } }>(
      '/slots/:slotId',
      { schema: { params: slotParams } },
      async (request, reply) => {
        const auth = requireAuthUser(reply, request.authUser);
        const home = await household(reply, auth);
        const slot =
          home === undefined
            ? undefined
            : await getMealSlot(database, home.id, request.params.slotId);
        if (home === undefined || slot === undefined) {
          return reply.code(404).send({ error: 'not_found' });
        }
        await deleteMealSlot(database, slot.id);
        hub.publish(planTopic(home.id), { type: 'slot.deleted', data: { id: slot.id } });
        return reply.code(204).send();
      },
    );

    app.get<{ Querystring: RangeInput }>(
      '/entries',
      { schema: { querystring: rangeQuery } },
      async (request, reply) => {
        const auth = requireAuthUser(reply, request.authUser);
        const home = await household(reply, auth);
        if (home === undefined) return reply;
        const { from, to } = request.query;
        const spanDays =
          (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
        if (!isValidDate(from) || !isValidDate(to) || spanDays < 0 || spanDays > MAX_RANGE_DAYS) {
          return reply.code(400).send({ error: 'invalid_range' });
        }
        // The cook embedded by name (#105): plan:read tokens cannot resolve
        // member ids (the households routes are session-only by design), and
        // a member's display name on a plan entry is in spirit plan data.
        // Additive — cookId stays for existing consumers.
        const members = new Map(
          (await listHouseholdMemberUsers(database, home.id)).map((member) => [
            member.userId,
            member,
          ]),
        );
        return (await listPlanEntries(database, home.id, from, to)).map((entry) => {
          const cook = entry.cookId === null ? undefined : members.get(entry.cookId);
          return {
            ...entry,
            cook:
              cook === undefined
                ? null
                : { id: cook.userId, displayName: cook.displayName, avatarUrl: cook.avatarUrl },
          };
        });
      },
    );

    /**
     * Cooked-recipes memory (#88): previously planned meals as type-ahead
     * suggestions, each with when it was last cooked. Derived from past plan
     * entries (date up to today, server clock in UTC) — no extra table.
     */
    app.get<{ Querystring: { q?: string; limit: number } }>(
      '/recipes',
      { schema: { querystring: recipesQuery } },
      async (request, reply) => {
        const auth = requireAuthUser(reply, request.authUser);
        const home = await household(reply, auth);
        if (home === undefined) return reply;
        const today = new Date().toISOString().slice(0, 10);
        const rows = await listCookedPlanEntries(database, home.id, today);
        return recipeSuggestions(rows, request.query.q ?? '', request.query.limit);
      },
    );

    /** Shared validation for create and move/edit; returns an error code or null. */
    async function validateEntryInput(
      householdId: string,
      input: {
        date?: string | undefined;
        slotId?: string | null | undefined;
        link?: string | null | undefined;
        imageUrl?: string | null | undefined;
        cookId?: string | null | undefined;
      },
    ): Promise<string | null> {
      if (input.date !== undefined && !isValidDate(input.date)) {
        return 'invalid_date';
      }
      if (typeof input.slotId === 'string') {
        const slot = await getMealSlot(database, householdId, input.slotId);
        if (slot === undefined) {
          return 'invalid_slot';
        }
      }
      if (typeof input.link === 'string' && !isValidLink(input.link)) {
        return 'invalid_link';
      }
      if (typeof input.imageUrl === 'string' && !isValidLink(input.imageUrl)) {
        return 'invalid_link';
      }
      if (
        typeof input.cookId === 'string' &&
        !(await isHouseholdMember(database, householdId, input.cookId))
      ) {
        return 'invalid_cook';
      }
      return null;
    }

    app.post<{ Body: EntryInput }>(
      '/entries',
      { schema: { body: entryBody } },
      async (request, reply) => {
        const auth = requireAuthUser(reply, request.authUser);
        const home = await household(reply, auth);
        if (home === undefined) return reply;

        let text = normalized(request.body.text) ?? null;
        let imageUrl = normalized(request.body.imageUrl) ?? null;
        const link = normalized(request.body.link) ?? null;
        const cookId = normalized(request.body.cookId) ?? null;
        const slotId = normalized(request.body.slotId) ?? null;
        if (text === null && link === null) {
          return reply.code(400).send({ error: 'text_or_link_required' });
        }
        if (text === null && link !== null) {
          const preview = await previewForLink(link);
          text = preview.text ?? null;
          imageUrl ??= preview.imageUrl ?? null;
        }
        const error = await validateEntryInput(home.id, {
          date: request.body.date,
          slotId,
          link,
          imageUrl,
          cookId,
        });
        if (error !== null) {
          return reply.code(400).send({ error });
        }
        const entry = await createPlanEntry(database, {
          householdId: home.id,
          date: request.body.date,
          slotId,
          text,
          link,
          imageUrl,
          cookId,
        });
        hub.publish(planTopic(home.id), { type: 'plan.entry.created', data: entry });
        return reply.code(201).send(entry);
      },
    );

    app.patch<{ Params: { entryId: string }; Body: EntryPatchInput }>(
      '/entries/:entryId',
      { schema: { params: entryParams, body: entryPatchBody } },
      async (request, reply) => {
        const auth = requireAuthUser(reply, request.authUser);
        const home = await household(reply, auth);
        const entry =
          home === undefined
            ? undefined
            : await getPlanEntry(database, home.id, request.params.entryId);
        if (home === undefined || entry === undefined) {
          return reply.code(404).send({ error: 'not_found' });
        }

        const text = normalized(request.body.text);
        const link = normalized(request.body.link);
        const imageUrl = normalized(request.body.imageUrl);
        const cookId = normalized(request.body.cookId);
        // '' clears the label, like the other optional fields.
        const slotId = normalized(request.body.slotId);
        const error = await validateEntryInput(home.id, {
          date: request.body.date,
          slotId,
          link,
          imageUrl,
          cookId,
        });
        if (error !== null) {
          return reply.code(400).send({ error });
        }

        const patch = {
          ...(request.body.date === undefined ? {} : { date: request.body.date }),
          ...(slotId === undefined ? {} : { slotId }),
          ...(text === undefined ? {} : { text }),
          ...(link === undefined ? {} : { link }),
          ...(imageUrl === undefined ? {} : { imageUrl }),
          ...(cookId === undefined ? {} : { cookId }),
        };
        const next = { ...entry, ...patch };
        if (next.text === null && next.link === null) {
          return reply.code(400).send({ error: 'text_or_link_required' });
        }
        if (next.text === null && next.link !== null) {
          const preview = await previewForLink(next.link);
          if (preview.text !== undefined) {
            patch.text = preview.text;
            next.text = preview.text;
          }
          if (next.imageUrl === null && preview.imageUrl !== undefined) {
            patch.imageUrl = preview.imageUrl;
            next.imageUrl = preview.imageUrl;
          }
        }
        await updatePlanEntry(database, entry.id, patch);
        hub.publish(planTopic(home.id), { type: 'plan.entry.updated', data: next });
        return next;
      },
    );

    app.delete<{ Params: { entryId: string } }>(
      '/entries/:entryId',
      { schema: { params: entryParams } },
      async (request, reply) => {
        const auth = requireAuthUser(reply, request.authUser);
        const home = await household(reply, auth);
        const entry =
          home === undefined
            ? undefined
            : await getPlanEntry(database, home.id, request.params.entryId);
        if (home === undefined || entry === undefined) {
          return reply.code(404).send({ error: 'not_found' });
        }
        await deletePlanEntry(database, entry.id);
        hub.publish(planTopic(home.id), { type: 'plan.entry.deleted', data: { id: entry.id } });
        return reply.code(204).send();
      },
    );
  };
}
