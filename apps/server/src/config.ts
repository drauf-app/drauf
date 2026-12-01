import { isIP } from 'node:net';
import { join } from 'node:path';
import { envSchema } from 'env-schema';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

export type DatabaseConfig =
  | { dialect: 'postgres'; url: string }
  | { dialect: 'sqlite'; file: string };

export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string | undefined;
  scopes: string;
  groupsClaim: string;
  adminGroup: string | undefined;
  /** Allowed non-relative client redirects (e.g. an app scheme like drauf://auth). */
  appRedirects: string[];
}

/**
 * Optional LLM category guessing (#22). Off unless configured; enabling it
 * means item names are sent to the configured endpoint.
 */
export type CategorizeConfig =
  | { provider: 'anthropic'; apiKey: string; model: string; modelFromEnv: boolean }
  | {
      provider: 'openai';
      baseUrl: string;
      apiKey: string | undefined;
      model: string;
      modelFromEnv: boolean;
    };

/** Standard WebRTC ICE server entry, as handed to peers and pairing payloads. */
export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/**
 * Remote access for the iOS app (#142). Present only when REMOTE_ENABLED=true;
 * the whole feature is dormant otherwise.
 */
export interface RemoteConfig {
  /** WebSocket URL of the signaling relay, e.g. wss://relay.example/v1. */
  signalUrl: string;
  /** Static ICE servers, included in pairing payloads (STUN by default). */
  iceServers: IceServer[];
  /** Mints short-lived TURN credentials on demand; undefined = STUN only. */
  cloudflareTurn: { keyId: string; apiToken: string } | undefined;
}

export interface Config {
  host: string;
  port: number;
  logLevel: LogLevel;
  database: DatabaseConfig;
  /** Signs access tokens. Required, at least 32 characters. */
  authSecret: string;
  /** Local username/password login can be turned off for OIDC-only installs. */
  localLoginEnabled: boolean;
  /** Public base URL of this instance; required for OIDC (callback URL). */
  publicUrl: string | undefined;
  oidc: OidcConfig | undefined;
  /** Provider ids (e.g. "cookidoo") whose recipe import is turned off. */
  disabledProviders: string[];
  /** Directory with the built web app; served when it exists. */
  webDir: string;
  /** Instance icons dropped into the data volume (#71): DATA_DIR/icons. */
  iconsDir: string;
  /** Cached IdP profile pictures (#98): DATA_DIR/avatars. */
  avatarsDir: string;
  /** LLM category guessing; undefined = off (the default). */
  categorize: CategorizeConfig | undefined;
  /** Baked into the image by the release workflow; "dev" otherwise (#74). */
  version: string;
  commit: string | undefined;
  /** Env pin for the update-check setting; undefined = admin-controlled. */
  updateCheck: boolean | undefined;
  /** Remote access for the iOS app (#142); undefined = off (the default). */
  remote: RemoteConfig | undefined;
  /**
   * Which proxies may set X-Forwarded-For/-Proto (#140): false (default,
   * direct connections), true (any, e.g. a tunnel), a hop count, or a list
   * of addresses/CIDRs. Rate limits and lockout key on the real client IP.
   */
  trustProxy: TrustProxy;
}

export type TrustProxy = boolean | number | string[];

