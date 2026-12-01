// Throwaway spike for #142: measures whether a browser on a remote network can
// establish a direct (STUN-only) WebRTC data channel to this machine.
// One process = static page + WebSocket signaling + werift home peer.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RTCPeerConnection } from 'werift';
import { WebSocketServer } from 'ws';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8787);
const TOKEN = process.env.SPIKE_TOKEN ?? randomBytes(8).toString('hex');

async function buildIceServers() {
  const keyId = process.env.CF_TURN_KEY_ID;
  const apiToken = process.env.CF_TURN_API_TOKEN;
  const stunOnly = [{ urls: 'stun:stun.cloudflare.com:3478' }];
  if (!keyId || !apiToken) return stunOnly;
  const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ttl: 43200 }),
  });
  if (!response.ok) {
    console.error('TURN credential mint failed:', response.status);
    return stunOnly;
  }
  const { iceServers } = await response.json();
  return [
    { urls: 'stun:stun.cloudflare.com:3478' },
    {
      urls: 'turn:turn.cloudflare.com:3478?transport=udp',
      username: iceServers.username,
      credential: iceServers.credential,
    },
  ];
}
const ICE_SERVERS = await buildIceServers();
console.log('ICE servers:', ICE_SERVERS.map((s) => s.urls).join(' | '));
const resultsDir = join(here, 'results');
mkdirSync(resultsDir, { recursive: true });

const page = readFileSync(join(here, 'index.html'), 'utf8');

const http = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === `/t/${TOKEN}` || url.pathname === `/t/${TOKEN}/`) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(page);
    return;
  }
  if (url.pathname === '/ice' && url.searchParams.get('token') === TOKEN) {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ iceServers: ICE_SERVERS }));
    return;
  }
  res.writeHead(404).end('not found');
});

const wss = new WebSocketServer({ noServer: true });
http.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname !== '/ws' || url.searchParams.get('token') !== TOKEN) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

function log(...parts) {
  console.log(new Date().toISOString(), ...parts);
}

wss.on('connection', (ws) => {
  const id = randomBytes(3).toString('hex');
  log(`[${id}] signaling connected`);
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS, iceUseIpv6: true });
  const send = (msg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };

  pc.onIceCandidate.subscribe((candidate) => {
    const json = candidate.toJSON();
    log(`[${id}] local candidate: ${json.candidate}`);
    send({ type: 'candidate', candidate: json });
  });
  pc.connectionStateChange.subscribe((state) => log(`[${id}] connection: ${state}`));
  pc.onDataChannel.subscribe((dc) => {
    log(`[${id}] data channel: ${dc.label}`);
    dc.error.subscribe((error) => log(`[${id}] dc error:`, error.message ?? error));
    dc.onMessage.subscribe((raw) => {
      const text = typeof raw === 'string' ? raw : raw.toString();
      try {
        const msg = JSON.parse(text);
        if (msg.type === 'ping') {
          dc.send(JSON.stringify({ type: 'pong', t: msg.t, serverTime: Date.now() }));
          return;
        }
      } catch {
        // fall through to echo
      }
      dc.send(text);
    });
  });

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    try {
      if (msg.type === 'offer') {
        log(`[${id}] offer received`);
        await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        send({ type: 'answer', sdp: pc.localDescription.sdp });
      } else if (msg.type === 'candidate' && msg.candidate) {
        log(`[${id}] remote candidate: ${msg.candidate.candidate}`);
        await pc.addIceCandidate(msg.candidate);
      } else if (msg.type === 'report') {
        const file = join(resultsDir, `${Date.now()}-${id}.json`);
        writeFileSync(file, JSON.stringify(msg.report, null, 2));
        log(`[${id}] REPORT saved: ${file}`);
        log(`[${id}] REPORT summary:`, JSON.stringify(msg.report.summary ?? msg.report));
      }
    } catch (error) {
      log(`[${id}] error:`, error.message ?? error);
      send({ type: 'error', message: String(error.message ?? error) });
    }
  });

  ws.on('close', () => {
    log(`[${id}] signaling closed`);
    pc.close().catch(() => {});
  });
});

http.listen(PORT, () => {
  const fingerprint = createHash('sha256').update(TOKEN).digest('hex').slice(0, 8);
  log(`spike server on http://localhost:${PORT}/t/${TOKEN} (token fp ${fingerprint})`);
  log('expose with: cloudflared tunnel --url', `http://localhost:${PORT}`);
});
