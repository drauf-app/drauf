# Exposing drauf to the internet

drauf is built to run on a home network, but it is also safe to expose
behind a reverse proxy or a tunnel. This page covers what you need to
configure, and what the server already enforces on its own.

## Checklist

1. **TLS at the proxy.** drauf speaks plain HTTP on port 3000; the reverse
   proxy or tunnel terminates TLS.
2. **Set `TRUST_PROXY`.** Without it, every request appears to come from the
   proxy, so all clients share one rate-limit budget. A single attacker could
   then exhaust the login limit for everyone.
3. **Prefer OIDC with passkeys** and set `AUTH_LOCAL_ENABLED=false` on
   exposed instances, so there are no passwords to guess at all.
4. **Keep the image current.** Releases are published to
   `ghcr.io/drauf-app/drauf`; pin a minor line (e.g. `:0.2`) to receive
   patch releases with a plain pull.

## `TRUST_PROXY`

Tells the server which proxies may report the real client through
`X-Forwarded-For` and the original scheme through `X-Forwarded-Proto`.
The default is `false`, which is right for direct connections. Never trust
forwarding headers from clients you don't control: anyone could then
pretend to be any address.

| Value                     | Meaning                                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `false` (default)         | Ignore forwarding headers; use the TCP peer address.                                                                                              |
| `172.18.0.0/16, 10.0.0.1` | Trust only these addresses or CIDR ranges, e.g. the Docker network of your proxy. `loopback`, `linklocal` and `uniquelocal` work as named ranges. |
| `1`                       | Trust exactly one proxy hop in front of drauf.                                                                                                    |
| `true`                    | Trust any forwarding headers. Use this only if drauf cannot be reached except through the proxy or tunnel.                                        |

The narrowest setting that matches your setup is the best one. With Docker
Compose, the proxy's network range (`docker network inspect <network>`) is a
good choice.

## What drauf enforces

- **Authorization on every request**, including IDs nested in payloads:
  categories, stores and lists of other households are rejected.
- **Bearer tokens only:** no cookies, so there is no CSRF surface. API
  responses are same-origin only (no CORS). The sync WebSocket
  authenticates with its first message, so tokens never appear in URLs or
  logs.
- **Rate limits** on login, OIDC start/callback/exchange, token refresh,
  logout and password change, keyed on the real client address (see
  `TRUST_PROXY`).
- **Login lockout per client and username:** after 5 failed attempts from
  one address, that address is locked out for that username for 15 minutes.
  Someone guessing from elsewhere cannot lock the real user out. Unknown
  usernames are treated the same way, so a lockout doesn't reveal which
  accounts exist.
- **Response headers:** a strict Content-Security-Policy for the web app,
  `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer` on
  every response, and `Strict-Transport-Security` (180 days, without
  `includeSubDomains`) when the request arrived over HTTPS. That is detected
  directly, or through `X-Forwarded-Proto` with `TRUST_PROXY` set.
- **Request bodies** are limited to 1 MiB, with smaller limits for icon
  uploads and WebSocket frames.
- **Recipe imports** fetch only public addresses, with timeouts and size
  limits (SSRF guard).
- **No telemetry** and no third-party resources in the web app.

## Remote access for the iOS app

The iOS app can also reach a home instance without exposing it at all, via
end-to-end encrypted WebRTC data channels. See [remote.md](remote.md).
