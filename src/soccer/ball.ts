import * as THREE from 'three';
import { PITCH } from './types';

export interface SoccerBall {
  group: THREE.Group;
  mesh: THREE.Mesh;
  shadowMesh: THREE.Mesh;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  spin: THREE.Vector3; // angular velocity for Magnus curve
  powerTrailIntensity: number;
  reset: (x?: number, y?: number, z?: number) => void;
  kick: (vel: THREE.Vector3, curveSpinY?: number, isPowerShot?: boolean) => void;
  updateVisuals: (dt: number) => void;
  triggerImpactBurst: (pos: THREE.Vector3, colorHex?: number) => void;
  dispose: () => void;
}

function createSoccerBallTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Glossy crisp white leather panels
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, w, h);

  // Subtle stitched hexagonal panel grid
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  const cols = 10;
  const rows = 5;
  const cw = w / cols;
  const ch = h / rows;

  const drawPentagon = (cx: number, cy: number, r: number, fill: string) => {
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 4;
    ctx.stroke();
  };

  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      const offsetX = r % 2 === 0 ? 0 : cw * 0.5;
      const cx = c * cw + offsetX;
      const cy = r * ch;

      // Seam lines radiating between panels
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + cw * 0.5, cy + ch * 0.5);
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx - cw * 0.5, cy + ch * 0.5);
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
      ctx.lineWidth = 3;
      ctx.stroke();

      if ((r + c) % 2 === 0) {
        drawPentagon(cx, cy, 29, '#111827');
        // Modern tournament accent highlight inside pentagon
        drawPentagon(cx, cy, 12, '#f59e0b');
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(6, 18, 10, 0.62)');
  grad.addColorStop(0.55, 'rgba(6, 18, 10, 0.28)');
  grad.addColorStop(1, 'rgba(6, 18, 10, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

const _rollAxis = new THREE.Vector3();
const _rollQuat = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

export function createSoccerBall(maxAnisotropy: number, castShadow: boolean): SoccerBall {
  const group = new THREE.Group();

  const ballTex = createSoccerBallTexture(maxAnisotropy);
  const ballGeo = new THREE.SphereGeometry(PITCH.BALL_RADIUS, 28, 22);
  const ballMat = new THREE.MeshStandardMaterial({
    map: ballTex,
    roughness: 0.28,
    metalness: 0.08,
  });
  const mesh = new THREE.Mesh(ballGeo, ballMat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  group.add(mesh);

  // Soft contact shadow grounded on turf
  const shadowTex = createContactShadowTexture();
  const shadowGeo = new THREE.PlaneGeometry(PITCH.BALL_RADIUS * 3.1, PITCH.BALL_RADIUS * 3.1);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.55,
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.position.y = 0.025;
  group.add(shadowMesh);

  // Power-shot comet trail (pool of glowing spheres)
  const TRAIL_COUNT = 16;
  const trailMeshes: THREE.Mesh[] = [];
  const trailPositions: THREE.Vector3[] = [];
  const trailGeo = new THREE.SphereGeometry(PITCH.BALL_RADIUS * 0.72, 10, 10);
  const trailMat = new THREE.MeshBasicMaterial({
    color: 0xffb703,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  for (let i = 0; i < TRAIL_COUNT; i++) {
    const tm = new THREE.Mesh(trailGeo, trailMat.clone());
    tm.visible = false;
    group.add(tm);
    trailMeshes.push(tm);
    trailPositions.push(new THREE.Vector3(0, PITCH.BALL_RADIUS, 0));
  }

  // Impact shockwave ring on kick
  const ringGeo = new THREE.RingGeometry(0.18, 0.42, 24);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffe066,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ringMesh = new THREE.Mesh(ringGeo, ringMat);
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.06;
  group.add(ringMesh);

  let ringTimer = 0;
  let trailSampleAccum = 0;

  const position = new THREE.Vector3(0, PITCH.BALL_RADIUS, 0);
  const velocity = new THREE.Vector3();
  const spin = new THREE.Vector3();
  let powerTrailIntensity = 0;

  const ball: SoccerBall = {
    group,
    mesh,
    shadowMesh,
    position,
    velocity,
    spin,
    get powerTrailIntensity() {
      return powerTrailIntensity;
    },
    set powerTrailIntensity(v: number) {
      powerTrailIntensity = v;
    },
    reset(x = 0, y = PITCH.BALL_RADIUS, z = 0) {
      position.set(x, y, z);
      velocity.set(0, 0, 0);
      spin.set(0, 0, 0);
      powerTrailIntensity = 0;
      mesh.position.copy(position);
      shadowMesh.position.set(x, 0.025, z);
      for (let i = 0; i < TRAIL_COUNT; i++) {
        trailPositions[i].copy(position);
        trailMeshes[i].visible = false;
      }
    },
    kick(vel, curveSpinY = 0, isPowerShot = false) {
      velocity.copy(vel);
      spin.set(0, curveSpinY, 0);
      powerTrailIntensity = isPowerShot ? 1.0 : Math.min(0.45, vel.length() / 32);
      ball.triggerImpactBurst(position, isPowerShot ? 0xff9f1c : 0xe2e8f0);
    },
    triggerImpactBurst(pos, colorHex = 0xffe066) {
      ringTimer = 0.28;
      ringMat.color.setHex(colorHex);
      ringMesh.position.set(pos.x, Math.max(0.06, pos.y * 0.4), pos.z);
      ringMesh.scale.set(0.7, 0.7, 0.7);
      ringMat.opacity = 0.85;
    },
    updateVisuals(dt) {
      mesh.position.copy(position);

      // Physical rolling rotation from horizontal velocity + curve spin
      const horizSpeed = Math.hypot(velocity.x, velocity.z);
      if (horizSpeed > 0.05) {
        _rollAxis.set(velocity.z, 0, -velocity.x).normalize();
        const angle = (horizSpeed * dt) / PITCH.BALL_RADIUS;
        _rollQuat.setFromAxisAngle(_rollAxis, angle);
        mesh.quaternion.premultiply(_rollQuat);
      }
      if (Math.abs(spin.y) > 0.05) {
        _rollQuat.setFromAxisAngle(_up, spin.y * dt * 2.2);
        mesh.quaternion.premultiply(_rollQuat);
      }

      // Grounded contact shadow tracks X/Z and softens with altitude
      shadowMesh.position.set(position.x, 0.025, position.z);
      const heightAboveGround = Math.max(0, position.y - PITCH.BALL_RADIUS);
      const shadowScale = Math.max(0.45, 1 - heightAboveGround * 0.11);
      shadowMesh.scale.set(shadowScale, shadowScale, 1);
      shadowMat.opacity = Math.max(0.14, 0.56 - heightAboveGround * 0.085);

      // Update trail
      powerTrailIntensity = Math.max(0, powerTrailIntensity - dt * 0.85);
      trailSampleAccum += dt;
      if (trailSampleAccum >= 0.016) {
        trailSampleAccum = 0;
        for (let i = TRAIL_COUNT - 1; i > 0; i--) {
          trailPositions[i].copy(trailPositions[i - 1]);
        }
        trailPositions[0].copy(position);
      }
      const speedFactor = THREE.MathUtils.clamp((velocity.length() - 10) / 18, 0, 1);
      const trailAlpha = Math.max(powerTrailIntensity, speedFactor * 0.4);
      for (let i = 0; i < TRAIL_COUNT; i++) {
        const tm = trailMeshes[i];
        const frac = 1 - i / TRAIL_COUNT;
        if (trailAlpha > 0.06 && horizSpeed > 5) {
          tm.visible = true;
          tm.position.copy(trailPositions[i]);
          const sc = frac * (0.35 + powerTrailIntensity * 0.65);
          tm.scale.setScalar(sc);
          const m = tm.material as THREE.MeshBasicMaterial;
          m.opacity = frac * trailAlpha * 0.5;
          m.color.setHex(powerTrailIntensity > 0.5 ? 0xff7b00 : 0x38bdf8);
        } else {
          tm.visible = false;
        }
      }

      // Update kick shockwave ring
      if (ringTimer > 0) {
        ringTimer = Math.max(0, ringTimer - dt);
        const t = 1 - ringTimer / 0.28;
        const sc = 0.7 + t * 2.6;
        ringMesh.scale.set(sc, sc, 1);
        ringMat.opacity = (1 - t) * 0.82;
      } else {
        ringMat.opacity = 0;
      }
    },
    dispose() {
      ballTex.dispose();
      ballGeo.dispose();
      ballMat.dispose();
      shadowTex.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      trailGeo.dispose();
      trailMat.dispose();
      trailMeshes.forEach((m) => (m.material as THREE.Material).dispose());
      ringGeo.dispose();
      ringMat.dispose();
    },
  };

  return ball;
}
