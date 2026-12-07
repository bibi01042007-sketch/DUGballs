import * as THREE from 'three';
import { TeamSide } from './types';

export interface PlayerVisualOptions {
  team: TeamSide;
  isKeeper: boolean;
  jerseyNumber: number;
  name: string;
  hairStyle: 'spiky' | 'swept' | 'headband' | 'ponytail';
  hairColor: number;
  skinColor: number;
  castShadow: boolean;
}

export interface PlayerAvatar {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  selectionRing: THREE.Mesh;
  markerDiamond: THREE.Mesh;
  powerArc: THREE.Mesh;
  setControlled: (active: boolean) => void;
  setPowerCharge: (charge: number) => void;
  animate: (params: {
    dt: number;
    speed: number;
    kickTimer: number;
    tackleTimer: number;
    celebrateTimer: number;
    diveDir: number; // -1 left, 0 none, +1 right
    diveTimer: number;
    elapsed: number;
  }) => void;
  dispose: () => void;
}

function createJerseyTexture(
  primaryHex: string,
  stripeHex: string,
  numberStr: string,
  textHex: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = primaryHex;
  ctx.fillRect(0, 0, 512, 512);

  // Athletic vertical stripes
  ctx.fillStyle = stripeHex;
  ctx.globalAlpha = 0.22;
  for (let x = 0; x < 512; x += 64) {
    ctx.fillRect(x, 0, 26, 512);
  }
  ctx.globalAlpha = 1;

  // Collar trim band at top
  ctx.fillStyle = textHex;
  ctx.fillRect(0, 0, 512, 26);

  // Chest crest & back jersey number
  ctx.fillStyle = textHex;
  ctx.font = '800 138px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // Back number (UV wrap center-back)
  ctx.fillText(numberStr, 384, 240);
  // Front smaller number
  ctx.font = '800 84px "Barlow Condensed", sans-serif';
  ctx.fillText(numberStr, 128, 260);

  // Gold star crest on chest
  ctx.fillStyle = '#facc15';
  ctx.beginPath();
  const cx = 166;
  const cy = 152;
  for (let i = 0; i < 5; i++) {
    const a1 = (i * 2 * Math.PI) / 5 - Math.PI / 2;
    const a2 = a1 + Math.PI / 5;
    ctx.lineTo(cx + Math.cos(a1) * 20, cy + Math.sin(a1) * 20);
    ctx.lineTo(cx + Math.cos(a2) * 8, cy + Math.sin(a2) * 8);
  }
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFaceTexture(skinHex: string, browHex: string, fierce: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = skinHex;
  ctx.fillRect(0, 0, 256, 256);

  // Rosy Mii cheeks
  ctx.fillStyle = 'rgba(255, 110, 95, 0.25)';
  ctx.beginPath();
  ctx.ellipse(84, 150, 16, 9, 0, 0, Math.PI * 2);
  ctx.ellipse(172, 150, 16, 9, 0, 0, Math.PI * 2);
  ctx.fill();

  // Crisp expressive eyes
  for (const ex of [100, 156]) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(ex, 122, 14, 16, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.ellipse(ex, 124, 8.5, 10.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Eye catchlight
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex - 3, 118, 3.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Eyebrows
  ctx.strokeStyle = browHex;
  ctx.lineWidth = 6.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (fierce) {
    ctx.moveTo(84, 96);
    ctx.lineTo(114, 103);
    ctx.moveTo(172, 96);
    ctx.lineTo(142, 103);
  } else {
    ctx.moveTo(85, 100);
    ctx.quadraticCurveTo(100, 93, 114, 99);
    ctx.moveTo(142, 99);
    ctx.quadraticCurveTo(156, 93, 171, 100);
  }
  ctx.stroke();

  // Confident athletic grin
  ctx.fillStyle = '#6b1d1a';
  ctx.beginPath();
  ctx.moveTo(106, 166);
  ctx.quadraticCurveTo(128, 184, 150, 166);
  ctx.quadraticCurveTo(128, 172, 106, 166);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(114, 168, 28, 5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createShadowDisc(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0, 'rgba(6, 18, 10, 0.56)');
  g.addColorStop(0.6, 'rgba(6, 18, 10, 0.24)');
  g.addColorStop(1, 'rgba(6, 18, 10, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

export function createPlayerAvatar(opts: PlayerVisualOptions): PlayerAvatar {
  const root = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Kit palette (distinctive Home Red/Gold vs Away Blue/White vs Keeper Neon Green / Amber)
  const primaryHex = opts.isKeeper
    ? opts.team === 'home'
      ? '#eab308'
      : '#10b981'
    : opts.team === 'home'
      ? '#dc2626'
      : '#2563eb';
  const stripeHex = opts.isKeeper
    ? '#111827'
    : opts.team === 'home'
      ? '#facc15'
      : '#38bdf8';
  const shortsColor = opts.isKeeper
    ? 0x111827
    : opts.team === 'home'
      ? 0x991b1b
      : 0xf8fafc;
  const sockColor = opts.isKeeper
    ? 0x1f2937
    : opts.team === 'home'
      ? 0xdc2626
      : 0x1d4ed8;
  const cleatColor = opts.team === 'home' ? 0xfacc15 : 0x38bdf8;
  const skinHex = '#' + opts.skinColor.toString(16).padStart(6, '0');
  const hairHex = '#' + opts.hairColor.toString(16).padStart(6, '0');

  const jerseyTex = createJerseyTexture(primaryHex, stripeHex, String(opts.jerseyNumber), '#ffffff');
  const faceTex = createFaceTexture(skinHex, hairHex, opts.team === 'away');
  const shadowTex = createShadowDisc();
  disposables.push(jerseyTex, faceTex, shadowTex);

  const skinMat = new THREE.MeshStandardMaterial({ color: opts.skinColor, roughness: 0.58, metalness: 0.02 });
  const jerseyMat = new THREE.MeshStandardMaterial({ map: jerseyTex, roughness: 0.62, metalness: 0.04 });
  const shortsMat = new THREE.MeshStandardMaterial({ color: shortsColor, roughness: 0.72, metalness: 0.02 });
  const sockMat = new THREE.MeshStandardMaterial({ color: sockColor, roughness: 0.76, metalness: 0.02 });
  const cleatMat = new THREE.MeshStandardMaterial({ color: cleatColor, roughness: 0.28, metalness: 0.25 });
  const gloveMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.36, metalness: 0.08 });
  const hairMat = new THREE.MeshStandardMaterial({ color: opts.hairColor, roughness: 0.45, metalness: 0.08 });
  const faceMat = new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.52, metalness: 0.02 });
  disposables.push(skinMat, jerseyMat, shortsMat, sockMat, cleatMat, gloveMat, hairMat, faceMat);

  // Ground contact shadow
  const shadowGeo = new THREE.PlaneGeometry(1.5, 1.5);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.52,
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.position.y = 0.022;
  root.add(shadowMesh);
  disposables.push(shadowGeo, shadowMat);

  // Controlled player turf ring + power arc + floating diamond
  const ringGeo = new THREE.RingGeometry(0.68, 0.86, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: opts.team === 'home' ? 0xfacc15 : 0x38bdf8,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const selectionRing = new THREE.Mesh(ringGeo, ringMat);
  selectionRing.position.y = 0.032;
  selectionRing.visible = false;
  root.add(selectionRing);
  disposables.push(ringGeo, ringMat);

  const powerArcGeo = new THREE.RingGeometry(0.92, 1.18, 28);
  powerArcGeo.rotateX(-Math.PI / 2);
  const powerArcMat = new THREE.MeshBasicMaterial({
    color: 0xff7b00,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const powerArc = new THREE.Mesh(powerArcGeo, powerArcMat);
  powerArc.position.y = 0.036;
  powerArc.visible = false;
  root.add(powerArc);
  disposables.push(powerArcGeo, powerArcMat);

  const diamondGeo = new THREE.OctahedronGeometry(0.18, 0);
  const diamondMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.55,
    roughness: 0.25,
    metalness: 0.3,
  });
  const markerDiamond = new THREE.Mesh(diamondGeo, diamondMat);
  markerDiamond.position.y = 2.48;
  markerDiamond.visible = false;
  root.add(markerDiamond);
  disposables.push(diamondGeo, diamondMat);

  // --- Composite 12-Part Sculpted Footballer (facing +Z locally; engine rotates root.rotation.y) ---
  // 1. Torso / Jersey
  const torsoGeo = new THREE.CylinderGeometry(0.31, 0.25, 0.66, 14);
  const torso = new THREE.Mesh(torsoGeo, jerseyMat);
  torso.position.y = 1.07;
  torso.rotation.y = Math.PI / 2; // align front/back jersey numbers to +Z/-Z
  torso.castShadow = opts.castShadow;
  bodyPivot.add(torso);
  disposables.push(torsoGeo);

  // 2. Pelvis / Shorts waist
  const pelvisGeo = new THREE.CylinderGeometry(0.255, 0.27, 0.24, 12);
  const pelvis = new THREE.Mesh(pelvisGeo, shortsMat);
  pelvis.position.y = 0.66;
  pelvis.castShadow = opts.castShadow;
  bodyPivot.add(pelvis);
  disposables.push(pelvisGeo);

  // 3-4. Articulated Left & Right Legs (hip pivot at y=0.62)
  const thighGeo = new THREE.CylinderGeometry(0.115, 0.095, 0.26, 10);
  const shinGeo = new THREE.CylinderGeometry(0.082, 0.068, 0.34, 10);
  const cleatGeo = new THREE.BoxGeometry(0.16, 0.12, 0.32);
  disposables.push(thighGeo, shinGeo, cleatGeo);

  const buildLeg = (xOffset: number) => {
    const legPivot = new THREE.Group();
    legPivot.position.set(xOffset, 0.62, 0);

    const thigh = new THREE.Mesh(thighGeo, shortsMat);
    thigh.position.y = -0.11;
    thigh.castShadow = opts.castShadow;
    legPivot.add(thigh);

    const knee = new THREE.Mesh(shinGeo, sockMat);
    knee.position.y = -0.37;
    knee.castShadow = opts.castShadow;
    legPivot.add(knee);

    const cleat = new THREE.Mesh(cleatGeo, cleatMat);
    cleat.position.set(0, -0.56, 0.06);
    cleat.castShadow = opts.castShadow;
    legPivot.add(cleat);

    return legPivot;
  };
  const leftLegPivot = buildLeg(-0.145);
  const rightLegPivot = buildLeg(0.145);
  bodyPivot.add(leftLegPivot, rightLegPivot);

  // 5-6. Articulated Left & Right Arms (shoulder pivot at y=1.34)
  const sleeveGeo = new THREE.CylinderGeometry(0.095, 0.082, 0.22, 10);
  const forearmGeo = new THREE.CylinderGeometry(0.068, 0.056, 0.28, 10);
  const handGeo = new THREE.SphereGeometry(opts.isKeeper ? 0.125 : 0.075, 10, 10);
  disposables.push(sleeveGeo, forearmGeo, handGeo);

  const buildArm = (xSign: number) => {
    const armPivot = new THREE.Group();
    armPivot.position.set(xSign * 0.36, 1.33, 0);

    const sleeve = new THREE.Mesh(sleeveGeo, jerseyMat);
    sleeve.position.y = -0.09;
    sleeve.rotation.z = xSign * 0.18;
    sleeve.castShadow = opts.castShadow;
    armPivot.add(sleeve);

    const forearm = new THREE.Mesh(forearmGeo, opts.isKeeper ? jerseyMat : skinMat);
    forearm.position.set(xSign * 0.04, -0.31, 0.02);
    forearm.castShadow = opts.castShadow;
    armPivot.add(forearm);

    const hand = new THREE.Mesh(handGeo, opts.isKeeper ? gloveMat : skinMat);
    hand.position.set(xSign * 0.05, -0.46, 0.04);
    armPivot.add(hand);

    return armPivot;
  };
  const leftArmPivot = buildArm(-1);
  const rightArmPivot = buildArm(1);
  bodyPivot.add(leftArmPivot, rightArmPivot);

  // 7-12. Expressive Mii-Style Head Group (neck, head sphere, sculpted nose, ears, distinctive hair)
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.46;
  bodyPivot.add(headGroup);

  const neckGeo = new THREE.CylinderGeometry(0.09, 0.11, 0.14, 10);
  const neck = new THREE.Mesh(neckGeo, skinMat);
  neck.position.y = 0.02;
  headGroup.add(neck);

  const headGeo = new THREE.SphereGeometry(0.32, 18, 16);
  const headMesh = new THREE.Mesh(headGeo, faceMat);
  headMesh.position.y = 0.32;
  headMesh.rotation.y = -Math.PI / 2; // point face texture toward +Z
  headMesh.castShadow = opts.castShadow;
  headGroup.add(headMesh);

  const noseGeo = new THREE.SphereGeometry(0.052, 8, 8);
  const nose = new THREE.Mesh(noseGeo, skinMat);
  nose.position.set(0, 0.3, 0.31);
  headGroup.add(nose);

  const earGeo = new THREE.SphereGeometry(0.065, 8, 8);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.position.set(s * 0.31, 0.31, 0);
    ear.scale.set(0.65, 1.0, 0.85);
    headGroup.add(ear);
  }
  disposables.push(neckGeo, headGeo, noseGeo, earGeo);

  // Hair cap & style accents
  const hairCapGeo = new THREE.SphereGeometry(0.335, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const hairCap = new THREE.Mesh(hairCapGeo, hairMat);
  hairCap.position.set(0, 0.34, -0.02);
  hairCap.rotation.x = -0.18;
  hairCap.castShadow = opts.castShadow;
  headGroup.add(hairCap);
  disposables.push(hairCapGeo);

  if (opts.hairStyle === 'spiky') {
    const spikeGeo = new THREE.ConeGeometry(0.09, 0.24, 7);
    for (let i = -1; i <= 1; i++) {
      const sp = new THREE.Mesh(spikeGeo, hairMat);
      sp.position.set(i * 0.13, 0.64, 0.08 - Math.abs(i) * 0.05);
      sp.rotation.z = -i * 0.26;
      sp.rotation.x = 0.18;
      headGroup.add(sp);
    }
    disposables.push(spikeGeo);
  } else if (opts.hairStyle === 'headband') {
    const bandGeo = new THREE.TorusGeometry(0.322, 0.036, 8, 22);
    const bandMat = new THREE.MeshStandardMaterial({
      color: opts.team === 'home' ? 0xfacc15 : 0xffffff,
      roughness: 0.45,
    });
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.rotation.x = Math.PI / 2 - 0.12;
    band.position.set(0, 0.43, 0.01);
    headGroup.add(band);
    disposables.push(bandGeo, bandMat);
  } else if (opts.hairStyle === 'ponytail') {
    const tailGeo = new THREE.SphereGeometry(0.14, 10, 10);
    const tail = new THREE.Mesh(tailGeo, hairMat);
    tail.position.set(0, 0.42, -0.35);
    tail.scale.set(0.85, 1.3, 1.1);
    headGroup.add(tail);
    disposables.push(tailGeo);
  } else {
    // Swept front puff
    const puffGeo = new THREE.SphereGeometry(0.14, 10, 10);
    const puff = new THREE.Mesh(puffGeo, hairMat);
    puff.position.set(0.06, 0.56, 0.2);
    puff.scale.set(1.4, 0.72, 0.9);
    headGroup.add(puff);
    disposables.push(puffGeo);
  }

  let runPhase = Math.random() * Math.PI * 2;
  let isControlled = false;

  return {
    root,
    bodyPivot,
    headGroup,
    leftLegPivot,
    rightLegPivot,
    leftArmPivot,
    rightArmPivot,
    selectionRing,
    markerDiamond,
    powerArc,
    setControlled(active) {
      isControlled = active;
      selectionRing.visible = active;
      markerDiamond.visible = active;
      if (!active) powerArc.visible = false;
    },
    setPowerCharge(charge) {
      if (!isControlled || charge <= 0.02) {
        powerArc.visible = false;
        return;
      }
      powerArc.visible = true;
      const sc = 0.75 + charge * 0.52;
      powerArc.scale.set(sc, sc, 1);
      powerArcMat.color.setHex(charge > 0.72 ? 0xf97316 : charge > 0.4 ? 0xfacc15 : 0x38bdf8);
    },
    animate({ dt, speed, kickTimer, tackleTimer, celebrateTimer, diveDir, diveTimer, elapsed }) {
      // Selection diamond bob & spin
      if (isControlled) {
        markerDiamond.position.y = 2.48 + Math.sin(elapsed * 5.2) * 0.1;
        markerDiamond.rotation.y = elapsed * 2.8;
      }

      // Goalkeeper dive pose
      if (diveTimer > 0 && diveDir !== 0) {
        const diveArc = Math.sin(Math.min(1, diveTimer / 0.55) * Math.PI);
        bodyPivot.rotation.z = diveDir * -1.25 * diveArc;
        bodyPivot.position.y = 0.35 * diveArc;
        leftArmPivot.rotation.x = -2.4 * diveArc;
        rightArmPivot.rotation.x = -2.4 * diveArc;
        leftLegPivot.rotation.x = 0.25 * diveArc;
        rightLegPivot.rotation.x = -0.25 * diveArc;
        return;
      }

      // Reset dive tilt smoothly
      bodyPivot.rotation.z = THREE.MathUtils.damp(bodyPivot.rotation.z, 0, 10, dt);

      // Goal celebration jumps
      if (celebrateTimer > 0) {
        const jump = Math.abs(Math.sin(elapsed * 9.5));
        bodyPivot.position.y = jump * 0.55;
        leftArmPivot.rotation.x = -2.5 - jump * 0.35;
        rightArmPivot.rotation.x = -2.5 - jump * 0.35;
        leftLegPivot.rotation.x = jump * 0.35;
        rightLegPivot.rotation.x = -jump * 0.35;
        return;
      }

      // Tackle lunge pose
      if (tackleTimer > 0) {
        bodyPivot.rotation.x = THREE.MathUtils.damp(bodyPivot.rotation.x, 0.45, 16, dt);
        bodyPivot.position.y = THREE.MathUtils.damp(bodyPivot.position.y, -0.18, 16, dt);
        rightLegPivot.rotation.x = -1.15;
        leftLegPivot.rotation.x = 0.65;
        leftArmPivot.rotation.x = 0.6;
        rightArmPivot.rotation.x = -0.5;
        return;
      }

      // Running cycle
      const moveFactor = Math.min(1, speed / 9.5);
      runPhase += dt * (4.2 + moveFactor * 11.5);
      const stride = Math.sin(runPhase) * 0.82 * moveFactor;

      bodyPivot.position.y = THREE.MathUtils.damp(
        bodyPivot.position.y,
        Math.abs(Math.cos(runPhase)) * 0.1 * moveFactor,
        14,
        dt,
      );
      bodyPivot.rotation.x = THREE.MathUtils.damp(bodyPivot.rotation.x, 0.14 * moveFactor, 12, dt);

      // Kick follow-through overrides right leg
      if (kickTimer > 0) {
        const kNorm = 1 - kickTimer / 0.26;
        const swing = Math.sin(kNorm * Math.PI * 1.15) * -1.45;
        rightLegPivot.rotation.x = swing;
        leftLegPivot.rotation.x = 0.35;
        leftArmPivot.rotation.x = -0.85;
        rightArmPivot.rotation.x = 0.65;
      } else {
        leftLegPivot.rotation.x = stride;
        rightLegPivot.rotation.x = -stride;
        leftArmPivot.rotation.x = -stride * 0.85;
        rightArmPivot.rotation.x = stride * 0.85;
      }

      // Subtle head bob when idle
      headGroup.rotation.y = Math.sin(elapsed * 2.1 + runPhase * 0.1) * 0.06 * (1 - moveFactor);
    },
    dispose() {
      disposables.forEach((d) => d.dispose());
    },
  };
}
