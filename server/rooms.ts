import { statSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import serveStatic from 'serve-static';
import WebSocket, { WebSocketServer } from 'ws';
import { createRoomAuthority, MAX_ROOM_CONNECTIONS } from '../src/game/multiplayer/authority.ts';
import { MAX_ROOM_MESSAGE_SIZE, ROOM_SOCKET_PATH } from '../src/game/multiplayer/protocol.ts';

const MAX_SOCKET_BUFFER = 64 * 1024;
const HEARTBEAT_MS = 15_000;

function staticGame(root: string) {
  if (!statSync(resolve(root, 'index.html'), { throwIfNoEntry: false })?.isFile()) {
    throw new Error('STATIC_ROOT must contain the exported game index.html');
  }
  const hashedAssets = resolve(root, '_next', 'static') + sep;
  return serveStatic(root, {
    extensions: ['html'],
    fallthrough: false,
    redirect: false,
    setHeaders(response, file) {
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Cache-Control', file.startsWith(hashedAssets) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
}

export function createRoomServer({ origins = [], countdownMs, staticRoot }: {
  origins?: string[];
  countdownMs?: number;
  staticRoot?: string;
} = {}) {
  const game = staticRoot ? staticGame(staticRoot) : null;
  const allowedOrigins = new Set(origins);
  const authority = createRoomAuthority({ countdownMs });
  const websocketOptions = {
    noServer: true,
    maxPayload: MAX_ROOM_MESSAGE_SIZE,
    maxFragments: 32,
    maxBufferedChunks: 128,
    perMessageDeflate: false,
    closeTimeout: 2_000,
  };
  const websocket = new WebSocketServer(websocketOptions);
  const alive = new WeakSet<WebSocket>();
  const server = createServer({ headersTimeout: 10_000, requestTimeout: 15_000 }, (request, response) => {
    const canRead = request.method === 'GET' || request.method === 'HEAD';
    if (request.url === '/healthz' && canRead) {
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end('{"ok":true}');
      return;
    }
    if (game && canRead) {
      game(request, response, (error?: { statusCode?: number; headers?: Record<string, string> }) => {
        if (response.headersSent) response.destroy();
        else response.writeHead(error?.statusCode ?? 404, error?.headers ?? {}).end();
      });
      return;
    }
    response.writeHead(404).end();
  });

  server.on('upgrade', (request, socket, head) => {
    const origin = request.headers.origin;
    const originUrl = origin && URL.canParse(origin) ? new URL(origin) : null;
    const sameOrigin = originUrl?.host === request.headers.host && (originUrl?.protocol === 'https:' || originUrl?.protocol === 'http:');
    let rejection: string | undefined;
    if (request.url !== ROOM_SOCKET_PATH) rejection = '404 Not Found';
    else if (allowedOrigins.size ? !origin || !allowedOrigins.has(origin) : game && !sameOrigin) rejection = '403 Forbidden';
    else if (websocket.clients.size >= MAX_ROOM_CONNECTIONS) rejection = '503 Service Unavailable';

    if (rejection) {
      socket.end(`HTTP/1.1 ${rejection}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      return;
    }

    websocket.handleUpgrade(request, socket, head, (client) => {
      client.on('error', () => client.terminate());
      const connection = authority.connect({
        send(message) {
          if (client.readyState !== WebSocket.OPEN) return;
          if (client.bufferedAmount > MAX_SOCKET_BUFFER) client.terminate();
          else client.send(JSON.stringify(message));
        },
        close() { client.close(1008, 'Room connection closed'); },
      });
      if (!connection) {
        client.close(1013, 'Server is busy');
        return;
      }

      alive.add(client);
      client.on('pong', () => alive.add(client));
      client.on('close', connection.disconnect);
      client.on('message', (data, binary) => {
        if (client.readyState !== WebSocket.OPEN) return;
        if (binary) client.close(1003, 'Send JSON text');
        else connection.receive(data.toString());
      });
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of websocket.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (alive.delete(client)) client.ping();
      else client.terminate();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  let closing: Promise<void> | null = null;
  return {
    server,
    close() {
      if (!closing) {
        authority.dispose();
        clearInterval(heartbeat);
        for (const client of websocket.clients) client.terminate();
        websocket.close();
        closing = new Promise((resolve, reject) => {
          server.close((error?: NodeJS.ErrnoException) => {
            if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
            else resolve();
          });
        });
      }
      return closing;
    },
  };
}

if (import.meta.main) {
  const host = process.env.HOST || '0.0.0.0';
  const port = Number(process.env.PORT || 8080);
  const origins = (process.env.ROOM_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean);
  const { server, close } = createRoomServer({ origins, staticRoot: process.env.STATIC_ROOT });
  server.listen(port, host, () => {
    const address = server.address();
    console.log(`Room service listening on ${host}:${typeof address === 'object' && address ? address.port : port}`);
  });
  const shutdown = () => {
    close().catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
