import crypto from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Express, Request, RequestHandler, Response } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { WebSocket, WebSocketServer } from 'ws';

interface SanitizedPlayerCard {
  uid?: string | null;
  name: string;
  jerseyNumber: number;
  position?: string;
  avatarUrl?: string;
  overall: number;
  pace: number;
  shooting: number;
  passing: number;
  dribbling: number;
  defending: number;
  physical: number;
  isMeasured?: boolean;
}

interface SanitizedRoster {
  striker: SanitizedPlayerCard;
  winger1?: SanitizedPlayerCard;
  winger2?: SanitizedPlayerCard;
  keeper?: SanitizedPlayerCard;
}

interface RoomParticipant {
  clientId: string;
  uid: string | null;
  name: string;
  avatarUrl: string;
  card: SanitizedPlayerCard;
  ws: WebSocket | null;
  connected: boolean;
  lastSeenMs: number;
}

interface RoomMatchConfig {
  mode: '3v3' | '1v1' | 'penalty';
  difficulty: 'easy' | 'normal' | 'pro';
  durationSec: number;
  homeRoster?: SanitizedRoster;
  awayRoster?: SanitizedRoster;
}

interface GameRoom {
  roomCode: string;
  status: 'lobby' | 'playing';
  config: RoomMatchConfig;
  host: RoomParticipant;
  guest: RoomParticipant | null;
  createdAtMs: number;
  updatedAtMs: number;
}

interface SocketMeta {
  roomCode: string | null;
  role: 'host' | 'guest' | null;
  clientId: string;
}

interface AuthenticatedReq extends Request {
  authUser?: DecodedIdToken;
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(existing: Map<string, GameRoom>): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
    }
    if (!existing.has(code)) return code;
  }
  return `D${Date.now().toString(36).toUpperCase().slice(-5)}`;
}

function sanitizeRoomCode(raw: unknown): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

function sanitizeDisplayName(raw: unknown, fallback: string): string {
  const clean = String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 32);
  return clean || fallback;
}

function clampCardStat(raw: unknown, fallback = 72): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(40, Math.min(99, Math.round(n)));
}

function sanitizeCard(raw: unknown, fallbackName: string, fallbackJersey = 10): SanitizedPlayerCard {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const pace = clampCardStat(obj.pace, 72);
  const shooting = clampCardStat(obj.shooting, 72);
  const passing = clampCardStat(obj.passing, 72);
  const dribbling = clampCardStat(obj.dribbling, 72);
  const defending = clampCardStat(obj.defending, 70);
  const physical = clampCardStat(obj.physical, 72);
  const computedOvr = Math.round((pace + shooting + passing + dribbling + defending + physical) / 6);
  return {
    uid: obj.uid ? String(obj.uid).slice(0, 64) : null,
    name: sanitizeDisplayName(obj.name, fallbackName),
    jerseyNumber: Math.max(1, Math.min(99, Math.round(Number(obj.jerseyNumber) || fallbackJersey))),
    position: obj.position ? String(obj.position).slice(0, 20) : undefined,
    avatarUrl: typeof obj.avatarUrl === 'string' ? obj.avatarUrl.slice(0, 400) : undefined,
    overall: clampCardStat(obj.overall, computedOvr),
    pace,
    shooting,
    passing,
    dribbling,
    defending,
    physical,
    isMeasured: Boolean(obj.isMeasured),
  };
}

function sanitizeRoster(raw: unknown, fallbackCaptain: SanitizedPlayerCard): SanitizedRoster | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  return {
    striker: obj.striker ? sanitizeCard(obj.striker, fallbackCaptain.name, fallbackCaptain.jerseyNumber) : fallbackCaptain,
    winger1: obj.winger1 ? sanitizeCard(obj.winger1, 'Đồng đội 1', 9) : undefined,
    winger2: obj.winger2 ? sanitizeCard(obj.winger2, 'Đồng đội 2', 14) : undefined,
    keeper: obj.keeper ? sanitizeCard(obj.keeper, 'Thủ môn', 1) : undefined,
  };
}

