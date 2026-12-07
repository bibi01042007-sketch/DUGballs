import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Link2,
  LogOut,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Play,
  RotateCcw,
  Send,
  Shield,
  Trophy,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import type { PlayerCombineStats, UserProfile } from '../types/football';
import { SoccerGameEngine } from '../soccer/engine';
import {
  buildAllCommunityPlayerCards,
  buildCardFromUserProfile,
  buildRosterForCaptain,
  buildSoloMatchRosters,
  DEFAULT_AWAY_ROSTER,
  DEFAULT_HOME_ROSTER,
  normalizePlayerCard,
} from '../soccer/playerCardMapper';
import {
  CameraPreset,
  Difficulty,
  GameMode,
  GameRoomState,
  HudSnapshot,
  MatchConfig,
  NetMatchSnapshot,
  RemotePlayerInput,
  SoccerPlayerCard,
} from '../soccer/types';

export interface GameInviteFriend {
  uid: string;
  displayName: string;
  avatarUrl?: string;
  district?: string;
}

interface SoccerGameViewProps {
  friends?: GameInviteFriend[];
  publicUsers?: UserProfile[];
  playerCombines?: Record<string, PlayerCombineStats>;
  initialRoomCode?: string | null;
  onClearInitialRoom?: () => void;
  onNotify?: (msg: string, isError?: boolean) => void;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function getOrCreateClientId(): string {
  const key = 'dugballs_mp_client_id';
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    const created = `c_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    window.sessionStorage.setItem(key, created);
    return created;
  } catch {
    return `c_${Math.random().toString(36).slice(2, 12)}`;
  }
}

function buildGameWsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/game`;
}

function ovrBadgeClass(ovr: number): string {
  if (ovr >= 85) return 'bg-amber-400 text-slate-950 border-yellow-200';
  if (ovr >= 75) return 'bg-emerald-500 text-slate-950 border-emerald-300';
  return 'bg-slate-700 text-white border-slate-500';
}

const CAMERA_LABELS: Record<CameraPreset, string> = {
  broadcast: 'Truyền hình',
  action: 'Theo bóng',
  tactical: 'Trên cao',
};

const MODE_LABELS: Record<GameMode, string> = {
  '3v3': 'Đấu Đội 3v3',
  '1v1': 'Đấu Đơn 1v1',
  penalty: 'Sút Luân Lưu',
};

const INITIAL_HUD: HudSnapshot = {
  phase: 'menu',
  mode: '3v3',
  difficulty: 'normal',
  cameraPreset: 'broadcast',
  homeScore: 0,
  awayScore: 0,
  timeRemaining: 120,
  half: 1,
  shotCharge: 0,
  stamina: 1,
  hasBall: false,
  controlledPlayerName: 'Quang Hải',
  controlledPlayerNumber: 19,
  controlledPlayerCard: DEFAULT_HOME_ROSTER.striker,
  lastShotKmh: 0,
  soundMuted: false,
  musicEnabled: true,
  isReplay: false,
  banner: null,
  stats: {
    homeShots: 0,
    awayShots: 0,
    homeOnTarget: 0,
    awayOnTarget: 0,
    homePossessionTime: 0,
    awayPossessionTime: 0,
    topShotKmh: 0,
    homeGoals: 0,
    awayGoals: 0,
  },
  penalty: null,
};

const StatPillStrip: React.FC<{ card: SoccerPlayerCard; compact?: boolean }> = ({
  card,
  compact = false,
}) => (
  <div
    className={`grid grid-cols-6 gap-1 font-mono-tabular text-center ${
      compact ? 'text-[10px]' : 'text-[11px]'
    }`}
  >
    {(
      [
        { k: 'PAC', v: card.pace },
        { k: 'SHO', v: card.shooting },
        { k: 'PAS', v: card.passing },
        { k: 'DRI', v: card.dribbling },
        { k: 'DEF', v: card.defending },
        { k: 'PHY', v: card.physical },
      ] as const
    ).map((s) => (
      <div
        key={s.k}
        className="rounded bg-slate-950/75 border border-white/10 px-1 py-0.5 leading-tight"
      >
        <div className="text-[9px] text-slate-400 font-sans font-semibold">{s.k}</div>
        <div className="font-bold text-white">{s.v}</div>
      </div>
    ))}
  </div>
);

export const SoccerGameView: React.FC<SoccerGameViewProps> = ({
  friends = [],
  publicUsers = [],
  playerCombines = {},
  initialRoomCode = null,
  onClearInitialRoom,
  onNotify,
}) => {
  const { user, profile, getIdToken } = useFirebase();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SoccerGameEngine | null>(null);

  // WebSocket refs
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const clientIdRef = useRef<string>(getOrCreateClientId());
  const roomRef = useRef<GameRoomState | null>(null);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [menuTab, setMenuTab] = useState<'solo' | 'friends'>(
    initialRoomCode ? 'friends' : 'solo',
  );
  const [setupMode, setSetupMode] = useState<GameMode>('3v3');
  const [setupDiff, setSetupDiff] = useState<Difficulty>('normal');
  const [setupDuration, setSetupDuration] = useState<number>(120);
  const [selectedOpponentUid, setSelectedOpponentUid] = useState<string>('auto');
  const [dockOpen, setDockOpen] = useState<boolean>(true);
  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Multiplayer room state
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [room, setRoom] = useState<GameRoomState | null>(null);
  const [joinCodeInput, setJoinCodeInput] = useState<string>('');
  const [roomError, setRoomError] = useState<string | null>(null);
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);
  const [invitedUids, setInvitedUids] = useState<Record<string, boolean>>({});
  const [invitingUid, setInvitingUid] = useState<string | null>(null);

  const playerDisplayName =
    profile?.displayName || user?.displayName || 'Cầu thủ DUGball';
  const playerAvatarUrl = profile?.avatarUrl || user?.photoURL || '';
  const playerUid = user?.uid || null;

  // Build real player cards from DUGball Combine stats + profiles
  const myCard = useMemo<SoccerPlayerCard>(() => {
    if (profile && user) {
      return buildCardFromUserProfile(profile, playerCombines[user.uid]);
    }
    if (user && playerCombines[user.uid]) {
      const c = playerCombines[user.uid];
      return normalizePlayerCard(
        {
          uid: user.uid,
          name: playerDisplayName,
          jerseyNumber: 10,
          position: 'ST',
          avatarUrl: playerAvatarUrl,
          overall: c.overall,
          pace: c.pace,
          shooting: c.shooting,
          passing: c.passing,
          dribbling: c.dribbling,
          defending: c.defending,
          physical: c.physical,
          isMeasured: true,
        },
        playerDisplayName,
        10,
      );
    }
    return normalizePlayerCard(
      {
        uid: playerUid,
        name: playerDisplayName,
        jerseyNumber: 10,
        position: profile?.preferredPosition || 'ST',
        avatarUrl: playerAvatarUrl,
        overall: 72,
        pace: 73,
        shooting: 72,
        passing: 72,
        dribbling: 73,
        defending: 68,
        physical: 72,
        isMeasured: false,
      },
      playerDisplayName,
      10,
    );
  }, [profile, user, playerCombines, playerDisplayName, playerAvatarUrl, playerUid]);

  const communityCards = useMemo(
    () => buildAllCommunityPlayerCards(publicUsers, playerCombines, profile),
    [publicUsers, playerCombines, profile],
  );

  const selectableOpponents = useMemo(
    () => communityCards.filter((c) => !myCard.uid || c.uid !== myCard.uid),
    [communityCards, myCard.uid],
  );

