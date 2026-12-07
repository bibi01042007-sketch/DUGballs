export type GameMode = '3v3' | '1v1' | 'penalty';
export type Difficulty = 'easy' | 'normal' | 'pro';
export type CameraPreset = 'broadcast' | 'action' | 'tactical';
export type MatchPhase =
  | 'menu'
  | 'kickoff'
  | 'playing'
  | 'goal_celebration'
  | 'replay'
  | 'paused'
  | 'fulltime'
  | 'penalty_aim'
  | 'penalty_flight'
  | 'penalty_result';

export type TeamSide = 'home' | 'away'; // home = Red (Player, attacks +X), away = Blue (AI, attacks -X)

export interface SoccerPlayerCard {
  uid?: string | null;
  name: string;
  jerseyNumber: number;
  position?: string;
  avatarUrl?: string;
  overall: number; // 40..99
  pace: number; // 40..99
  shooting: number; // 40..99
  passing: number; // 40..99
  dribbling: number; // 40..99
  defending: number; // 40..99
  physical: number; // 40..99
  isMeasured?: boolean;
}

export interface TeamRosterCards {
  striker: SoccerPlayerCard;
  winger1?: SoccerPlayerCard;
  winger2?: SoccerPlayerCard;
  keeper?: SoccerPlayerCard;
}

export interface MatchConfig {
  mode: GameMode;
  difficulty: Difficulty;
  durationSec: number; // 90 | 120 | 180
  homeRoster?: TeamRosterCards;
  awayRoster?: TeamRosterCards;
}

export type PenaltyShotOutcome = 'pending' | 'goal' | 'miss';

export interface PenaltyState {
  round: number;
  maxRounds: number;
  turn: TeamSide; // who is shooting now
  homeResults: PenaltyShotOutcome[];
  awayResults: PenaltyShotOutcome[];
  aimX: number; // -1 (left post) to +1 (right post)
  aimY: number; // 0 (ground) to 1 (top corner)
  power: number; // 0..1 charging meter
  charging: boolean;
  keeperChoice: -1 | 0 | 1 | null;
  promptText: string;
}

export interface MatchStats {
  homeShots: number;
  awayShots: number;
  homeOnTarget: number;
  awayOnTarget: number;
  homePossessionTime: number;
  awayPossessionTime: number;
  topShotKmh: number;
  homeGoals: number;
  awayGoals: number;
}

export interface BannerEvent {
  title: string;
  subtitle?: string;
  tone: 'goal-home' | 'goal-away' | 'info' | 'warning' | 'victory';
  id: number;
}

export interface HudSnapshot {
  phase: MatchPhase;
  mode: GameMode;
  difficulty: Difficulty;
  cameraPreset: CameraPreset;
  homeScore: number;
  awayScore: number;
  timeRemaining: number;
  half: 1 | 2;
  shotCharge: number; // 0..1
  stamina: number; // 0..1
  hasBall: boolean;
  controlledPlayerName: string;
  controlledPlayerNumber: number;
  controlledPlayerCard?: SoccerPlayerCard;
  lastShotKmh: number;
  soundMuted: boolean;
  musicEnabled: boolean;
  isReplay: boolean;
  banner: BannerEvent | null;
  stats: MatchStats;
  penalty: PenaltyState | null;
}

export type MultiplayerRole = 'solo' | 'host' | 'guest';

export interface RemotePlayerInput {
  moveX: number; // -1..1
  moveZ: number; // -1..1
  sprint: boolean;
  shootDown: boolean;
  passSeq: number; // increments each time guest taps Pass/Switch
  penaltyAimX: number; // -0.95..0.95
  penaltyAimY: number; // 0.08..0.95
  penaltyKeeperDir: -1 | 0 | 1 | null;
}

export interface NetPlayerState {
  x: number;
  z: number;
  vx: number;
  vz: number;
  facing: number;
  kickTimer: number;
  tackleTimer: number;
  celebrateTimer: number;
  diveDir: number;
  diveTimer: number;
  stamina: number;
}

export interface NetMatchSnapshot {
  seq: number;
  phase: MatchPhase;
  mode: GameMode;
  difficulty: Difficulty;
  homeScore: number;
  awayScore: number;
  timeRemaining: number;
  half: 1 | 2;
  ballPos: [number, number, number];
  ballVel: [number, number, number];
  ballOwnerIndex: number; // -1 if none
  homeControlledIndex: number;
  awayControlledIndex: number;
  awayShotCharge: number;
  awayStamina: number;
  lastShotKmh: number;
  isReplay: boolean;
  banner: BannerEvent | null;
  stats: MatchStats;
  penalty: PenaltyState | null;
  players: NetPlayerState[];
}

export interface GameRoomMember {
  clientId: string;
  uid: string | null;
  name: string;
  avatarUrl?: string;
  card?: SoccerPlayerCard;
  connected: boolean;
}

export interface GameRoomState {
  roomCode: string;
  status: 'lobby' | 'playing';
  config: MatchConfig;
  host: GameRoomMember;
  guest: GameRoomMember | null;
  yourRole: 'host' | 'guest';
}

export const PITCH = {
  HALF_LENGTH: 26, // X: -26 to +26 (52m)
  HALF_WIDTH: 16, // Z: -16 to +16 (32m)
  GOAL_HALF_WIDTH: 3.9, // Z: -3.9 to +3.9 (7.8m wide)
  GOAL_HEIGHT: 3.15,
  GOAL_DEPTH: 2.5,
  PENALTY_AREA_LENGTH: 9.2,
  PENALTY_AREA_HALF_WIDTH: 8.6,
  PENALTY_SPOT_X: 18.2,
  BALL_RADIUS: 0.38,
  PLAYER_RADIUS: 0.62,
} as const;
