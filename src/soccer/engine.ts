import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  BannerEvent,
  CameraPreset,
  Difficulty,
  GameMode,
  HudSnapshot,
  MatchConfig,
  MatchPhase,
  MatchStats,
  MultiplayerRole,
  NetMatchSnapshot,
  NetPlayerState,
  PITCH,
  PenaltyShotOutcome,
  PenaltyState,
  RemotePlayerInput,
  SoccerPlayerCard,
  TeamSide,
} from './types';
import { DEFAULT_AWAY_ROSTER, DEFAULT_HOME_ROSTER, normalizePlayerCard } from './playerCardMapper';
import { createStadium, StadiumBundle } from './stadium';
import { createSoccerBall, SoccerBall } from './ball';
import { createPlayerAvatar, PlayerAvatar } from './playerModel';
import { StadiumAudio } from './audio';

function statNorm(value: number): number {
  return THREE.MathUtils.clamp((value - 75) / 25, -1.2, 1.0);
}

interface Footballer {
  id: string;
  name: string;
  jerseyNumber: number;
  card: SoccerPlayerCard;
  team: TeamSide;
  isKeeper: boolean;
  homePos: THREE.Vector3;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  facing: number; // radians around Y (0 = +Z)
  stamina: number;
  kickTimer: number;
  tackleTimer: number;
  tackleCooldown: number;
  pickupCooldown: number;
  celebrateTimer: number;
  diveDir: number;
  diveTimer: number;
  avatar: PlayerAvatar;
}