function sanitizeConfig(raw: unknown, prev?: RoomMatchConfig): RoomMatchConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const mode =
    obj.mode === '1v1' || obj.mode === 'penalty' || obj.mode === '3v3'
      ? obj.mode
      : prev?.mode || '1v1';
  const difficulty =
    obj.difficulty === 'easy' || obj.difficulty === 'pro' || obj.difficulty === 'normal'
      ? obj.difficulty
      : prev?.difficulty || 'normal';
  const durationNum = Number(obj.durationSec);
  const durationSec =
    durationNum === 90 || durationNum === 120 || durationNum === 180
      ? durationNum
      : prev?.durationSec || 120;
  return {
    mode,
    difficulty,
    durationSec,
    homeRoster: prev?.homeRoster,
    awayRoster: prev?.awayRoster,
  };
}

function sendJson(ws: WebSocket | null, payload: Record<string, unknown>): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore closed socket send errors
  }
}

export function attachGameRoomServer(
  httpServer: HttpServer,
  app: Express,
  deps: {
    adminDb: Firestore;
    requireAuth: RequestHandler;
  }
): void {
  const rooms = new Map<string, GameRoom>();
  const socketMeta = new WeakMap<WebSocket, SocketMeta>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  const serializeRoomFor = (room: GameRoom, yourRole: 'host' | 'guest') => ({
    roomCode: room.roomCode,
    status: room.status,
    config: room.config,
    host: {
      clientId: room.host.clientId,
      uid: room.host.uid,
      name: room.host.name,
      avatarUrl: room.host.avatarUrl,
      card: room.host.card,
      connected: room.host.connected,
    },
    guest: room.guest
      ? {
          clientId: room.guest.clientId,
          uid: room.guest.uid,
          name: room.guest.name,
          avatarUrl: room.guest.avatarUrl,
          card: room.guest.card,
          connected: room.guest.connected,
        }
      : null,
    yourRole,
  });

  const broadcastRoomState = (room: GameRoom): void => {
    room.updatedAtMs = Date.now();
    sendJson(room.host.ws, {
      type: 'room:state',
      room: serializeRoomFor(room, 'host'),
    });
    if (room.guest) {
      sendJson(room.guest.ws, {
        type: 'room:state',
        room: serializeRoomFor(room, 'guest'),
      });
    }
  };

  const leaveCurrentRoom = (ws: WebSocket, permanent: boolean): void => {
    const meta = socketMeta.get(ws);
    if (!meta || !meta.roomCode) return;
    const room = rooms.get(meta.roomCode);
    meta.roomCode = null;
    const role = meta.role;
    meta.role = null;
    if (!room || !role) return;

    if (role === 'host') {
      if (room.host.ws === ws) {
        room.host.ws = null;
        room.host.connected = false;
        room.host.lastSeenMs = Date.now();
      }
      if (permanent) {
        if (room.guest) {
          sendJson(room.guest.ws, {
            type: 'room:closed',
            message: 'Chủ phòng đã rời khỏi phòng chơi.',
          });
        }
        rooms.delete(room.roomCode);
        return;
      }
      broadcastRoomState(room);
    } else if (role === 'guest' && room.guest) {
      if (room.guest.ws === ws) {
        room.guest.ws = null;
        room.guest.connected = false;
        room.guest.lastSeenMs = Date.now();
      }
      if (permanent) {
        room.guest = null;
        room.status = 'lobby';
        sendJson(room.host.ws, {
          type: 'room:notice',
          message: 'Bạn chơi đã rời phòng.',
        });
      }
      broadcastRoomState(room);
    }
  };

  // Periodic cleanup of stale rooms (> 20 minutes inactive or both disconnected > 2 minutes)
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      const bothOffline = !room.host.connected && (!room.guest || !room.guest.connected);
      if ((bothOffline && now - room.updatedAtMs > 120_000) || now - room.updatedAtMs > 20 * 60_000) {
        rooms.delete(code);
      }
    }
  }, 30_000);
  cleanupTimer.unref?.();

  httpServer.on('upgrade', (req: IncomingMessage, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath !== '/ws/game') {
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    const initialClientId = crypto.randomBytes(8).toString('hex');
    socketMeta.set(ws, { roomCode: null, role: null, clientId: initialClientId });

    ws.on('message', (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(rawData)) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = String(msg.type || '');
      const meta = socketMeta.get(ws);
      if (!meta) return;

      if (type === 'ping') {
        sendJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'room:create') {
        leaveCurrentRoom(ws, true);
        const clientId = String(msg.clientId || meta.clientId).slice(0, 40) || meta.clientId;
        meta.clientId = clientId;
        const roomCode = generateRoomCode(rooms);
        const hostName = sanitizeDisplayName(msg.name, 'Chủ phòng');
        const hostCard = sanitizeCard(msg.card, hostName, 10);
        const baseCfg = sanitizeConfig(msg.config);
        baseCfg.homeRoster = sanitizeRoster(msg.roster, hostCard) || { striker: hostCard };
        const room: GameRoom = {
          roomCode,
          status: 'lobby',
          config: baseCfg,
          host: {
            clientId,
            uid: msg.uid ? String(msg.uid).slice(0, 64) : null,
            name: hostName,
            avatarUrl: typeof msg.avatarUrl === 'string' ? msg.avatarUrl.slice(0, 400) : '',
            card: hostCard,
            ws,
            connected: true,
            lastSeenMs: Date.now(),
          },
          guest: null,
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
        };
        rooms.set(roomCode, room);
        meta.roomCode = roomCode;
        meta.role = 'host';
        broadcastRoomState(room);
        return;
      }

      if (type === 'room:join') {
        const roomCode = sanitizeRoomCode(msg.roomCode);
        const room = rooms.get(roomCode);
        if (!room) {
          sendJson(ws, {
            type: 'room:error',
            message: `Không tìm thấy phòng #${roomCode || '?'}. Kiểm tra lại mã phòng nhé!`,
          });
          return;
        }

        const clientId = String(msg.clientId || meta.clientId).slice(0, 40) || meta.clientId;
        const uid = msg.uid ? String(msg.uid).slice(0, 64) : null;
        const name = sanitizeDisplayName(msg.name, 'Bạn chơi');
        const avatarUrl = typeof msg.avatarUrl === 'string' ? msg.avatarUrl.slice(0, 400) : '';
        const incomingCard = sanitizeCard(msg.card, name, 10);
        meta.clientId = clientId;

        // Reconnect as host if matching clientId or uid
        if (
          room.host.clientId === clientId ||
          (uid && room.host.uid && room.host.uid === uid && !room.host.connected)
        ) {
          if (meta.roomCode && meta.roomCode !== roomCode) leaveCurrentRoom(ws, true);
          room.host.ws = ws;
          room.host.connected = true;
          room.host.name = name;
          room.host.avatarUrl = avatarUrl || room.host.avatarUrl;
          if (msg.card) room.host.card = incomingCard;
          if (msg.roster) room.config.homeRoster = sanitizeRoster(msg.roster, room.host.card) || { striker: room.host.card };
          room.host.lastSeenMs = Date.now();
          meta.roomCode = roomCode;
          meta.role = 'host';
          broadcastRoomState(room);
          return;
        }

        // Reconnect as guest if matching clientId or uid, OR join empty guest slot
        const isExistingGuest =
          room.guest &&
          (room.guest.clientId === clientId ||
            (uid && room.guest.uid && room.guest.uid === uid));

        if (room.guest && room.guest.connected && !isExistingGuest) {
          sendJson(ws, {
            type: 'room:error',
            message: `Phòng #${roomCode} đã đủ 2 người chơi rồi.`,
          });
          return;
        }

        if (meta.roomCode && meta.roomCode !== roomCode) leaveCurrentRoom(ws, true);
        room.guest = {
          clientId,
          uid,
          name,
          avatarUrl,
          card: incomingCard,
          ws,
          connected: true,
          lastSeenMs: Date.now(),
        };
        room.config.awayRoster = sanitizeRoster(msg.roster, incomingCard) || { striker: incomingCard };
        meta.roomCode = roomCode;
        meta.role = 'guest';
        broadcastRoomState(room);
        return;
      }

      if (type === 'room:leave') {
        leaveCurrentRoom(ws, true);
        return;
      }

      if (!meta.roomCode || !meta.role) return;
      const room = rooms.get(meta.roomCode);
      if (!room) return;
      room.updatedAtMs = Date.now();

      if (type === 'room:config' && meta.role === 'host') {
        room.config = sanitizeConfig(msg.config, room.config);
        broadcastRoomState(room);
        return;
      }

      if (type === 'match:start' && meta.role === 'host') {
        if (!room.guest || !room.guest.connected) {
          sendJson(ws, {
            type: 'room:error',
            message: 'Hãy chờ bạn bè vào phòng trước khi bắt đầu trận đấu!',
          });
          return;
        }
        const nextCfg = sanitizeConfig(msg.config, room.config);
        nextCfg.homeRoster = {
          ...(room.config.homeRoster || { striker: room.host.card }),
          striker: room.host.card,
        };
        nextCfg.awayRoster = {
          ...(room.config.awayRoster || { striker: room.guest.card }),
          striker: room.guest.card,
        };
        room.config = nextCfg;
        room.status = 'playing';
        const payload = {
          type: 'match:start',
          config: room.config,
          hostName: room.host.name,
          guestName: room.guest.name,
        };
        sendJson(room.host.ws, payload);
        sendJson(room.guest.ws, payload);
        broadcastRoomState(room);
        return;
      }

      if (type === 'match:restart') {
        if (room.status !== 'playing') return;
        const payload = {
          type: 'match:restart',
          config: room.config,
          requestedBy: meta.role,
        };
        sendJson(room.host.ws, payload);
        if (room.guest) sendJson(room.guest.ws, payload);
        return;
      }

      if (type === 'match:menu') {
        room.status = 'lobby';
        const payload = { type: 'match:menu', requestedBy: meta.role };
        sendJson(room.host.ws, payload);
        if (room.guest) sendJson(room.guest.ws, payload);
        broadcastRoomState(room);
        return;
      }

      if (type === 'match:pause') {
        const payload = { type: 'match:pause', requestedBy: meta.role };
        sendJson(room.host.ws, payload);
        if (room.guest) sendJson(room.guest.ws, payload);
        return;
      }

      // Guest -> Host live input stream
      if (type === 'player:input' && meta.role === 'guest') {
        sendJson(room.host.ws, {
          type: 'player:input',
          input: msg.input,
        });
        return;
      }

      // Host -> Guest authoritative 3D snapshot stream
      if (type === 'match:snapshot' && meta.role === 'host' && room.guest) {
        sendJson(room.guest.ws, {
          type: 'match:snapshot',
          snapshot: msg.snapshot,
        });
      }
    });

    ws.on('close', () => {
      leaveCurrentRoom(ws, false);
    });
  });

  // REST API: Send real-time Firestore notification inviting a DUGball friend into an active game room
  app.post('/api/game/invite', deps.requireAuth, async (req: AuthenticatedReq, res: Response) => {
    const authUser = req.authUser!;
    const roomCode = sanitizeRoomCode(req.body?.roomCode);
    const friendUid = String(req.body?.friendUid || '').trim();
    const hostName = sanitizeDisplayName(
      req.body?.hostName || authUser.name || authUser.email?.split('@')[0],
      'Bạn bè DUGball'
    );

    if (!roomCode || !friendUid || friendUid === authUser.uid) {
      res.status(400).json({ error: 'Thông tin mời bạn chơi game không hợp lệ.' });
      return;
    }

    const room = rooms.get(roomCode);
    if (!room) {
      res.status(404).json({ error: 'Phòng chơi không tồn tại hoặc đã đóng.' });
      return;
    }

    const modeLabel =
      room.config.mode === '3v3'
        ? 'Đấu Đội 3v3'
        : room.config.mode === 'penalty'
        ? 'Sút Luân Lưu'
        : 'Đấu Đơn 1v1';

    try {
      await deps.adminDb.collection('notifications').doc().set({
        recipientUid: friendUid,
        title: `Lời mời chơi DUGBALLS 3D từ ${hostName}`,
        message: `${hostName} mời bạn vào phòng #${roomCode} (${modeLabel}). Bấm "Vào phòng ngay" để so tài!`,
        type: 'game_invite',
        roomCode,
        hostName,
        gameMode: room.config.mode,
        read: false,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      res.json({ ok: true, roomCode });
    } catch (err) {
      console.error('Failed to send game invite notification:', err);
      res.status(500).json({ error: 'Không thể gửi lời mời lúc này. Bạn có thể copy link phòng gửi bạn nhé.' });
    }
  });
}