interface Env {
  HOST: string;
  PORT: number;
  LOG_LEVEL: LogLevel;
  DATABASE_URL?: string;
  DATA_DIR: string;
  AUTH_SECRET: string;
  AUTH_LOCAL_ENABLED: boolean;
  PUBLIC_URL?: string;
  OIDC_ISSUER?: string;
  OIDC_CLIENT_ID?: string;
  OIDC_CLIENT_SECRET?: string;
  OIDC_SCOPES: string;
  OIDC_GROUPS_CLAIM: string;
  OIDC_ADMIN_GROUP?: string;
  OIDC_APP_REDIRECTS?: string;
  IMPORT_DISABLED_PROVIDERS?: string;
  WEB_DIR: string;
  CATEGORIZE_LLM?: 'anthropic' | 'openai';
  CATEGORIZE_MODEL?: string;
  CATEGORIZE_BASE_URL: string;
  CATEGORIZE_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  DRAUF_VERSION: string;
  DRAUF_COMMIT?: string;
  UPDATE_CHECK_ENABLED?: boolean;
  REMOTE_ENABLED: boolean;
  REMOTE_SIGNAL_URL?: string;
  REMOTE_ICE_SERVERS?: string;
  REMOTE_TURN_CF_KEY_ID?: string;
  REMOTE_TURN_CF_API_TOKEN?: string;
  TRUST_PROXY?: string;
}

const schema = {
  type: 'object',
  required: ['AUTH_SECRET'],
  properties: {
    HOST: { type: 'string', default: '0.0.0.0' },
    PORT: { type: 'number', minimum: 1, maximum: 65535, default: 3000 },
    LOG_LEVEL: { type: 'string', enum: [...LOG_LEVELS], default: 'info' },
    DATABASE_URL: { type: 'string' },
    DATA_DIR: { type: 'string', default: './data' },
    AUTH_SECRET: { type: 'string', minLength: 32 },
    AUTH_LOCAL_ENABLED: { type: 'boolean', default: true },
    PUBLIC_URL: { type: 'string' },
    OIDC_ISSUER: { type: 'string' },
    OIDC_CLIENT_ID: { type: 'string' },
    OIDC_CLIENT_SECRET: { type: 'string' },
    OIDC_SCOPES: { type: 'string', default: 'openid profile' },
    OIDC_GROUPS_CLAIM: { type: 'string', default: 'groups' },
    OIDC_ADMIN_GROUP: { type: 'string' },
    OIDC_APP_REDIRECTS: { type: 'string' },
    IMPORT_DISABLED_PROVIDERS: { type: 'string' },
    WEB_DIR: { type: 'string', default: '../web/dist' },
    CATEGORIZE_LLM: { type: 'string', enum: ['anthropic', 'openai'] },
    CATEGORIZE_MODEL: { type: 'string' },
    CATEGORIZE_BASE_URL: { type: 'string', default: 'https://api.openai.com/v1' },
    CATEGORIZE_API_KEY: { type: 'string' },
    ANTHROPIC_API_KEY: { type: 'string' },
    DRAUF_VERSION: { type: 'string', default: 'dev' },
    DRAUF_COMMIT: { type: 'string' },
    UPDATE_CHECK_ENABLED: { type: 'boolean' },
    REMOTE_ENABLED: { type: 'boolean', default: false },
    REMOTE_SIGNAL_URL: { type: 'string' },
    REMOTE_ICE_SERVERS: { type: 'string' },
    REMOTE_TURN_CF_KEY_ID: { type: 'string' },
    REMOTE_TURN_CF_API_TOKEN: { type: 'string' },
    TRUST_PROXY: { type: 'string' },
  },
} as const;

function requireUrl(value: string, name: string): void {
  try {
    new URL(value);
  } catch {
    throw new Error(`${name} must be a valid URL`);
  }
}

function resolveOidc(env: Env): OidcConfig | undefined {
  if (env.OIDC_ISSUER === undefined) {
    return undefined;
  }
  requireUrl(env.OIDC_ISSUER, 'OIDC_ISSUER');
  if (env.OIDC_CLIENT_ID === undefined) {
    throw new Error('OIDC_CLIENT_ID is required when OIDC_ISSUER is set');
  }
  if (env.PUBLIC_URL === undefined) {
    throw new Error('PUBLIC_URL is required when OIDC_ISSUER is set (for the callback URL)');
  }
  requireUrl(env.PUBLIC_URL, 'PUBLIC_URL');
  return {
    issuer: env.OIDC_ISSUER,
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET,
    scopes: env.OIDC_SCOPES,
    groupsClaim: env.OIDC_GROUPS_CLAIM,
    adminGroup: env.OIDC_ADMIN_GROUP,
    appRedirects: (env.OIDC_APP_REDIRECTS ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry !== ''),
  };
}