  const selectedOpponentCard = useMemo(() => {
    if (selectedOpponentUid === 'auto') return null;
    return selectableOpponents.find((c) => c.uid === selectedOpponentUid) || null;
  }, [selectedOpponentUid, selectableOpponents]);

  const communityCardByUid = useMemo(() => {
    const m = new Map<string, SoccerPlayerCard>();
    for (const c of communityCards) {
      if (c.uid) m.set(c.uid, c);
    }
    return m;
  }, [communityCards]);

  const identityRef = useRef({
    name: playerDisplayName,
    avatarUrl: playerAvatarUrl,
    uid: playerUid,
    card: myCard,
    communityCards,
  });
  identityRef.current = {
    name: playerDisplayName,
    avatarUrl: playerAvatarUrl,
    uid: playerUid,
    card: myCard,
    communityCards,
  };

  // Virtual touch joystick state
  const joyOriginRef = useRef<{ x: number; y: number } | null>(null);
  const [joyKnob, setJoyKnob] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => {
    roomRef.current = room;
  }, [room]);

  useEffect(() => {
    setIsTouchDevice(
      window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window,
    );
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // Ignore if fullscreen is blocked by iframe policy
    }
  };

  // Mount Three.js engine once
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;
    const engine = new SoccerGameEngine(mount, (snap) => {
      setHud(snap);
    });
    engineRef.current = engine;

    const onKeyH = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'KeyH' && !e.repeat) {
        setDockOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyH);

    return () => {
      window.removeEventListener('keydown', onKeyH);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const sendWs = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }, []);

  // Manage WebSocket connection whenever Friends mode or an active room is open
  const needsSocket = menuTab === 'friends' || Boolean(room) || Boolean(initialRoomCode);

  useEffect(() => {
    if (!needsSocket) return;
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      if (
        wsRef.current &&
        (wsRef.current.readyState === WebSocket.OPEN ||
          wsRef.current.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }

      const ws = new WebSocket(buildGameWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmounted) return;
        setWsConnected(true);
        setRoomError(null);

        if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 20_000);

        // Execute queued create/join action or seamlessly re-attach existing room
        if (pendingActionRef.current) {
          const fn = pendingActionRef.current;
          pendingActionRef.current = null;
          fn();
        } else if (roomRef.current) {
          const id = identityRef.current;
          const isHost = roomRef.current.yourRole === 'host';
          const roster = buildRosterForCaptain(
            id.card,
            id.communityCards,
            [roomRef.current.host.uid || '', roomRef.current.guest?.uid || ''],
            isHost ? DEFAULT_HOME_ROSTER : DEFAULT_AWAY_ROSTER,
          );
          ws.send(
            JSON.stringify({
              type: 'room:join',
              roomCode: roomRef.current.roomCode,
              clientId: clientIdRef.current,
              uid: id.uid,
              name: id.name,
              avatarUrl: id.avatarUrl,
              card: id.card,
              roster,
            }),
          );
        }
      };

      ws.onmessage = (event) => {
        if (unmounted) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = String(msg.type || '');
        const engine = engineRef.current;

        if (type === 'room:state' && msg.room) {
          const nextRoom = msg.room as GameRoomState;
          roomRef.current = nextRoom;
          setRoom(nextRoom);
          setRoomError(null);
          setSetupMode(nextRoom.config.mode);
          setSetupDiff(nextRoom.config.difficulty);
          setSetupDuration(nextRoom.config.durationSec);
          return;
        }

        if (type === 'room:error') {
          const errText = String(msg.message || 'Không thể kết nối phòng chơi.');
          setRoomError(errText);
          onNotifyRef.current?.(errText, true);
          return;
        }

        if (type === 'room:notice') {
          const noticeText = String(msg.message || '');
          if (noticeText) onNotifyRef.current?.(noticeText, false);
          return;
        }

        if (type === 'room:closed') {
          const closedText = String(msg.message || 'Phòng chơi đã đóng.');
          roomRef.current = null;
          setRoom(null);
          setInvitedUids({});
          engine?.setMultiplayerMode('solo');
          engine?.returnToMenu();
          onNotifyRef.current?.(closedText, true);
          return;
        }

        if (type === 'match:start' && engine) {
          const cfg = msg.config as MatchConfig;
          const activeRoom = roomRef.current;
          const role = activeRoom?.yourRole || 'host';
          if (role === 'host') {
            engine.setMultiplayerMode('host', {
              onNetSnapshot: (snapshot: NetMatchSnapshot) => {
                sendWs({ type: 'match:snapshot', snapshot });
              },
            });
            engine.startMatch(cfg);
          } else {
            engine.setMultiplayerMode('guest', {
              onGuestInput: (input: RemotePlayerInput) => {
                sendWs({ type: 'player:input', input });
              },
            });
            engine.startGuestMatch(cfg);
          }
          return;
        }

        if (type === 'match:restart' && engine) {
          const cfg = msg.config as MatchConfig;
          const role = roomRef.current?.yourRole || 'host';
          if (role === 'host') {
            engine.startMatch(cfg);
          } else {
            engine.startGuestMatch(cfg);
          }
          return;
        }

        if (type === 'match:menu' && engine) {
          engine.returnToMenu();
          return;
        }

        if (type === 'match:pause' && engine) {
          if (roomRef.current?.yourRole === 'host') {
            engine.togglePause();
          }
          return;
        }

        if (type === 'player:input' && engine && msg.input) {
          engine.setRemoteAwayInput(msg.input as RemotePlayerInput);
          return;
        }

        if (type === 'match:snapshot' && engine && msg.snapshot) {
          engine.applyNetSnapshot(msg.snapshot as NetMatchSnapshot);
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        setWsConnected(false);
        if (pingTimerRef.current) {
          window.clearInterval(pingTimerRef.current);
          pingTimerRef.current = null;
        }
        if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = window.setTimeout(connect, 1800);
      };

      ws.onerror = () => {
        // onclose handles reconnect
      };
    };

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (pingTimerRef.current) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          if (ws.readyState === WebSocket.OPEN && roomRef.current) {
            ws.send(JSON.stringify({ type: 'room:leave' }));
          }
          ws.close();
        } catch {
          // Ignore
        }
      }
      setWsConnected(false);
    };
  }, [needsSocket, sendWs]);

  const sendJoinRoom = useCallback(
    (rawCode: string) => {
      const clean = rawCode
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 8);
      if (clean.length < 4) {
        setRoomError('Vui lòng nhập mã phòng hợp lệ (6 ký tự).');
        return;
      }
      setRoomError(null);
      const action = () => {
        const id = identityRef.current;
        const awayRoster = buildRosterForCaptain(
          id.card,
          id.communityCards,
          [id.uid || ''],
          DEFAULT_AWAY_ROSTER,
        );
        sendWs({
          type: 'room:join',
          roomCode: clean,
          clientId: clientIdRef.current,
          uid: id.uid,
          name: id.name,
          avatarUrl: id.avatarUrl,
          card: id.card,
          roster: awayRoster,
        });
      };
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        action();
      } else {
        pendingActionRef.current = action;
      }
    },
    [sendWs],
  );

  // Auto-join room when navigated via invite banner or ?gameRoom=XXXXXX link
  useEffect(() => {
    if (!initialRoomCode) return;
    const clean = initialRoomCode
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8);
    if (!clean) return;
    setMenuTab('friends');
    setJoinCodeInput(clean);
    onClearInitialRoom?.();

    const doJoin = () => {
      const id = identityRef.current;
      const awayRoster = buildRosterForCaptain(
        id.card,
        id.communityCards,
        [id.uid || ''],
        DEFAULT_AWAY_ROSTER,
      );
      sendWs({
        type: 'room:join',
        roomCode: clean,
        clientId: clientIdRef.current,
        uid: id.uid,
        name: id.name,
        avatarUrl: id.avatarUrl,
        card: id.card,
        roster: awayRoster,
      });
    };

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      doJoin();
    } else {
      pendingActionRef.current = doJoin;
    }
  }, [initialRoomCode, onClearInitialRoom, sendWs]);

  const handleCreateRoom = () => {
    setRoomError(null);
    setInvitedUids({});
    const cfg: MatchConfig = {
      mode: setupMode,
      difficulty: setupDiff,
      durationSec: setupDuration,
    };
    const action = () => {
      const id = identityRef.current;
      const homeRoster = buildRosterForCaptain(
        id.card,
        id.communityCards,
        [id.uid || ''],
        DEFAULT_HOME_ROSTER,
      );
      sendWs({
        type: 'room:create',
        clientId: clientIdRef.current,
        uid: id.uid,
        name: id.name,
        avatarUrl: id.avatarUrl,
        card: id.card,
        roster: homeRoster,
        config: cfg,
      });
    };
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      action();
    } else {
      pendingActionRef.current = action;
    }
  };

  const handleLeaveRoom = () => {
    sendWs({ type: 'room:leave' });
    roomRef.current = null;
    setRoom(null);
    setInvitedUids({});
    setRoomError(null);
    engineRef.current?.setMultiplayerMode('solo');
    engineRef.current?.returnToMenu();
  };

  const handleUpdateRoomConfig = (partial: Partial<MatchConfig>) => {
    const nextMode = partial.mode ?? setupMode;
    const nextDiff = partial.difficulty ?? setupDiff;
    const nextDuration = partial.durationSec ?? setupDuration;
    setSetupMode(nextMode);
    setSetupDiff(nextDiff);
    setSetupDuration(nextDuration);
    if (room && room.yourRole === 'host') {
      sendWs({
        type: 'room:config',
        config: {
          mode: nextMode,
          difficulty: nextDiff,
          durationSec: nextDuration,
        },
      });
    }
  };

  const handleStartMultiplayerMatch = () => {
    if (!room || room.yourRole !== 'host') return;
    if (!room.guest || !room.guest.connected) {
      setRoomError('Hãy chờ bạn bè vào phòng trước khi bắt đầu!');
      return;
    }
    sendWs({
      type: 'match:start',
      config: {
        mode: setupMode,
        difficulty: setupDiff,
        durationSec: setupDuration,
      },
    });
  };

  const handleInviteFriend = async (friend: GameInviteFriend) => {
    if (!room) return;
    setInvitingUid(friend.uid);
    try {
      const token = await getIdToken();
      if (!token) {
        onNotify?.('Vui lòng đăng nhập để gửi lời mời trực tiếp.', true);
        return;
      }
      const res = await fetch('/api/game/invite', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          roomCode: room.roomCode,
          friendUid: friend.uid,
          hostName: playerDisplayName,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotify?.(data.error || 'Không thể gửi lời mời lúc này.', true);
        return;
      }
      setInvitedUids((prev) => ({ ...prev, [friend.uid]: true }));
      onNotify?.(`Đã gửi lời mời chơi DUGBALLS 3D tới ${friend.displayName}!`, false);
    } catch {
      onNotify?.('Lỗi mạng khi gửi lời mời. Bạn có thể copy link phòng gửi bạn nhé.', true);
    } finally {
      setInvitingUid(null);
    }
  };

  const handleCopyRoom = async (kind: 'code' | 'link') => {
    if (!room) return;
    const text =
      kind === 'code'
        ? room.roomCode
        : `${window.location.origin}/?gameRoom=${room.roomCode}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(kind);
      onNotify?.(
        kind === 'code'
          ? `Đã sao chép mã phòng #${room.roomCode}`
          : 'Đã sao chép link mời bạn bè vào phòng!',
        false,
      );
      window.setTimeout(() => setCopiedType(null), 2000);
    } catch {
      onNotify?.(`Mã phòng của bạn: ${room.roomCode}`, false);
    }
  };

  const handleStartSoloMatch = () => {
    const { homeRoster, awayRoster } = buildSoloMatchRosters({
      myCard,
      communityCards,
      selectedOpponentCard,
      difficulty: setupDiff,
    });
    const cfg: MatchConfig = {
      mode: setupMode,
      difficulty: setupDiff,
      durationSec: setupDuration,
      homeRoster,
      awayRoster,
    };
    engineRef.current?.setMultiplayerMode('solo');
    engineRef.current?.startMatch(cfg);
  };

  const handleTogglePause = () => {
    if (room) {
      sendWs({ type: 'match:pause' });
    } else {
      engineRef.current?.togglePause();
    }
  };

  const handleRestartMatch = () => {
    if (room) {
      sendWs({ type: 'match:restart' });
    } else {
      engineRef.current?.restartMatch();
    }
  };

  const handleReturnToMenu = () => {
    if (room) {
      sendWs({ type: 'match:menu' });
    } else {
      engineRef.current?.returnToMenu();
    }
  };

  const isMultiplayer = Boolean(room);
  const isGuest = room?.yourRole === 'guest';
  const homeTeamLabel = isMultiplayer ? room!.host.name : myCard.name;
  const awayTeamLabel = isMultiplayer
    ? room!.guest?.name || 'Lam Ngọc'
    : selectedOpponentCard?.name || 'Lam Ngọc';

  const myScore = isGuest ? hud.awayScore : hud.homeScore;
  const oppScore = isGuest ? hud.homeScore : hud.awayScore;

  const isMyPenaltyShootTurn = Boolean(
    hud.penalty && (isGuest ? hud.penalty.turn === 'away' : hud.penalty.turn === 'home'),
  );

  const totalPoss = hud.stats.homePossessionTime + hud.stats.awayPossessionTime;
  const homePossPct =
    totalPoss > 0.1 ? Math.round((hud.stats.homePossessionTime / totalPoss) * 100) : 50;
  const awayPossPct = 100 - homePossPct;

  const isInMatch = hud.phase !== 'menu';
  const activeCard = hud.controlledPlayerCard;

  const handleJoyStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    joyOriginRef.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    updateJoystick(e.clientX, e.clientY);
  };

  const handleJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!joyOriginRef.current) return;
    updateJoystick(e.clientX, e.clientY);
  };

  const handleJoyEnd = () => {
    joyOriginRef.current = null;
    setJoyKnob({ x: 0, y: 0 });
    engineRef.current?.setTouchMove(0, 0);
  };

  const updateJoystick = (cx: number, cy: number) => {
    const origin = joyOriginRef.current;
    if (!origin) return;
    const maxR = 40;
    const dx = cx - origin.x;
    const dy = cy - origin.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(maxR, dist);
    const angle = Math.atan2(dy, dx);
    const kx = Math.cos(angle) * clamped;
    const ky = Math.sin(angle) * clamped;
    setJoyKnob({ x: kx, y: ky });
    engineRef.current?.setTouchMove(kx / maxR, ky / maxR);
  };

  return (
    <div
      ref={containerRef}
      className={`relative w-full overflow-hidden bg-slate-950 text-white select-none touch-none ${
        isFullscreen ? 'h-screen' : 'h-[calc(100vh-4rem)] min-h-[560px]'
      }`}
    >
      {/* Isolated WebGL Stadium Viewport */}
      <div
        ref={canvasMountRef}
        className="absolute inset-0 w-full h-full z-0"
        aria-label="Sân vận động bóng đá 3D"
      />

      {/* Top Broadcast Scorebug (visible during match) */}
      {isInMatch && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none flex flex-col items-center gap-2">
          <div className="pointer-events-auto flex items-center bg-slate-950/92 border border-white/15 rounded-xl shadow-2xl overflow-hidden">
            {/* Home Red Team */}
            <div className="flex items-center gap-2.5 px-3.5 py-2 bg-red-600/95">
              <span className="font-display text-base sm:text-lg font-extrabold tracking-wide uppercase whitespace-nowrap max-w-[120px] truncate">
                {homeTeamLabel}
              </span>
              <span className="font-mono-tabular text-2xl font-bold leading-none bg-slate-950/35 px-2.5 py-1 rounded-md">
                {hud.homeScore}
              </span>
            </div>

            {/* Center Match Clock / Mode */}
            <div className="flex flex-col items-center justify-center px-3.5 py-1.5 min-w-[104px] bg-slate-950">
              {hud.mode === 'penalty' ? (
                <>
                  <span className="text-[11px] font-semibold tracking-wider text-amber-400 uppercase whitespace-nowrap">
                    {isMultiplayer ? `2P · #${room!.roomCode}` : 'Luân Lưu'}
                  </span>
                  <span className="font-mono-tabular text-sm font-bold text-slate-100">
                    Lượt {hud.penalty?.round ?? 1}/{hud.penalty?.maxRounds ?? 5}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase whitespace-nowrap">
                    {isMultiplayer
                      ? `2P · ${hud.mode.toUpperCase()}`
                      : `Hiệp ${hud.half} · ${hud.mode.toUpperCase()}`}
                  </span>
                  <span className="font-mono-tabular text-xl font-bold text-amber-300 leading-tight">
                    {formatClock(hud.timeRemaining)}
                  </span>
                </>
              )}
            </div>

            {/* Away Blue Team */}
            <div className="flex items-center gap-2.5 px-3.5 py-2 bg-blue-600/95">
              <span className="font-mono-tabular text-2xl font-bold leading-none bg-slate-950/35 px-2.5 py-1 rounded-md">
                {hud.awayScore}
              </span>
              <span className="font-display text-base sm:text-lg font-extrabold tracking-wide uppercase whitespace-nowrap max-w-[120px] truncate">
                {awayTeamLabel}
              </span>
            </div>
          </div>

          {/* Penalty Shootout Round Tracker */}
          {hud.mode === 'penalty' && hud.penalty && (
            <div className="flex items-center gap-4 px-4 py-1.5 rounded-lg bg-slate-950/90 border border-white/15 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="text-red-400 font-semibold mr-1 max-w-[84px] truncate">
                  {homeTeamLabel}
                </span>
                {hud.penalty.homeResults.map((res, idx) => (
                  <span
                    key={`h-${idx}`}
                    className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold border ${
                      res === 'goal'
                        ? 'bg-emerald-500 border-emerald-300 text-slate-950'
                        : res === 'miss'
                          ? 'bg-rose-600 border-rose-300 text-white'
                          : 'bg-slate-800 border-slate-600 text-slate-400'
                    }`}
                  >
                    {res === 'goal' ? '✓' : res === 'miss' ? '✕' : ''}
                  </span>
                ))}
              </div>
              <span className="text-slate-600">|</span>
              <div className="flex items-center gap-1.5">
                {hud.penalty.awayResults.map((res, idx) => (
                  <span
                    key={`a-${idx}`}
                    className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold border ${
                      res === 'goal'
                        ? 'bg-emerald-500 border-emerald-300 text-slate-950'
                        : res === 'miss'
                          ? 'bg-rose-600 border-rose-300 text-white'
                          : 'bg-slate-800 border-slate-600 text-slate-400'
                    }`}
                  >
                    {res === 'goal' ? '✓' : res === 'miss' ? '✕' : ''}
                  </span>
                ))}
                <span className="text-blue-400 font-semibold ml-1 max-w-[84px] truncate">
                  {awayTeamLabel}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Replay Watermark & Skip Button */}
      {hud.isReplay && (
        <div className="absolute top-20 left-5 z-20 flex items-center gap-3 px-4 py-2 rounded-lg bg-slate-950/90 border border-amber-400/50">
          <span className="font-display text-lg font-extrabold tracking-wider text-amber-300 uppercase">
            Phát Lại Chậm
          </span>
          {!isGuest && (
            <button
              type="button"
              onClick={() => engineRef.current?.skipReplay()}
              className="px-2.5 py-1 text-xs font-semibold rounded bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
            >
              Bỏ qua (Space)
            </button>
          )}
        </div>
      )}

      {/* Center Broadcast Event Banner */}
      {hud.banner && hud.phase !== 'menu' && hud.phase !== 'paused' && hud.phase !== 'fulltime' && (
        <div
          key={hud.banner.id}
          className="absolute inset-x-0 top-[34%] -translate-y-1/2 z-20 pointer-events-none flex flex-col items-center justify-center px-4 animate-banner-pop"
        >
          <div
            className={`px-8 py-3 rounded-2xl border shadow-2xl text-center ${
              hud.banner.tone === 'goal-home'
                ? 'bg-red-600/95 border-amber-300'
                : hud.banner.tone === 'goal-away'
                  ? 'bg-blue-700/95 border-sky-300'
                  : hud.banner.tone === 'victory'
                    ? 'bg-amber-500/95 border-yellow-200 text-slate-950'
                    : hud.banner.tone === 'warning'
                      ? 'bg-slate-950/92 border-amber-400'
                      : 'bg-slate-950/90 border-white/25'
            }`}
          >
            <div
              className={`font-display text-5xl md:text-6xl font-extrabold italic tracking-wide leading-none ${
                hud.banner.tone === 'victory' ? 'text-slate-950' : 'text-white'
              }`}
            >
              {hud.banner.title}
            </div>
            {hud.banner.subtitle && (
              <div
                className={`mt-1 text-sm md:text-base font-bold tracking-wide ${
                  hud.banner.tone === 'victory' ? 'text-slate-900' : 'text-amber-200'
                }`}
              >
                {hud.banner.subtitle}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Penalty Shootout Action Prompt & Goalkeeper Dive Controls */}
      {hud.mode === 'penalty' && hud.penalty && hud.phase === 'penalty_aim' && (
        <div className="absolute bottom-28 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-3 w-[min(480px,92vw)]">
          <div className="px-4 py-2 rounded-lg bg-slate-950/90 border border-white/15 text-center text-sm font-semibold text-amber-200">
            {isMultiplayer
              ? isMyPenaltyShootTurn
                ? 'Lượt bạn SÚT! Di chuyển tâm (WASD/Click) rồi giữ Space để sút'
                : 'Lượt bạn BẮT GÔN! Chọn hướng bay người (A / W / D) để cản phá'
              : hud.penalty.promptText}
          </div>

          {isMyPenaltyShootTurn ? (
            <div className="w-full max-w-xs bg-slate-950/92 border border-white/15 rounded-xl p-3">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-300 mb-1.5">
                <span>Lực sút phạt đền</span>
                <span className="font-mono-tabular text-amber-300">
                  {Math.round(hud.penalty.power * 100)}%
                </span>
              </div>
              <div className="h-3.5 w-full rounded-md bg-slate-800 overflow-hidden relative border border-white/10">
                <div className="absolute inset-y-0 left-[55%] right-[12%] bg-emerald-500/25 border-x border-emerald-400/50" />
                <div
                  className={`h-full transition-none ${
                    hud.penalty.power > 0.9
                      ? 'bg-rose-500'
                      : hud.penalty.power > 0.55
                        ? 'bg-amber-400'
                        : 'bg-sky-400'
                  }`}
                  style={{ width: `${Math.round(hud.penalty.power * 100)}%` }}
                />
              </div>
              <div className="mt-2 flex justify-center">
                <button
                  type="button"
                  onPointerDown={() => engineRef.current?.setShootPressed(true)}
                  onPointerUp={() => engineRef.current?.setShootPressed(false)}
                  onPointerLeave={() => {
                    if (hud.penalty?.charging) engineRef.current?.setShootPressed(false);
                  }}
                  className="px-6 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-sm cursor-pointer whitespace-nowrap"
                >
                  Giữ &amp; Thả để Sút
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2.5">
              {(
                [
                  { dir: -1 as const, label: 'Bay Trái (A)' },
                  { dir: 0 as const, label: 'Đứng Giữa (W)' },
                  { dir: 1 as const, label: 'Bay Phải (D)' },
                ] as const
              ).map((item) => (
                <button
                  key={item.dir}
                  type="button"
                  onClick={() => engineRef.current?.choosePenaltyKeeperDir(item.dir)}
                  className={`px-4 py-2.5 rounded-xl font-bold text-sm border transition-colors cursor-pointer whitespace-nowrap ${
                    hud.penalty?.keeperChoice === item.dir
                      ? 'bg-amber-400 text-slate-950 border-yellow-200'
                      : 'bg-slate-950/92 text-white border-white/20 hover:bg-slate-800'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Touch Controls for Mobile / Tablet */}
      {isInMatch && isTouchDevice && hud.phase === 'playing' && (
        <div className="absolute inset-x-4 bottom-24 z-20 flex items-end justify-between pointer-events-none">
          {/* Virtual Thumbstick */}
          <div
            onPointerDown={handleJoyStart}
            onPointerMove={handleJoyMove}
            onPointerUp={handleJoyEnd}
            onPointerCancel={handleJoyEnd}
            className="pointer-events-auto relative w-28 h-28 rounded-full bg-slate-950/70 border-2 border-white/25 flex items-center justify-center"
          >
            <div
              className="w-12 h-12 rounded-full bg-amber-400/90 border-2 border-white shadow-lg"
              style={{ transform: `translate(${joyKnob.x}px, ${joyKnob.y}px)` }}
            />
          </div>

          {/* Action Buttons */}
          <div className="pointer-events-auto flex items-center gap-3">
            <button
              type="button"
              onPointerDown={() => engineRef.current?.setSprint(true)}
              onPointerUp={() => engineRef.current?.setSprint(false)}
              onPointerCancel={() => engineRef.current?.setSprint(false)}
              className="w-14 h-14 rounded-full bg-slate-900/90 border border-white/30 text-xs font-bold text-sky-300 active:scale-95"
            >
              Chạy
            </button>
            <button
              type="button"
              onPointerDown={() => engineRef.current?.triggerPassOrSwitch()}
              className="w-16 h-16 rounded-full bg-blue-600/95 border-2 border-blue-300 text-xs font-extrabold text-white active:scale-95"
            >
              {hud.hasBall ? 'Chuyền' : 'Đổi'}
            </button>
            <button
              type="button"
              onPointerDown={() => engineRef.current?.setShootPressed(true)}
              onPointerUp={() => engineRef.current?.setShootPressed(false)}
              onPointerCancel={() => engineRef.current?.setShootPressed(false)}
              className="w-20 h-20 rounded-full bg-amber-400 border-2 border-yellow-100 text-sm font-extrabold text-slate-950 shadow-xl active:scale-95"
            >
              {hud.hasBall ? 'SÚT' : 'CƯỚP'}
            </button>
          </div>
        </div>
      )}

      {/* Unified Collapsible Bottom Control Dock */}
      {isInMatch && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center max-w-[min(1020px,96vw)] w-full pointer-events-none">
          <button
            type="button"
            onClick={() => setDockOpen((v) => !v)}
            className="pointer-events-auto mb-1 px-3 py-1 rounded-t-lg bg-slate-950/90 border border-b-0 border-white/15 text-[11px] font-semibold text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            <span>{dockOpen ? 'Ẩn điều khiển (H)' : 'Hiện điều khiển (H)'}</span>
          </button>

          {dockOpen && (
            <div className="pointer-events-auto w-full bg-slate-950/92 border border-white/15 rounded-xl px-4 py-2.5 shadow-2xl flex flex-wrap items-center justify-between gap-3">
              {/* Active Player + Real Card OVR + Power / Stamina Bars */}
              <div className="flex items-center gap-3.5 min-w-[260px]">
                <div className="flex items-center gap-2">
                  <span
                    className={`font-display text-lg font-extrabold px-2 py-0.5 rounded ${
                      isGuest ? 'text-sky-100 bg-blue-600' : 'text-amber-300 bg-red-600'
                    }`}
                  >
                    #{hud.controlledPlayerNumber}
                  </span>
                  <div className="leading-tight">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-white whitespace-nowrap max-w-[120px] truncate">
                        {hud.controlledPlayerName}
                      </span>
                      {activeCard && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular font-black border leading-none ${ovrBadgeClass(
                            activeCard.overall,
                          )}`}
                        >
                          OVR {activeCard.overall}
                        </span>
                      )}
                    </div>
                    {activeCard ? (
                      <div className="text-[10px] text-slate-400 font-mono-tabular whitespace-nowrap mt-0.5">
                        PAC {activeCard.pace} · SHO {activeCard.shooting} · PAS {activeCard.passing} · DRI{' '}
                        {activeCard.dribbling} · DEF {activeCard.defending} · PHY {activeCard.physical}
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400 font-mono-tabular">
                        {hud.lastShotKmh > 0
                          ? `Cú sút: ${hud.lastShotKmh} km/h`
                          : hud.hasBall
                            ? 'Đang giữ bóng'
                            : 'Phòng ngự'}
                      </div>
                    )}
                  </div>
                </div>

                {/* Live Shot Power & Stamina */}
                {hud.mode !== 'penalty' && (
                  <div className="flex flex-col gap-1 w-24">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] text-slate-400 w-6">Lực</span>
                      <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full ${hud.shotCharge > 0.62 ? 'bg-orange-400' : 'bg-amber-300'}`}
                          style={{ width: `${Math.round(hud.shotCharge * 100)}%` }}
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] text-slate-400 w-6">Bền</span>
                      <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-400"
                          style={{ width: `${Math.round(hud.stamina * 100)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Concise Keyboard Guide (Desktop) */}
              <div className="hidden xl:flex items-center gap-2 text-xs text-slate-300 whitespace-nowrap">
                <span>
                  <strong className="text-white">WASD</strong> Chạy
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>
                  <strong className="text-amber-300">Space</strong> Sút/Cướp
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>
                  <strong className="text-sky-300">K</strong> Chuyền/Đổi
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>
                  <strong className="text-emerald-300">Shift</strong> Chạy nhanh
                </span>
              </div>

              {/* Dock Action Controls */}
              <div className="flex items-center gap-1.5">
                {hud.mode !== 'penalty' && (
                  <button
                    type="button"
                    onClick={() => engineRef.current?.cycleCamera()}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    title="Đổi góc máy (C)"
                  >
                    <Camera className="w-3.5 h-3.5 text-sky-400" />
                    <span>{CAMERA_LABELS[hud.cameraPreset]}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => engineRef.current?.toggleMute()}
                  className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-slate-200 cursor-pointer"
                  title="Tắt/Bật âm thanh (M)"
                  aria-label="Tắt/Bật âm thanh"
                >
                  {hud.soundMuted ? (
                    <VolumeX className="w-4 h-4 text-rose-400" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-emerald-400" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => engineRef.current?.toggleMusic()}
                  className={`p-2 rounded-lg border border-white/10 cursor-pointer ${
                    hud.musicEnabled && !hud.soundMuted
                      ? 'bg-slate-800 text-amber-300 hover:bg-slate-700'
                      : 'bg-slate-900 text-slate-500 hover:bg-slate-800'
                  }`}
                  title="Tắt/Bật nhạc nền"
                  aria-label="Tắt/Bật nhạc nền"
                >
                  <Music className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={handleTogglePause}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs font-semibold text-white flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  title="Tạm dừng"
                >
                  {hud.phase === 'paused' ? (
                    <Play className="w-3.5 h-3.5" />
                  ) : (
                    <Pause className="w-3.5 h-3.5" />
                  )}
                  <span>{hud.phase === 'paused' ? 'Tiếp tục' : 'Tạm dừng'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleRestartMatch}
                  className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-slate-200 cursor-pointer"
                  title="Đá lại trận"
                  aria-label="Đá lại trận"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => void toggleFullscreen()}
                  className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-slate-200 cursor-pointer"
                  title={isFullscreen ? 'Thu nhỏ màn hình' : 'Toàn màn hình'}
                  aria-label={isFullscreen ? 'Thu nhỏ màn hình' : 'Toàn màn hình'}
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Title / Match Setup & Multiplayer Room Modal */}
      {hud.phase === 'menu' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-slate-950/60 overflow-y-auto">
          <div className="w-full max-w-xl my-auto rounded-2xl bg-slate-950/96 border border-white/15 shadow-2xl p-5 sm:p-6 flex flex-col gap-4">
            {/* Header */}
            <div className="text-center">
              <div className="text-xs font-semibold tracking-widest uppercase text-amber-400 mb-1">
                DUGball Arcade · Sân Vận Động 3D
              </div>
              <h1 className="font-display text-4xl sm:text-5xl font-extrabold italic tracking-tight text-white leading-none">
                DUG<span className="text-amber-400">BALLS</span> 3D
              </h1>
            </div>

            {/* Active Player's Real DUGball Card Strip */}
            {!room && (
              <div className="p-3 rounded-xl bg-slate-900 border border-white/12 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`px-2 py-1 rounded-lg text-xs font-mono-tabular font-black border shrink-0 ${ovrBadgeClass(
                        myCard.overall,
                      )}`}
                    >
                      OVR {myCard.overall}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">
                        {myCard.name}{' '}
                        <span className="text-xs font-mono-tabular text-slate-400">
                          #{myCard.jerseyNumber}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {myCard.position || 'Cầu thủ'} ·{' '}
                        {myCard.isMeasured ? (
                          <span className="text-emerald-400 font-semibold">
                            Chỉ số Thẻ Combine thật
                          </span>
                        ) : (
                          <span>Chỉ số hồ sơ (Đo Combine để nâng cấp)</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <Shield className="w-4 h-4 text-amber-400 shrink-0" />
                </div>
                <StatPillStrip card={myCard} compact />
              </div>
            )}

            {/* Solo vs Friends Online Switcher */}
            {!room && (
              <div className="grid grid-cols-2 gap-1.5 bg-slate-900 p-1 rounded-xl border border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setMenuTab('solo');
                    setRoomError(null);
                  }}
                  className={`py-2.5 px-3 rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                    menuTab === 'solo'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Trophy className="w-4 h-4" />
                  <span>Đấu với AI</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuTab('friends');
                    setRoomError(null);
                  }}
                  className={`py-2.5 px-3 rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                    menuTab === 'friends'
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span>Mời Bạn Bè (2P Online)</span>
                </button>
              </div>
            )}

            {/* TAB 1: SOLO VS AI */}
            {menuTab === 'solo' && !room && (
              <>
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-400">Chế độ chơi</div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: '3v3' as const, title: 'Đấu Đội 3v3', sub: 'Ghép thẻ DUGball' },
                        { id: '1v1' as const, title: 'Đấu Đơn 1v1', sub: 'So chỉ số trực tiếp' },
                        { id: 'penalty' as const, title: 'Sút Luân Lưu', sub: '5 lượt cân não' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSetupMode(m.id)}
                        className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                          setupMode === m.id
                            ? 'bg-emerald-600 border-emerald-300 text-white'
                            : 'bg-slate-900 border-white/10 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <div className="font-bold text-sm whitespace-nowrap">{m.title}</div>
                        <div
                          className={`text-[11px] mt-0.5 ${
                            setupMode === m.id ? 'text-emerald-100' : 'text-slate-400'
                          }`}
                        >
                          {m.sub}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Real Community Opponent Selector */}
                {selectableOpponents.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-400">
                        Đội trưởng đối thủ (Thẻ cầu thủ DUGball)
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {selectableOpponents.length} cầu thủ
                      </span>
                    </div>
                    <select
                      value={selectedOpponentUid}
                      onChange={(e) => setSelectedOpponentUid(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/15 text-xs font-semibold text-white focus:outline-none focus:border-amber-400"
                    >
                      <option value="auto">
                        Tự động ghép thẻ cầu thủ DUGball phù hợp độ khó
                      </option>
                      {selectableOpponents.map((c) => (
                        <option key={c.uid || c.name} value={c.uid || ''}>
                          {c.name} — OVR {c.overall} (PAC {c.pace} · SHO {c.shooting} · DRI{' '}
                          {c.dribbling}){c.isMeasured ? ' ★ Combine' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-slate-400">Độ khó AI</div>
                    <div className="grid grid-cols-3 gap-1.5 bg-slate-900 p-1 rounded-xl border border-white/10">
                      {(
                        [
                          { id: 'easy' as const, label: 'Dễ' },
                          { id: 'normal' as const, label: 'Chuẩn' },
                          { id: 'pro' as const, label: 'Siêu Sao' },
                        ] as const
                      ).map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setSetupDiff(d.id)}
                          className={`py-2 px-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            setupDiff === d.id
                              ? 'bg-amber-400 text-slate-950'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {setupMode !== 'penalty' && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-400">Thời gian trận</div>
                      <div className="grid grid-cols-3 gap-1.5 bg-slate-900 p-1 rounded-xl border border-white/10">
                        {[
                          { sec: 90, label: '90 giây' },
                          { sec: 120, label: '2 phút' },
                          { sec: 180, label: '3 phút' },
                        ].map((t) => (
                          <button
                            key={t.sec}
                            type="button"
                            onClick={() => setSetupDuration(t.sec)}
                            className={`py-2 px-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                              setupDuration === t.sec
                                ? 'bg-sky-400 text-slate-950'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="text-xs text-slate-400 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-white/10 pt-2.5">
                  <span>
                    <strong className="text-slate-200">WASD / Mũi tên</strong> Di chuyển
                  </span>
                  <span>·</span>
                  <span>
                    <strong className="text-amber-300">Giữ Space / Click</strong> Sút xoáy
                  </span>
                  <span>·</span>
                  <span>
                    <strong className="text-sky-300">K / Chuột phải</strong> Chuyền &amp; Đổi người
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleStartSoloMatch}
                  className="w-full py-3.5 px-6 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-display text-2xl font-extrabold uppercase tracking-wider shadow-lg transition-transform active:scale-[0.98] cursor-pointer"
                >
                  Bắt Đầu Trận Đấu
                </button>
              </>
            )}

            {/* TAB 2A: CREATE OR JOIN FRIEND ROOM */}
            {menuTab === 'friends' && !room && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-400">
                    Chọn thể thức đấu cùng bạn bè (dùng thông số thẻ thật)
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: '1v1' as const, title: 'Đấu Đơn 1v1', sub: 'So thẻ trực tiếp' },
                        { id: '3v3' as const, title: 'Đấu Đội 3v3', sub: 'Mỗi bên 1 đội trưởng' },
                        { id: 'penalty' as const, title: 'Sút Luân Lưu', sub: 'Sút & Bắt luân phiên' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSetupMode(m.id)}
                        className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                          setupMode === m.id
                            ? 'bg-emerald-600 border-emerald-300 text-white'
                            : 'bg-slate-900 border-white/10 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <div className="font-bold text-sm whitespace-nowrap">{m.title}</div>
                        <div
                          className={`text-[11px] mt-0.5 ${
                            setupMode === m.id ? 'text-emerald-100' : 'text-slate-400'
                          }`}
                        >
                          {m.sub}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {setupMode !== 'penalty' && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-400">Thời gian trận</div>
                    <div className="grid grid-cols-3 gap-1.5 bg-slate-900 p-1 rounded-xl border border-white/10">
                      {[
                        { sec: 90, label: '90 giây' },
                        { sec: 120, label: '2 phút' },
                        { sec: 180, label: '3 phút' },
                      ].map((t) => (
                        <button
                          key={t.sec}
                          type="button"
                          onClick={() => setSetupDuration(t.sec)}
                          className={`py-2 px-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            setupDuration === t.sec
                              ? 'bg-sky-400 text-slate-950'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {roomError && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs font-semibold text-rose-200">
                    {roomError}
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleCreateRoom}
                  className="w-full py-3.5 px-6 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-display text-xl font-extrabold uppercase tracking-wider shadow-lg transition-transform active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer"
                >
                  <UserPlus className="w-5 h-5" />
                  <span>Tạo Phòng Mời Bạn</span>
                </button>

                <div className="border-t border-white/10 pt-4 space-y-2">
                  <div className="text-xs font-semibold text-slate-400">
                    Hoặc nhập mã phòng bạn bè vừa gửi
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={joinCodeInput}
                      onChange={(e) =>
                        setJoinCodeInput(
                          e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8),
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') sendJoinRoom(joinCodeInput);
                      }}
                      placeholder="VD: A7K9P2"
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-900 border border-white/15 text-sm font-mono-tabular font-bold tracking-widest text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() => sendJoinRoom(joinCodeInput)}
                      disabled={!wsConnected && joinCodeInput.length < 4}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm whitespace-nowrap cursor-pointer"
                    >
                      Vào Phòng
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2B: ACTIVE ROOM LOBBY */}
            {room && (
              <div className="space-y-4">
                {/* Room Code & Share Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-slate-900 border border-amber-400/35">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Mã phòng chơi cùng bạn bè
                    </div>
                    <div className="font-mono-tabular text-2xl font-extrabold tracking-widest text-amber-300">
                      #{room.roomCode}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyRoom('code')}
                      className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      {copiedType === 'code' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-300" />
                      )}
                      <span>{copiedType === 'code' ? 'Đã chép' : 'Copy mã'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyRoom('link')}
                      className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      {copiedType === 'link' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Link2 className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedType === 'link' ? 'Đã chép link' : 'Copy link mời'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleLeaveRoom}
                      className="p-2 rounded-lg bg-slate-800 hover:bg-rose-600/80 border border-white/10 text-slate-300 hover:text-white cursor-pointer"
                      title="Rời phòng"
                      aria-label="Rời phòng"
                    >
                      <LogOut className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* 2-Player Matchup Slots WITH Real Combine Card Stats */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Host Slot */}
                  <div className="p-3 rounded-xl bg-red-600/15 border border-red-400/40 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-bold text-red-300 uppercase">
                      <span>Đội Đỏ · Sao Vàng</span>
                      <span>{room.yourRole === 'host' ? 'Bạn' : 'Chủ phòng'}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-sm text-white truncate">
                        {room.host.name}
                      </div>
                      {room.host.card && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular font-black border shrink-0 ${ovrBadgeClass(
                            room.host.card.overall,
                          )}`}
                        >
                          OVR {room.host.card.overall}
                        </span>
                      )}
                    </div>
                    {room.host.card && <StatPillStrip card={room.host.card} compact />}
                  </div>

                  {/* Guest Slot */}
                  <div
                    className={`p-3 rounded-xl border space-y-2 ${
                      room.guest?.connected
                        ? 'bg-blue-600/15 border-blue-400/40'
                        : 'bg-slate-900 border-dashed border-white/20'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-bold text-sky-300 uppercase">
                      <span>Đội Xanh · Lam Ngọc</span>
                      <span>{room.yourRole === 'guest' ? 'Bạn' : 'Bạn mời'}</span>
                    </div>
                    {room.guest ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-bold text-sm text-white truncate">
                            {room.guest.name}
                          </div>
                          {room.guest.card && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular font-black border shrink-0 ${ovrBadgeClass(
                                room.guest.card.overall,
                              )}`}
                            >
                              OVR {room.guest.card.overall}
                            </span>
                          )}
                        </div>
                        {room.guest.card && <StatPillStrip card={room.guest.card} compact />}
                      </>
                    ) : (
                      <>
                        <div className="font-semibold text-sm text-slate-400">
                          Chưa có đối thủ
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Mời bạn bên dưới hoặc gửi link — chỉ số thẻ của cả hai sẽ tự động đồng bộ!
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* Mode & Duration Synced Config */}
                {room.yourRole === 'host' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-400">Thể thức</div>
                      <div className="grid grid-cols-3 gap-1 bg-slate-900 p-1 rounded-xl border border-white/10">
                        {(
                          [
                            { id: '1v1' as const, label: '1v1' },
                            { id: '3v3' as const, label: '3v3' },
                            { id: 'penalty' as const, label: 'Luân lưu' },
                          ] as const
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => handleUpdateRoomConfig({ mode: m.id })}
                            className={`py-1.5 px-2 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
                              room.config.mode === m.id
                                ? 'bg-emerald-600 text-white'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {room.config.mode !== 'penalty' && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-slate-400">Thời gian</div>
                        <div className="grid grid-cols-3 gap-1 bg-slate-900 p-1 rounded-xl border border-white/10">
                          {[
                            { sec: 90, label: '90s' },
                            { sec: 120, label: '2 phút' },
                            { sec: 180, label: '3 phút' },
                          ].map((t) => (
                            <button
                              key={t.sec}
                              type="button"
                              onClick={() => handleUpdateRoomConfig({ durationSec: t.sec })}
                              className={`py-1.5 px-2 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap ${
                                room.config.durationSec === t.sec
                                  ? 'bg-sky-400 text-slate-950'
                                  : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-white/10 flex items-center justify-between text-xs">
                    <span className="text-slate-400">Thể thức chủ phòng chọn:</span>
                    <span className="font-bold text-amber-300">
                      {MODE_LABELS[room.config.mode]}
                      {room.config.mode !== 'penalty'
                        ? ` · ${room.config.durationSec === 90 ? '90 giây' : `${room.config.durationSec / 60} phút`}`
                        : ''}
                    </span>
                  </div>
                )}

                {/* Direct DUGball Friends Invite List (for Host) */}
                {room.yourRole === 'host' && (
                  <div className="space-y-2 border-t border-white/10 pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-300">
                        Mời bạn bè DUGball vào phòng
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {friends.length} bạn bè
                      </span>
                    </div>

                    {friends.length > 0 ? (
                      <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                        {friends.map((f) => {
                          const alreadyInvited = Boolean(invitedUids[f.uid]);
                          const isSending = invitingUid === f.uid;
                          const isInRoom = room.guest?.uid === f.uid;
                          const fCard = communityCardByUid.get(f.uid);
                          return (
                            <div
                              key={f.uid}
                              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-900 border border-white/10"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {f.avatarUrl ? (
                                  <img
                                    src={f.avatarUrl}
                                    alt={f.displayName}
                                    className="w-7 h-7 rounded-full object-cover border border-white/20 shrink-0"
                                  />
                                ) : (
                                  <div className="w-7 h-7 rounded-full bg-emerald-700 text-white text-xs font-bold flex items-center justify-center shrink-0">
                                    {f.displayName.slice(0, 1).toUpperCase()}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-bold text-white truncate">
                                      {f.displayName}
                                    </span>
                                    {fCard && (
                                      <span
                                        className={`px-1 py-0.5 rounded text-[9px] font-mono-tabular font-black border leading-none shrink-0 ${ovrBadgeClass(
                                          fCard.overall,
                                        )}`}
                                      >
                                        OVR {fCard.overall}
                                      </span>
                                    )}
                                  </div>
                                  {f.district && (
                                    <div className="text-[11px] text-slate-400 truncate">
                                      {f.district}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={isSending || alreadyInvited || isInRoom}
                                onClick={() => void handleInviteFriend(f)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                                  isInRoom
                                    ? 'bg-emerald-700/40 text-emerald-300 cursor-default'
                                    : alreadyInvited
                                      ? 'bg-slate-800 text-emerald-300 cursor-default'
                                      : 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                                }`}
                              >
                                {isInRoom ? (
                                  <>
                                    <Check className="w-3.5 h-3.5" />
                                    <span>Đã vào</span>
                                  </>
                                ) : alreadyInvited ? (
                                  <>
                                    <Check className="w-3.5 h-3.5" />
                                    <span>Đã mời</span>
                                  </>
                                ) : (
                                  <>
                                    <Send className="w-3.5 h-3.5" />
                                    <span>{isSending ? 'Đang gửi...' : 'Mời chơi'}</span>
                                  </>
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-white/10 text-xs text-slate-400">
                        {user
                          ? 'Bạn chưa có bạn bè trong danh sách DUGball. Bấm "Copy link mời" hoặc gửi mã phòng cho bạn qua Zalo/Messenger để chơi ngay!'
                          : 'Đăng nhập để mời trực tiếp bạn bè DUGball, hoặc bấm "Copy link mời" gửi cho bạn chơi cùng ngay.'}
                      </div>
                    )}
                  </div>
                )}

                {roomError && (
                  <div className="px-3.5 py-2 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs font-semibold text-rose-200">
                    {roomError}
                  </div>
                )}

                {/* Lobby Primary CTA */}
                {room.yourRole === 'host' ? (
                  <button
                    type="button"
                    disabled={!room.guest?.connected}
                    onClick={handleStartMultiplayerMatch}
                    className={`w-full py-3.5 px-6 rounded-xl font-display text-2xl font-extrabold uppercase tracking-wider shadow-lg transition-all ${
                      room.guest?.connected
                        ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 cursor-pointer active:scale-[0.98]'
                        : 'bg-slate-800 text-slate-400 border border-white/10 cursor-not-allowed'
                    }`}
                  >
                    {room.guest?.connected
                      ? 'Bắt Đầu Đấu Với Bạn'
                      : 'Đang Chờ Bạn Bè Vào Phòng...'}
                  </button>
                ) : (
                  <div className="w-full py-3 px-4 rounded-xl bg-emerald-600/20 border border-emerald-400/40 text-center text-sm font-bold text-emerald-200">
                    Đã kết nối phòng #{room.roomCode} — Chờ {room.host.name} bấm Bắt Đầu!
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Pause Modal */}
      {hud.phase === 'paused' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-slate-950/65">
          <div className="w-full max-w-sm rounded-2xl bg-slate-950 border border-white/15 p-6 text-center space-y-4 shadow-2xl">
            <h2 className="font-display text-3xl font-extrabold uppercase tracking-wide">
              Tạm Dừng Trận Đấu
            </h2>
            <p className="text-sm text-slate-400 font-mono-tabular">
              Tỷ số hiện tại: {homeTeamLabel} {hud.homeScore} - {hud.awayScore} {awayTeamLabel}
            </p>
            <div className="flex flex-col gap-2.5 pt-2">
              <button
                type="button"
                onClick={handleTogglePause}
                className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-sm cursor-pointer"
              >
                Tiếp Tục Thi Đấu
              </button>
              <button
                type="button"
                onClick={handleRestartMatch}
                className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-sm cursor-pointer"
              >
                Đá Lại Từ Đầu
              </button>
              <button
                type="button"
                onClick={handleReturnToMenu}
                className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-white/10 text-slate-300 font-semibold text-sm cursor-pointer"
              >
                {isMultiplayer ? 'Về Phòng Chờ' : 'Về Menu Chính'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Time Results & Match Statistics Modal */}
      {hud.phase === 'fulltime' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-slate-950/70 overflow-y-auto">
          <div className="w-full max-w-md rounded-2xl bg-slate-950 border border-white/15 p-6 shadow-2xl space-y-5">
            <div className="text-center">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-amber-400/15 border border-amber-400/40 text-amber-300 mb-2">
                <Trophy className="w-6 h-6" />
              </div>
              <h2 className="font-display text-4xl font-extrabold italic uppercase tracking-wide text-amber-300">
                {myScore > oppScore
                  ? 'Chiến Thắng Tuyệt Đối!'
                  : myScore === oppScore
                    ? 'Hòa Kịch Tính!'
                    : 'Hết Giờ — Làm Trận Nữa Nhé!'}
              </h2>
              <div className="mt-2 flex items-center justify-center gap-3 font-display text-3xl sm:text-4xl font-extrabold">
                <span className="text-red-400 max-w-[130px] truncate">{homeTeamLabel}</span>
                <span className="font-mono-tabular px-4 py-1 rounded-xl bg-slate-900 border border-white/15 shrink-0">
                  {hud.homeScore} - {hud.awayScore}
                </span>
                <span className="text-blue-400 max-w-[130px] truncate">{awayTeamLabel}</span>
              </div>
            </div>

            {/* Tabular Match Stats */}
            <div className="space-y-2.5 text-sm border-y border-white/10 py-4">
              <div className="flex items-center justify-between font-mono-tabular">
                <span className="font-bold text-red-400">{hud.stats.homeShots}</span>
                <span className="font-sans text-xs text-slate-400">Tổng cú sút</span>
                <span className="font-bold text-blue-400">{hud.stats.awayShots}</span>
              </div>
              <div className="flex items-center justify-between font-mono-tabular">
                <span className="font-bold text-red-400">{hud.stats.homeOnTarget}</span>
                <span className="font-sans text-xs text-slate-400">Sút trúng đích</span>
                <span className="font-bold text-blue-400">{hud.stats.awayOnTarget}</span>
              </div>
              {hud.mode !== 'penalty' && (
                <div className="flex items-center justify-between font-mono-tabular">
                  <span className="font-bold text-red-400">{homePossPct}%</span>
                  <span className="font-sans text-xs text-slate-400">Kiểm soát bóng</span>
                  <span className="font-bold text-blue-400">{awayPossPct}%</span>
                </div>
              )}
              <div className="flex items-center justify-between font-mono-tabular">
                <span className="font-bold text-amber-300">{hud.stats.topShotKmh} km/h</span>
                <span className="font-sans text-xs text-slate-400">Cú sút mạnh nhất</span>
                <span className="text-slate-500">—</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleRestartMatch}
                className="py-3 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-sm cursor-pointer"
              >
                Đá Lại
              </button>
              <button
                type="button"
                onClick={handleReturnToMenu}
                className="py-3 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-sm cursor-pointer"
              >
                {isMultiplayer ? 'Về Phòng Chờ' : 'Đổi Chế Độ'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SoccerGameView;
