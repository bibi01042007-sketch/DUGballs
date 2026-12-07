import * as THREE from 'three';
import { PITCH } from './types';

export interface GoalAssembly {
  group: THREE.Group;
  netMesh: THREE.Mesh;
  netBasePositions: Float32Array;
  rippleTimer: number;
  rippleOrigin: THREE.Vector3;
  side: 'left' | 'right';
}

export interface StadiumBundle {
  group: THREE.Group;
  leftGoal: GoalAssembly;
  rightGoal: GoalAssembly;
  triggerGoalRipple: (side: 'left' | 'right', worldImpact: THREE.Vector3) => void;
  triggerCelebration: (teamColorHex: number) => void;
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

function createPitchTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 2048;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Base vibrant stadium turf
  ctx.fillStyle = '#2d8a34';
  ctx.fillRect(0, 0, w, h);

  // Alternating mowed grass stripes (14 stripes across pitch length)
  const stripes = 14;
  const stripeW = w / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#32963a' : '#267d2e';
    ctx.fillRect(i * stripeW, 0, stripeW + 1, h);
  }

  // Subtle organic turf grain
  ctx.globalAlpha = 0.055;
  for (let i = 0; i < 9000; i++) {
    const gx = Math.random() * w;
    const gy = Math.random() * h;
    ctx.fillStyle = Math.random() > 0.5 ? '#c8ff8c' : '#0b3812';
    ctx.fillRect(gx, gy, 3, 2);
  }
  ctx.globalAlpha = 1;

  // Pitch line coordinates mapped from PITCH dimensions with small apron margin
  const padX = 70;
  const padY = 48;
  const fieldW = w - padX * 2;
  const fieldH = h - padY * 2;
  const sx = fieldW / (PITCH.HALF_LENGTH * 2);
  const sy = fieldH / (PITCH.HALF_WIDTH * 2);

  const toX = (worldX: number) => padX + (worldX + PITCH.HALF_LENGTH) * sx;
  const toY = (worldZ: number) => padY + (worldZ + PITCH.HALF_WIDTH) * sy;

  ctx.strokeStyle = 'rgba(248, 252, 255, 0.94)';
  ctx.fillStyle = 'rgba(248, 252, 255, 0.94)';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer boundary
  ctx.strokeRect(padX, padY, fieldW, fieldH);

  // Halfway line
  ctx.beginPath();
  ctx.moveTo(w / 2, padY);
  ctx.lineTo(w / 2, h - padY);
  ctx.stroke();

  // Center circle & spot
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 5.2 * sx, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 9, 0, Math.PI * 2);
  ctx.fill();

  // Penalty boxes, 6-yard boxes, penalty spots, penalty arcs
  const penLen = PITCH.PENALTY_AREA_LENGTH * sx;
  const penHalfW = PITCH.PENALTY_AREA_HALF_WIDTH * sy;
  const sixLen = 3.6 * sx;
  const sixHalfW = 4.6 * sy;

  // Left penalty area
  ctx.strokeRect(padX, h / 2 - penHalfW, penLen, penHalfW * 2);
  ctx.strokeRect(padX, h / 2 - sixHalfW, sixLen, sixHalfW * 2);
  const leftSpotX = toX(-PITCH.PENALTY_SPOT_X);
  ctx.beginPath();
  ctx.arc(leftSpotX, h / 2, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(leftSpotX, h / 2, 4.4 * sx, -0.78, 0.78);
  ctx.stroke();

  // Right penalty area
  ctx.strokeRect(w - padX - penLen, h / 2 - penHalfW, penLen, penHalfW * 2);
  ctx.strokeRect(w - padX - sixLen, h / 2 - sixHalfW, sixLen, sixHalfW * 2);
  const rightSpotX = toX(PITCH.PENALTY_SPOT_X);
  ctx.beginPath();
  ctx.arc(rightSpotX, h / 2, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(rightSpotX, h / 2, 4.4 * sx, Math.PI - 0.78, Math.PI + 0.78);
  ctx.stroke();

  // Corner arcs
  const cRad = 1.4 * sx;
  ctx.beginPath();
  ctx.arc(padX, padY, cRad, 0, Math.PI / 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w - padX, padY, cRad, Math.PI / 2, Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(padX, h - padY, cRad, -Math.PI / 2, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w - padX, h - padY, cRad, Math.PI, Math.PI * 1.5);
  ctx.stroke();

  // Slight wear mark near goal mouths
  const gradL = ctx.createRadialGradient(toX(-PITCH.HALF_LENGTH + 1.1), h / 2, 6, toX(-PITCH.HALF_LENGTH + 1.1), h / 2, 75);
  gradL.addColorStop(0, 'rgba(130, 108, 62, 0.22)');
  gradL.addColorStop(1, 'rgba(130, 108, 62, 0)');
  ctx.fillStyle = gradL;
  ctx.fillRect(padX, h / 2 - 90, 140, 180);

  const gradR = ctx.createRadialGradient(toX(PITCH.HALF_LENGTH - 1.1), h / 2, 6, toX(PITCH.HALF_LENGTH - 1.1), h / 2, 75);
  gradR.addColorStop(0, 'rgba(130, 108, 62, 0.22)');
  gradR.addColorStop(1, 'rgba(130, 108, 62, 0)');
  ctx.fillStyle = gradR;
  ctx.fillRect(w - padX - 140, h / 2 - 90, 140, 180);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

function createNetTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(248, 252, 255, 0.92)';
  ctx.lineWidth = 4;

  const step = 32;
  for (let i = -size; i <= size * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i, size);
    ctx.lineTo(i + size, 0);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 2.5);
  return tex;
}

function createBoardTexture(text: string, accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, '#0f1b2d');
  grad.addColorStop(0.5, '#172a45');
  grad.addColorStop(1, '#0f1b2d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 128);

  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 1024, 10);
  ctx.fillRect(0, 118, 1024, 10);

  ctx.font = '800 54px "Barlow Condensed", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 66);
  ctx.fillText(text, 768, 66);

  // Divider accents
  ctx.fillStyle = accentHex;
  ctx.fillRect(508, 26, 8, 76);
  ctx.fillRect(4, 26, 8, 76);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(4, 1);
  return tex;
}