interface ReplayFrame {
  ballPos: [number, number, number];
  players: Array<{ x: number; z: number; facing: number; diveDir: number; diveTimer: number }>;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _camTargetPos = new THREE.Vector3();
const _camTargetLook = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(165, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x1f6feb) },
      midColor: { value: new THREE.Color(0x6bb8ff) },
      horizonColor: { value: new THREE.Color(0xdbeeff) },
    },
    vertexShader: `
      varying vec3 vWorldPosition;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      varying vec3 vWorldPosition;
      void main() {
        float h = normalize(vWorldPosition).y;
        vec3 col = mix(horizonColor, midColor, smoothstep(0.0, 0.28, max(0.0, h)));
        col = mix(col, topColor, smoothstep(0.24, 0.85, max(0.0, h)));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

const DIFFICULTY_PARAMS: Record<
  Difficulty,
  { aiSpeed: number; aiReact: number; keeperSpeed: number; keeperSaveChance: number; aiShootAcc: number }
> = {
  easy: { aiSpeed: 7.4, aiReact: 0.72, keeperSpeed: 5.8, keeperSaveChance: 0.48, aiShootAcc: 0.65 },
  normal: { aiSpeed: 9.0, aiReact: 0.88, keeperSpeed: 7.4, keeperSaveChance: 0.68, aiShootAcc: 0.82 },
  pro: { aiSpeed: 10.4, aiReact: 1.0, keeperSpeed: 9.0, keeperSaveChance: 0.84, aiShootAcc: 0.94 },
};

export class SoccerGameEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private stadium: StadiumBundle;
  private ball: SoccerBall;
  private skyDome: THREE.Mesh;
  private envMap: THREE.Texture;
  private audio = new StadiumAudio();

  private players: Footballer[] = [];
  private controlledPlayer: Footballer | null = null;
  private ballOwner: Footballer | null = null;
  private lastTouchTeam: TeamSide = 'home';

  // Penalty aim 3D target reticle
  private reticleGroup: THREE.Group;

  // Game config & live state
  private config: MatchConfig = { mode: '3v3', difficulty: 'normal', durationSec: 120 };
  private phase: MatchPhase = 'menu';
  private cameraPreset: CameraPreset = 'broadcast';
  private homeScore = 0;
  private awayScore = 0;
  private timeRemaining = 120;
  private half: 1 | 2 = 1;
  private halftimeDone = false;
  private phaseTimer = 0;
  private elapsed = 0;
  private lastFrameTs = 0;
  private frameId = 0;
  private disposed = false;
  private resizeObserver: ResizeObserver | null = null;

  // Camera smoothing
  private camCurrentPos = new THREE.Vector3(0, 22, 28);
  private camCurrentLook = new THREE.Vector3(0, 0, 0);
  private camShake = 0;

  // Input state
  private keys = new Set<string>();
  private touchMove = { x: 0, z: 0 };
  private touchSprint = false;
  private shootHeld = false;
  private shotCharge = 0;
  private lastShotKmh = 0;

  // Replay ring buffer
  private replayBuffer: ReplayFrame[] = [];
  private replayIndex = 0;
  private replayScoringSide: 'left' | 'right' = 'right';
  private replaySampleTimer = 0;

  // Penalty state
  private penalty: PenaltyState | null = null;
  private penaltyAiTimer = 0;
  private penaltyKeeperPredictedDir: -1 | 0 | 1 = 0;
  private penaltyShotEvaluated = false;

  // Banner & stats
  private banner: BannerEvent | null = null;
  private bannerTimer = 0;
  private bannerSeq = 0;
  private stats: MatchStats = this.freshStats();

  private onHudUpdate: (snap: HudSnapshot) => void;
  private hudEmitAccum = 0;

  // Real-time 2P Online Multiplayer State
  private mpRole: MultiplayerRole = 'solo';
  private awayControlledPlayer: Footballer | null = null;
  private awayShootHeld = false;
  private awayShotCharge = 0;
  private remoteInput: RemotePlayerInput = {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    shootDown: false,
    passSeq: 0,
    penaltyAimX: 0,
    penaltyAimY: 0.45,
    penaltyKeeperDir: null,
  };
  private lastProcessedPassSeq = 0;
  private guestLocalInput: RemotePlayerInput = {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    shootDown: false,
    passSeq: 0,
    penaltyAimX: 0,
    penaltyAimY: 0.45,
    penaltyKeeperDir: null,
  };
  private onNetSnapshot: ((snap: NetMatchSnapshot) => void) | null = null;
  private onGuestInput: ((input: RemotePlayerInput) => void) | null = null;
  private netSendAccum = 0;
  private netSnapshotSeq = 0;
  private guestTargetBallPos = new THREE.Vector3(0, PITCH.BALL_RADIUS, 0);
  private guestTargetPlayers: NetPlayerState[] = [];
  private guestLastScoreSum = 0;
  private guestLastBannerId = 0;

  constructor(container: HTMLElement, onHudUpdate: (snap: HudSnapshot) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = detectSoftwareWebGL();

    // Renderer setup per Three.js skill
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // Scene, Fog & Studio Environment
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x9bd2ff);
    this.scene.fog = new THREE.FogExp2(0xb8dfff, 0.0042);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envMap;
    pmrem.dispose();

    // Camera
    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(44, aspect, 0.5, 320);
    this.camera.position.copy(this.camCurrentPos);
    this.camera.lookAt(this.camCurrentLook);

    // Sky Dome
    this.skyDome = createSkyDome();
    this.scene.add(this.skyDome);

    // Balanced 3-Point Sunlit Stadium Lighting
    const hemi = new THREE.HemisphereLight(0xa8dcff, 0x2c6e2c, 0.85);
    hemi.position.set(0, 60, 0);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff1d0, 1.95);
    sun.position.set(22, 38, 24);
    sun.castShadow = !this.isSoftwareGl;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 6;
    sun.shadow.camera.far = 110;
    const d = 34;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.025;
    this.scene.add(sun);

    const rimLight = new THREE.DirectionalLight(0x8ec5ff, 0.55);
    rimLight.position.set(-26, 18, -28);
    this.scene.add(rimLight);

    // Stadium & Ball
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.stadium = createStadium(maxAniso, !this.isSoftwareGl);
    this.scene.add(this.stadium.group);

    this.ball = createSoccerBall(maxAniso, !this.isSoftwareGl);
    this.scene.add(this.ball.group);

    // 3D Penalty Target Reticle
    this.reticleGroup = this.buildPenaltyReticle();
    this.reticleGroup.visible = false;
    this.scene.add(this.reticleGroup);

    // Spawn initial showcase teams on pitch for live title backdrop
    this.spawnTeams('3v3');
    this.resetPositionsForKickoff('home');

    // Bind events
    window.addEventListener('resize', this.handleResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.addEventListener('contextmenu', this.handleContextMenu);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.emitHud();
    this.lastFrameTs = performance.now();
    this.tick();
  }

  private buildPenaltyReticle(): THREE.Group {
    const g = new THREE.Group();
    const outerGeo = new THREE.RingGeometry(0.46, 0.58, 28);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    const outer = new THREE.Mesh(outerGeo, outerMat);
    outer.rotation.y = -Math.PI / 2;
    g.add(outer);

    const innerGeo = new THREE.CircleGeometry(0.14, 16);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    const inner = new THREE.Mesh(innerGeo, innerMat);
    inner.rotation.y = -Math.PI / 2;
    g.add(inner);

    g.renderOrder = 30;
    return g;
  }

  private freshStats(): MatchStats {
    return {
      homeShots: 0,
      awayShots: 0,
      homeOnTarget: 0,
      awayOnTarget: 0,
      homePossessionTime: 0,
      awayPossessionTime: 0,
      topShotKmh: 0,
      homeGoals: 0,
      awayGoals: 0,
    };
  }

  private clearPlayers(): void {
    for (const p of this.players) {
      this.scene.remove(p.avatar.root);
      p.avatar.dispose();
    }
    this.players = [];
    this.controlledPlayer = null;
    this.awayControlledPlayer = null;
    this.ballOwner = null;
  }

  private spawnTeams(mode: GameMode): void {
    this.clearPlayers();
    const cast = !this.isSoftwareGl;

    const homeR = this.config.homeRoster;
    const awayR = this.config.awayRoster;

    const homeGkCard = normalizePlayerCard(homeR?.keeper ?? DEFAULT_HOME_ROSTER.keeper, 'Văn Lâm', 1);
    const awayGkCard = normalizePlayerCard(awayR?.keeper ?? DEFAULT_AWAY_ROSTER.keeper, 'Neuer AI', 1);
    const homeStCard = normalizePlayerCard(homeR?.striker ?? DEFAULT_HOME_ROSTER.striker, 'Quang Hải', 19);
    const homeW1Card = normalizePlayerCard(homeR?.winger1 ?? DEFAULT_HOME_ROSTER.winger1, 'Tiến Linh', 9);
    const homeW2Card = normalizePlayerCard(homeR?.winger2 ?? DEFAULT_HOME_ROSTER.winger2, 'Hoàng Đức', 14);
    const awayStCard = normalizePlayerCard(
      awayR?.striker ?? DEFAULT_AWAY_ROSTER.striker,
      this.mpRole === 'solo' ? 'Kylian AI' : 'Đội Bạn #10',
      10,
    );
    const awayW1Card = normalizePlayerCard(awayR?.winger1 ?? DEFAULT_AWAY_ROSTER.winger1, 'Leo AI', 7);
    const awayW2Card = normalizePlayerCard(awayR?.winger2 ?? DEFAULT_AWAY_ROSTER.winger2, 'Jude AI', 8);

    const addPlayer = (
      id: string,
      card: SoccerPlayerCard,
      team: TeamSide,
      isKeeper: boolean,
      hx: number,
      hz: number,
      hairStyle: 'spiky' | 'swept' | 'headband' | 'ponytail',
      hairColor: number,
      skinColor: number,
    ) => {
      const avatar = createPlayerAvatar({
        team,
        isKeeper,
        jerseyNumber: card.jerseyNumber,
        name: card.name,
        hairStyle,
        hairColor,
        skinColor,
        castShadow: cast,
      });
      const f: Footballer = {
        id,
        name: card.name,
        jerseyNumber: card.jerseyNumber,
        card,
        team,
        isKeeper,
        homePos: new THREE.Vector3(hx, 0, hz),
        pos: new THREE.Vector3(hx, 0, hz),
        vel: new THREE.Vector3(),
        facing: team === 'home' ? Math.PI / 2 : -Math.PI / 2,
        stamina: 1,
        kickTimer: 0,
        tackleTimer: 0,
        tackleCooldown: 0,
        pickupCooldown: 0,
        celebrateTimer: 0,
        diveDir: 0,
        diveTimer: 0,
        avatar,
      };
      avatar.root.position.copy(f.pos);
      avatar.root.rotation.y = f.facing;
      this.scene.add(avatar.root);
      this.players.push(f);
      return f;
    };

    // Always have goalkeepers
    addPlayer('h_gk', homeGkCard, 'home', true, -PITCH.HALF_LENGTH + 1.4, 0, 'swept', 0x261a12, 0xf6c9a5);
    addPlayer('a_gk', awayGkCard, 'away', true, PITCH.HALF_LENGTH - 1.4, 0, 'spiky', 0xd9a441, 0xffdfc4);

    if (mode === '3v3') {
      const striker = addPlayer('h_st', homeStCard, 'home', false, -3.5, 0, 'headband', 0x1e1612, 0xf6c9a5);
      addPlayer('h_w1', homeW1Card, 'home', false, -11.5, -7.2, 'spiky', 0x2d1b12, 0xf0be95);
      addPlayer('h_w2', homeW2Card, 'home', false, -11.5, 7.2, 'ponytail', 0x3b2416, 0xf8d2b2);

      const awayStriker = addPlayer('a_st', awayStCard, 'away', false, 5.5, 0, 'spiky', 0x111827, 0xd29768);
      addPlayer('a_w1', awayW1Card, 'away', false, 11.5, -7.2, 'swept', 0x452b18, 0xffdfc4);
      addPlayer('a_w2', awayW2Card, 'away', false, 11.5, 7.2, 'headband', 0x1a1512, 0xd89d6e);
      this.setControlledPlayer(striker);
      if (this.mpRole !== 'solo') this.setAwayControlledPlayer(awayStriker);
    } else if (mode === '1v1') {
      const striker = addPlayer('h_st', homeStCard, 'home', false, -4.5, 0, 'headband', 0x1e1612, 0xf6c9a5);
      const awayStriker = addPlayer('a_st', awayStCard, 'away', false, 5.5, 0, 'spiky', 0x111827, 0xd29768);
      this.setControlledPlayer(striker);
      if (this.mpRole !== 'solo') this.setAwayControlledPlayer(awayStriker);
    } else {
      // Penalty Shootout: 1 kicker + 1 keeper per side
      const striker = addPlayer('h_st', homeStCard, 'home', false, PITCH.PENALTY_SPOT_X - 3.2, 0, 'headband', 0x1e1612, 0xf6c9a5);
      const awayStriker = addPlayer('a_st', awayStCard, 'away', false, PITCH.PENALTY_SPOT_X - 3.2, 0, 'spiky', 0x111827, 0xd29768);
      this.setControlledPlayer(striker);
      if (this.mpRole !== 'solo') this.setAwayControlledPlayer(awayStriker);
    }
  }

  private setControlledPlayer(p: Footballer | null): void {
    if (this.controlledPlayer && this.controlledPlayer !== this.awayControlledPlayer) {
      this.controlledPlayer.avatar.setControlled(false);
      this.controlledPlayer.avatar.setPowerCharge(0);
    }
    this.controlledPlayer = p;
    if (p && this.mpRole !== 'guest') {
      p.avatar.setControlled(true);
    }
  }

  private setAwayControlledPlayer(p: Footballer | null): void {
    if (this.awayControlledPlayer && this.awayControlledPlayer !== this.controlledPlayer) {
      this.awayControlledPlayer.avatar.setControlled(false);
      this.awayControlledPlayer.avatar.setPowerCharge(0);
    }
    this.awayControlledPlayer = p;
    if (p) {
      p.avatar.setControlled(true);
    }
  }

  public setMultiplayerMode(
    role: MultiplayerRole,
    callbacks?: {
      onNetSnapshot?: (snap: NetMatchSnapshot) => void;
      onGuestInput?: (input: RemotePlayerInput) => void;
    },
  ): void {
    this.mpRole = role;
    this.onNetSnapshot = callbacks?.onNetSnapshot || null;
    this.onGuestInput = callbacks?.onGuestInput || null;
    this.awayShootHeld = false;
    this.awayShotCharge = 0;
    this.lastProcessedPassSeq = 0;
    this.remoteInput = {
      moveX: 0,
      moveZ: 0,
      sprint: false,
      shootDown: false,
      passSeq: 0,
      penaltyAimX: 0,
      penaltyAimY: 0.45,
      penaltyKeeperDir: null,
    };
    this.guestLocalInput = { ...this.remoteInput };
    this.guestTargetPlayers = [];
    this.guestLastScoreSum = 0;
    this.guestLastBannerId = 0;
    if (role === 'solo') {
      this.setAwayControlledPlayer(null);
    }
  }

  public startGuestMatch(config: MatchConfig): void {
    this.audio.unlock();
    this.audio.playUiClick();
    this.config = { ...config };
    this.homeScore = 0;
    this.awayScore = 0;
    this.timeRemaining = config.durationSec;
    this.half = 1;
    this.stats = this.freshStats();
    this.penalty = null;
    this.reticleGroup.visible = false;
    this.guestTargetPlayers = [];
    this.guestLastScoreSum = 0;
    this.guestLastBannerId = 0;
    this.guestLocalInput = {
      moveX: 0,
      moveZ: 0,
      sprint: false,
      shootDown: false,
      passSeq: 0,
      penaltyAimX: 0,
      penaltyAimY: 0.45,
      penaltyKeeperDir: null,
    };
    this.spawnTeams(config.mode);
    this.phase = config.mode === 'penalty' ? 'penalty_aim' : 'kickoff';
    this.emitHud();
  }

  public setRemoteAwayInput(input: RemotePlayerInput): void {
    if (this.mpRole !== 'host') return;
    const prevShoot = this.remoteInput.shootDown;
    this.remoteInput = {
      moveX: THREE.MathUtils.clamp(Number(input.moveX) || 0, -1, 1),
      moveZ: THREE.MathUtils.clamp(Number(input.moveZ) || 0, -1, 1),
      sprint: Boolean(input.sprint),
      shootDown: Boolean(input.shootDown),
      passSeq: Number(input.passSeq) || 0,
      penaltyAimX: THREE.MathUtils.clamp(Number(input.penaltyAimX) || 0, -0.95, 0.95),
      penaltyAimY: THREE.MathUtils.clamp(Number(input.penaltyAimY) || 0.45, 0.08, 0.95),
      penaltyKeeperDir:
        input.penaltyKeeperDir === -1 || input.penaltyKeeperDir === 0 || input.penaltyKeeperDir === 1
          ? input.penaltyKeeperDir
          : null,
    };

    if (this.phase === 'penalty_aim' && this.penalty) {
      if (this.penalty.turn === 'away') {
        this.penalty.aimX = this.remoteInput.penaltyAimX;
        this.penalty.aimY = this.remoteInput.penaltyAimY;
        if (this.remoteInput.shootDown && !prevShoot && !this.penalty.charging) {
          this.penalty.charging = true;
          this.penalty.power = 0.08;
        } else if (!this.remoteInput.shootDown && prevShoot && this.penalty.charging) {
          this.executeAwayHumanPenaltyKick();
        }
      }
      return;
    }

    if (this.phase !== 'playing') return;

    if (this.remoteInput.shootDown && !prevShoot) {
      if (this.awayControlledPlayer && this.ballOwner === this.awayControlledPlayer) {
        this.awayShootHeld = true;
      } else {
        this.performAwayTackle();
      }
    } else if (!this.remoteInput.shootDown && prevShoot && this.awayShootHeld) {
      this.releaseAwayShot();
    }

    if (this.remoteInput.passSeq > this.lastProcessedPassSeq) {
      this.lastProcessedPassSeq = this.remoteInput.passSeq;
      if (this.awayControlledPlayer && this.ballOwner === this.awayControlledPlayer) {
        this.performAwayPass();
      } else {
        this.switchToNearestAwayPlayer();
      }
    }
  }

  public applyNetSnapshot(snap: NetMatchSnapshot): void {
    if (this.mpRole !== 'guest') return;

    if (this.config.mode !== snap.mode || this.players.length !== snap.players.length) {
      this.config = { ...this.config, mode: snap.mode, difficulty: snap.difficulty };
      this.spawnTeams(snap.mode);
    }

    const prevPhase = this.phase;
    const prevScoreSum = this.guestLastScoreSum;
    const newScoreSum = snap.homeScore + snap.awayScore;

    this.phase = snap.phase;
    this.homeScore = snap.homeScore;
    this.awayScore = snap.awayScore;
    this.timeRemaining = snap.timeRemaining;
    this.half = snap.half;
    this.lastShotKmh = snap.lastShotKmh;
    this.stats = { ...snap.stats };
    this.awayShotCharge = snap.awayShotCharge;
    this.banner = snap.banner ? { ...snap.banner } : null;
    this.penalty = snap.penalty
      ? {
          ...snap.penalty,
          homeResults: [...snap.penalty.homeResults],
          awayResults: [...snap.penalty.awayResults],
        }
      : null;

    this.guestTargetBallPos.set(snap.ballPos[0], snap.ballPos[1], snap.ballPos[2]);
    this.ball.velocity.set(snap.ballVel[0], snap.ballVel[1], snap.ballVel[2]);
    this.ballOwner =
      snap.ballOwnerIndex >= 0 && snap.ballOwnerIndex < this.players.length
        ? this.players[snap.ballOwnerIndex]
        : null;

    if (snap.awayControlledIndex >= 0 && snap.awayControlledIndex < this.players.length) {
      const nextAway = this.players[snap.awayControlledIndex];
      if (this.awayControlledPlayer !== nextAway) {
        this.setAwayControlledPlayer(nextAway);
      }
    }

    if (this.guestTargetPlayers.length !== snap.players.length) {
      // Snap positions immediately on first frame
      for (let i = 0; i < this.players.length && i < snap.players.length; i++) {
        this.players[i].pos.set(snap.players[i].x, 0, snap.players[i].z);
        this.players[i].facing = snap.players[i].facing;
      }
      this.ball.position.copy(this.guestTargetBallPos);
    }
    this.guestTargetPlayers = snap.players;

    // Reset guest penalty local state when a new penalty turn begins
    if (prevPhase !== 'penalty_aim' && snap.phase === 'penalty_aim') {
      this.guestLocalInput.penaltyAimX = 0;
      this.guestLocalInput.penaltyAimY = 0.45;
      this.guestLocalInput.penaltyKeeperDir = null;
      this.guestLocalInput.shootDown = false;
    }

    // Play audio cues on state transitions
    if (newScoreSum > prevScoreSum) {
      this.guestLastScoreSum = newScoreSum;
      this.audio.playCrowd('goal');
      this.stadium.triggerCelebration(snap.awayScore > this.awayScore ? 0x3b82f6 : 0xef4444);
    } else if (newScoreSum < prevScoreSum) {
      this.guestLastScoreSum = newScoreSum;
    }
    if (snap.banner && snap.banner.id !== this.guestLastBannerId) {
      this.guestLastBannerId = snap.banner.id;
      if (snap.phase === 'kickoff' || snap.phase === 'fulltime') {
        this.audio.playWhistle(snap.phase === 'fulltime' ? 'long' : 'short');
      }
    }

    this.emitHud();
  }

  // --- Public API for React UI ---
  public startMatch(config: MatchConfig): void {
    this.audio.unlock();
    this.audio.playUiClick();
    this.config = { ...config };
    this.homeScore = 0;
    this.awayScore = 0;
    this.timeRemaining = config.durationSec;
    this.half = 1;
    this.halftimeDone = false;
    this.stats = this.freshStats();
    this.replayBuffer = [];
    this.shotCharge = 0;
    this.shootHeld = false;
    this.lastShotKmh = 0;

    this.spawnTeams(config.mode);

    if (config.mode === 'penalty') {
      this.startPenaltyShootout();
    } else {
      this.penalty = null;
      this.reticleGroup.visible = false;
      this.resetPositionsForKickoff('home');
      this.phase = 'kickoff';
      this.phaseTimer = 1.25;
      this.showBanner('GIAO BÓNG!', config.mode === '3v3' ? 'ĐẤU ĐỘI 3v3' : 'ĐẤU ĐƠN 1v1', 'info', 1.3);
      this.audio.playWhistle('short');
    }
    this.emitHud();
  }

  public restartMatch(): void {
    this.startMatch(this.config);
  }

  public returnToMenu(): void {
    this.audio.playUiClick();
    this.phase = 'menu';
    this.penalty = null;
    this.reticleGroup.visible = false;
    this.banner = null;
    this.spawnTeams('3v3');
    this.resetPositionsForKickoff('home');
    this.emitHud();
  }

  public togglePause(): void {
    if (this.phase === 'playing' || this.phase === 'penalty_aim') {
      this.phase = 'paused';
      this.audio.playUiClick();
      this.emitHud();
    } else if (this.phase === 'paused') {
      this.phase = this.config.mode === 'penalty' ? 'penalty_aim' : 'playing';
      this.audio.playUiClick();
      this.emitHud();
    }
  }

  public cycleCamera(): void {
    const order: CameraPreset[] = ['broadcast', 'action', 'tactical'];
    const next = order[(order.indexOf(this.cameraPreset) + 1) % order.length];
    this.cameraPreset = next;
    this.audio.playUiClick();
    this.emitHud();
  }

  public toggleMute(): void {
    this.audio.unlock();
    this.audio.toggleMute();
    this.emitHud();
  }

  public toggleMusic(): void {
    this.audio.unlock();
    this.audio.toggleMusic();
    this.emitHud();
  }

  public skipReplay(): void {
    if (this.phase === 'replay') {
      this.finishReplayToKickoff();
    }
  }

  public setTouchMove(x: number, z: number): void {
    this.touchMove.x = THREE.MathUtils.clamp(x, -1, 1);
    this.touchMove.z = THREE.MathUtils.clamp(z, -1, 1);
  }

  public setSprint(down: boolean): void {
    this.touchSprint = down;
  }

  public setShootPressed(down: boolean): void {
    this.audio.unlock();
    if (this.mpRole === 'guest') {
      this.guestLocalInput.shootDown = down;
      this.onGuestInput?.({ ...this.guestLocalInput });
      return;
    }
    if (this.phase === 'replay' && down) {
      this.skipReplay();
      return;
    }
    if (this.phase === 'penalty_aim' && this.penalty && this.penalty.turn === 'home') {
      if (down && !this.penalty.charging) {
        this.penalty.charging = true;
        this.penalty.power = 0.08;
      } else if (!down && this.penalty.charging) {
        this.executePlayerPenaltyKick();
      }
      return;
    }
    if (this.phase !== 'playing') return;

    if (down) {
      if (this.controlledPlayer && this.ballOwner === this.controlledPlayer) {
        this.shootHeld = true;
      } else {
        this.performTackle();
      }
    } else if (this.shootHeld) {
      this.releaseShot();
    }
  }

  public triggerPassOrSwitch(): void {
    this.audio.unlock();
    if (this.mpRole === 'guest') {
      this.guestLocalInput.passSeq += 1;
      this.onGuestInput?.({ ...this.guestLocalInput });
      return;
    }
    if (this.phase !== 'playing') return;
    if (this.controlledPlayer && this.ballOwner === this.controlledPlayer) {
      this.performPass();
    } else {
      this.switchToNearestHomePlayer();
    }
  }

  public setPenaltyAimNormalized(nx: number, ny: number): void {
    if (!this.penalty || this.phase !== 'penalty_aim') return;
    if (this.mpRole === 'guest' && this.penalty.turn === 'away') {
      this.guestLocalInput.penaltyAimX = THREE.MathUtils.clamp(nx, -0.95, 0.95);
      this.guestLocalInput.penaltyAimY = THREE.MathUtils.clamp(ny, 0.08, 0.95);
      this.onGuestInput?.({ ...this.guestLocalInput });
      return;
    }
    if (this.penalty.turn !== 'home') return;
    this.penalty.aimX = THREE.MathUtils.clamp(nx, -0.95, 0.95);
    this.penalty.aimY = THREE.MathUtils.clamp(ny, 0.08, 0.95);
  }

  public choosePenaltyKeeperDir(dir: -1 | 0 | 1): void {
    this.audio.unlock();
    if (!this.penalty || this.phase !== 'penalty_aim') return;
    if (this.mpRole === 'guest' && this.penalty.turn === 'home') {
      this.guestLocalInput.penaltyKeeperDir = dir;
      this.audio.playUiClick();
      this.onGuestInput?.({ ...this.guestLocalInput });
      return;
    }
    if (this.penalty.turn !== 'away') return;
    this.penalty.keeperChoice = dir;
    this.penalty.promptText = dir === -1 ? 'Đã chọn bay TRÁI!' : dir === 1 ? 'Đã chọn bay PHẢI!' : 'Đã chọn ĐỨNG GIỮA!';
    this.audio.playUiClick();
    // Speed up AI kick slightly once keeper chooses (solo mode only)
    if (this.mpRole === 'solo' && this.penaltyAiTimer > 0.45) this.penaltyAiTimer = 0.45;
    this.emitHud();
  }

  // --- Penalty Shootout Flow ---
  private startPenaltyShootout(): void {
    this.penalty = {
      round: 1,
      maxRounds: 5,
      turn: 'home',
      homeResults: Array<PenaltyShotOutcome>(5).fill('pending'),
      awayResults: Array<PenaltyShotOutcome>(5).fill('pending'),
      aimX: 0,
      aimY: 0.42,
      power: 0,
      charging: false,
      keeperChoice: null,
      promptText: 'Dùng WASD chỉnh tâm ngắm • Giữ & thả SPACE để sút!',
    };
    this.setupPenaltyTurn();
    this.showBanner('SÚT LUÂN LƯU!', '5 LƯỢT ĐẤU CÂN NÃO', 'info', 1.6);
    this.audio.playWhistle('short');
  }

  private setupPenaltyTurn(): void {
    if (!this.penalty) return;
    this.phase = 'penalty_aim';
    this.penaltyShotEvaluated = false;
    this.penalty.charging = false;
    this.penalty.power = 0;
    this.penalty.aimX = 0;
    this.penalty.aimY = 0.45;
    this.penalty.keeperChoice = null;
    this.ballOwner = null;

    // Position ball on right penalty spot (+X goal)
    this.ball.reset(PITCH.PENALTY_SPOT_X, PITCH.BALL_RADIUS, 0);

    const homeGk = this.players.find((p) => p.team === 'home' && p.isKeeper)!;
    const awayGk = this.players.find((p) => p.team === 'away' && p.isKeeper)!;
    const homeSt = this.players.find((p) => p.team === 'home' && !p.isKeeper)!;
    const awaySt = this.players.find((p) => p.team === 'away' && !p.isKeeper)!;

    for (const p of this.players) {
      p.vel.set(0, 0, 0);
      p.diveDir = 0;
      p.diveTimer = 0;
      p.celebrateTimer = 0;
      p.kickTimer = 0;
    }

    if (this.penalty.turn === 'home') {
      // Home shoots into Right goal defended by Away GK
      homeSt.pos.set(PITCH.PENALTY_SPOT_X - 3.0, 0, 0);
      homeSt.facing = Math.PI / 2;
      awayGk.pos.set(PITCH.HALF_LENGTH - 0.85, 0, 0);
      awayGk.facing = -Math.PI / 2;
      // Park inactive pair out of view
      awaySt.pos.set(-16, 0, -10);
      homeGk.pos.set(-22, 0, 10);
      this.setControlledPlayer(homeSt);
      this.reticleGroup.visible = true;
      this.penalty.promptText = `Lượt ${this.penalty.round}: Dùng WASD chỉnh góc • Giữ & thả SPACE để sút!`;
    } else {
      // Away AI shoots into Right goal defended by Home GK (Player!)
      awaySt.pos.set(PITCH.PENALTY_SPOT_X - 3.0, 0, 0);
      awaySt.facing = Math.PI / 2;
      homeGk.pos.set(PITCH.HALF_LENGTH - 0.85, 0, 0);
      homeGk.facing = -Math.PI / 2;
      homeSt.pos.set(-16, 0, -10);
      awayGk.pos.set(-22, 0, 10);
      this.setControlledPlayer(homeGk);
      this.reticleGroup.visible = false;
      this.penaltyAiTimer = 1.9;
      this.penalty.promptText = `Lượt ${this.penalty.round}: Bấm A (Trái) • W (Giữa) • D (Phải) để bay người cản phá!`;
    }
    this.syncPlayerMeshes();
    this.emitHud();
  }

  private executePlayerPenaltyKick(): void {
    if (!this.penalty || this.phase !== 'penalty_aim' || this.penalty.turn !== 'home') return;
    const kicker = this.players.find((p) => p.team === 'home' && !p.isKeeper)!;
    const gk = this.players.find((p) => p.team === 'away' && p.isKeeper)!;

    this.penalty.charging = false;
    this.reticleGroup.visible = false;
    this.phase = 'penalty_flight';
    this.phaseTimer = 2.0;

    // Move kicker right up to ball with kick animation
    kicker.pos.set(PITCH.PENALTY_SPOT_X - 0.75, 0, 0);
    kicker.kickTimer = 0.26;

    const shoN = statNorm(kicker.card.shooting);
    const driN = statNorm(kicker.card.dribbling);
    const pwr = THREE.MathUtils.clamp(this.penalty.power, 0.15, 1.0);
    const overThreshold = 0.91 + shoN * 0.04;
    const overPowered = pwr > overThreshold;
    const targetZ = this.penalty.aimX * (PITCH.GOAL_HALF_WIDTH - 0.35);
    const targetY = overPowered
      ? PITCH.GOAL_HEIGHT + 1.35 + (pwr - overThreshold) * 8
      : 0.45 + this.penalty.aimY * (PITCH.GOAL_HEIGHT - 0.72);

    const dx = PITCH.HALF_LENGTH - PITCH.PENALTY_SPOT_X;
    const speed = (18 + pwr * 14) * (1 + shoN * 0.14);
    const flightTime = dx / speed;
    const vy = (targetY - PITCH.BALL_RADIUS + 0.5 * 14.5 * flightTime * flightTime) / flightTime;
    const vz = targetZ / flightTime;

    const isPower = pwr > 0.68 - shoN * 0.06 && !overPowered;
    this.ball.kick(new THREE.Vector3(speed, vy, vz), -this.penalty.aimX * 3.8 * (1 + driN * 0.25), isPower);
    this.lastShotKmh = Math.round(speed * 3.8);
    if (this.lastShotKmh > this.stats.topShotKmh) this.stats.topShotKmh = this.lastShotKmh;
    this.stats.homeShots++;
    if (!overPowered) this.stats.homeOnTarget++;

    this.audio.playKick(pwr, isPower);

    // Goalkeeper dive decision (Human Guest GK in PvP, AI GK in Solo)
    let diveChoice: -1 | 0 | 1 = 0;
    if (this.mpRole === 'host') {
      diveChoice = this.remoteInput.penaltyKeeperDir ?? 0;
    } else {
      const diff = DIFFICULTY_PARAMS[this.config.difficulty];
      const gkDefN = statNorm(gk.card.defending);
      const shotZone: -1 | 0 | 1 = targetZ < -1.1 ? -1 : targetZ > 1.1 ? 1 : 0;
      const guessesRight = Math.random() < diff.keeperSaveChance * (1 + gkDefN * 0.12) * (isPower ? 0.62 : 0.9);
      diveChoice = guessesRight
        ? shotZone
        : ([-1, 0, 1][Math.floor(Math.random() * 3)] as -1 | 0 | 1);
    }
    this.penaltyKeeperPredictedDir = diveChoice;
    gk.diveDir = diveChoice;
    gk.diveTimer = 0.65;
    this.emitHud();
  }

  private executeAwayHumanPenaltyKick(): void {
    if (!this.penalty || this.phase !== 'penalty_aim' || this.penalty.turn !== 'away') return;
    const kicker = this.players.find((p) => p.team === 'away' && !p.isKeeper)!;
    const gk = this.players.find((p) => p.team === 'home' && p.isKeeper)!;

    this.penalty.charging = false;
    this.reticleGroup.visible = false;
    this.phase = 'penalty_flight';
    this.phaseTimer = 2.0;
    kicker.pos.set(PITCH.PENALTY_SPOT_X - 0.75, 0, 0);
    kicker.kickTimer = 0.26;

    const shoN = statNorm(kicker.card.shooting);
    const driN = statNorm(kicker.card.dribbling);
    const pwr = THREE.MathUtils.clamp(this.penalty.power, 0.15, 1.0);
    const overThreshold = 0.91 + shoN * 0.04;
    const overPowered = pwr > overThreshold;
    const targetZ = this.penalty.aimX * (PITCH.GOAL_HALF_WIDTH - 0.35);
    const targetY = overPowered
      ? PITCH.GOAL_HEIGHT + 1.35 + (pwr - overThreshold) * 8
      : 0.45 + this.penalty.aimY * (PITCH.GOAL_HEIGHT - 0.72);

    const dx = PITCH.HALF_LENGTH - PITCH.PENALTY_SPOT_X;
    const speed = (18 + pwr * 14) * (1 + shoN * 0.14);
    const flightTime = dx / speed;
    const vy = (targetY - PITCH.BALL_RADIUS + 0.5 * 14.5 * flightTime * flightTime) / flightTime;
    const vz = targetZ / flightTime;

    const isPower = pwr > 0.68 - shoN * 0.06 && !overPowered;
    this.ball.kick(new THREE.Vector3(speed, vy, vz), -this.penalty.aimX * 3.8 * (1 + driN * 0.25), isPower);
    this.lastShotKmh = Math.round(speed * 3.8);
    if (this.lastShotKmh > this.stats.topShotKmh) this.stats.topShotKmh = this.lastShotKmh;
    this.stats.awayShots++;
    if (!overPowered) this.stats.awayOnTarget++;
    this.audio.playKick(pwr, isPower);

    const chosen = this.penalty.keeperChoice ?? 0;
    this.penaltyKeeperPredictedDir = chosen;
    gk.diveDir = chosen;
    gk.diveTimer = 0.65;
    this.emitHud();
  }

  private executeAiPenaltyKick(): void {
    if (!this.penalty || this.phase !== 'penalty_aim' || this.penalty.turn !== 'away') return;
    const kicker = this.players.find((p) => p.team === 'away' && !p.isKeeper)!;
    const gk = this.players.find((p) => p.team === 'home' && p.isKeeper)!;

    this.phase = 'penalty_flight';
    this.phaseTimer = 2.0;
    kicker.pos.set(PITCH.PENALTY_SPOT_X - 0.75, 0, 0);
    kicker.kickTimer = 0.26;

    const diff = DIFFICULTY_PARAMS[this.config.difficulty];
    const shoN = statNorm(kicker.card.shooting);
    const zones: Array<-1 | 0 | 1> = [-1, 0, 1];
    const aiZone = zones[Math.floor(Math.random() * zones.length)];
    const effectiveAcc = THREE.MathUtils.clamp(diff.aiShootAcc + shoN * 0.1, 0.45, 0.97);
    const missWide = Math.random() > effectiveAcc;
    const targetZ = missWide
      ? (aiZone === 0 ? 1 : aiZone) * (PITCH.GOAL_HALF_WIDTH + 1.1)
      : aiZone * (PITCH.GOAL_HALF_WIDTH - 0.75) + (Math.random() - 0.5) * 0.5;
    const targetY = 0.65 + Math.random() * (PITCH.GOAL_HEIGHT - 1.15);

    const dx = PITCH.HALF_LENGTH - PITCH.PENALTY_SPOT_X;
    const speed = (19 + diff.aiReact * 8) * (1 + shoN * 0.14);
    const flightTime = dx / speed;
    const vy = (targetY - PITCH.BALL_RADIUS + 0.5 * 14.5 * flightTime * flightTime) / flightTime;
    const vz = targetZ / flightTime;

    this.ball.kick(new THREE.Vector3(speed, vy, vz), aiZone * 2.5, diff.aiReact > 0.9 || shoN > 0.4);
    this.audio.playKick(0.85, diff.aiReact > 0.9 || shoN > 0.4);
    this.stats.awayShots++;
    if (!missWide) this.stats.awayOnTarget++;

    // Player keeper dive
    const chosen = this.penalty.keeperChoice ?? 0;
    this.penaltyKeeperPredictedDir = chosen;
    gk.diveDir = chosen;
    gk.diveTimer = 0.65;
    this.emitHud();
  }

  private resolvePenaltyShot(scored: boolean, reasonText: string): void {
    if (!this.penalty || this.penaltyShotEvaluated) return;
    this.penaltyShotEvaluated = true;
    this.phase = 'penalty_result';
    this.phaseTimer = 1.65;

    const shooter = this.penalty.turn;
    const idx = this.penalty.round - 1;
    const list = shooter === 'home' ? this.penalty.homeResults : this.penalty.awayResults;
    if (idx < list.length) {
      list[idx] = scored ? 'goal' : 'miss';
    } else {
      list.push(scored ? 'goal' : 'miss');
    }

    if (scored) {
      if (shooter === 'home') {
        this.homeScore++;
        this.stats.homeGoals++;
        this.stadium.triggerCelebration(0xef4444);
        this.showBanner('VÀO!!!', reasonText, 'goal-home', 1.6);
      } else {
        this.awayScore++;
        this.stats.awayGoals++;
        this.stadium.triggerCelebration(0x2563eb);
        this.showBanner('ĐỐI THỦ GHI BÀN!', reasonText, 'goal-away', 1.6);
      }
      this.audio.playNetSwish();
      this.audio.playCrowd('goal');
    } else {
      this.showBanner(reasonText, shooter === 'home' ? 'Rất tiếc!' : 'Cản phá đỉnh cao!', 'warning', 1.5);
      this.audio.playCrowd('save');
    }
    this.emitHud();
  }

  private advancePenaltyRound(): void {
    if (!this.penalty) return;
    const homeTaken = this.penalty.homeResults.filter((r) => r !== 'pending').length;
    const awayTaken = this.penalty.awayResults.filter((r) => r !== 'pending').length;
    const homeRem = Math.max(0, this.penalty.maxRounds - homeTaken);
    const awayRem = Math.max(0, this.penalty.maxRounds - awayTaken);

    // Check early mathematical victory inside first 5 rounds
    if (homeTaken <= this.penalty.maxRounds && awayTaken <= this.penalty.maxRounds) {
      if (this.homeScore > this.awayScore + awayRem) {
        this.finishMatch();
        return;
      }
      if (this.awayScore > this.homeScore + homeRem) {
        this.finishMatch();
        return;
      }
    }

    // Sudden death check after 5 rounds each
    if (homeTaken >= this.penalty.maxRounds && awayTaken >= this.penalty.maxRounds && homeTaken === awayTaken) {
      if (this.homeScore !== this.awayScore) {
        this.finishMatch();
        return;
      }
      // Continue sudden death!
      this.penalty.homeResults.push('pending');
      this.penalty.awayResults.push('pending');
      this.penalty.maxRounds++;
    }

    if (this.penalty.turn === 'home') {
      this.penalty.turn = 'away';
    } else {
      this.penalty.turn = 'home';
      this.penalty.round++;
    }
    this.setupPenaltyTurn();
  }

  // --- Match Positioning & Flow ---
  private resetPositionsForKickoff(kickoffTeam: TeamSide): void {
    this.ball.reset(0, PITCH.BALL_RADIUS, 0);
    this.ballOwner = null;
    this.shotCharge = 0;
    this.shootHeld = false;

    for (const p of this.players) {
      p.pos.copy(p.homePos);
      // Put kickoff striker right near center spot
      if (!p.isKeeper && p.id.endsWith('_st')) {
        p.pos.set(p.team === kickoffTeam ? (p.team === 'home' ? -1.4 : 1.4) : p.team === 'home' ? -5.2 : 5.2, 0, 0);
      }
      p.vel.set(0, 0, 0);
      p.facing = p.team === 'home' ? Math.PI / 2 : -Math.PI / 2;
      p.kickTimer = 0;
      p.tackleTimer = 0;
      p.celebrateTimer = 0;
      p.diveDir = 0;
      p.diveTimer = 0;
      p.pickupCooldown = 0;
      p.stamina = Math.max(p.stamina, 0.75);
    }

    const striker = this.players.find((p) => p.team === 'home' && !p.isKeeper) || null;
    this.setControlledPlayer(striker);
    this.syncPlayerMeshes();
  }

  private showBanner(title: string, subtitle: string, tone: BannerEvent['tone'], durationSec: number): void {
    this.banner = { title, subtitle, tone, id: ++this.bannerSeq };
    this.bannerTimer = durationSec;
    this.emitHud();
  }

  private handleGoalScored(scoringTeam: TeamSide, goalSide: 'left' | 'right'): void {
    if (this.phase !== 'playing') return;
    this.phase = 'goal_celebration';
    this.phaseTimer = 1.65;
    this.ballOwner = null;
    this.shootHeld = false;
    this.shotCharge = 0;
    this.replayScoringSide = goalSide;
    this.camShake = 0.55;

    if (scoringTeam === 'home') {
      this.homeScore++;
      this.stats.homeGoals++;
      this.stadium.triggerCelebration(0xef4444);
      this.showBanner('VÀO!!!', `ĐỘI ĐỎ GHI BÀN • ${this.homeScore} - ${this.awayScore}`, 'goal-home', 2.0);
    } else {
      this.awayScore++;
      this.stats.awayGoals++;
      this.stadium.triggerCelebration(0x2563eb);
      this.showBanner('THỦNG LƯỚI!', `ĐỘI XANH GHI BÀN • ${this.homeScore} - ${this.awayScore}`, 'goal-away', 2.0);
    }

    this.stadium.triggerGoalRipple(goalSide, this.ball.position);
    this.audio.playNetSwish();
    this.audio.playCrowd('goal');

    for (const p of this.players) {
      if (p.team === scoringTeam) p.celebrateTimer = 2.0;
    }
    this.emitHud();
  }

  private finishReplayToKickoff(): void {
    const concedingTeam: TeamSide = this.replayScoringSide === 'right' ? 'away' : 'home';
    this.resetPositionsForKickoff(concedingTeam);
    this.replayBuffer = [];
    this.phase = 'kickoff';
    this.phaseTimer = 1.05;
    this.showBanner('TIẾP TỤC TRẬN ĐẤU', `${this.homeScore} - ${this.awayScore}`, 'info', 1.0);
    this.audio.playWhistle('short');
    this.emitHud();
  }

  private finishMatch(): void {
    this.phase = 'fulltime';
    this.reticleGroup.visible = false;
    this.audio.playWhistle('long');
    if (this.homeScore > this.awayScore) {
      this.stadium.triggerCelebration(0xfacc15);
      this.audio.playCrowd('goal');
      this.showBanner('CHIẾN THẮNG!', `CHUNG CUỘC ${this.homeScore} - ${this.awayScore}`, 'victory', 2.5);
    } else if (this.homeScore === this.awayScore) {
      this.audio.playCrowd('cheer');
      this.showBanner('HÒA NHAU!', `CHUNG CUỘC ${this.homeScore} - ${this.awayScore}`, 'info', 2.5);
    } else {
      this.showBanner('HẾT GIỜ', `CHUNG CUỘC ${this.homeScore} - ${this.awayScore}`, 'warning', 2.5);
    }
    this.emitHud();
  }

  // --- Player Actions ---
  private getInputDirection(out: THREE.Vector3): THREE.Vector3 {
    let x = this.touchMove.x;
    let z = this.touchMove.z;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) z += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) z -= 1;
    out.set(x, 0, z);
    if (out.lengthSq() > 1) out.normalize();
    return out;
  }

  private releaseShot(): void {
    this.shootHeld = false;
    const p = this.controlledPlayer;
    if (!p || this.ballOwner !== p) {
      this.shotCharge = 0;
      return;
    }

    const charge = THREE.MathUtils.clamp(this.shotCharge, 0.12, 1.0);
    this.shotCharge = 0;
    p.avatar.setPowerCharge(0);

    // Compute aimed shot toward Right Goal (+X) influenced by input direction
    const input = this.getInputDirection(_v1);
    const goalTargetZ = THREE.MathUtils.clamp(
      (input.z !== 0 ? input.z * (PITCH.GOAL_HALF_WIDTH - 0.55) : -p.pos.z * 0.22),
      -PITCH.GOAL_HALF_WIDTH + 0.45,
      PITCH.GOAL_HALF_WIDTH - 0.45,
    );

    const aimX = PITCH.HALF_LENGTH - p.pos.x;
    const aimZ = goalTargetZ - p.pos.z;
    const dirLen = Math.max(0.001, Math.hypot(aimX, aimZ));

    // If player explicitly aims backward strongly, respect their manual kick direction
    let dirX = aimX / dirLen;
    let dirZ = aimZ / dirLen;
    if (input.x < -0.5) {
      dirX = input.x;
      dirZ = input.z;
      const il = Math.max(0.001, Math.hypot(dirX, dirZ));
      dirX /= il;
      dirZ /= il;
    }

    const shoN = statNorm(p.card.shooting);
    const driN = statNorm(p.card.dribbling);
    const isPowerShot = charge >= 0.62 - shoN * 0.08;
    const speed = (16.5 + charge * 15.5) * (1 + shoN * 0.15);
    const loft = 2.6 + charge * 5.6;
    const curveSpin = input.z * (isPowerShot ? 5.2 : 2.2) * (1 + driN * 0.28);

    this.ballOwner = null;
    p.pickupCooldown = 0.34;
    p.kickTimer = 0.26;
    p.facing = Math.atan2(dirX, dirZ);

    this.ball.kick(new THREE.Vector3(dirX * speed, loft, dirZ * speed), curveSpin, isPowerShot);
    this.lastTouchTeam = 'home';

    const kmh = Math.round(speed * 3.7);
    this.lastShotKmh = kmh;
    if (kmh > this.stats.topShotKmh) this.stats.topShotKmh = kmh;
    if (dirX > 0.35) {
      this.stats.homeShots++;
      if (Math.abs(goalTargetZ) <= PITCH.GOAL_HALF_WIDTH) this.stats.homeOnTarget++;
    }

    if (isPowerShot) {
      this.camShake = 0.26;
      this.showBanner('SÚT XOÁY CỰC CĂNG!', `${kmh} KM/H`, 'info', 0.85);
    }
    this.audio.playKick(charge, isPowerShot);
    this.emitHud();
  }

  private performPass(): void {
    const p = this.controlledPlayer;
    if (!p || this.ballOwner !== p) return;

    const teammates = this.players.filter((t) => t.team === 'home' && t !== p && !t.isKeeper);
    const input = this.getInputDirection(_v1);

    let target: Footballer | null = null;
    let bestScore = -Infinity;
    for (const tm of teammates) {
      const dx = tm.pos.x - p.pos.x;
      const dz = tm.pos.z - p.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1) continue;
      let score = -dist * 0.08 + dx * 0.2;
      if (input.lengthSq() > 0.05) {
        const dot = (dx / dist) * input.x + (dz / dist) * input.z;
        score += dot * 8;
      }
      if (score > bestScore) {
        bestScore = score;
        target = tm;
      }
    }

    const pasN = statNorm(p.card.passing);
    let dirX = Math.sin(p.facing);
    let dirZ = Math.cos(p.facing);
    let passSpeed = 16.5 * (1 + pasN * 0.14);

    if (target) {
      // Lead the pass slightly ahead of running teammate scaled by PAS stat
      const leadFactor = 0.32 + pasN * 0.08;
      const leadX = target.pos.x + target.vel.x * leadFactor - p.pos.x;
      const leadZ = target.pos.z + target.vel.z * leadFactor - p.pos.z;
      const dist = Math.max(0.01, Math.hypot(leadX, leadZ));
      dirX = leadX / dist;
      dirZ = leadZ / dist;
      passSpeed = THREE.MathUtils.clamp(dist * 1.45, 13, 22) * (1 + pasN * 0.14);
    } else if (input.lengthSq() > 0.05) {
      dirX = input.x;
      dirZ = input.z;
    }

    this.ballOwner = null;
    p.pickupCooldown = 0.32;
    p.kickTimer = 0.22;
    p.facing = Math.atan2(dirX, dirZ);

    this.ball.kick(new THREE.Vector3(dirX * passSpeed, 1.15, dirZ * passSpeed), 0, false);
    this.lastTouchTeam = 'home';
    this.audio.playKick(0.48, false);

    if (target) {
      this.setControlledPlayer(target);
    }
    this.emitHud();
  }

  private performTackle(): void {
    const p = this.controlledPlayer;
    if (!p || p.tackleCooldown > 0) return;

    const defN = statNorm(p.card.defending);
    const input = this.getInputDirection(_v1);
    let dx = input.lengthSq() > 0.04 ? input.x : this.ball.position.x - p.pos.x;
    let dz = input.lengthSq() > 0.04 ? input.z : this.ball.position.z - p.pos.z;
    const len = Math.max(0.01, Math.hypot(dx, dz));
    dx /= len;
    dz /= len;

    const lungeSpeed = 15.5 * (1 + defN * 0.12);
    p.facing = Math.atan2(dx, dz);
    p.vel.set(dx * lungeSpeed, 0, dz * lungeSpeed);
    p.tackleTimer = 0.28;
    p.tackleCooldown = Math.max(0.46, 0.72 - defN * 0.16);
    this.audio.playKick(0.32, false);

    // Check immediate steal if close to ball or opponent ball carrier
    const stealReach = 2.2 + defN * 0.42;
    const distBall = Math.hypot(this.ball.position.x - p.pos.x, this.ball.position.z - p.pos.z);
    if (distBall < stealReach) {
      if (this.ballOwner && this.ballOwner.team !== p.team) {
        const victimPhyN = statNorm(this.ballOwner.card.physical);
        this.ballOwner.pickupCooldown = 0.75 * (1 - victimPhyN * 0.22);
        this.ballOwner = p;
        this.lastTouchTeam = p.team;
        this.ball.triggerImpactBurst(this.ball.position, 0x38bdf8);
      } else if (!this.ballOwner) {
        this.ballOwner = p;
        this.lastTouchTeam = p.team;
      }
    }
  }

  private switchToNearestHomePlayer(): void {
    const candidates = this.players.filter((p) => p.team === 'home' && !p.isKeeper);
    if (candidates.length <= 1) return;
    let best: Footballer | null = null;
    let bestDist = Infinity;
    for (const c of candidates) {
      if (c === this.controlledPlayer) continue;
      const d = Math.hypot(c.pos.x - this.ball.position.x, c.pos.z - this.ball.position.z);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    if (best) {
      this.setControlledPlayer(best);
      this.audio.playUiClick();
      this.emitHud();
    }
  }

  // --- Remote Guest (Away Team) Controls when mpRole === 'host' ---
  private releaseAwayShot(): void {
    const p = this.awayControlledPlayer;
    if (!p || this.ballOwner !== p) {
      this.awayShootHeld = false;
      this.awayShotCharge = 0;
      return;
    }
    const charge = Math.max(0.2, this.awayShotCharge);
    this.awayShootHeld = false;
    this.awayShotCharge = 0;
    p.avatar.setPowerCharge(0);

    const inputX = this.remoteInput.moveX;
    const inputZ = this.remoteInput.moveZ;
    const goalTargetZ = THREE.MathUtils.clamp(
      inputZ !== 0 ? inputZ * (PITCH.GOAL_HALF_WIDTH - 0.55) : -p.pos.z * 0.22,
      -PITCH.GOAL_HALF_WIDTH + 0.45,
      PITCH.GOAL_HALF_WIDTH - 0.45,
    );

    // Away attacks Left Goal (-X)
    const aimX = -PITCH.HALF_LENGTH - p.pos.x;
    const aimZ = goalTargetZ - p.pos.z;
    const dirLen = Math.max(0.001, Math.hypot(aimX, aimZ));

    let dirX = aimX / dirLen;
    let dirZ = aimZ / dirLen;
    if (inputX > 0.5) {
      const il = Math.max(0.001, Math.hypot(inputX, inputZ));
      dirX = inputX / il;
      dirZ = inputZ / il;
    }

    const shoN = statNorm(p.card.shooting);
    const driN = statNorm(p.card.dribbling);
    const isPowerShot = charge >= 0.62 - shoN * 0.08;
    const speed = (16.5 + charge * 15.5) * (1 + shoN * 0.15);
    const loft = 2.6 + charge * 5.6;
    const curveSpin = inputZ * (isPowerShot ? 5.2 : 2.2) * (1 + driN * 0.28);

    this.ballOwner = null;
    p.pickupCooldown = 0.34;
    p.kickTimer = 0.26;
    p.facing = Math.atan2(dirX, dirZ);

    this.ball.kick(new THREE.Vector3(dirX * speed, loft, dirZ * speed), curveSpin, isPowerShot);
    this.lastTouchTeam = 'away';

    const kmh = Math.round(speed * 3.7);
    this.lastShotKmh = kmh;
    if (kmh > this.stats.topShotKmh) this.stats.topShotKmh = kmh;
    if (dirX < -0.35) {
      this.stats.awayShots++;
      if (Math.abs(goalTargetZ) <= PITCH.GOAL_HALF_WIDTH) this.stats.awayOnTarget++;
    }
    if (isPowerShot) {
      this.camShake = 0.26;
      this.showBanner('SÚT XOÁY CỰC CĂNG!', `${kmh} KM/H`, 'info', 0.85);
    }
    this.audio.playKick(charge, isPowerShot);
    this.emitHud();
  }

  private performAwayPass(): void {
    const p = this.awayControlledPlayer;
    if (!p || this.ballOwner !== p) return;

    const teammates = this.players.filter((t) => t.team === 'away' && t !== p && !t.isKeeper);
    const inputX = this.remoteInput.moveX;
    const inputZ = this.remoteInput.moveZ;
    const inputLenSq = inputX * inputX + inputZ * inputZ;

    let target: Footballer | null = null;
    let bestScore = -Infinity;
    for (const tm of teammates) {
      const dx = tm.pos.x - p.pos.x;
      const dz = tm.pos.z - p.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1) continue;
      let score = -dist * 0.08 - dx * 0.2;
      if (inputLenSq > 0.05) {
        const dot = (dx / dist) * inputX + (dz / dist) * inputZ;
        score += dot * 8;
      }
      if (score > bestScore) {
        bestScore = score;
        target = tm;
      }
    }

    const pasN = statNorm(p.card.passing);
    let dirX = Math.sin(p.facing);
    let dirZ = Math.cos(p.facing);
    let passSpeed = 16.5 * (1 + pasN * 0.14);
    if (target) {
      const leadFactor = 0.32 + pasN * 0.08;
      const leadX = target.pos.x + target.vel.x * leadFactor - p.pos.x;
      const leadZ = target.pos.z + target.vel.z * leadFactor - p.pos.z;
      const dist = Math.max(0.01, Math.hypot(leadX, leadZ));
      dirX = leadX / dist;
      dirZ = leadZ / dist;
      passSpeed = THREE.MathUtils.clamp(dist * 1.45, 13, 22) * (1 + pasN * 0.14);
    } else if (inputLenSq > 0.05) {
      const il = Math.sqrt(inputLenSq);
      dirX = inputX / il;
      dirZ = inputZ / il;
    }

    this.ballOwner = null;
    p.pickupCooldown = 0.32;
    p.kickTimer = 0.22;
    p.facing = Math.atan2(dirX, dirZ);

    this.ball.kick(new THREE.Vector3(dirX * passSpeed, 1.15, dirZ * passSpeed), 0, false);
    this.lastTouchTeam = 'away';
    this.audio.playKick(0.48, false);
    if (target) {
      this.setAwayControlledPlayer(target);
    }
    this.emitHud();
  }

  private performAwayTackle(): void {
    const p = this.awayControlledPlayer;
    if (!p || p.tackleCooldown > 0) return;

    const defN = statNorm(p.card.defending);
    const ix = this.remoteInput.moveX;
    const iz = this.remoteInput.moveZ;
    let dx = ix * ix + iz * iz > 0.04 ? ix : this.ball.position.x - p.pos.x;
    let dz = ix * ix + iz * iz > 0.04 ? iz : this.ball.position.z - p.pos.z;
    const len = Math.max(0.01, Math.hypot(dx, dz));
    dx /= len;
    dz /= len;

    const lungeSpeed = 15.5 * (1 + defN * 0.12);
    p.facing = Math.atan2(dx, dz);
    p.vel.set(dx * lungeSpeed, 0, dz * lungeSpeed);
    p.tackleTimer = 0.28;
    p.tackleCooldown = Math.max(0.46, 0.72 - defN * 0.16);
    this.audio.playKick(0.32, false);

    const stealReach = 2.2 + defN * 0.42;
    const distBall = Math.hypot(this.ball.position.x - p.pos.x, this.ball.position.z - p.pos.z);
    if (distBall < stealReach) {
      if (this.ballOwner && this.ballOwner.team !== p.team) {
        const victimPhyN = statNorm(this.ballOwner.card.physical);
        this.ballOwner.pickupCooldown = 0.75 * (1 - victimPhyN * 0.22);
        this.ballOwner = p;
        this.lastTouchTeam = p.team;
        this.ball.triggerImpactBurst(this.ball.position, 0x38bdf8);
      } else if (!this.ballOwner) {
        this.ballOwner = p;
        this.lastTouchTeam = p.team;
      }
    }
  }

  private switchToNearestAwayPlayer(): void {
    const candidates = this.players.filter((p) => p.team === 'away' && !p.isKeeper);
    if (candidates.length <= 1) return;
    let best: Footballer | null = null;
    let bestDist = Infinity;
    for (const c of candidates) {
      if (c === this.awayControlledPlayer) continue;
      const d = Math.hypot(c.pos.x - this.ball.position.x, c.pos.z - this.ball.position.z);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    if (best) {
      this.setAwayControlledPlayer(best);
      this.emitHud();
    }
  }

  private updateRemoteAwayPlayer(dt: number): void {
    const p = this.awayControlledPlayer;
    if (!p || p.isKeeper) return;

    p.kickTimer = Math.max(0, p.kickTimer - dt);
    p.tackleCooldown = Math.max(0, p.tackleCooldown - dt);
    p.pickupCooldown = Math.max(0, p.pickupCooldown - dt);

    if (p.tackleTimer > 0) {
      p.tackleTimer = Math.max(0, p.tackleTimer - dt);
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.pow(0.12, dt));
      this.clampToPitch(p.pos);
      return;
    }

    const pacN = statNorm(p.card.pace);
    const driN = statNorm(p.card.dribbling);
    const phyN = statNorm(p.card.physical);
    const ix = this.remoteInput.moveX;
    const iz = this.remoteInput.moveZ;
    const lenSq = ix * ix + iz * iz;
    const sprinting = this.remoteInput.sprint && lenSq > 0.04 && p.stamina > 0.08;
    if (sprinting) {
      p.stamina = Math.max(0, p.stamina - dt * 0.34 * (1 - phyN * 0.25));
    } else {
      p.stamina = Math.min(1, p.stamina + dt * 0.24 * (1 + phyN * 0.25));
    }

    const offBallSpeed = 10.3 * (1 + pacN * 0.16);
    const baseSpeed = this.ballOwner === p ? offBallSpeed * (0.9 + driN * 0.06) : offBallSpeed;
    const sprintMult = 1.32 + pacN * 0.08;
    const maxSpeed = sprinting ? baseSpeed * sprintMult : baseSpeed;
    const turnDamp = 11 + driN * 3.5;
    p.vel.x = THREE.MathUtils.damp(p.vel.x, ix * maxSpeed, turnDamp, dt);
    p.vel.z = THREE.MathUtils.damp(p.vel.z, iz * maxSpeed, turnDamp, dt);
    p.pos.x += p.vel.x * dt;
    p.pos.z += p.vel.z * dt;
    this.clampToPitch(p.pos);

    if (p.vel.lengthSq() > 0.25) {
      const targetAngle = Math.atan2(p.vel.x, p.vel.z);
      p.facing = this.dampAngle(p.facing, targetAngle, 14 + driN * 3, dt);
    }

    this.tryBallPickup(p);
  }

  private buildNetSnapshot(): NetMatchSnapshot {
    this.netSnapshotSeq += 1;
    const ballOwnerIndex = this.ballOwner ? this.players.indexOf(this.ballOwner) : -1;
    const homeControlledIndex = this.controlledPlayer ? this.players.indexOf(this.controlledPlayer) : -1;
    const awayControlledIndex = this.awayControlledPlayer
      ? this.players.indexOf(this.awayControlledPlayer)
      : -1;
    return {
      seq: this.netSnapshotSeq,
      phase: this.phase,
      mode: this.config.mode,
      difficulty: this.config.difficulty,
      homeScore: this.homeScore,
      awayScore: this.awayScore,
      timeRemaining: this.timeRemaining,
      half: this.half,
      ballPos: [this.ball.position.x, this.ball.position.y, this.ball.position.z],
      ballVel: [this.ball.velocity.x, this.ball.velocity.y, this.ball.velocity.z],
      ballOwnerIndex,
      homeControlledIndex,
      awayControlledIndex,
      awayShotCharge: this.penalty?.charging && this.penalty.turn === 'away'
        ? this.penalty.power
        : this.awayShotCharge,
      awayStamina: this.awayControlledPlayer ? this.awayControlledPlayer.stamina : 1,
      lastShotKmh: this.lastShotKmh,
      isReplay: this.phase === 'replay',
      banner: this.banner ? { ...this.banner } : null,
      stats: { ...this.stats },
      penalty: this.penalty
        ? {
            ...this.penalty,
            homeResults: [...this.penalty.homeResults],
            awayResults: [...this.penalty.awayResults],
          }
        : null,
      players: this.players.map((p) => ({
        x: p.pos.x,
        z: p.pos.z,
        vx: p.vel.x,
        vz: p.vel.z,
        facing: p.facing,
        kickTimer: p.kickTimer,
        tackleTimer: p.tackleTimer,
        celebrateTimer: p.celebrateTimer,
        diveDir: p.diveDir,
        diveTimer: p.diveTimer,
        stamina: p.stamina,
      })),
    };
  }

  private stepGuestInterpolation(dt: number): void {
    this.stadium.update(dt, this.elapsed);

    // Smoothly interpolate ball & players toward latest host snapshot
    this.ball.position.x = THREE.MathUtils.damp(this.ball.position.x, this.guestTargetBallPos.x, 18, dt);
    this.ball.position.y = THREE.MathUtils.damp(this.ball.position.y, this.guestTargetBallPos.y, 18, dt);
    this.ball.position.z = THREE.MathUtils.damp(this.ball.position.z, this.guestTargetBallPos.z, 18, dt);
    this.ball.updateVisuals(dt);

    for (let i = 0; i < this.players.length && i < this.guestTargetPlayers.length; i++) {
      const p = this.players[i];
      const t = this.guestTargetPlayers[i];
      p.pos.x = THREE.MathUtils.damp(p.pos.x, t.x, 16, dt);
      p.pos.z = THREE.MathUtils.damp(p.pos.z, t.z, 16, dt);
      p.vel.set(t.vx, 0, t.vz);
      p.facing = this.dampAngle(p.facing, t.facing, 16, dt);
      p.stamina = t.stamina;
      p.avatar.root.position.copy(p.pos);
      p.avatar.root.rotation.y = p.facing;
      p.avatar.setPowerCharge(p === this.awayControlledPlayer ? this.awayShotCharge : 0);
      p.avatar.animate({
        dt,
        speed: p.vel.length(),
        kickTimer: t.kickTimer,
        tackleTimer: t.tackleTimer,
        celebrateTimer: t.celebrateTimer,
        diveDir: t.diveDir,
        diveTimer: t.diveTimer,
        elapsed: this.elapsed,
      });
    }

    // Update guest's local directional input & penalty aim
    const input = this.getInputDirection(_v1);
    this.guestLocalInput.moveX = input.x;
    this.guestLocalInput.moveZ = input.z;
    this.guestLocalInput.sprint = Boolean(
      this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint,
    );

    if (this.phase === 'penalty_aim' && this.penalty) {
      if (this.penalty.turn === 'away') {
        this.guestLocalInput.penaltyAimX = THREE.MathUtils.clamp(
          this.guestLocalInput.penaltyAimX + input.x * dt * 1.65,
          -0.95,
          0.95,
        );
        this.guestLocalInput.penaltyAimY = THREE.MathUtils.clamp(
          this.guestLocalInput.penaltyAimY - input.z * dt * 1.35,
          0.08,
          0.95,
        );
        this.reticleGroup.visible = true;
        this.reticleGroup.position.set(
          PITCH.HALF_LENGTH - 0.15,
          0.42 + this.guestLocalInput.penaltyAimY * (PITCH.GOAL_HEIGHT - 0.72),
          this.guestLocalInput.penaltyAimX * (PITCH.GOAL_HALF_WIDTH - 0.35),
        );
        this.reticleGroup.scale.setScalar(1 + Math.sin(this.elapsed * 8) * 0.08);
      } else {
        this.reticleGroup.visible = false;
        if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) this.choosePenaltyKeeperDir(-1);
        else if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) this.choosePenaltyKeeperDir(1);
        else if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) this.choosePenaltyKeeperDir(0);
      }
    } else {
      this.reticleGroup.visible = false;
    }

    // Stream guest inputs at ~30Hz
    this.netSendAccum += dt;
    if (this.netSendAccum >= 0.033) {
      this.netSendAccum = 0;
      this.onGuestInput?.({ ...this.guestLocalInput });
    }

    this.updateCamera(dt);
  }

  // --- Simulation Step ---
  private stepSimulation(dt: number): void {
    if (this.mpRole === 'guest') {
      this.stepGuestInterpolation(dt);
      return;
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer = Math.max(0, this.bannerTimer - dt);
      if (this.bannerTimer === 0) {
        this.banner = null;
      }
    }

    if (this.camShake > 0) {
      this.camShake = Math.max(0, this.camShake - dt * 1.8);
    }

    this.stadium.update(dt, this.elapsed);

    if (this.phase === 'menu' || this.phase === 'paused' || this.phase === 'fulltime') {
      // Gentle idle animation on pitch
      for (const p of this.players) {
        p.avatar.animate({
          dt,
          speed: 0,
          kickTimer: 0,
          tackleTimer: 0,
          celebrateTimer: this.phase === 'fulltime' && p.team === 'home' && this.homeScore > this.awayScore ? 1 : 0,
          diveDir: 0,
          diveTimer: 0,
          elapsed: this.elapsed,
        });
      }
      this.updateCamera(dt);
      return;
    }

    if (this.phase === 'kickoff') {
      this.phaseTimer -= dt;
      this.syncPlayerMeshes();
      for (const p of this.players) {
        p.avatar.animate({ dt, speed: 0, kickTimer: 0, tackleTimer: 0, celebrateTimer: 0, diveDir: 0, diveTimer: 0, elapsed: this.elapsed });
      }
      if (this.phaseTimer <= 0) {
        this.phase = 'playing';
        this.emitHud();
      }
      this.updateCamera(dt);
      return;
    }

    if (this.phase === 'goal_celebration') {
      this.phaseTimer -= dt;
      this.stepBallPhysics(dt, true);
      for (const p of this.players) {
        p.celebrateTimer = Math.max(0, p.celebrateTimer - dt);
        p.avatar.animate({
          dt,
          speed: 0,
          kickTimer: 0,
          tackleTimer: 0,
          celebrateTimer: p.celebrateTimer,
          diveDir: p.diveDir,
          diveTimer: Math.max(0, p.diveTimer - dt),
          elapsed: this.elapsed,
        });
      }
      if (this.phaseTimer <= 0) {
        if (this.replayBuffer.length > 25) {
          this.phase = 'replay';
          this.replayIndex = 0;
          this.emitHud();
        } else {
          this.finishReplayToKickoff();
        }
      }
      this.updateCamera(dt);
      return;
    }

    if (this.phase === 'replay') {
      this.replayIndex += dt * 28; // ~0.46x slow-motion replay
      const idx = Math.floor(this.replayIndex);
      if (idx >= this.replayBuffer.length) {
        this.finishReplayToKickoff();
        return;
      }
      const frame = this.replayBuffer[idx];
      this.ball.position.set(frame.ballPos[0], frame.ballPos[1], frame.ballPos[2]);
      this.ball.updateVisuals(dt * 0.45);
      for (let i = 0; i < this.players.length && i < frame.players.length; i++) {
        const fp = frame.players[i];
        const p = this.players[i];
        p.pos.set(fp.x, 0, fp.z);
        p.facing = fp.facing;
        p.avatar.root.position.copy(p.pos);
        p.avatar.root.rotation.y = p.facing;
        p.avatar.animate({
          dt: dt * 0.45,
          speed: 6,
          kickTimer: 0,
          tackleTimer: 0,
          celebrateTimer: 0,
          diveDir: fp.diveDir,
          diveTimer: fp.diveTimer,
          elapsed: this.elapsed,
        });
      }
      this.updateCamera(dt);
      return;
    }

    // --- Penalty Shootout Phases ---
    if (this.phase === 'penalty_aim' || this.phase === 'penalty_flight' || this.phase === 'penalty_result') {
      this.stepPenaltySimulation(dt);
      this.updateCamera(dt);
      return;
    }

    // --- Active Match ('playing') ---
    this.timeRemaining = Math.max(0, this.timeRemaining - dt);
    if (!this.halftimeDone && this.timeRemaining <= this.config.durationSec * 0.5) {
      this.halftimeDone = true;
      this.half = 2;
      this.audio.playWhistle('double');
      this.showBanner('HIỆP 2!', 'TĂNG TỐC GHI BÀN', 'info', 1.4);
    }
    if (this.timeRemaining <= 0) {
      this.finishMatch();
      return;
    }

    // Track possession stats
    if (this.ballOwner) {
      if (this.ballOwner.team === 'home') this.stats.homePossessionTime += dt;
      else this.stats.awayPossessionTime += dt;
    }

    // Charge shot if holding shoot button
    if (this.shootHeld && this.controlledPlayer && this.ballOwner === this.controlledPlayer) {
      this.shotCharge = Math.min(1, this.shotCharge + dt * 1.55);
      this.controlledPlayer.avatar.setPowerCharge(this.shotCharge);
    } else if (this.shootHeld) {
      this.shootHeld = false;
      this.shotCharge = 0;
    }

    // Charge away guest shot in 2P host mode
    if (this.mpRole === 'host') {
      if (this.awayShootHeld && this.awayControlledPlayer && this.ballOwner === this.awayControlledPlayer) {
        this.awayShotCharge = Math.min(1, this.awayShotCharge + dt * 1.55);
        this.awayControlledPlayer.avatar.setPowerCharge(this.awayShotCharge);
      } else if (this.awayShootHeld) {
        this.awayShootHeld = false;
        this.awayShotCharge = 0;
      }
    }

    // Update players
    this.updateControlledPlayer(dt);
    if (this.mpRole === 'host') {
      this.updateRemoteAwayPlayer(dt);
    }
    this.updateAiPlayers(dt);
    this.resolvePlayerCollisions();
    this.stepBallPhysics(dt, false);
    this.autoSwitchOnLooseBall();
    this.syncPlayerMeshes();

    // Record lightweight replay ring buffer at ~60Hz
    this.replaySampleTimer += dt;
    if (this.replaySampleTimer >= 0.016) {
      this.replaySampleTimer = 0;
      this.replayBuffer.push({
        ballPos: [this.ball.position.x, this.ball.position.y, this.ball.position.z],
        players: this.players.map((p) => ({
          x: p.pos.x,
          z: p.pos.z,
          facing: p.facing,
          diveDir: p.diveDir,
          diveTimer: p.diveTimer,
        })),
      });
      if (this.replayBuffer.length > 135) {
        this.replayBuffer.shift();
      }
    }

    this.updateCamera(dt);
  }

  private stepPenaltySimulation(dt: number): void {
    if (!this.penalty) return;

    if (this.phase === 'penalty_aim') {
      if (this.penalty.turn === 'home') {
        const input = this.getInputDirection(_v1);
        // Right/Left keys aim across goal (Z axis when facing +X: left of goal is -Z, right is +Z)
        // Up/Down keys adjust elevation
        this.penalty.aimX = THREE.MathUtils.clamp(this.penalty.aimX + input.x * dt * 1.65, -0.95, 0.95);
        this.penalty.aimY = THREE.MathUtils.clamp(this.penalty.aimY - input.z * dt * 1.35, 0.08, 0.95);

        if (this.penalty.charging) {
          this.penalty.power = Math.min(1, this.penalty.power + dt * 1.25);
          if (this.penalty.power >= 1) {
            this.executePlayerPenaltyKick();
          }
        }

        // Update 3D reticle on goalmouth plane
        this.reticleGroup.position.set(
          PITCH.HALF_LENGTH - 0.15,
          0.42 + this.penalty.aimY * (PITCH.GOAL_HEIGHT - 0.72),
          this.penalty.aimX * (PITCH.GOAL_HALF_WIDTH - 0.35),
        );
        const pulse = 1 + Math.sin(this.elapsed * 8) * 0.08;
        this.reticleGroup.scale.setScalar(pulse);
      } else {
        // Away turn to shoot; Host selects keeper dive direction
        if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) this.choosePenaltyKeeperDir(-1);
        else if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) this.choosePenaltyKeeperDir(1);
        else if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) this.choosePenaltyKeeperDir(0);

        if (this.mpRole === 'host') {
          if (this.penalty.charging) {
            this.penalty.power = Math.min(1, this.penalty.power + dt * 1.25);
            if (this.penalty.power >= 1) {
              this.executeAwayHumanPenaltyKick();
            }
          }
          // Safety timeout (12s) if guest doesn't kick
          this.penaltyAiTimer -= dt;
          if (this.penaltyAiTimer <= -10) {
            this.executeAiPenaltyKick();
          }
        } else {
          this.penaltyAiTimer -= dt;
          if (this.penaltyAiTimer <= 0) {
            this.executeAiPenaltyKick();
          }
        }
      }
    } else if (this.phase === 'penalty_flight') {
      this.phaseTimer -= dt;
      // Custom crisp penalty ball flight physics
      const gravity = -14.5;
      this.ball.velocity.y += gravity * dt;
      this.ball.velocity.z += this.ball.spin.y * dt * 1.6;
      this.ball.position.addScaledVector(this.ball.velocity, dt);

      if (this.ball.position.y < PITCH.BALL_RADIUS) {
        this.ball.position.y = PITCH.BALL_RADIUS;
        this.ball.velocity.y *= -0.45;
      }

      // Move active goalkeeper toward their dive direction
      const activeGk = this.players.find(
        (p) => p.isKeeper && p.team === (this.penalty!.turn === 'home' ? 'away' : 'home'),
      )!;
      const targetGkZ = this.penaltyKeeperPredictedDir * (PITCH.GOAL_HALF_WIDTH * 0.68);
      activeGk.pos.z = THREE.MathUtils.damp(activeGk.pos.z, targetGkZ, 7.5, dt);

      // Check keeper save near goal line
      if (!this.penaltyShotEvaluated && this.ball.position.x >= PITCH.HALF_LENGTH - 1.5 && this.ball.position.x <= PITCH.HALF_LENGTH + 0.2) {
        const dz = Math.abs(this.ball.position.z - activeGk.pos.z);
        const dy = this.ball.position.y;
        const reachZ = this.penaltyKeeperPredictedDir === 0 ? 1.25 : 1.75;
        if (dz < reachZ && dy < PITCH.GOAL_HEIGHT - 0.15) {
          // Saved!
          this.ball.velocity.x *= -0.42;
          this.ball.velocity.y = 4.5;
          this.ball.velocity.z += (Math.random() - 0.5) * 6;
          this.ball.triggerImpactBurst(this.ball.position, 0x38bdf8);
          this.audio.playKick(0.55, false);
          this.resolvePenaltyShot(false, 'THỦ MÔN CẢN PHÁ!');
        }
      }

      // Check goal line crossing
      if (!this.penaltyShotEvaluated && this.ball.position.x >= PITCH.HALF_LENGTH + PITCH.BALL_RADIUS * 0.4) {
        const insidePosts = Math.abs(this.ball.position.z) < PITCH.GOAL_HALF_WIDTH - 0.12;
        const underBar = this.ball.position.y < PITCH.GOAL_HEIGHT - 0.08;
        if (insidePosts && underBar) {
          this.stadium.triggerGoalRipple('right', this.ball.position);
          this.ball.velocity.multiplyScalar(0.22);
          this.resolvePenaltyShot(true, this.penalty.turn === 'home' ? 'CÚ SÚT HOÀN HẢO!' : 'AI SÚT THÀNH CÔNG');
        } else {
          if (Math.abs(this.ball.position.z) < PITCH.GOAL_HALF_WIDTH + 0.35 && this.ball.position.y < PITCH.GOAL_HEIGHT + 0.35) {
            this.audio.playPostClang();
            this.resolvePenaltyShot(false, 'TRÚNG XÀ NGANG / CỘT DỌC!');
          } else {
            this.resolvePenaltyShot(false, 'SÚT RA NGOÀI!');
          }
        }
      }

      if (this.phaseTimer <= 0 && !this.penaltyShotEvaluated) {
        this.resolvePenaltyShot(false, 'KHÔNG VÀO!');
      }
      this.ball.updateVisuals(dt);
    } else if (this.phase === 'penalty_result') {
      this.phaseTimer -= dt;
      this.ball.velocity.multiplyScalar(Math.pow(0.25, dt));
      this.ball.position.addScaledVector(this.ball.velocity, dt);
      if (this.ball.position.y < PITCH.BALL_RADIUS) this.ball.position.y = PITCH.BALL_RADIUS;
      this.ball.updateVisuals(dt);
      if (this.phaseTimer <= 0) {
        this.advancePenaltyRound();
      }
    }

    // Animate players in penalty
    for (const p of this.players) {
      p.kickTimer = Math.max(0, p.kickTimer - dt);
      p.diveTimer = Math.max(0, p.diveTimer - dt);
      p.avatar.root.position.copy(p.pos);
      p.avatar.root.rotation.y = p.facing;
      p.avatar.animate({
        dt,
        speed: p.vel.length(),
        kickTimer: p.kickTimer,
        tackleTimer: 0,
        celebrateTimer: 0,
        diveDir: p.diveDir,
        diveTimer: p.diveTimer,
        elapsed: this.elapsed,
      });
    }
  }

  private updateControlledPlayer(dt: number): void {
    const p = this.controlledPlayer;
    if (!p || p.isKeeper) return;

    p.kickTimer = Math.max(0, p.kickTimer - dt);
    p.tackleCooldown = Math.max(0, p.tackleCooldown - dt);
    p.pickupCooldown = Math.max(0, p.pickupCooldown - dt);

    if (p.tackleTimer > 0) {
      p.tackleTimer = Math.max(0, p.tackleTimer - dt);
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.pow(0.12, dt));
      this.clampToPitch(p.pos);
      return;
    }

    const pacN = statNorm(p.card.pace);
    const driN = statNorm(p.card.dribbling);
    const phyN = statNorm(p.card.physical);
    const input = this.getInputDirection(_v1);
    const sprinting =
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint) &&
      input.lengthSq() > 0.04 &&
      p.stamina > 0.08;
    if (sprinting) {
      p.stamina = Math.max(0, p.stamina - dt * 0.34 * (1 - phyN * 0.25));
    } else {
      p.stamina = Math.min(1, p.stamina + dt * 0.24 * (1 + phyN * 0.25));
    }

    const offBallSpeed = 10.3 * (1 + pacN * 0.16);
    const baseSpeed = this.ballOwner === p ? offBallSpeed * (0.9 + driN * 0.06) : offBallSpeed;
    const sprintMult = 1.32 + pacN * 0.08;
    const maxSpeed = sprinting ? baseSpeed * sprintMult : baseSpeed;
    const turnDamp = 11 + driN * 3.5;

    const targetVx = input.x * maxSpeed;
    const targetVz = input.z * maxSpeed;
    p.vel.x = THREE.MathUtils.damp(p.vel.x, targetVx, turnDamp, dt);
    p.vel.z = THREE.MathUtils.damp(p.vel.z, targetVz, turnDamp, dt);
    p.pos.x += p.vel.x * dt;
    p.pos.z += p.vel.z * dt;
    this.clampToPitch(p.pos);

    if (p.vel.lengthSq() > 0.25) {
      const targetAngle = Math.atan2(p.vel.x, p.vel.z);
      p.facing = this.dampAngle(p.facing, targetAngle, 14 + driN * 3, dt);
    }

    // Try picking up / dribbling loose ball
    this.tryBallPickup(p);
  }

  private updateAiPlayers(dt: number): void {
    const diff = DIFFICULTY_PARAMS[this.config.difficulty];
    const awayOutfield = this.players.filter((p) => p.team === 'away' && !p.isKeeper);
    const homeOutfield = this.players.filter((p) => p.team === 'home' && !p.isKeeper);

    // Find closest away chaser
    let closestAway: Footballer | null = null;
    let minAwayD = Infinity;
    for (const a of awayOutfield) {
      const d = Math.hypot(a.pos.x - this.ball.position.x, a.pos.z - this.ball.position.z);
      if (d < minAwayD) {
        minAwayD = d;
        closestAway = a;
      }
    }

    for (const p of this.players) {
      if (p === this.controlledPlayer) continue;
      if (this.mpRole === 'host' && p === this.awayControlledPlayer) continue;

      p.kickTimer = Math.max(0, p.kickTimer - dt);
      p.tackleTimer = Math.max(0, p.tackleTimer - dt);
      p.tackleCooldown = Math.max(0, p.tackleCooldown - dt);
      p.pickupCooldown = Math.max(0, p.pickupCooldown - dt);
      p.diveTimer = Math.max(0, p.diveTimer - dt);

      if (p.isKeeper) {
        this.updateGoalkeeperAI(p, dt, diff.keeperSpeed);
        continue;
      }

      if (p.team === 'home') {
        // Smart Home AI teammate (supports attack or marks defense)
        this.updateHomeTeammateAI(p, dt, homeOutfield);
      } else {
        // Smart Away AI opponent
        this.updateAwayOpponentAI(p, dt, p === closestAway, diff);
      }

      this.clampToPitch(p.pos);
      if (p.vel.lengthSq() > 0.2) {
        p.facing = this.dampAngle(p.facing, Math.atan2(p.vel.x, p.vel.z), 11, dt);
      }
      this.tryBallPickup(p);
    }
  }

  private updateGoalkeeperAI(gk: Footballer, dt: number, keeperSpeed: number): void {
    const isHome = gk.team === 'home';
    const goalX = isHome ? -PITCH.HALF_LENGTH + 1.35 : PITCH.HALF_LENGTH - 1.35;
    const attackDir = isHome ? 1 : -1;

    // If keeper caught/owns the ball, immediately punt/pass forward to teammate!
    if (this.ballOwner === gk) {
      const mates = this.players.filter((t) => t.team === gk.team && !t.isKeeper);
      const target = mates[0];
      const dx = target ? target.pos.x - gk.pos.x : attackDir * 14;
      const dz = target ? target.pos.z - gk.pos.z : (Math.random() - 0.5) * 8;
      const len = Math.max(0.01, Math.hypot(dx, dz));
      this.ballOwner = null;
      gk.pickupCooldown = 0.65;
      gk.kickTimer = 0.25;
      this.ball.kick(new THREE.Vector3((dx / len) * 19, 4.2, (dz / len) * 19), 0, false);
      this.audio.playKick(0.65, false);
      return;
    }

    // Track ball Z within goalmouth
    const ballMovingTowardGoal = isHome ? this.ball.velocity.x < -6 : this.ball.velocity.x > 6;
    const distToGoalX = Math.abs(this.ball.position.x - goalX);
    let desiredZ = THREE.MathUtils.clamp(this.ball.position.z * 0.72, -PITCH.GOAL_HALF_WIDTH + 0.65, PITCH.GOAL_HALF_WIDTH - 0.65);

    if (ballMovingTowardGoal && distToGoalX < 18) {
      const timeToReach = Math.max(0.05, distToGoalX / Math.max(6, Math.abs(this.ball.velocity.x)));
      const predictedZ = this.ball.position.z + this.ball.velocity.z * timeToReach;
      desiredZ = THREE.MathUtils.clamp(predictedZ, -PITCH.GOAL_HALF_WIDTH + 0.5, PITCH.GOAL_HALF_WIDTH - 0.5);

      // Dive dramatically if fast shot is close and off-center!
      if (distToGoalX < 5.5 && Math.abs(predictedZ - gk.pos.z) > 1.1 && gk.diveTimer <= 0) {
        gk.diveDir = predictedZ > gk.pos.z ? 1 : -1;
        gk.diveTimer = 0.55;
      }
    }

    const gkStatN = statNorm((gk.card.defending + gk.card.pace) * 0.5);
    const effKeeperSpeed = keeperSpeed * (1 + gkStatN * 0.15);
    const stepX = THREE.MathUtils.clamp(goalX - gk.pos.x, -1, 1) * effKeeperSpeed;
    const stepZ = THREE.MathUtils.clamp((desiredZ - gk.pos.z) * 3.8, -effKeeperSpeed, effKeeperSpeed);
    gk.vel.x = THREE.MathUtils.damp(gk.vel.x, stepX, 10, dt);
    gk.vel.z = THREE.MathUtils.damp(gk.vel.z, stepZ, 10, dt);
    gk.pos.x += gk.vel.x * dt;
    gk.pos.z += gk.vel.z * dt;
    gk.facing = isHome ? Math.PI / 2 : -Math.PI / 2;

    // Goalkeeper block / save sphere check scaled by GK DEF stat
    const distBall = Math.hypot(this.ball.position.x - gk.pos.x, this.ball.position.z - gk.pos.z);
    const saveReach = (gk.diveTimer > 0 ? 1.55 : 1.12) * (1 + statNorm(gk.card.defending) * 0.12);
    if (distBall < saveReach && this.ball.position.y < 2.55 && gk.pickupCooldown <= 0) {
      if (this.ball.velocity.length() > 15) {
        // Parried save!
        this.ballOwner = null;
        gk.pickupCooldown = 0.5;
        this.ball.velocity.x = attackDir * (8 + Math.random() * 5);
        this.ball.velocity.y = 3.6;
        this.ball.velocity.z = (gk.pos.z >= 0 ? 1 : -1) * (5 + Math.random() * 4);
        this.ball.triggerImpactBurst(this.ball.position, 0x38bdf8);
        this.audio.playKick(0.55, false);
        this.audio.playCrowd('save');
        this.showBanner('CẢN PHÁ XUẤT SẮC!', gk.name, 'info', 0.95);
      } else {
        this.ballOwner = gk;
        this.lastTouchTeam = gk.team;
      }
    }
  }

  private updateHomeTeammateAI(p: Footballer, dt: number, _mates: Footballer[]): void {
    const weHaveBall = this.ballOwner?.team === 'home';
    let targetX = p.homePos.x;
    let targetZ = p.homePos.z;

    if (weHaveBall) {
      // Make energetic overlapping run forward into open wing space!
      targetX = THREE.MathUtils.clamp(this.ball.position.x + 7.5, -6, PITCH.HALF_LENGTH - 5.5);
      targetZ = p.homePos.z < 0 ? -9.2 : p.homePos.z > 0 ? 9.2 : (this.ball.position.z > 0 ? -7.5 : 7.5);
    } else {
      // Drop into defensive cover between ball and home goal
      targetX = THREE.MathUtils.clamp(this.ball.position.x - 6.5, -PITCH.HALF_LENGTH + 7, 10);
      targetZ = THREE.MathUtils.clamp(p.homePos.z * 0.65 + this.ball.position.z * 0.35, -13, 13);
    }

    const dx = targetX - p.pos.x;
    const dz = targetZ - p.pos.z;
    const dist = Math.hypot(dx, dz);
    const matePacN = statNorm(p.card.pace);
    const speed = dist > 1.2 ? 8.8 * (1 + matePacN * 0.14) : 0;
    const vx = dist > 0.2 ? (dx / dist) * speed : 0;
    const vz = dist > 0.2 ? (dz / dist) * speed : 0;
    p.vel.x = THREE.MathUtils.damp(p.vel.x, vx, 8, dt);
    p.vel.z = THREE.MathUtils.damp(p.vel.z, vz, 8, dt);
    p.pos.x += p.vel.x * dt;
    p.pos.z += p.vel.z * dt;
  }

  private updateAwayOpponentAI(
    p: Footballer,
    dt: number,
    isClosestChaser: boolean,
    diff: (typeof DIFFICULTY_PARAMS)[Difficulty],
  ): void {
    const pacN = statNorm(p.card.pace);
    const shoN = statNorm(p.card.shooting);
    const defN = statNorm(p.card.defending);
    const cardSpeed = diff.aiSpeed * (1 + pacN * 0.14);

    // If AI has the ball: dribble toward Home Goal (-X) and shoot or pass!
    if (this.ballOwner === p) {
      const goalX = -PITCH.HALF_LENGTH;
      const distGoal = Math.hypot(p.pos.x - goalX, p.pos.z);

      // Shoot when within range!
      if (p.pos.x < -7.5 && distGoal < 19 && Math.random() < dt * 2.1 * diff.aiReact) {
        const effAcc = THREE.MathUtils.clamp(diff.aiShootAcc + shoN * 0.1, 0.45, 0.96);
        const cornerZ =
          (Math.random() > 0.5 ? 1 : -1) * (PITCH.GOAL_HALF_WIDTH - 0.85) +
          (Math.random() - 0.5) * (1 - effAcc) * 3.5;
        const dx = goalX - p.pos.x;
        const dz = cornerZ - p.pos.z;
        const len = Math.max(0.01, Math.hypot(dx, dz));
        const speed = (17.5 + diff.aiReact * 9.5) * (1 + shoN * 0.14);
        this.ballOwner = null;
        p.pickupCooldown = 0.48;
        p.kickTimer = 0.26;
        p.facing = Math.atan2(dx, dz);
        this.ball.kick(
          new THREE.Vector3((dx / len) * speed, 3.2 + Math.random() * 2.5, (dz / len) * speed),
          (Math.random() - 0.5) * 3.0,
          diff.aiReact > 0.9 || shoN > 0.4,
        );
        this.lastTouchTeam = 'away';
        this.stats.awayShots++;
        if (Math.abs(cornerZ) <= PITCH.GOAL_HALF_WIDTH) this.stats.awayOnTarget++;
        this.audio.playKick(0.75, diff.aiReact > 0.9 || shoN > 0.4);
        return;
      }

      // Steer around incoming defender toward goal
      let steerX = -1;
      let steerZ = -p.pos.z * 0.08;
      if (this.controlledPlayer) {
        const dDef = Math.hypot(this.controlledPlayer.pos.x - p.pos.x, this.controlledPlayer.pos.z - p.pos.z);
        if (dDef < 4.5 && this.controlledPlayer.pos.x < p.pos.x) {
          steerZ += this.controlledPlayer.pos.z > p.pos.z ? -0.95 : 0.95;
        }
      }
      const len = Math.max(0.01, Math.hypot(steerX, steerZ));
      const driKeep = 0.9 + statNorm(p.card.dribbling) * 0.05;
      p.vel.x = THREE.MathUtils.damp(p.vel.x, (steerX / len) * cardSpeed * driKeep, 9, dt);
      p.vel.z = THREE.MathUtils.damp(p.vel.z, (steerZ / len) * cardSpeed * driKeep, 9, dt);
      p.pos.x += p.vel.x * dt;
      p.pos.z += p.vel.z * dt;
      return;
    }

    // Without ball: chase ball if closest, otherwise hold formation / support attack
    let tx: number;
    let tz: number;
    if (isClosestChaser) {
      tx = this.ball.position.x + this.ball.velocity.x * 0.14;
      tz = this.ball.position.z + this.ball.velocity.z * 0.14;
    } else if (this.ballOwner?.team === 'away') {
      tx = THREE.MathUtils.clamp(this.ball.position.x - 6.5, -PITCH.HALF_LENGTH + 6, 8);
      tz = p.homePos.z;
    } else {
      tx = THREE.MathUtils.clamp(this.ball.position.x + 8.5, -4, PITCH.HALF_LENGTH - 6);
      tz = p.homePos.z * 0.7 + this.ball.position.z * 0.3;
    }

    const dx = tx - p.pos.x;
    const dz = tz - p.pos.z;
    const dist = Math.hypot(dx, dz);
    const speed = dist > 0.5 ? cardSpeed * (isClosestChaser ? 1.0 : 0.84) : 0;
    p.vel.x = THREE.MathUtils.damp(p.vel.x, dist > 0.1 ? (dx / dist) * speed : 0, 8.5, dt);
    p.vel.z = THREE.MathUtils.damp(p.vel.z, dist > 0.1 ? (dz / dist) * speed : 0, 8.5, dt);
    p.pos.x += p.vel.x * dt;
    p.pos.z += p.vel.z * dt;

    // AI tackle attempt if pressing ball owner
    const aiTackleReach = 1.35 + defN * 0.25;
    if (
      isClosestChaser &&
      this.ballOwner &&
      this.ballOwner.team === 'home' &&
      dist < aiTackleReach &&
      p.tackleCooldown <= 0 &&
      Math.random() < dt * 2.2 * diff.aiReact * (1 + defN * 0.2)
    ) {
      p.tackleTimer = 0.22;
      p.tackleCooldown = Math.max(0.9, 1.4 - defN * 0.28);
      const victimPhyN = statNorm(this.ballOwner.card.physical);
      this.ballOwner.pickupCooldown = 0.65 * (1 - victimPhyN * 0.22);
      this.ballOwner = p;
      this.lastTouchTeam = 'away';
      this.ball.triggerImpactBurst(this.ball.position, 0xef4444);
      this.audio.playKick(0.35, false);
    }
  }

  private tryBallPickup(p: Footballer): void {
    if (p.pickupCooldown > 0 || p.isKeeper) return;
    if (this.ballOwner === p) return;
    if (this.ball.position.y > 1.25) return;

    const pickupRadius = 1.05 + statNorm(p.card.dribbling) * 0.14;
    const dist = Math.hypot(this.ball.position.x - p.pos.x, this.ball.position.z - p.pos.z);
    if (dist < pickupRadius) {
      if (!this.ballOwner) {
        this.ballOwner = p;
        this.lastTouchTeam = p.team;
        if (p.team === 'home') {
          this.setControlledPlayer(p);
        }
      } else if (this.ballOwner.team !== p.team && p.tackleTimer > 0) {
        const victimPhyN = statNorm(this.ballOwner.card.physical);
        this.ballOwner.pickupCooldown = 0.7 * (1 - victimPhyN * 0.22);
        this.ballOwner = p;
        this.lastTouchTeam = p.team;
        if (p.team === 'home') this.setControlledPlayer(p);
      }
    }
  }

  private autoSwitchOnLooseBall(): void {
    if (this.ballOwner?.team === 'home') return;
    if (!this.controlledPlayer) return;
    // Gently auto-switch if another home outfielder is much closer to the ball
    const currDist = Math.hypot(this.controlledPlayer.pos.x - this.ball.position.x, this.controlledPlayer.pos.z - this.ball.position.z);
    let best = this.controlledPlayer;
    let bestDist = currDist;
    for (const p of this.players) {
      if (p.team !== 'home' || p.isKeeper) continue;
      const d = Math.hypot(p.pos.x - this.ball.position.x, p.pos.z - this.ball.position.z);
      if (d < bestDist - 3.6) {
        bestDist = d;
        best = p;
      }
    }
    if (best !== this.controlledPlayer) {
      this.setControlledPlayer(best);
    }
  }

  private resolvePlayerCollisions(): void {
    const minDist = PITCH.PLAYER_RADIUS * 2.02;
    for (let i = 0; i < this.players.length; i++) {
      for (let j = i + 1; j < this.players.length; j++) {
        const a = this.players[i];
        const b = this.players[j];
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.0001 && dist < minDist) {
          const overlap = minDist - dist;
          const nx = dx / dist;
          const nz = dz / dist;
          // Higher PHY stands firmer in shoulder-to-shoulder duels
          const totalPhy = Math.max(1, a.card.physical + b.card.physical);
          const pushA = overlap * (b.card.physical / totalPhy);
          const pushB = overlap * (a.card.physical / totalPhy);
          a.pos.x -= nx * pushA;
          a.pos.z -= nz * pushA;
          b.pos.x += nx * pushB;
          b.pos.z += nz * pushB;
        }
      }
    }
  }

  private stepBallPhysics(dt: number, postGoalOnly: boolean): void {
    if (this.ballOwner && !postGoalOnly) {
      // Smooth front-of-cleat dribble position
      const lead = 0.86;
      const targetX = this.ballOwner.pos.x + Math.sin(this.ballOwner.facing) * lead;
      const targetZ = this.ballOwner.pos.z + Math.cos(this.ballOwner.facing) * lead;
      this.ball.position.x = THREE.MathUtils.damp(this.ball.position.x, targetX, 22, dt);
      this.ball.position.z = THREE.MathUtils.damp(this.ball.position.z, targetZ, 22, dt);
      this.ball.position.y = PITCH.BALL_RADIUS;
      this.ball.velocity.copy(this.ballOwner.vel);
      this.ball.spin.set(0, 0, 0);
      this.ball.updateVisuals(dt);
      return;
    }

    // Free flight & rolling physics
    const gravity = -23.5;
    this.ball.velocity.y += gravity * dt;

    // Magnus curve force perpendicular to horizontal travel
    const horizSpeed = Math.hypot(this.ball.velocity.x, this.ball.velocity.z);
    if (Math.abs(this.ball.spin.y) > 0.05 && horizSpeed > 2) {
      const nx = -this.ball.velocity.z / horizSpeed;
      const nz = this.ball.velocity.x / horizSpeed;
      const curveAccel = this.ball.spin.y * 1.45;
      this.ball.velocity.x += nx * curveAccel * dt;
      this.ball.velocity.z += nz * curveAccel * dt;
      this.ball.spin.y *= Math.pow(0.45, dt);
    }

    // Air drag
    const airDrag = Math.pow(0.86, dt);
    this.ball.velocity.x *= airDrag;
    this.ball.velocity.z *= airDrag;

    this.ball.position.addScaledVector(this.ball.velocity, dt);

    // Turf bounce & rolling resistance
    if (this.ball.position.y <= PITCH.BALL_RADIUS) {
      this.ball.position.y = PITCH.BALL_RADIUS;
      if (this.ball.velocity.y < -1.8) {
        this.audio.playBounce(Math.min(1, Math.abs(this.ball.velocity.y) / 10));
        this.ball.velocity.y = -this.ball.velocity.y * 0.54;
      } else {
        this.ball.velocity.y = 0;
      }
      const groundFriction = Math.pow(0.44, dt);
      this.ball.velocity.x *= groundFriction;
      this.ball.velocity.z *= groundFriction;
    }

    // Post-goal containment inside net
    if (postGoalOnly) {
      const maxNetX = PITCH.HALF_LENGTH + PITCH.GOAL_DEPTH - PITCH.BALL_RADIUS;
      if (Math.abs(this.ball.position.x) > maxNetX) {
        this.ball.position.x = Math.sign(this.ball.position.x) * maxNetX;
        this.ball.velocity.x *= -0.25;
      }
      if (Math.abs(this.ball.position.z) > PITCH.GOAL_HALF_WIDTH - PITCH.BALL_RADIUS) {
        this.ball.position.z = Math.sign(this.ball.position.z) * (PITCH.GOAL_HALF_WIDTH - PITCH.BALL_RADIUS);
        this.ball.velocity.z *= -0.3;
      }
      this.ball.updateVisuals(dt);
      return;
    }

    // Goalposts & Crossbar collisions
    for (const xSign of [-1, 1]) {
      const gx = xSign * PITCH.HALF_LENGTH;
      // Vertical posts
      for (const zSign of [-1, 1]) {
        const pz = zSign * PITCH.GOAL_HALF_WIDTH;
        if (this.ball.position.y <= PITCH.GOAL_HEIGHT + PITCH.BALL_RADIUS) {
          const dx = this.ball.position.x - gx;
          const dz = this.ball.position.z - pz;
          const dist = Math.hypot(dx, dz);
          const minD = PITCH.BALL_RADIUS + 0.11;
          if (dist < minD && dist > 0.001) {
            const nx = dx / dist;
            const nz = dz / dist;
            this.ball.position.x = gx + nx * minD;
            this.ball.position.z = pz + nz * minD;
            const dot = this.ball.velocity.x * nx + this.ball.velocity.z * nz;
            if (dot < 0) {
              this.ball.velocity.x -= 1.82 * dot * nx;
              this.ball.velocity.z -= 1.82 * dot * nz;
              this.audio.playPostClang();
              this.showBanner('TRÚNG CỘT DỌC!', 'Suýt nữa thành bàn!', 'warning', 0.9);
            }
          }
        }
      }
      // Crossbar
      if (Math.abs(this.ball.position.z) <= PITCH.GOAL_HALF_WIDTH + 0.1) {
        const dx = this.ball.position.x - gx;
        const dy = this.ball.position.y - PITCH.GOAL_HEIGHT;
        const dist = Math.hypot(dx, dy);
        const minD = PITCH.BALL_RADIUS + 0.11;
        if (dist < minD && dist > 0.001) {
          const nx = dx / dist;
          const ny = dy / dist;
          this.ball.position.x = gx + nx * minD;
          this.ball.position.y = PITCH.GOAL_HEIGHT + ny * minD;
          const dot = this.ball.velocity.x * nx + this.ball.velocity.y * ny;
          if (dot < 0) {
            this.ball.velocity.x -= 1.82 * dot * nx;
            this.ball.velocity.y -= 1.82 * dot * ny;
            this.audio.playPostClang();
            this.showBanner('TRÚNG XÀ NGANG!', 'Quá đáng tiếc!', 'warning', 0.9);
          }
        }
      }
    }

    // Goal detection!
    const inGoalMouthZ = Math.abs(this.ball.position.z) < PITCH.GOAL_HALF_WIDTH - 0.1;
    const underCrossbar = this.ball.position.y < PITCH.GOAL_HEIGHT - 0.05;
    if (inGoalMouthZ && underCrossbar) {
      if (this.ball.position.x > PITCH.HALF_LENGTH + PITCH.BALL_RADIUS * 0.45) {
        this.handleGoalScored('home', 'right');
        this.ball.updateVisuals(dt);
        return;
      }
      if (this.ball.position.x < -PITCH.HALF_LENGTH - PITCH.BALL_RADIUS * 0.45) {
        this.handleGoalScored('away', 'left');
        this.ball.updateVisuals(dt);
        return;
      }
    }

    // Arcade pitch boundary cushion rebounds (keeps action fast & continuous!)
    const maxZ = PITCH.HALF_WIDTH - PITCH.BALL_RADIUS;
    if (Math.abs(this.ball.position.z) > maxZ) {
      this.ball.position.z = Math.sign(this.ball.position.z) * maxZ;
      this.ball.velocity.z *= -0.72;
      this.audio.playBounce(0.5);
    }
    const maxX = PITCH.HALF_LENGTH - PITCH.BALL_RADIUS;
    if (Math.abs(this.ball.position.x) > maxX && (!inGoalMouthZ || !underCrossbar)) {
      this.ball.position.x = Math.sign(this.ball.position.x) * maxX;
      this.ball.velocity.x *= -0.7;
      this.audio.playBounce(0.5);
    }

    this.ball.updateVisuals(dt);
  }

  private clampToPitch(pos: THREE.Vector3): void {
    pos.x = THREE.MathUtils.clamp(pos.x, -PITCH.HALF_LENGTH + 0.7, PITCH.HALF_LENGTH - 0.7);
    pos.z = THREE.MathUtils.clamp(pos.z, -PITCH.HALF_WIDTH + 0.7, PITCH.HALF_WIDTH - 0.7);
  }

  private dampAngle(current: number, target: number, lambda: number, dt: number): number {
    let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return current + diff * (1 - Math.exp(-lambda * dt));
  }

  private syncPlayerMeshes(): void {
    for (const p of this.players) {
      p.avatar.root.position.copy(p.pos);
      p.avatar.root.rotation.y = p.facing;
      p.avatar.animate({
        dt: 0.016,
        speed: p.vel.length(),
        kickTimer: p.kickTimer,
        tackleTimer: p.tackleTimer,
        celebrateTimer: p.celebrateTimer,
        diveDir: p.diveDir,
        diveTimer: p.diveTimer,
        elapsed: this.elapsed,
      });
    }
  }

  // --- Dynamic Smooth Camera Choreography ---
  private updateCamera(dt: number): void {
    if (this.phase === 'menu') {
      // Sweeping stadium showcase flyover
      const angle = this.elapsed * 0.16;
      _camTargetPos.set(Math.sin(angle) * 28, 17 + Math.sin(angle * 2) * 2, Math.cos(angle) * 27 + 6);
      _camTargetLook.set(0, 1.2, 0);
    } else if (this.phase === 'replay') {
      // Dramatic low sideline goal camera
      const gx = this.replayScoringSide === 'right' ? PITCH.HALF_LENGTH : -PITCH.HALF_LENGTH;
      const sign = this.replayScoringSide === 'right' ? 1 : -1;
      _camTargetPos.set(gx - sign * 11, 5.2, 11.5);
      _camTargetLook.set(this.ball.position.x, Math.max(1.0, this.ball.position.y), this.ball.position.z);
    } else if (this.phase === 'penalty_aim' || this.phase === 'penalty_flight' || this.phase === 'penalty_result') {
      if (this.penalty?.turn === 'home') {
        // Behind penalty taker looking straight at the goalmouth
        _camTargetPos.set(PITCH.PENALTY_SPOT_X - 7.8, 3.6, 0.4);
        _camTargetLook.set(PITCH.HALF_LENGTH, 1.45, this.penalty.aimX * 1.4);
      } else {
        // Slightly behind goalkeeper / over shoulder looking toward AI kicker
        _camTargetPos.set(PITCH.PENALTY_SPOT_X - 7.2, 4.1, 0);
        _camTargetLook.set(PITCH.HALF_LENGTH, 1.35, 0);
      }
    } else if (this.cameraPreset === 'action' && this.controlledPlayer) {
      // Dynamic behind-ball / action camera
      const bx = this.ball.position.x * 0.6 + this.controlledPlayer.pos.x * 0.4;
      const bz = this.ball.position.z * 0.6 + this.controlledPlayer.pos.z * 0.4;
      _camTargetPos.set(THREE.MathUtils.clamp(bx - 12, -26, 20), 11.5, THREE.MathUtils.clamp(bz + 14.5, 8, 28));
      _camTargetLook.set(bx + 3, 1.0, bz);
    } else if (this.cameraPreset === 'tactical') {
      // High tactical angle showing whole field
      _camTargetPos.set(this.ball.position.x * 0.35, 31, 18);
      _camTargetLook.set(this.ball.position.x * 0.45, 0, this.ball.position.z * 0.3);
    } else {
      // Classic Broadcast TV Stadium Camera (best overall readability!)
      const focusX = THREE.MathUtils.clamp(this.ball.position.x * 0.62, -13.5, 13.5);
      const focusZ = THREE.MathUtils.clamp(this.ball.position.z * 0.36, -6.5, 6.5);
      _camTargetPos.set(focusX, 20.5, 25.5 + focusZ * 0.45);
      _camTargetLook.set(focusX, 0.5, focusZ);
    }

    const dampFactor = this.phase === 'replay' ? 7 : 5.5;
    this.camCurrentPos.x = THREE.MathUtils.damp(this.camCurrentPos.x, _camTargetPos.x, dampFactor, dt);
    this.camCurrentPos.y = THREE.MathUtils.damp(this.camCurrentPos.y, _camTargetPos.y, dampFactor, dt);
    this.camCurrentPos.z = THREE.MathUtils.damp(this.camCurrentPos.z, _camTargetPos.z, dampFactor, dt);

    this.camCurrentLook.x = THREE.MathUtils.damp(this.camCurrentLook.x, _camTargetLook.x, dampFactor + 1.5, dt);
    this.camCurrentLook.y = THREE.MathUtils.damp(this.camCurrentLook.y, _camTargetLook.y, dampFactor + 1.5, dt);
    this.camCurrentLook.z = THREE.MathUtils.damp(this.camCurrentLook.z, _camTargetLook.z, dampFactor + 1.5, dt);

    this.camera.position.copy(this.camCurrentPos);
    if (this.camShake > 0.01) {
      this.camera.position.x += (Math.random() - 0.5) * this.camShake;
      this.camera.position.y += (Math.random() - 0.5) * this.camShake;
    }
    this.camera.lookAt(this.camCurrentLook);
  }

  // --- Loop & Software WebGL Pacing ---
  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (): void => {
    if (this.disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTs) / 1000));
    this.lastFrameTs = now;
    this.elapsed += dt;

    this.stepSimulation(dt);
    this.renderer.render(this.scene, this.camera);

    // Stream authoritative 3D snapshot from Host to Guest at 25Hz
    if (this.mpRole === 'host' && this.onNetSnapshot && this.phase !== 'menu') {
      this.netSendAccum += dt;
      if (this.netSendAccum >= 0.04) {
        this.netSendAccum = 0;
        this.onNetSnapshot(this.buildNetSnapshot());
      }
    }

    // Emit React HUD snapshot at ~20Hz so bars/timer stay buttery smooth without unnecessary re-renders
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.05) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private emitHud(): void {
    const isGuest = this.mpRole === 'guest';
    const cp = isGuest ? this.awayControlledPlayer : this.controlledPlayer;
    const activeCharge = isGuest
      ? this.penalty?.charging && this.penalty.turn === 'away'
        ? this.penalty.power
        : this.awayShotCharge
      : this.penalty?.charging && this.penalty.turn === 'home'
        ? this.penalty.power
        : this.shotCharge;
    this.onHudUpdate({
      phase: this.phase,
      mode: this.config.mode,
      difficulty: this.config.difficulty,
      cameraPreset: this.cameraPreset,
      homeScore: this.homeScore,
      awayScore: this.awayScore,
      timeRemaining: this.timeRemaining,
      half: this.half,
      shotCharge: activeCharge,
      stamina: cp ? cp.stamina : 1,
      hasBall: Boolean(cp && this.ballOwner === cp),
      controlledPlayerName: cp ? cp.name : isGuest ? 'Đội Bạn #10' : 'Quang Hải',
      controlledPlayerNumber: cp ? cp.jerseyNumber : 10,
      controlledPlayerCard: cp ? { ...cp.card } : undefined,
      lastShotKmh: this.lastShotKmh,
      soundMuted: this.audio.muted,
      musicEnabled: this.audio.musicEnabled,
      isReplay: this.phase === 'replay',
      banner: this.banner,
      stats: { ...this.stats },
      penalty: this.penalty
        ? {
            ...this.penalty,
            homeResults: [...this.penalty.homeResults],
            awayResults: [...this.penalty.awayResults],
          }
        : null,
    });
  }

  // --- DOM Event Handlers ---
  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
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
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    if (e.repeat) return;
    this.keys.add(e.code);

    if (e.code === 'Space' || e.code === 'KeyJ') {
      this.setShootPressed(true);
    } else if (e.code === 'KeyK' || e.code === 'KeyE') {
      this.triggerPassOrSwitch();
    } else if (e.code === 'KeyC') {
      this.cycleCamera();
    } else if (e.code === 'KeyP' || e.code === 'Escape') {
      if (this.mpRole !== 'guest') {
        this.togglePause();
      }
    } else if (e.code === 'KeyM') {
      this.toggleMute();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    if (e.code === 'Space' || e.code === 'KeyJ') {
      this.setShootPressed(false);
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.phase === 'menu' || this.phase === 'paused' || this.phase === 'fulltime') return;
    this.audio.unlock();
    if (this.phase === 'replay') {
      if (this.mpRole !== 'guest') {
        this.skipReplay();
      }
      return;
    }
    if (this.phase === 'penalty_aim' && this.penalty) {
      const rect = this.renderer.domElement.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = 1 - (e.clientY - rect.top) / rect.height;
      const isMyPenaltyShoot =
        this.mpRole === 'guest'
          ? this.penalty.turn === 'away'
          : this.penalty.turn === 'home';
      if (isMyPenaltyShoot) {
        this.setPenaltyAimNormalized(nx * 1.45, ny * 1.15);
        this.setShootPressed(true);
      } else {
        this.choosePenaltyKeeperDir(nx < -0.22 ? -1 : nx > 0.22 ? 1 : 0);
      }
      return;
    }
    if (e.button === 2) {
      this.triggerPassOrSwitch();
    } else if (e.button === 0) {
      this.setShootPressed(true);
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (
      e.button === 0 &&
      (this.shootHeld || this.penalty?.charging || this.guestLocalInput.shootDown)
    ) {
      this.setShootPressed(false);
    }
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.removeEventListener('contextmenu', this.handleContextMenu);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);

    this.clearPlayers();
    this.stadium.dispose();
    this.ball.dispose();
    this.skyDome.geometry.dispose();
    (this.skyDome.material as THREE.Material).dispose();
    this.envMap.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
