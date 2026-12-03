// WS upgrade handler for /ws/desktop/:id — same single-use ticket scheme as the
// SSH path (subprotocol `remotedeck.v1.<ticket>`), but the ticket's sessionId
// must match the path id AND a desktop session with that id must exist.
// The SSH upgrade handler (ws.ts) only handles /ws/sessions/; this one only
// handles /ws/desktop/.

import type { FastifyInstance } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { TicketStore } from '@remotedeck/core/ticket';
import { WS_SUBPROTOCOL_PREFIX } from '@remotedeck/protocol';
import type { DesktopSessionManager } from './desktop-manager.js';
import { startWsHeartbeat } from '../ws.js';

export function attachDesktopWebSocketServer(
  app: FastifyInstance,
  deps: { ticketStore: TicketStore; desktopManager: DesktopSessionManager },
): () => WebSocketServer {
  const { ticketStore, desktopManager } = deps;

  const wss = new WebSocketServer({
    noServer: true,
    // Echo back the offered remotedeck subprotocol so browser handshakes succeed.
    handleProtocols: (protocols: Set<string>) => {
      for (const p of protocols) if (p.startsWith(WS_SUBPROTOCOL_PREFIX)) return p;
      return false;
    },
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const info = (req as any).__remotedeckDesktop as { sessionId: string } | undefined;
    if (!info) { ws.close(1008, 'unauthorized'); return; }
    startWsHeartbeat(ws);
    desktopManager.attach(info.sessionId, ws);
  });

  return () => {
    app.server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '', 'http://localhost');
      if (!url.pathname.startsWith('/ws/desktop/')) return; // let other upgrade handlers pass
      const sessionId = url.pathname.split('/').filter(Boolean).pop() ?? '';
      const protos = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const ticketProto = protos.find((p) => p.startsWith(WS_SUBPROTOCOL_PREFIX));
      const ticket = ticketProto ? ticketProto.slice(WS_SUBPROTOCOL_PREFIX.length) : null;
      const redeemed = ticket ? ticketStore.redeem(ticket) : null;
      if (!redeemed || redeemed.sessionId !== sessionId || !desktopManager.get(sessionId)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      (req as any).__remotedeckDesktop = { sessionId };
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
    return wss;
  };
}