function resolveCategorize(env: Env): CategorizeConfig | undefined {
  if (env.CATEGORIZE_LLM === undefined) {
    return undefined;
  }
  if (env.CATEGORIZE_LLM === 'anthropic') {
    if (env.ANTHROPIC_API_KEY === undefined) {
      throw new Error('ANTHROPIC_API_KEY is required when CATEGORIZE_LLM=anthropic');
    }
    return {
      provider: 'anthropic',
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.CATEGORIZE_MODEL ?? 'claude-opus-5-5',
      modelFromEnv: env.CATEGORIZE_MODEL !== undefined,
    };
  }
  // 'openai' also covers local models: Ollama, LM Studio and vLLM expose
  // the same chat-completions API, so self-hosters need no third backend.
  if (env.CATEGORIZE_MODEL === undefined) {
    throw new Error('CATEGORIZE_MODEL is required when CATEGORIZE_LLM=openai');
  }
  requireUrl(env.CATEGORIZE_BASE_URL, 'CATEGORIZE_BASE_URL');
  return {
    provider: 'openai',
    baseUrl: env.CATEGORIZE_BASE_URL.replace(/\/$/, ''),
    apiKey: env.CATEGORIZE_API_KEY,
    model: env.CATEGORIZE_MODEL,
    modelFromEnv: true,
  };
}

const DEFAULT_ICE_SERVERS: IceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478'] }];

function parseIceServers(raw: string): IceServer[] {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('REMOTE_ICE_SERVERS must be valid JSON');
  }
  if (!Array.isArray(value)) {
    throw new Error('REMOTE_ICE_SERVERS must be a JSON array of {urls, username?, credential?}');
  }
  return value.map((entry) => {
    const record = entry as Record<string, unknown>;
    const urls = Array.isArray(record.urls)
      ? record.urls
      : typeof record.urls === 'string'
        ? [record.urls]
        : undefined;
    if (urls === undefined || !urls.every((url) => typeof url === 'string')) {
      throw new Error('REMOTE_ICE_SERVERS entries need a "urls" string or string array');
    }
    const server: IceServer = { urls: urls as string[] };
    if (typeof record.username === 'string') {
      server.username = record.username;
    }
    if (typeof record.credential === 'string') {
      server.credential = record.credential;
    }
    return server;
  });
}

function resolveRemote(env: Env): RemoteConfig | undefined {
  if (!env.REMOTE_ENABLED) {
    return undefined;
  }
  if (env.REMOTE_SIGNAL_URL === undefined) {
    throw new Error('REMOTE_SIGNAL_URL is required when REMOTE_ENABLED=true');
  }
  requireUrl(env.REMOTE_SIGNAL_URL, 'REMOTE_SIGNAL_URL');
  const protocol = new URL(env.REMOTE_SIGNAL_URL).protocol;
  if (protocol !== 'ws:' && protocol !== 'wss:') {
    throw new Error('REMOTE_SIGNAL_URL must be a ws:// or wss:// URL');
  }
  if ((env.REMOTE_TURN_CF_KEY_ID === undefined) !== (env.REMOTE_TURN_CF_API_TOKEN === undefined)) {
    throw new Error('REMOTE_TURN_CF_KEY_ID and REMOTE_TURN_CF_API_TOKEN must be set together');
  }
  return {
    signalUrl: env.REMOTE_SIGNAL_URL,
    iceServers:
      env.REMOTE_ICE_SERVERS === undefined
        ? DEFAULT_ICE_SERVERS
        : parseIceServers(env.REMOTE_ICE_SERVERS),
    cloudflareTurn:
      env.REMOTE_TURN_CF_KEY_ID === undefined || env.REMOTE_TURN_CF_API_TOKEN === undefined
        ? undefined
        : { keyId: env.REMOTE_TURN_CF_KEY_ID, apiToken: env.REMOTE_TURN_CF_API_TOKEN },
  };
}