function buildGoalAssembly(
  side: 'left' | 'right',
  netTexture: THREE.CanvasTexture,
  castShadow: boolean,
): GoalAssembly {
  const group = new THREE.Group();
  const dir = side === 'right' ? 1 : -1; // direction extending behind goal line
  const halfW = PITCH.GOAL_HALF_WIDTH;
  const height = PITCH.GOAL_HEIGHT;
  const depth = PITCH.GOAL_DEPTH;
  const postR = 0.095;

  const postMat = new THREE.MeshStandardMaterial({
    color: 0xf4f7fb,
    roughness: 0.24,
    metalness: 0.55,
  });
  const backFrameMat = new THREE.MeshStandardMaterial({
    color: side === 'left' ? 0xd93829 : 0x2266e8,
    roughness: 0.42,
    metalness: 0.35,
  });

  // 1-2. Front vertical posts
  const postGeo = new THREE.CylinderGeometry(postR, postR, height, 14);
  const leftPost = new THREE.Mesh(postGeo, postMat);
  leftPost.position.set(0, height / 2, -halfW);
  leftPost.castShadow = castShadow;
  group.add(leftPost);

  const rightPost = new THREE.Mesh(postGeo, postMat);
  rightPost.position.set(0, height / 2, halfW);
  rightPost.castShadow = castShadow;
  group.add(rightPost);

  // 3. Crossbar
  const barGeo = new THREE.CylinderGeometry(postR, postR, halfW * 2 + postR * 2, 14);
  barGeo.rotateX(Math.PI / 2);
  const crossbar = new THREE.Mesh(barGeo, postMat);
  crossbar.position.set(0, height, 0);
  crossbar.castShadow = castShadow;
  group.add(crossbar);

  // 4-5. Corner elbow spheres
  const elbowGeo = new THREE.SphereGeometry(postR * 1.15, 12, 12);
  for (const zSign of [-1, 1]) {
    const elbow = new THREE.Mesh(elbowGeo, postMat);
    elbow.position.set(0, height, zSign * halfW);
    group.add(elbow);
  }

  // 6-8. Back stanchions & ground anchor frame
  const sideBarGeo = new THREE.CylinderGeometry(0.055, 0.055, depth, 10);
  sideBarGeo.rotateZ(Math.PI / 2);
  for (const zSign of [-1, 1]) {
    const topStrut = new THREE.Mesh(sideBarGeo, backFrameMat);
    topStrut.position.set(dir * (depth * 0.42), height - 0.14, zSign * halfW);
    group.add(topStrut);

    const botStrut = new THREE.Mesh(sideBarGeo, backFrameMat);
    botStrut.position.set(dir * (depth * 0.5), 0.06, zSign * halfW);
    group.add(botStrut);

    // Diagonal rear support
    const diagLen = Math.hypot(depth * 0.18, height - 0.14);
    const diagGeo = new THREE.CylinderGeometry(0.05, 0.05, diagLen, 10);
    const diag = new THREE.Mesh(diagGeo, backFrameMat);
    diag.position.set(dir * (depth * 0.91), height / 2, zSign * halfW);
    diag.rotation.z = dir * -0.14;
    group.add(diag);
  }

  // Ground rear rail
  const rearBarGeo = new THREE.CylinderGeometry(0.06, 0.06, halfW * 2, 10);
  rearBarGeo.rotateX(Math.PI / 2);
  const rearBot = new THREE.Mesh(rearBarGeo, backFrameMat);
  rearBot.position.set(dir * depth, 0.06, 0);
  group.add(rearBot);

  const rearTop = new THREE.Mesh(rearBarGeo, backFrameMat);
  rearTop.position.set(dir * (depth * 0.84), height - 0.14, 0);
  group.add(rearTop);

  // 9. Procedural deformable back net + side & top nets
  const netMat = new THREE.MeshStandardMaterial({
    map: netTexture,
    transparent: true,
    opacity: 0.86,
    side: THREE.DoubleSide,
    roughness: 0.85,
    metalness: 0.0,
    depthWrite: false,
  });

  // Back net plane (subdivided for dynamic goal ripple)
  const backNetGeo = new THREE.PlaneGeometry(halfW * 2, height - 0.1, 16, 10);
  backNetGeo.rotateY(side === 'right' ? -Math.PI / 2 : Math.PI / 2);
  const netMesh = new THREE.Mesh(backNetGeo, netMat);
  netMesh.position.set(dir * (depth * 0.92), height * 0.5, 0);
  group.add(netMesh);

  // Side nets & top roof net
  const sideNetGeo = new THREE.PlaneGeometry(depth * 0.92, height - 0.1);
  for (const zSign of [-1, 1]) {
    const sNet = new THREE.Mesh(sideNetGeo, netMat);
    sNet.position.set(dir * (depth * 0.46), height * 0.5, zSign * halfW);
    group.add(sNet);
  }
  const topNetGeo = new THREE.PlaneGeometry(depth * 0.86, halfW * 2);
  topNetGeo.rotateX(Math.PI / 2);
  const topNet = new THREE.Mesh(topNetGeo, netMat);
  topNet.position.set(dir * (depth * 0.43), height - 0.06, 0);
  group.add(topNet);

  group.position.set(side === 'right' ? PITCH.HALF_LENGTH : -PITCH.HALF_LENGTH, 0, 0);

  const baseCopy = new Float32Array(backNetGeo.attributes.position.array);

  return {
    group,
    netMesh,
    netBasePositions: baseCopy,
    rippleTimer: 0,
    rippleOrigin: new THREE.Vector3(),
    side,
  };
}