/** proxy-addr's named ranges, accepted alongside addresses and CIDRs. */
const PROXY_RANGE_NAMES = new Set(['loopback', 'linklocal', 'uniquelocal']);

function isProxyAddress(entry: string): boolean {
  if (PROXY_RANGE_NAMES.has(entry)) {
    return true;
  }
  const [address = '', bits, ...rest] = entry.split('/');
  const family = isIP(address);
  if (family === 0 || rest.length > 0) {
    return false;
  }
  if (bits === undefined) {
    return true;
  }
  const prefix = Number(bits);
  return /^\d+$/.test(bits) && prefix <= (family === 4 ? 32 : 128);
}

export function parseTrustProxy(value: string | undefined): TrustProxy {
  const raw = value?.trim() ?? '';
  if (raw === '' || raw === 'false') {
    return false;
  }
  if (raw === 'true') {
    return true;
  }
  if (/^\d+$/.test(raw)) {
    const hops = Number(raw);
    if (hops < 1) {
      throw new Error('TRUST_PROXY hop count must be at least 1 (use false to turn it off)');
    }
    return hops;
  }
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  const invalid = entries.filter((entry) => !isProxyAddress(entry));
  if (invalid.length > 0) {
    throw new Error(
      `TRUST_PROXY must be true, false, a hop count or a comma-separated list of addresses/CIDRs (invalid: ${invalid.join(', ')})`,
    );
  }
  return entries;
}

function resolveDatabase(url: string | undefined, dataDir: string): DatabaseConfig {
  if (url === undefined || url === '') {
    return { dialect: 'sqlite', file: join(dataDir, 'drauf.db') };
  }
  if (url.startsWith('postgres://') || url.startsWith('postgresql://')) {
    return { dialect: 'postgres', url };
  }
  if (url.startsWith('sqlite://')) {
    return { dialect: 'sqlite', file: url.slice('sqlite://'.length) };
  }
  throw new Error('DATABASE_URL must start with postgres://, postgresql:// or sqlite://');
}

/**
 * Database-only configuration for CLI tools (e.g. create-user): they must
 * work without AUTH_SECRET and the other server settings.
 */
export function loadDatabaseConfig(data: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const env = envSchema<Pick<Env, 'DATABASE_URL' | 'DATA_DIR'>>({
    schema: {
      type: 'object',
      properties: {
        DATABASE_URL: { type: 'string' },
        DATA_DIR: { type: 'string', default: './data' },
      },
    } as const,
    data,
  });
  return resolveDatabase(env.DATABASE_URL, env.DATA_DIR);
}

/** Reads and validates configuration from environment variables (the only config source). */
export function loadConfig(data: NodeJS.ProcessEnv = process.env): Config {
  const env = envSchema<Env>({ schema, data });
  return {
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    database: resolveDatabase(env.DATABASE_URL, env.DATA_DIR),
    authSecret: env.AUTH_SECRET,
    localLoginEnabled: env.AUTH_LOCAL_ENABLED,
    publicUrl: env.PUBLIC_URL?.replace(/\/$/, ''),
    oidc: resolveOidc(env),
    disabledProviders: (env.IMPORT_DISABLED_PROVIDERS ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry !== ''),
    webDir: env.WEB_DIR,
    iconsDir: join(env.DATA_DIR, 'icons'),
    avatarsDir: join(env.DATA_DIR, 'avatars'),
    categorize: resolveCategorize(env),
    version: env.DRAUF_VERSION.replace(/^v/, ''),
    commit: env.DRAUF_COMMIT === '' ? undefined : env.DRAUF_COMMIT,
    updateCheck: env.UPDATE_CHECK_ENABLED,
    remote: resolveRemote(env),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
  };
}