export function createStadium(maxAnisotropy: number, castShadow: boolean): StadiumBundle {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Expansive surrounding green stadium meadow so there's zero floating void
  const outerGroundGeo = new THREE.CircleGeometry(180, 48);
  outerGroundGeo.rotateX(-Math.PI / 2);
  const outerGroundMat = new THREE.MeshStandardMaterial({
    color: 0x3b7a38,
    roughness: 0.94,
    metalness: 0.0,
  });
  const outerGround = new THREE.Mesh(outerGroundGeo, outerGroundMat);
  outerGround.position.y = -0.14;
  outerGround.receiveShadow = true;
  group.add(outerGround);
  disposables.push(outerGroundGeo, outerGroundMat);

  // Running track / stadium apron surrounding turf
  const apronGeo = new THREE.PlaneGeometry(PITCH.HALF_LENGTH * 2 + 16, PITCH.HALF_WIDTH * 2 + 14);
  apronGeo.rotateX(-Math.PI / 2);
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0x1e5c4a,
    roughness: 0.82,
    metalness: 0.04,
  });
  const apron = new THREE.Mesh(apronGeo, apronMat);
  apron.position.y = -0.05;
  apron.receiveShadow = true;
  group.add(apron);
  disposables.push(apronGeo, apronMat);

  // 2. Main Football Pitch
  const pitchTex = createPitchTexture(maxAnisotropy);
  const pitchW = PITCH.HALF_LENGTH * 2 + 4.4;
  const pitchD = PITCH.HALF_WIDTH * 2 + 3.8;
  const pitchGeo = new THREE.PlaneGeometry(pitchW, pitchD);
  pitchGeo.rotateX(-Math.PI / 2);
  const pitchMat = new THREE.MeshStandardMaterial({
    map: pitchTex,
    roughness: 0.86,
    metalness: 0.0,
  });
  const pitchMesh = new THREE.Mesh(pitchGeo, pitchMat);
  pitchMesh.position.y = 0;
  pitchMesh.receiveShadow = true;
  group.add(pitchMesh);
  disposables.push(pitchTex, pitchGeo, pitchMat);

  // 3. Composite Goals (Left & Right)
  const netTex = createNetTexture();
  disposables.push(netTex);
  const leftGoal = buildGoalAssembly('left', netTex, castShadow);
  const rightGoal = buildGoalAssembly('right', netTex, castShadow);
  group.add(leftGoal.group, rightGoal.group);

  // 4. Four Corner Flags (fluttering in breeze)
  const flagMeshes: THREE.Mesh[] = [];
  const poleGeo = new THREE.CylinderGeometry(0.032, 0.032, 1.45, 8);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.2 });
  const flagGeo = new THREE.PlaneGeometry(0.58, 0.36, 4, 2);
  flagGeo.translate(0.29, 0, 0);
  const flagMatHome = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    side: THREE.DoubleSide,
    roughness: 0.65,
  });
  const corners: Array<[number, number]> = [
    [-PITCH.HALF_LENGTH, -PITCH.HALF_WIDTH],
    [-PITCH.HALF_LENGTH, PITCH.HALF_WIDTH],
    [PITCH.HALF_LENGTH, -PITCH.HALF_WIDTH],
    [PITCH.HALF_LENGTH, PITCH.HALF_WIDTH],
  ];
  corners.forEach(([cx, cz]) => {
    const cornerGroup = new THREE.Group();
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.y = 0.725;
    cornerGroup.add(pole);
    const flag = new THREE.Mesh(flagGeo, flagMatHome);
    flag.position.set(0, 1.24, 0);
    cornerGroup.add(flag);
    cornerGroup.position.set(cx, 0, cz);
    group.add(cornerGroup);
    flagMeshes.push(flag);
  });
  disposables.push(poleGeo, poleMat, flagGeo, flagMatHome);

  // 5. Perimeter LED Advertising Boards (North & Behind Goals)
  const boardTex = createBoardTexture('DUGBALLS 3D  ★  STADIUM CUP', '#f59e0b');
  const boardMat = new THREE.MeshStandardMaterial({
    map: boardTex,
    roughness: 0.35,
    metalness: 0.15,
    emissive: new THREE.Color(0x0c1e38),
    emissiveIntensity: 0.45,
  });
  const northBoardGeo = new THREE.BoxGeometry(PITCH.HALF_LENGTH * 2 + 6, 1.05, 0.32);
  const northBoard = new THREE.Mesh(northBoardGeo, boardMat);
  northBoard.position.set(0, 0.52, -PITCH.HALF_WIDTH - 3.6);
  group.add(northBoard);

  const sideBoardGeo = new THREE.BoxGeometry(0.32, 1.05, PITCH.HALF_WIDTH * 2 + 4);
  const westBoard = new THREE.Mesh(sideBoardGeo, boardMat);
  westBoard.position.set(-PITCH.HALF_LENGTH - 5.2, 0.52, 0);
  group.add(westBoard);
  const eastBoard = new THREE.Mesh(sideBoardGeo, boardMat);
  eastBoard.position.set(PITCH.HALF_LENGTH + 5.2, 0.52, 0);
  group.add(eastBoard);
  disposables.push(boardTex, boardMat, northBoardGeo, sideBoardGeo);

  // 6. Multi-tiered Grandstands (North main stand + East & West end stands)
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xdbe3ec, roughness: 0.78, metalness: 0.06 });
  const darkSeatBaseMat = new THREE.MeshStandardMaterial({ color: 0x1c2b3d, roughness: 0.68, metalness: 0.1 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.35, metalness: 0.28 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x3b4d63, roughness: 0.35, metalness: 0.72 });
  disposables.push(concreteMat, darkSeatBaseMat, roofMat, steelMat);

  // North main stand (6 stepped tiers + curved canopy roof)
  const tiers = 6;
  for (let t = 0; t < tiers; t++) {
    const tierGeo = new THREE.BoxGeometry(62, 1.05, 1.85);
    const tierMesh = new THREE.Mesh(tierGeo, t % 2 === 0 ? concreteMat : darkSeatBaseMat);
    tierMesh.position.set(0, 0.7 + t * 0.95, -PITCH.HALF_WIDTH - 6.0 - t * 1.65);
    tierMesh.receiveShadow = true;
    group.add(tierMesh);
    disposables.push(tierGeo);
  }

  // Stand rear wall & sweeping stadium roof
  const backWallGeo = new THREE.BoxGeometry(63, 7.6, 0.6);
  const backWall = new THREE.Mesh(backWallGeo, concreteMat);
  backWall.position.set(0, 4.2, -PITCH.HALF_WIDTH - 16.0);
  group.add(backWall);

  const roofGeo = new THREE.BoxGeometry(64, 0.45, 12.5);
  const roof = new THREE.Mesh(roofGeo, roofMat);
  roof.position.set(0, 10.6, -PITCH.HALF_WIDTH - 10.6);
  roof.rotation.x = 0.12;
  group.add(roof);
  disposables.push(backWallGeo, roofGeo);

  // Roof support pillars
  const roofPillarGeo = new THREE.CylinderGeometry(0.24, 0.3, 10.6, 10);
  for (let x = -28; x <= 28; x += 14) {
    const pillar = new THREE.Mesh(roofPillarGeo, steelMat);
    pillar.position.set(x, 5.3, -PITCH.HALF_WIDTH - 15.6);
    group.add(pillar);
  }
  disposables.push(roofPillarGeo);

  // East & West End Stands (4 tiers each, behind both goals)
  for (const xSign of [-1, 1]) {
    for (let t = 0; t < 4; t++) {
      const endTierGeo = new THREE.BoxGeometry(1.75, 0.95, 36);
      const endTier = new THREE.Mesh(endTierGeo, t % 2 === 0 ? concreteMat : darkSeatBaseMat);
      endTier.position.set(xSign * (PITCH.HALF_LENGTH + 7.2 + t * 1.6), 0.65 + t * 0.9, 0);
      group.add(endTier);
      disposables.push(endTierGeo);
    }
    const endWallGeo = new THREE.BoxGeometry(0.6, 5.2, 37);
    const endWall = new THREE.Mesh(endWallGeo, concreteMat);
    endWall.position.set(xSign * (PITCH.HALF_LENGTH + 13.8), 2.8, 0);
    group.add(endWall);
    disposables.push(endWallGeo);
  }

  // 7. Four Stadium Floodlight Towers (Composite multi-part masts)
  const mastGeo = new THREE.CylinderGeometry(0.32, 0.62, 20, 10);
  const lightBoxGeo = new THREE.BoxGeometry(4.2, 2.2, 0.7);
  const lampPanelGeo = new THREE.PlaneGeometry(3.8, 1.8);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc });
  const floodPos: Array<[number, number]> = [
    [-PITCH.HALF_LENGTH - 11, -PITCH.HALF_WIDTH - 11],
    [PITCH.HALF_LENGTH + 11, -PITCH.HALF_WIDTH - 11],
    [-PITCH.HALF_LENGTH - 11, PITCH.HALF_WIDTH + 10],
    [PITCH.HALF_LENGTH + 11, PITCH.HALF_WIDTH + 10],
  ];
  floodPos.forEach(([fx, fz]) => {
    const tower = new THREE.Group();
    const mast = new THREE.Mesh(mastGeo, steelMat);
    mast.position.y = 10;
    tower.add(mast);

    const headGroup = new THREE.Group();
    headGroup.position.y = 20.2;
    const housing = new THREE.Mesh(lightBoxGeo, steelMat);
    headGroup.add(housing);
    const lamp = new THREE.Mesh(lampPanelGeo, lampMat);
    lamp.position.z = 0.37;
    headGroup.add(lamp);
    headGroup.lookAt(-fx, 0, -fz);
    tower.add(headGroup);

    tower.position.set(fx, 0, fz);
    group.add(tower);
  });
  disposables.push(mastGeo, lightBoxGeo, lampPanelGeo, lampMat);

  // 8. Instanced Animated Stadium Crowd (Mii-style torsos + heads in team colors)
  const spectatorSlots: Array<{ x: number; y: number; z: number; phase: number; team: number }> = [];
  // North stand crowd
  for (let t = 0; t < tiers; t++) {
    for (let x = -28; x <= 28; x += 1.45) {
      if (Math.random() < 0.14) continue;
      spectatorSlots.push({
        x: x + (Math.random() - 0.5) * 0.35,
        y: 1.25 + t * 0.95,
        z: -PITCH.HALF_WIDTH - 5.9 - t * 1.65,
        phase: Math.random() * Math.PI * 2,
        team: x < 0 ? 0 : 1,
      });
    }
  }
  // West & East stand crowds
  for (const xSign of [-1, 1]) {
    for (let t = 0; t < 4; t++) {
      for (let z = -15.5; z <= 15.5; z += 1.55) {
        if (Math.random() < 0.18) continue;
        spectatorSlots.push({
          x: xSign * (PITCH.HALF_LENGTH + 7.1 + t * 1.6),
          y: 1.15 + t * 0.9,
          z: z + (Math.random() - 0.5) * 0.35,
          phase: Math.random() * Math.PI * 2,
          team: xSign < 0 ? 0 : 1,
        });
      }
    }
  }

  const crowdCount = spectatorSlots.length;
  const bodyGeo = new THREE.CylinderGeometry(0.24, 0.32, 0.78, 8);
  const bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.02 });
  const crowdBodies = new THREE.InstancedMesh(bodyGeo, bodyMat, crowdCount);
  crowdBodies.frustumCulled = false;

  const headGeo = new THREE.SphereGeometry(0.24, 8, 8);
  const headMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.02 });
  const crowdHeads = new THREE.InstancedMesh(headGeo, headMat, crowdCount);
  crowdHeads.frustumCulled = false;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const homePalette = [0xe53935, 0xf59e0b, 0xff7043, 0xfafafa];
  const awayPalette = [0x2563eb, 0x38bdf8, 0x1d4ed8, 0xf8fafc];
  const skinTones = [0xffdfc4, 0xf5c9a4, 0xe0a87c, 0xc68658];

  spectatorSlots.forEach((s, idx) => {
    dummy.position.set(s.x, s.y + 0.39, s.z);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    crowdBodies.setMatrixAt(idx, dummy.matrix);

    const pal = s.team === 0 ? homePalette : awayPalette;
    color.setHex(pal[idx % pal.length]);
    crowdBodies.setColorAt(idx, color);

    dummy.position.set(s.x, s.y + 0.98, s.z);
    dummy.updateMatrix();
    crowdHeads.setMatrixAt(idx, dummy.matrix);
    color.setHex(skinTones[idx % skinTones.length]);
    crowdHeads.setColorAt(idx, color);
  });
  crowdBodies.instanceMatrix.needsUpdate = true;
  crowdHeads.instanceMatrix.needsUpdate = true;
  if (crowdBodies.instanceColor) crowdBodies.instanceColor.needsUpdate = true;
  if (crowdHeads.instanceColor) crowdHeads.instanceColor.needsUpdate = true;
  crowdBodies.computeBoundingSphere();
  crowdHeads.computeBoundingSphere();
  group.add(crowdBodies, crowdHeads);
  disposables.push(bodyGeo, bodyMat, headGeo, headMat);

  // 9. Perimeter Trees & Natural Horizon Ring (Instanced foliage with tint variation)
  const treePositions: Array<{ x: number; z: number; scale: number }> = [];
  for (let i = 0; i < 42; i++) {
    const angle = (i / 42) * Math.PI * 2;
    const dist = 54 + (i % 3) * 8 + Math.sin(i * 3.1) * 4;
    const tx = Math.cos(angle) * dist * 1.15;
    const tz = Math.sin(angle) * dist * 0.85;
    // Keep camera south vista clean
    if (tz > 24 && Math.abs(tx) < 34) continue;
    treePositions.push({ x: tx, z: tz, scale: 0.85 + (i % 5) * 0.1 });
  }
  const trunkGeo = new THREE.CylinderGeometry(0.35, 0.55, 3.2, 7);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.9 });
  const canopyGeo = new THREE.DodecahedronGeometry(2.4, 1);
  const canopyMat = new THREE.MeshStandardMaterial({ roughness: 0.84, metalness: 0.0 });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
  const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, treePositions.length);
  const leafPalette = [0x2e7d32, 0x388e3c, 0x43a047, 0x256b29];
  treePositions.forEach((tp, idx) => {
    dummy.position.set(tp.x, 1.5 * tp.scale, tp.z);
    dummy.scale.set(tp.scale, tp.scale, tp.scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(tp.x, 4.1 * tp.scale, tp.z);
    dummy.scale.set(tp.scale * 1.1, tp.scale * 0.95, tp.scale * 1.1);
    dummy.updateMatrix();
    canopies.setMatrixAt(idx, dummy.matrix);
    color.setHex(leafPalette[idx % leafPalette.length]);
    canopies.setColorAt(idx, color);
  });
  trunks.instanceMatrix.needsUpdate = true;
  canopies.instanceMatrix.needsUpdate = true;
  if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
  trunks.computeBoundingSphere();
  canopies.computeBoundingSphere();
  group.add(trunks, canopies);
  disposables.push(trunkGeo, trunkMat, canopyGeo, canopyMat);

  let celebrationTimer = 0;
  const celebrationColor = new THREE.Color(0xf59e0b);
  const defaultEmissive = new THREE.Color(0x0c1e38);
  const _animDummy = new THREE.Object3D();

  const animateNet = (goal: GoalAssembly, dt: number) => {
    if (goal.rippleTimer <= 0) return;
    goal.rippleTimer = Math.max(0, goal.rippleTimer - dt);
    const pos = goal.netMesh.geometry.attributes.position as THREE.BufferAttribute;
    const base = goal.netBasePositions;
    const amp = Math.min(1, goal.rippleTimer * 1.2) * 0.55;
    const dir = goal.side === 'right' ? 1 : -1;
    const phase = (1.4 - goal.rippleTimer) * 18;
    for (let i = 0; i < pos.count; i++) {
      const bx = base[i * 3];
      const by = base[i * 3 + 1];
      const bz = base[i * 3 + 2];
      // Pin edges of net
      const zNorm = 1 - Math.min(1, Math.abs(bz) / PITCH.GOAL_HALF_WIDTH);
      const yNorm = 1 - Math.min(1, Math.abs(by) / (PITCH.GOAL_HEIGHT * 0.5));
      const edgeWeight = Math.max(0, zNorm * yNorm);
      const wave = Math.sin(phase - Math.hypot(bz, by) * 1.8) * amp * edgeWeight;
      pos.setXYZ(i, bx + dir * Math.abs(wave) * 1.2 + wave * 0.35, by, bz);
    }
    pos.needsUpdate = true;
  };

  return {
    group,
    leftGoal,
    rightGoal,
    triggerGoalRipple(side, worldImpact) {
      const target = side === 'left' ? leftGoal : rightGoal;
      target.rippleTimer = 1.4;
      target.rippleOrigin.copy(worldImpact);
    },
    triggerCelebration(teamColorHex) {
      celebrationTimer = 3.2;
      celebrationColor.setHex(teamColorHex);
    },
    update(dt, elapsed) {
      // Scroll LED hoarding gently
      boardTex.offset.x = (elapsed * 0.08) % 1;

      // Celebration flash on LED boards
      if (celebrationTimer > 0) {
        celebrationTimer = Math.max(0, celebrationTimer - dt);
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 16);
        boardMat.emissive.copy(celebrationColor);
        boardMat.emissiveIntensity = 0.35 + pulse * 0.9;
      } else {
        boardMat.emissive.copy(defaultEmissive);
        boardMat.emissiveIntensity = 0.4;
      }

      // Flutter corner flags
      for (let i = 0; i < flagMeshes.length; i++) {
        flagMeshes[i].rotation.y = Math.sin(elapsed * 4.5 + i * 1.2) * 0.25;
      }

      // Ripple goal nets on impact
      animateNet(leftGoal, dt);
      animateNet(rightGoal, dt);

      // Animate crowd excitement (light ambient bobbing, energetic jumps during goals)
      const excitement = celebrationTimer > 0 ? 0.42 : 0.05;
      const speed = celebrationTimer > 0 ? 11 : 2.6;
      for (let i = 0; i < crowdCount; i++) {
        const s = spectatorSlots[i];
        const hop = Math.abs(Math.sin(elapsed * speed + s.phase)) * excitement;
        _animDummy.position.set(s.x, s.y + 0.39 + hop, s.z);
        _animDummy.scale.set(1, 1, 1);
        _animDummy.updateMatrix();
        crowdBodies.setMatrixAt(i, _animDummy.matrix);

        _animDummy.position.set(s.x, s.y + 0.98 + hop, s.z);
        _animDummy.updateMatrix();
        crowdHeads.setMatrixAt(i, _animDummy.matrix);
      }
      crowdBodies.instanceMatrix.needsUpdate = true;
      crowdHeads.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      disposables.forEach((d) => d.dispose());
    },
  };
}
