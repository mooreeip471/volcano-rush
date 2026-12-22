// Volcano Rush — kart racing on the rim of fire.
// Eight karts, three laps around an erupting volcano. Drift through the
// hairpins to charge a magma boost, grab item boxes for magma balls, ash
// clouds and boosts, and cross the arch first. Pseudo-3D road, canvas 2D,
// every sound synthesised, no network, no assets.

import { SEG_LEN, ROAD_W, RUMBLE, TOTAL_LAPS, buildTrack, segmentAt, curveAhead, mulberry32 } from './track.js';
import { drawKart, drawItemIcon, drawItemBox, drawDecor, rr, shade } from './art.js';
import { Sfx } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');
const seed = Number(params.get('seed') || 7);
const rng = mulberry32(seed * 7919 + 13);
const sfx = new Sfx();

const track = buildTrack();
const MAX_SPEED = 11500;
const CAM_H = 1150;
const DRAW_DIST = 105;
const ITEM_NAMES = { magma: 'Magma Ball', ash: 'Ash Cloud', boost: 'Magma Boost' };

const RACER_DEFS = [
  { name: 'YOU', color: '#ff5a1f', suit: '#0e7c86', helmet: '#ffd21f' },
  { name: 'KIRA', color: '#12b5cb', suit: '#173a5e', helmet: '#f5f0e6' },
  { name: 'BRUNO', color: '#e83e8c', suit: '#3d1454', helmet: '#12b5cb' },
  { name: 'SABLE', color: '#7ac74f', suit: '#274d1d', helmet: '#241423' },
  { name: 'ONYX', color: '#7b4fd0', suit: '#1d1430', helmet: '#e83e8c' },
  { name: 'PETRA', color: '#ffc21f', suit: '#7a4a00', helmet: '#e63c00' },
  { name: 'RUE', color: '#3f7de0', suit: '#12294d', helmet: '#f5f0e6' },
  { name: 'TAZ', color: '#f2ede4', suit: '#8c1d18', helmet: '#ff5a1f' },
];
// Grid slots front to back; the player starts sixth and has to fight through.
const GRID_ORDER = [1, 2, 3, 4, 5, 0, 6, 7];

let W = 1280, H = 800, DPR = 1;
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
}
window.addEventListener('resize', resize);
resize();

const game = {
  state: 'title',           // title | countdown | race | results
  paused: false,
  time: 0,                  // wall-clock-ish animation time
  raceTime: 0,
  countdown: 0,
  countdownStage: 4,
  finishTimer: -1,
  message: null,            // { text, sub, t, dur, color }
  racers: [],
  projectiles: [],
  clouds: [],
  worldParticles: [],
  screenParticles: [],
  itemRespawn: new Map(),   // segment index -> seconds until boxes return
  skyOff: 0,
  shake: 0,
  cameraDepth: 0.84,
  autopilot: false,
  stats: { itemsPicked: 0, itemsUsed: 0, driftBoosts: 0, spins: 0, positionChanges: 0 },
  frame: 0,
};
const player = () => game.racers[0];

function makeRacer(defIndex) {
  const def = RACER_DEFS[defIndex];
  return {
    defIndex, name: def.name, color: def.color, suit: def.suit, helmet: def.helmet,
    isPlayer: defIndex === 0,
    x: 0, z: 0, prevZ: 0, speed: 0, steerVis: 0,
    skill: defIndex === 0 ? 1 : 0.912 + ((defIndex * 37) % 10) * 0.0052,
    lanePhase: defIndex * 1.7,
    item: null, roulette: 0, itemTimer: 0,
    boostTimer: 0, boostPower: 0, spinTimer: 0, spinAngle: 0,
    driftDir: 0, driftCharge: 0, drifting: false,
    finishTime: null, position: defIndex + 1,
    lapStart: 0, lapTimes: [], bestLap: null,
  };
}

function resetRace() {
  game.racers = RACER_DEFS.map((_, i) => makeRacer(i));
  GRID_ORDER.forEach((racerIndex, slot) => {
    const racer = game.racers[racerIndex];
    const row = Math.floor(slot / 2);
    racer.z = -700 - row * 800 - (slot % 2) * 160;
    racer.prevZ = racer.z;
    racer.x = slot % 2 === 0 ? -0.42 : 0.42;
  });
  game.projectiles = [];
  game.clouds = [];
  game.worldParticles = [];
  game.screenParticles = [];
  game.itemRespawn = new Map();
  game.raceTime = 0;
  game.finishTimer = -1;
  game.message = null;
  game.paused = false;
  game.stats = { itemsPicked: 0, itemsUsed: 0, driftBoosts: 0, spins: 0, positionChanges: 0 };
  updatePositions();
}

function showMessage(text, sub = '', dur = 2.2, color = '#ffb300') {
  game.message = { text, sub, t: 0, dur, color };
  statusEl.textContent = sub ? `${text}. ${sub}` : text;
}

function standings() {
  return [...game.racers].sort((a, b) => {
    if (a.finishTime !== null && b.finishTime !== null) return a.finishTime - b.finishTime;
    if (a.finishTime !== null) return -1;
    if (b.finishTime !== null) return 1;
    return b.z - a.z;
  });
}

function updatePositions() {
  const order = standings();
  order.forEach((racer, i) => {
    if (racer.isPlayer && racer.position !== i + 1 && game.state === 'race' && game.raceTime > 2) {
      game.stats.positionChanges++;
    }
    racer.position = i + 1;
  });
  return order;
}

const lapOf = (racer) => Math.max(1, Math.min(TOTAL_LAPS, Math.floor(racer.z / track.trackLength) + 1));
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][n] || 'th');
function fmtTime(t) {
  if (t === null || t === undefined) return '--:--.-';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

// ---------------------------------------------------------------- input
const keys = new Set();
const mouse = { x: -1, y: -1 };
let buttons = [];

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  sfx.ensure();
  if (e.code === 'Enter') {
    if (game.state === 'title') startCountdown();
    else if (game.state === 'results') startCountdown();
  } else if (e.code === 'Space' || e.code === 'KeyX') {
    if (game.state === 'race' && !game.paused) useItem(player());
  } else if (e.code === 'KeyP' || e.code === 'Escape') {
    if (game.state === 'race' || game.state === 'countdown') game.paused = !game.paused;
  } else if (e.code === 'KeyM') {
    sfx.setMuted(!sfx.muted);
  } else if (e.code === 'KeyR') {
    if (game.state !== 'title') startCountdown();
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
canvas.addEventListener('click', (e) => {
  sfx.ensure();
  for (const b of buttons) {
    if (e.clientX >= b.x && e.clientX <= b.x + b.w && e.clientY >= b.y && e.clientY <= b.y + b.h) {
      b.action();
      return;
    }
  }
});

function readInput() {
  if (game.autopilot) return autopilotInput();
  const left = keys.has('ArrowLeft') || keys.has('KeyA');
  const right = keys.has('ArrowRight') || keys.has('KeyD');
  return {
    steer: (right ? 1 : 0) - (left ? 1 : 0),
    gas: keys.has('ArrowUp') || keys.has('KeyW'),
    brake: keys.has('ArrowDown') || keys.has('KeyS'),
    drift: keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('KeyC'),
  };
}

function autopilotInput() {
  const p = player();
  const curve = curveAhead(track, p.z, 16);
  let targetX = Math.max(-0.6, Math.min(0.6, -curve * 0.11));
  for (const other of game.racers) {
    if (other === p) continue;
    const dz = other.z - p.z;
    if (dz > 0 && dz < 1600 && Math.abs(other.x - p.x) < 0.45) {
      targetX = Math.max(-0.85, Math.min(0.85, other.x + (p.x >= other.x ? 0.62 : -0.62)));
    }
  }
  return {
    steer: Math.max(-1, Math.min(1, (targetX - p.x) * 2.4)),
    gas: true,
    brake: false,
    drift: Math.abs(curve) > 3.1 && p.speed > MAX_SPEED * 0.55,
  };
}

function enterTitle() {
  resetRace();
  for (const racer of game.racers) { racer.z -= 1700; racer.prevZ = racer.z; }
  game.state = 'title';
}

function startCountdown() {
  resetRace();
  game.state = 'countdown';
  game.countdown = 3.6;
  game.countdownStage = 4;
  statusEl.textContent = 'Volcano Rush. Race starting. Three laps around the volcano.';
}

// ---------------------------------------------------------------- items
function grantItem(racer) {
  const pos = racer.position;
  const roll = rng();
  let item;
  if (pos === 1) item = roll < 0.5 ? 'ash' : 'boost';
  else if (pos <= 3) item = roll < 0.4 ? 'magma' : roll < 0.7 ? 'ash' : 'boost';
  else if (pos <= 6) item = roll < 0.45 ? 'magma' : roll < 0.85 ? 'boost' : 'ash';
  else item = roll < 0.55 ? 'boost' : 'magma';
  if (racer.isPlayer) {
    racer.roulette = 0.75;
    racer.pendingItem = item;
    sfx.pickup();
  } else {
    racer.item = item;
    racer.itemTimer = 1.3 + rng() * 3.4;
  }
  if (racer.isPlayer) game.stats.itemsPicked++;
}

function useItem(racer) {
  if (!racer.item || racer.spinTimer > 0) return;
  const item = racer.item;
  racer.item = null;
  if (racer.isPlayer) game.stats.itemsUsed++;
  if (item === 'magma') {
    game.projectiles.push({
      z: racer.z + 520, x: racer.x, owner: racer,
      speed: Math.max(racer.speed, 9500) + 4300, life: 2.4,
    });
    if (racer.isPlayer) sfx.shoot();
  } else if (item === 'ash') {
    game.clouds.push({ z: racer.z - 520, x: racer.x, owner: racer, age: 0 });
    if (racer.isPlayer) sfx.drop();
  } else if (item === 'boost') {
    racer.boostTimer = Math.max(racer.boostTimer, 1.5);
    racer.boostPower = 1;
    if (racer.isPlayer) sfx.boost();
  }
}

function spinOut(racer, byPlayer) {
  if (racer.spinTimer > 0) return;
  racer.spinTimer = 1.35;
  racer.spinAngle = 0;
  racer.boostTimer = 0;
  game.stats.spins++;
  spawnWorldBurst(racer.z, racer.x, 26, ['#ffb300', '#ff5a00', '#fff3c4', '#8d8496']);
  if (racer.isPlayer) {
    game.shake = Math.max(game.shake, 0.55);
    showMessage('SPUN OUT!', 'Ash and magma are not your friends', 1.6, '#ff5a1f');
    sfx.hit();
  } else if (byPlayer) {
    showMessage(`${racer.name} SPINS!`, 'Direct hit', 1.4, '#7ac74f');
    sfx.hit();
  }
}

// ---------------------------------------------------------------- particles
function spawnWorldBurst(z, x, count, colors, power = 1) {
  for (let i = 0; i < count; i++) {
    game.worldParticles.push({
      z: z + (rng() - 0.5) * 300, x: x + (rng() - 0.5) * 0.3,
      h: 120 + rng() * 260,
      vz: (rng() - 0.5) * 1600 * power, vx: (rng() - 0.5) * 1.6 * power,
      vh: 500 + rng() * 1100 * power,
      life: 0.5 + rng() * 0.7, maxLife: 1.2,
      color: colors[Math.floor(rng() * colors.length)],
      size: 60 + rng() * 130,
    });
  }
}

function spawnScreen(x, y, vx, vy, life, color, size, grav = 0) {
  game.screenParticles.push({ x, y, vx, vy, life, maxLife: life, color, size, grav });
}

const ashFall = Array.from({ length: 80 }, () => ({
  x: rng(), y: rng(), s: 0.6 + rng() * 1.8, drift: rng() * 6.28,
}));

// ---------------------------------------------------------------- update
function updatePlayer(dt) {
  const p = player();
  const input = readInput();
  const seg = segmentAt(track, p.z);
  const speedPercent = Math.abs(p.speed) / MAX_SPEED;
  p.steerVis += (input.steer - p.steerVis) * Math.min(1, dt * 10);

  const boosting = p.boostTimer > 0;
  const topSpeed = MAX_SPEED * (boosting ? 1 + 0.34 * p.boostPower : 1);
  const offRoad = Math.abs(p.x) > 1.08;
  const inLava = Math.abs(p.x) > 1.62;

  if (p.spinTimer > 0) {
    p.speed -= p.speed * 2.4 * dt;
  } else if (input.gas) {
    p.speed += 5600 * dt * (1 - p.speed / (topSpeed * 1.12)) + (boosting ? 4200 * dt : 0);
  } else if (input.brake) {
    p.speed -= (p.speed > 200 ? 9800 : 2600) * dt;
  } else {
    p.speed -= 1500 * dt;
  }
  if (offRoad && p.speed > MAX_SPEED * (inLava ? 0.3 : 0.44)) {
    p.speed -= (inLava ? 8200 : 5600) * dt;
    if (inLava) {
      game.shake = Math.max(game.shake, 0.3);
      if (rng() < 0.7) spawnWorldBurst(p.z - 200, p.x, 2, ['#ff5a00', '#ffb300'], 0.7);
    } else if (rng() < 0.5) {
      spawnWorldBurst(p.z - 200, p.x, 1, ['#8d8496', '#5c4a63'], 0.5);
    }
  }
  p.speed = Math.max(-1900, Math.min(topSpeed, p.speed));

  // Steering and the centrifugal push that throws you wide in fast bends.
  const steerRate = 2.35 * Math.min(1, speedPercent * 1.7) * (p.drifting ? 1.45 : 1);
  if (p.spinTimer <= 0) {
    p.x += input.steer * steerRate * dt * (p.speed < 0 ? -1 : 1);
    p.x -= dt * 2.2 * speedPercent * speedPercent * seg.curve * 0.30;
  }
  p.x = Math.max(-2.45, Math.min(2.45, p.x));

  // Drift: hold Shift while steering at speed to charge, release for boost.
  const wantDrift = input.drift && input.steer !== 0 && p.speed > MAX_SPEED * 0.42 && p.spinTimer <= 0;
  if (wantDrift) {
    if (!p.drifting) { p.drifting = true; p.driftDir = Math.sign(input.steer); p.driftCharge = 0; }
    if (Math.sign(input.steer) === p.driftDir) p.driftCharge = Math.min(1.8, p.driftCharge + dt);
    p.speed -= 620 * dt;
    const kartY = H - 44;
    for (let i = 0; i < 3; i++) {
      spawnScreen(
        W / 2 - p.driftDir * 120 + (rng() - 0.5) * 60, kartY - 8,
        -p.driftDir * (120 + rng() * 260), -40 - rng() * 160,
        0.35 + rng() * 0.3,
        p.driftCharge > 1.1 ? '#fff3c4' : p.driftCharge > 0.55 ? '#ffb300' : '#ff5a00',
        2.5 + rng() * 3.5, 500,
      );
    }
    if (rng() < 0.8) {
      spawnScreen(W / 2 - p.driftDir * 130, kartY - 16, -p.driftDir * 60, -70,
        0.7, 'rgba(180,170,190,0.5)', 13 + rng() * 16, -60);
    }
  } else if (p.drifting) {
    p.drifting = false;
    if (p.driftCharge > 0.4) {
      p.boostTimer = Math.max(p.boostTimer, 0.45 + p.driftCharge * 0.55);
      p.boostPower = Math.max(p.boostPower, 0.8);
      game.stats.driftBoosts++;
      sfx.boost();
    }
    p.driftCharge = 0;
  }

  p.prevZ = p.z;
  p.z += p.speed * dt;
  game.skyOff += seg.curve * speedPercent * dt * 0.55;

  if (boosting && rng() < 0.9) {
    spawnScreen(W / 2 + (rng() - 0.5) * W * 0.9, rng() * H * 0.8,
      (rng() - 0.5) * 120, 500 + rng() * 500, 0.28, 'rgba(255,200,120,0.55)', 2.4);
  }
  sfx.update(Math.abs(p.speed) / MAX_SPEED, p.drifting, game.state === 'race');
}

function updateAI(racer, dt) {
  const curve = curveAhead(track, racer.z, 16);
  const p = player();
  let target = MAX_SPEED * racer.skill;
  target *= 1 - Math.min(0.34, Math.abs(curve) * 0.043 * (1.15 - racer.skill));
  // Gentle rubber-banding keeps the pack honest but beatable.
  const gap = p.z - racer.z;
  target *= 1 + Math.max(-0.032, Math.min(0.045, gap / 900000));
  if (racer.boostTimer > 0) target = MAX_SPEED * (1 + 0.3 * racer.boostPower);
  if (racer.spinTimer > 0) target = MAX_SPEED * 0.16;
  if (racer.finishTime !== null) target = MAX_SPEED * 0.55;

  const accel = racer.speed < target ? 3900 : 7200;
  racer.speed += Math.max(-accel * dt, Math.min(accel * dt, target - racer.speed));

  // Racing line: hug the inside of the bend, wander a little, dodge trouble.
  let targetX = Math.max(-0.62, Math.min(0.62, -curve * 0.11));
  targetX += Math.sin(game.raceTime * 0.35 + racer.lanePhase) * 0.3;
  for (const other of game.racers) {
    if (other === racer) continue;
    const dz = other.z - racer.z;
    if (dz > 0 && dz < 1700 && Math.abs(other.x - racer.x) < 0.48) {
      targetX = Math.max(-0.88, Math.min(0.88, other.x + (racer.x >= other.x ? 0.66 : -0.66)));
      if (dz < 650 && racer.speed > other.speed) racer.speed = Math.max(other.speed * 0.97, racer.speed - 2600 * dt);
    }
  }
  for (const cloud of game.clouds) {
    const dz = cloud.z - racer.z;
    if (dz > 0 && dz < 2400 && Math.abs(cloud.x - racer.x) < 0.55) {
      targetX = Math.max(-0.9, Math.min(0.9, cloud.x + (racer.x >= cloud.x ? 0.8 : -0.8)));
    }
  }
  const dx = targetX - racer.x;
  racer.x += Math.max(-1.55 * dt, Math.min(1.55 * dt, dx * 2.2 * dt));
  racer.steerVis = Math.max(-1, Math.min(1, dx * 2));
  racer.drifting = Math.abs(curve) > 3.4 && racer.speed > MAX_SPEED * 0.6 && racer.spinTimer <= 0;
  racer.driftDir = Math.sign(curve) || 1;
  if (racer.drifting && rng() < 0.25) {
    spawnWorldBurst(racer.z - 150, racer.x, 1, ['#ffb300', '#ff5a00'], 0.45);
  }

  racer.prevZ = racer.z;
  racer.z += racer.speed * dt;

  // AI item use: boost freely, magma needs a target, ash needs a chaser.
  if (racer.item) {
    racer.itemTimer -= dt;
    if (racer.itemTimer <= 0) {
      const ahead = game.racers.some((o) => o !== racer && o.z - racer.z > 400 && o.z - racer.z < 7500);
      const behind = game.racers.some((o) => o !== racer && racer.z - o.z > 300 && racer.z - o.z < 3800);
      if (racer.item === 'boost' || (racer.item === 'magma' && ahead) || (racer.item === 'ash' && behind) || racer.itemTimer < -4) {
        useItem(racer);
      }
    }
  }
}

function updateItemsAndHazards(dt) {
  // Item box pickups: crossing a row's segment near a box, hands empty.
  for (const racer of game.racers) {
    if (racer.item || racer.roulette > 0 || racer.spinTimer > 0) continue;
    const seg = segmentAt(track, racer.z);
    if (!seg.itemRow || game.itemRespawn.has(seg.index)) continue;
    const prevSeg = segmentAt(track, racer.prevZ);
    if (prevSeg.index === seg.index && racer.prevZ !== racer.z) continue;
    if (seg.itemRow.some((off) => Math.abs(racer.x - off) < 0.44)) {
      grantItem(racer);
      game.itemRespawn.set(seg.index, 6);
      spawnWorldBurst(racer.z, racer.x, 10, ['#ffb300', '#ff7a00', '#fff3c4'], 0.6);
    }
  }
  for (const [index, t] of game.itemRespawn) {
    if (t - dt <= 0) game.itemRespawn.delete(index);
    else game.itemRespawn.set(index, t - dt);
  }

  const p = player();
  if (p.roulette > 0) {
    p.roulette -= dt;
    if (p.roulette <= 0) {
      p.item = p.pendingItem;
      sfx.itemReady();
    }
  }

  // Magma balls home gently toward the nearest kart ahead of them.
  for (const proj of game.projectiles) {
    proj.life -= dt;
    let target = null, bestDz = Infinity;
    for (const racer of game.racers) {
      if (racer === proj.owner) continue;
      const dz = racer.z - proj.z;
      if (dz > -200 && dz < 6500 && dz < bestDz) { bestDz = dz; target = racer; }
    }
    if (target) {
      const dx = target.x - proj.x;
      proj.x += Math.max(-1.1 * dt, Math.min(1.1 * dt, dx * 2.0 * dt));
    }
    const prevZ = proj.z;
    proj.z += proj.speed * dt;
    if (rng() < 0.85) spawnWorldBurst(proj.z - 160, proj.x, 1, ['#ff5a00', '#ffb300'], 0.35);
    for (const racer of game.racers) {
      if (racer === proj.owner || racer.spinTimer > 0) continue;
      if (prevZ < racer.z + 260 && proj.z >= racer.z - 260 && Math.abs(proj.x - racer.x) < 0.38) {
        spinOut(racer, proj.owner.isPlayer);
        proj.life = 0;
        break;
      }
    }
  }
  game.projectiles = game.projectiles.filter((proj) => proj.life > 0);

  for (const cloud of game.clouds) {
    cloud.age += dt;
    for (const racer of game.racers) {
      if (racer.spinTimer > 0) continue;
      if (racer === cloud.owner && cloud.age < 1.2) continue;
      if (racer.prevZ < cloud.z && racer.z >= cloud.z && Math.abs(racer.x - cloud.x) < 0.46) {
        spinOut(racer, cloud.owner.isPlayer);
        cloud.age = 99;
        break;
      }
    }
  }
  game.clouds = game.clouds.filter((cloud) => cloud.age < 14);
}

function updateCollisions() {
  for (let i = 0; i < game.racers.length; i++) {
    for (let j = i + 1; j < game.racers.length; j++) {
      const a = game.racers[i], b = game.racers[j];
      const dz = Math.abs(a.z - b.z);
      const dx = Math.abs(a.x - b.x);
      if (dz < 430 && dx < 0.36) {
        const push = (0.36 - dx) / 2 * (a.x >= b.x ? 1 : -1);
        a.x += push;
        b.x -= push;
        const rear = a.z < b.z ? a : b;
        const front = rear === a ? b : a;
        if (rear.speed > front.speed) {
          rear.speed = front.speed * 0.96;
          if (rear.isPlayer || front.isPlayer) {
            game.shake = Math.max(game.shake, 0.22);
            sfx.bump();
          }
        }
      }
    }
  }
}

function updateLapAndFinish(racer) {
  const lapLen = track.trackLength;
  const prevLap = Math.floor(racer.prevZ / lapLen);
  const nowLap = Math.floor(racer.z / lapLen);
  if (nowLap <= prevLap) return;
  if (nowLap >= 1 && nowLap <= TOTAL_LAPS) {
    const lapTime = game.raceTime - racer.lapStart;
    racer.lapTimes.push(lapTime);
    if (racer.bestLap === null || lapTime < racer.bestLap) racer.bestLap = lapTime;
    racer.lapStart = game.raceTime;
  }
  if (racer.isPlayer) {
    if (nowLap === 1) { showMessage('LAP 2', `Lap 1: ${fmtTime(racer.lapTimes[0])}`, 1.8); sfx.lapJingle(false); }
    else if (nowLap === 2) { showMessage('FINAL LAP!', 'Bring it home', 2.2, '#ff5a1f'); sfx.lapJingle(true); }
  }
  if (nowLap >= TOTAL_LAPS && racer.finishTime === null) {
    racer.finishTime = game.raceTime;
    if (racer.isPlayer) {
      game.finishTimer = 1.5;
      showMessage('FINISH!', `You crossed ${ordinal(racer.position)}`, 2.4, '#7ac74f');
      sfx.fanfare();
      for (let i = 0; i < 90; i++) {
        spawnScreen(rng() * W, -20 - rng() * 160, (rng() - 0.5) * 90, 130 + rng() * 220,
          1.6 + rng(), ['#ffb300', '#ff5a00', '#7ac74f', '#12b5cb', '#f5ead2'][i % 5], 3 + rng() * 4, 130);
      }
    }
  }
}

function updateParticles(dt) {
  for (const pt of game.worldParticles) {
    pt.life -= dt;
    pt.z += pt.vz * dt;
    pt.x += pt.vx * dt;
    pt.h += pt.vh * dt;
    pt.vh -= 2600 * dt;
    if (pt.h < 0) { pt.h = 0; pt.vh *= -0.35; }
  }
  game.worldParticles = game.worldParticles.filter((pt) => pt.life > 0);
  for (const pt of game.screenParticles) {
    pt.life -= dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy += pt.grav * dt;
  }
  game.screenParticles = game.screenParticles.filter((pt) => pt.life > 0);
  for (const ash of ashFall) {
    ash.y += dt * 0.028 * ash.s;
    ash.x += Math.sin(game.time * 0.7 + ash.drift) * dt * 0.008;
    if (ash.y > 1.02) { ash.y = -0.02; ash.x = rng(); }
  }
}

function update(dt) {
  game.time += dt;
  if (game.message) {
    game.message.t += dt;
    if (game.message.t > game.message.dur) game.message = null;
  }
  game.shake = Math.max(0, game.shake - dt * 1.6);
  updateParticles(dt);
  if (game.paused) return;

  if (game.state === 'countdown') {
    game.countdown -= dt;
    const stage = Math.ceil(game.countdown - 0.6);
    if (stage !== game.countdownStage && stage >= 0) {
      game.countdownStage = stage;
      sfx.countBeep(stage === 0);
    }
    if (game.countdown <= 0.6) {
      game.state = 'race';
      game.raceTime = 0;
      for (const racer of game.racers) racer.lapStart = 0;
      showMessage('GO!', 'Three laps. Mind the lava.', 1.5, '#7ac74f');
    }
    return;
  }
  if (game.state !== 'race' && game.state !== 'results') return;

  if (game.state === 'race') game.raceTime += dt;
  for (const racer of game.racers) {
    racer.boostTimer = Math.max(0, racer.boostTimer - dt);
    if (racer.boostTimer === 0) racer.boostPower = 0;
    if (racer.spinTimer > 0) {
      racer.spinTimer -= dt;
      racer.spinAngle += dt * 11;
    }
  }
  if (game.state === 'race') updatePlayer(dt);
  else {
    // Results backdrop: the player cruises on while the table is up.
    const p = player();
    p.prevZ = p.z;
    p.speed += (MAX_SPEED * 0.5 - p.speed) * dt;
    p.z += p.speed * dt;
    p.x += (0 - p.x) * dt * 0.6;
  }
  for (const racer of game.racers) if (!racer.isPlayer) updateAI(racer, dt);
  updateItemsAndHazards(dt);
  updateCollisions();
  for (const racer of game.racers) updateLapAndFinish(racer);
  updatePositions();

  const targetDepth = player().boostTimer > 0 ? 0.74 : 0.84;
  game.cameraDepth += (targetDepth - game.cameraDepth) * Math.min(1, dt * 3.2);

  if (game.finishTimer > 0) {
    game.finishTimer -= dt;
    if (game.finishTimer <= 0) {
      game.state = 'results';
      const pos = player().position;
      statusEl.textContent = `Race finished. You placed ${ordinal(pos)} of 8 in ${fmtTime(player().finishTime)}.`;
    }
  }
  if (game.autopilot && game.state === 'race' && game.raceTime > 300) {
    game.state = 'results'; // safety net for the headless logic test
  }
}

// ---------------------------------------------------------------- render
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const stars = Array.from({ length: 110 }, () => ({ x: rng(), y: rng() * 0.42, s: 0.6 + rng() * 1.7, tw: rng() * 6.28 }));

function poly(points, fill) {
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function panel(x, y, w, h, alpha = 0.55) {
  rr(ctx, x, y, w, h, 14);
  ctx.fillStyle = `rgba(22,10,30,${alpha})`;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,150,60,0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function text(str, x, y, size, color = '#f5ead2', align = 'center', weight = 800) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function drawButton(x, y, w, h, label, action, primary = false) {
  const hover = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
  rr(ctx, x, y, w, h, h / 2);
  const grad = ctx.createLinearGradient(0, y, 0, y + h);
  if (primary) {
    grad.addColorStop(0, hover ? '#ffa02e' : '#ff7a00');
    grad.addColorStop(1, hover ? '#ff6a00' : '#e64a00');
  } else {
    grad.addColorStop(0, hover ? 'rgba(90,50,110,0.95)' : 'rgba(52,30,70,0.92)');
    grad.addColorStop(1, 'rgba(34,18,48,0.92)');
  }
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = primary ? '#ffd21f' : 'rgba(255,150,60,0.6)';
  ctx.lineWidth = 2;
  ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, Math.min(24, h * 0.44), primary ? '#2a1000' : '#f5ead2', 'center', 900);
  buttons.push({ x, y, w, h, action });
}

function drawSky() {
  const horizon = H * 0.47;
  const grad = ctx.createLinearGradient(0, 0, 0, horizon * 1.25);
  grad.addColorStop(0, '#160a2e');
  grad.addColorStop(0.45, '#3d1038');
  grad.addColorStop(0.78, '#8c2a20');
  grad.addColorStop(1, '#d95d16');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  for (const star of stars) {
    const alpha = 0.25 + 0.55 * Math.abs(Math.sin(game.time * 0.8 + star.tw));
    ctx.fillStyle = `rgba(255,240,214,${alpha * (1 - star.y * 1.6)})`;
    ctx.fillRect(star.x * W, star.y * H, star.s, star.s);
  }

  // Low sun sinking behind the mountain, left of the volcano.
  const sunX = W * 0.20 - Math.sin(game.skyOff * 0.4) * 26;
  const sunY = horizon - H * 0.055;
  const sunGlow = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, H * 0.30);
  sunGlow.addColorStop(0, 'rgba(255,190,80,0.85)');
  sunGlow.addColorStop(0.25, 'rgba(255,110,30,0.45)');
  sunGlow.addColorStop(1, 'rgba(255,80,20,0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(sunX - H * 0.3, sunY - H * 0.3, H * 0.6, H * 0.6);
  ctx.beginPath();
  ctx.arc(sunX, sunY, H * 0.045, 0, Math.PI * 2);
  ctx.fillStyle = '#ffc95e';
  ctx.fill();

  // Far mountain ridge.
  ctx.beginPath();
  ctx.moveTo(0, horizon);
  const ridgeOff = (game.skyOff * 18) % 320;
  for (let x = -320; x <= W + 320; x += 80) {
    const peak = horizon - 26 - 54 * Math.abs(Math.sin((x + ridgeOff) * 0.011));
    ctx.lineTo(x - ridgeOff + 40, peak);
    ctx.lineTo(x - ridgeOff + 80, horizon - 12);
  }
  ctx.lineTo(W, horizon);
  ctx.closePath();
  ctx.fillStyle = '#33182e';
  ctx.fill();

  // The volcano itself: the track circles it, so it is always in view,
  // drifting gently as you round the bends. It is mid-eruption, obviously.
  const vx = W * 0.74 - Math.sin(game.skyOff * 0.5) * 54 - player().x * 12;
  const craterY = horizon - H * 0.30;
  const baseHalf = W * 0.30;
  poly([[vx - baseHalf, horizon + 4], [vx - W * 0.035, craterY], [vx + W * 0.035, craterY], [vx + baseHalf, horizon + 4]], '#241126');
  poly([[vx, craterY], [vx + W * 0.035, craterY], [vx + baseHalf, horizon + 4], [vx + baseHalf * 0.35, horizon + 4]], '#2f1730');
  // Lava streams crawling down the flanks.
  ctx.lineCap = 'round';
  const streams = [[-0.012, -0.10, 5], [0.008, 0.055, 7], [0.024, 0.15, 4], [-0.026, -0.19, 3.4]];
  for (const [topOff, botOff, lw] of streams) {
    ctx.strokeStyle = 'rgba(255,90,0,0.9)';
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(vx + W * topOff, craterY + 4);
    ctx.quadraticCurveTo(
      vx + W * (topOff + botOff) * 0.42, craterY + (horizon - craterY) * 0.55,
      vx + W * botOff, horizon + 2,
    );
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,190,60,0.85)';
    ctx.lineWidth = lw * 0.42;
    ctx.stroke();
  }
  // Crater glow and smoke plume.
  const craterGlow = ctx.createRadialGradient(vx, craterY, 2, vx, craterY, W * 0.075);
  craterGlow.addColorStop(0, 'rgba(255,210,90,0.95)');
  craterGlow.addColorStop(0.4, 'rgba(255,100,10,0.55)');
  craterGlow.addColorStop(1, 'rgba(255,70,0,0)');
  ctx.fillStyle = craterGlow;
  ctx.fillRect(vx - W * 0.075, craterY - W * 0.075, W * 0.15, W * 0.15);
  ctx.beginPath();
  ctx.ellipse(vx, craterY, W * 0.034, H * 0.012, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#ff8a00';
  ctx.fill();
  for (let i = 0; i < 7; i++) {
    const t = (game.time * 0.05 + i / 7) % 1;
    const px = vx + t * W * 0.10 + Math.sin(game.time * 0.6 + i * 2.2) * 12;
    const py = craterY - 14 - t * H * 0.20;
    const pr = 16 + t * 64;
    ctx.beginPath();
    ctx.ellipse(px, py, pr, pr * 0.55, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(70,52,80,${0.34 * (1 - t)})`;
    ctx.fill();
  }
  game.craterX = vx;
  game.craterY = craterY;

  // Horizon heat haze.
  const haze = ctx.createLinearGradient(0, horizon - 30, 0, horizon + 46);
  haze.addColorStop(0, 'rgba(255,110,30,0)');
  haze.addColorStop(0.55, 'rgba(255,110,30,0.20)');
  haze.addColorStop(1, 'rgba(255,110,30,0)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, horizon - 30, W, 76);
}

function projectPoint(worldY, worldZ, cameraX, cameraY, cameraZ) {
  const cz = worldZ - cameraZ;
  const scale = game.cameraDepth / Math.max(1, cz);
  return {
    x: W / 2 + scale * (0 - cameraX) * W / 2,
    y: H * 0.47 - scale * (worldY - cameraY) * H / 2,
    w: scale * ROAD_W * W / 2,
    scale,
  };
}

function drawRoad() {
  const p = player();
  const camBack = CAM_H * game.cameraDepth;
  const cameraZ = p.z - camBack;
  const playerSeg = segmentAt(track, p.z);
  const pct = (((p.z % SEG_LEN) + SEG_LEN) % SEG_LEN) / SEG_LEN;
  const cameraY = CAM_H + lerp(playerSeg.p1.world.y, playerSeg.p2.world.y, pct);
  const cameraX = p.x * ROAD_W;
  const baseIndex = ((Math.floor(cameraZ / SEG_LEN) % track.count) + track.count) % track.count;
  const baseZ = Math.floor(cameraZ / SEG_LEN) * SEG_LEN;
  game.baseIndex = baseIndex;
  game.cameraZ = cameraZ;

  let maxy = H;
  for (let n = 0; n < DRAW_DIST; n++) {
    const seg = track.segments[(baseIndex + n) % track.count];
    const z1 = baseZ + n * SEG_LEN;
    seg.p1.screen = projectPoint(seg.p1.world.y, z1, cameraX, cameraY, cameraZ);
    seg.p2.screen = projectPoint(seg.p2.world.y, z1 + SEG_LEN, cameraX, cameraY, cameraZ);
    seg.mid = projectPoint((seg.p1.world.y + seg.p2.world.y) / 2, z1 + SEG_LEN / 2, cameraX, cameraY, cameraZ);
    seg.clip = maxy;
    seg.rendered = false;
    seg.p1Behind = z1 <= cameraZ;
    if (z1 + SEG_LEN <= cameraZ) continue;
    if (seg.p2.screen.y >= maxy) continue;
    seg.rendered = true;

    const band = Math.floor(seg.index / RUMBLE) % 2 === 0;
    const s1 = seg.p1.screen, s2 = seg.p2.screen;
    // Ash ground.
    ctx.fillStyle = band ? '#2b1622' : '#251220';
    ctx.fillRect(0, s2.y, W, s1.y - s2.y + 1);
    // Lava rivers beside the road.
    const lavaPulse = 0.5 + 0.5 * Math.sin(game.time * 2.4 + seg.index * 0.55);
    for (const side of [-1, 1]) {
      if (side < 0 ? !seg.lavaL : !seg.lavaR) continue;
      const o1 = side * 1.30, o2 = side * 2.85;
      poly([
        [s1.x + o1 * s1.w, s1.y], [s1.x + o2 * s1.w, s1.y],
        [s2.x + o2 * s2.w, s2.y], [s2.x + o1 * s2.w, s2.y],
      ], '#c93a00');
      const i1 = side * 1.52, i2 = side * 2.45;
      poly([
        [s1.x + i1 * s1.w, s1.y], [s1.x + i2 * s1.w, s1.y],
        [s2.x + i2 * s2.w, s2.y], [s2.x + i1 * s2.w, s2.y],
      ], lavaPulse > 0.5 ? '#ff6a00' : '#f95d00');
      const c1 = side * 1.82, c2 = side * 2.12;
      poly([
        [s1.x + c1 * s1.w, s1.y], [s1.x + c2 * s1.w, s1.y],
        [s2.x + c2 * s2.w, s2.y], [s2.x + c1 * s2.w, s2.y],
      ], '#ffb300');
    }
    // Rumble strips and the basalt road itself.
    poly([
      [s1.x - 1.16 * s1.w, s1.y], [s1.x + 1.16 * s1.w, s1.y],
      [s2.x + 1.16 * s2.w, s2.y], [s2.x - 1.16 * s2.w, s2.y],
    ], band ? '#ff6a00' : '#17101f');
    poly([
      [s1.x - s1.w, s1.y], [s1.x + s1.w, s1.y],
      [s2.x + s2.w, s2.y], [s2.x - s2.w, s2.y],
    ], band ? '#37313f' : '#2f2a38');
    // Lane dashes.
    if (band) {
      for (const off of [-0.34, 0.34]) {
        poly([
          [s1.x + (off - 0.022) * s1.w, s1.y], [s1.x + (off + 0.022) * s1.w, s1.y],
          [s2.x + (off + 0.022) * s2.w, s2.y], [s2.x + (off - 0.022) * s2.w, s2.y],
        ], 'rgba(255,217,160,0.75)');
      }
    }
    // Chequered start line.
    if (seg.index === 0) {
      for (let col = 0; col < 8; col++) {
        const o1 = -1 + col * 0.25, o2 = o1 + 0.25;
        poly([
          [s1.x + o1 * s1.w, s1.y], [s1.x + o2 * s1.w, s1.y],
          [s2.x + o2 * s2.w, s2.y], [s2.x + o1 * s2.w, s2.y],
        ], col % 2 ? '#f5ead2' : '#17101f');
      }
    }
    // Dusk fog swallowing the far end of the road.
    const fog = Math.pow(n / DRAW_DIST, 2.1) * 0.82;
    if (fog > 0.02) {
      ctx.fillStyle = `rgba(64,24,52,${fog})`;
      ctx.fillRect(0, s2.y, W, s1.y - s2.y + 1);
    }
    maxy = s1.y;
  }
}

const DECOR_WIDTHS = { rock: 1500, tree: 1150, crystal: 1050, torch: 540 };

function drawClipped(clipY, draw) {
  if (clipY >= H) { draw(); return; }
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, Math.max(0, clipY));
  ctx.clip();
  draw();
  ctx.restore();
}

function drawSprites() {
  const p = player();
  const bySeg = new Map();
  const add = (z, entry) => {
    const idx = segmentAt(track, z).index;
    if (!bySeg.has(idx)) bySeg.set(idx, []);
    bySeg.get(idx).push(entry);
  };
  for (const racer of game.racers) {
    if (racer.isPlayer) continue;
    const dz = racer.z - p.z;
    if (dz > 120 && dz < DRAW_DIST * SEG_LEN) add(racer.z, { kind: 'racer', racer });
  }
  for (const proj of game.projectiles) if (proj.z - p.z > 120) add(proj.z, { kind: 'proj', proj });
  for (const cloud of game.clouds) if (cloud.z - p.z > -200) add(cloud.z, { kind: 'cloud', cloud });

  for (let n = DRAW_DIST - 1; n >= 0; n--) {
    const seg = track.segments[(game.baseIndex + n) % track.count];
    if (!seg.rendered) continue;
    const s = seg.mid;
    const fogDim = Math.pow(n / DRAW_DIST, 2) * 0.55;

    for (const sprite of n < 3 ? [] : seg.sprites) {
      if (sprite.kind === 'arch') {
        drawClipped(seg.clip, () => drawDecor(ctx, 'arch', s.x, s.y, s.w * 2, game.time, 0));
        continue;
      }
      const worldW = (DECOR_WIDTHS[sprite.kind] || 1000) * (sprite.far ? 1.8 : 1);
      const w = s.scale * worldW * W / 2;
      if (w < 3) continue;
      const x = s.x + s.scale * sprite.offset * ROAD_W * W / 2;
      drawClipped(seg.clip, () => drawDecor(ctx, sprite.kind, x, s.y, w, game.time, sprite.seed));
    }

    if (n >= 3 && seg.itemRow && !game.itemRespawn.has(seg.index)) {
      const w = s.w * 0.30;
      if (w > 5) {
        for (const off of seg.itemRow) {
          drawClipped(seg.clip, () =>
            drawItemBox(ctx, s.x + off * s.w, s.y - s.w * 0.36, w, game.time, seg.index * 0.37 + off));
        }
      }
    }

    const entries = bySeg.get(seg.index) || [];
    entries.sort((a, b) => ((b.racer || b.proj || b.cloud).z) - ((a.racer || a.proj || a.cloud).z));
    for (const entry of entries) {
      if (entry.kind === 'cloud') {
        const w = s.w * 0.62;
        if (w < 6) continue;
        drawClipped(seg.clip, () => {
          ctx.globalAlpha = 0.94;
          drawItemIcon(ctx, 'ash', s.x + entry.cloud.x * s.w, s.y - s.w * 0.20, w, game.time);
          ctx.globalAlpha = 1;
        });
      } else if (entry.kind === 'proj') {
        const w = s.w * 0.30;
        if (w < 5) continue;
        drawClipped(seg.clip, () =>
          drawItemIcon(ctx, 'magma', s.x + entry.proj.x * s.w, s.y - s.w * 0.24, w, game.time));
      } else {
        const racer = entry.racer;
        const pct = (((racer.z % SEG_LEN) + SEG_LEN) % SEG_LEN) / SEG_LEN;
        const s2 = seg.p2.screen;
        const roadW = lerp(s.w, s2.w, pct);
        const x = lerp(s.x, s2.x, pct) + racer.x * roadW;
        const y = lerp(s.y, s2.y, pct);
        const w = roadW * 0.46;
        if (w < 4) continue;
        drawClipped(seg.clip, () => {
          drawKart(ctx, x, y, w, {
            color: racer.color, suit: racer.suit, helmet: racer.helmet,
            steer: racer.steerVis, drift: racer.drifting ? racer.driftDir : 0,
            boost: Math.min(1, racer.boostTimer), spin: racer.spinTimer > 0 ? racer.spinAngle : 0,
            number: racer.defIndex + 1, time: game.time, seed: racer.defIndex * 1.3,
          });
          if (racer.spinTimer > 0 && w > 40) {
            for (let i = 0; i < 3; i++) {
              const a = game.time * 9 + i * 2.09;
              const sx = x + Math.cos(a) * w * 0.30;
              const sy = y - w * 0.92 + Math.sin(a) * w * 0.08;
              ctx.beginPath();
              ctx.arc(sx, sy, Math.max(2, w * 0.045), 0, Math.PI * 2);
              ctx.fillStyle = '#ffd21f';
              ctx.fill();
            }
          }
          if (w > 52) {
            const label = racer.name;
            ctx.font = `800 ${clamp(w * 0.11, 10, 15)}px system-ui, sans-serif`;
            const tw = ctx.measureText(label).width + 14;
            rr(ctx, x - tw / 2, y - w * 1.02, tw, clamp(w * 0.17, 15, 22), 8);
            ctx.fillStyle = 'rgba(22,10,30,0.72)';
            ctx.fill();
            text(label, x, y - w * 1.02 + clamp(w * 0.17, 15, 22) / 2, clamp(w * 0.11, 10, 15), '#f5ead2');
          }
        });
      }
    }
    if (fogDim > 0.03 && n > DRAW_DIST * 0.55) {
      ctx.fillStyle = `rgba(64,24,52,${fogDim * 0.5})`;
      ctx.fillRect(0, seg.p2.screen.y, W, seg.p1.screen.y - seg.p2.screen.y + 1);
    }
  }
}

function drawWorldParticles() {
  const p = player();
  const cameraZ = game.cameraZ;
  const playerSeg = segmentAt(track, p.z);
  const pct = (((p.z % SEG_LEN) + SEG_LEN) % SEG_LEN) / SEG_LEN;
  const cameraY = CAM_H + lerp(playerSeg.p1.world.y, playerSeg.p2.world.y, pct);
  const sorted = [...game.worldParticles].sort((a, b) => b.z - a.z);
  for (const pt of sorted) {
    const dz = pt.z - cameraZ;
    if (dz < 520 || dz > DRAW_DIST * SEG_LEN) continue;
    const segY = segmentAt(track, pt.z).p1.world.y;
    const scale = game.cameraDepth / dz;
    const x = W / 2 + scale * (pt.x * ROAD_W - p.x * ROAD_W) * W / 2;
    const y = H * 0.47 - scale * (segY + pt.h - cameraY) * H / 2;
    const size = clamp(scale * pt.size * W / 2, 1, 24);
    ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fillStyle = pt.color;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawPlayerKart() {
  const p = player();
  const input = readInput();
  const speedPercent = Math.abs(p.speed) / MAX_SPEED;
  const w = clamp(W * 0.295, 240, 400);
  const bounce = Math.sin(game.time * 23) * speedPercent * 2.4
    + (Math.abs(p.x) > 1.08 && p.speed > 500 ? (rng() - 0.5) * 7 : 0);
  const revving = game.state === 'countdown' && input.gas;
  drawKart(ctx, W / 2 + p.steerVis * 17, H - 46 + bounce, w, {
    color: p.color, suit: p.suit, helmet: p.helmet,
    steer: p.steerVis, drift: p.drifting ? p.driftDir : 0,
    boost: revving ? 0.4 : Math.min(1, p.boostTimer),
    spin: p.spinTimer > 0 ? p.spinAngle : 0,
    number: 1, time: game.time, seed: 3.1,
    braking: input.brake && p.speed > 300,
  });
}

function drawScreenParticles() {
  for (const pt of game.screenParticles) {
    ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1) * 0.9;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
    ctx.fillStyle = pt.color;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Falling ash over everything, like the mountain is shedding.
  for (const ash of ashFall) {
    ctx.fillStyle = 'rgba(200,190,205,0.5)';
    ctx.beginPath();
    ctx.arc(ash.x * W, ash.y * H, ash.s, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---------------------------------------------------------------- HUD
function drawHUD() {
  const p = player();
  const s = clamp(Math.min(W / 1280, H / 800), 0.72, 1.25);
  const order = standings();

  // Position and live standings, top left.
  text('POSITION', 20 * s, 24 * s, 13 * s, '#ffb98a', 'left', 800);
  text(ordinal(p.position), 18 * s, 62 * s, 56 * s, '#ffffff', 'left', 900);
  const posW = ctx.measureText(ordinal(p.position)).width;
  text('/ 8', 24 * s + posW, 72 * s, 24 * s, '#ffb98a', 'left', 800);
  const panelY = 96 * s, rowH = 21.5 * s;
  panel(14 * s, panelY, 168 * s, rowH * 8 + 12 * s, 0.5);
  order.forEach((racer, i) => {
    const y = panelY + 6 * s + rowH * i + rowH / 2;
    if (racer.isPlayer) {
      rr(ctx, 18 * s, y - rowH / 2 + 1, 160 * s, rowH - 2, 6);
      ctx.fillStyle = 'rgba(255,122,0,0.35)';
      ctx.fill();
    }
    rr(ctx, 24 * s, y - 6 * s, 12 * s, 12 * s, 3);
    ctx.fillStyle = racer.color;
    ctx.fill();
    text(`${i + 1}`, 46 * s, y, 13 * s, '#ffb98a', 'left', 800);
    text(racer.name, 62 * s, y, 13.5 * s, racer.isPlayer ? '#ffffff' : '#e8dcc8', 'left', 800);
    const gap = racer.finishTime !== null
      ? fmtTime(racer.finishTime)
      : i === 0 ? 'LEADER' : `+${Math.round((order[0].z - racer.z) / 55)}m`;
    text(gap, 174 * s, y, 11.5 * s, '#cbb8d8', 'right', 700);
  });

  // Lap and clock, top centre.
  const lapW = 196 * s;
  panel(W / 2 - lapW / 2, 14 * s, lapW, 64 * s, 0.5);
  text(`LAP ${lapOf(p)}/${TOTAL_LAPS}`, W / 2, 36 * s, 27 * s, '#ffffff', 'center', 900);
  text(fmtTime(game.raceTime), W / 2, 62 * s, 16 * s, '#ffb98a', 'center', 800);
  if (p.bestLap !== null) {
    text(`BEST ${fmtTime(p.bestLap)}`, W / 2, 92 * s, 12.5 * s, '#cbb8d8', 'center', 700);
  }

  // Minimap, top right.
  const mapW = 188 * s, mapH = 152 * s, mapX = W - mapW - 14 * s, mapY = 14 * s;
  panel(mapX, mapY, mapW, mapH, 0.5);
  text('CRATER LOOP', mapX + mapW / 2, mapY + 15 * s, 11.5 * s, '#ffb98a', 'center', 800);
  const inner = { x: mapX + 12 * s, y: mapY + 26 * s, w: mapW - 24 * s, h: mapH - 38 * s };
  ctx.beginPath();
  track.mapPoints.forEach((pt, i) => {
    const x = inner.x + pt.x * inner.w, y = inner.y + pt.y * inner.h;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.strokeStyle = 'rgba(245,234,210,0.85)';
  ctx.lineWidth = 5 * s;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.strokeStyle = '#4a2b57';
  ctx.lineWidth = 2.4 * s;
  ctx.stroke();
  for (const racer of game.racers) {
    const frac = (((racer.z % track.trackLength) + track.trackLength) % track.trackLength) / track.trackLength;
    const pt = track.mapPoints[Math.floor(frac * track.count) % track.count];
    const x = inner.x + pt.x * inner.w, y = inner.y + pt.y * inner.h;
    ctx.beginPath();
    ctx.arc(x, y, (racer.isPlayer ? 6 : 4.4) * s, 0, Math.PI * 2);
    ctx.fillStyle = racer.color;
    ctx.fill();
    if (racer.isPlayer) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  drawButton(mapX, mapY + mapH + 8 * s, mapW / 2 - 4 * s, 30 * s,
    sfx.muted ? 'SOUND OFF' : 'SOUND ON', () => { sfx.ensure(); sfx.setMuted(!sfx.muted); });
  drawButton(mapX + mapW / 2 + 4 * s, mapY + mapH + 8 * s, mapW / 2 - 4 * s, 30 * s,
    game.paused ? 'RESUME' : 'PAUSE', () => {
      if (game.state === 'race' || game.state === 'countdown') game.paused = !game.paused;
    });

  // Item slot, bottom left, with the drift charge above it.
  const slot = 104 * s, slotX = 16 * s, slotY = H - 46 - slot - 26 * s;
  if (p.drifting || p.driftCharge > 0) {
    const frac = clamp(p.driftCharge / 1.8, 0, 1);
    panel(slotX, slotY - 30 * s, slot, 22 * s, 0.55);
    rr(ctx, slotX + 4, slotY - 26 * s, (slot - 8) * frac, 14 * s, 6);
    ctx.fillStyle = p.driftCharge > 1.1 ? '#fff3c4' : p.driftCharge > 0.55 ? '#ffb300' : '#ff5a00';
    ctx.fill();
    text('DRIFT', slotX + slot / 2, slotY - 19 * s, 11 * s, '#2a1000', 'center', 900);
  }
  panel(slotX, slotY, slot, slot, 0.55);
  if (p.roulette > 0) {
    const cycle = ['magma', 'ash', 'boost'][Math.floor(game.time * 14) % 3];
    drawItemIcon(ctx, cycle, slotX + slot / 2, slotY + slot / 2 - 6 * s, slot * 0.72, game.time);
    text('...', slotX + slot / 2, slotY + slot - 13 * s, 13 * s, '#ffb98a', 'center', 800);
  } else if (p.item) {
    const pulse = 1 + 0.05 * Math.sin(game.time * 6);
    drawItemIcon(ctx, p.item, slotX + slot / 2, slotY + slot / 2 - 8 * s, slot * 0.74 * pulse, game.time);
    text(ITEM_NAMES[p.item].toUpperCase(), slotX + slot / 2, slotY + slot - 13 * s, 12.5 * s, '#ffffff', 'center', 900);
  } else {
    text('ITEM', slotX + slot / 2, slotY + slot / 2 - 8 * s, 15 * s, 'rgba(245,234,210,0.4)', 'center', 900);
    text('grab a ? box', slotX + slot / 2, slotY + slot - 13 * s, 11.5 * s, 'rgba(245,234,210,0.45)', 'center', 700);
  }
  text('SPACE', slotX + slot / 2, slotY + slot + 14 * s, 11 * s, '#ffb98a', 'center', 800);

  // Speedometer, bottom right.
  const gx = W - 108 * s, gy = H - 46 - 78 * s, gr = 76 * s;
  panel(gx - gr - 8 * s, gy - gr - 8 * s, (gr + 8 * s) * 2, (gr + 8 * s) * 2, 0.45);
  const speedFrac = clamp(Math.abs(p.speed) / (MAX_SPEED * 1.34), 0, 1);
  const a0 = Math.PI * 0.78, a1 = Math.PI * 2.22;
  ctx.beginPath();
  ctx.arc(gx, gy, gr * 0.82, a0, a1);
  ctx.strokeStyle = 'rgba(245,234,210,0.22)';
  ctx.lineWidth = 11 * s;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(gx, gy, gr * 0.82, a0, a0 + (a1 - a0) * speedFrac);
  ctx.strokeStyle = p.boostTimer > 0 ? '#ffd21f' : '#ff7a00';
  ctx.stroke();
  const needleA = a0 + (a1 - a0) * speedFrac;
  ctx.beginPath();
  ctx.moveTo(gx, gy);
  ctx.lineTo(gx + Math.cos(needleA) * gr * 0.66, gy + Math.sin(needleA) * gr * 0.66);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3.4 * s;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(gx, gy, 6 * s, 0, Math.PI * 2);
  ctx.fillStyle = '#ffb300';
  ctx.fill();
  const kmh = Math.round(Math.abs(p.speed) / MAX_SPEED * 172);
  text(String(kmh), gx, gy + gr * 0.44, 30 * s, '#ffffff', 'center', 900);
  text(p.boostTimer > 0 ? 'BOOST!' : 'km/h', gx, gy + gr * 0.44 + 24 * s, 12.5 * s,
    p.boostTimer > 0 ? '#ffd21f' : '#ffb98a', 'center', 900);

  // Controls hint bar along the bottom.
  ctx.fillStyle = 'rgba(18,8,26,0.78)';
  ctx.fillRect(0, H - 34, W, 34);
  ctx.fillStyle = 'rgba(255,150,60,0.4)';
  ctx.fillRect(0, H - 34, W, 1.5);
  text('← → / A D  steer      ↑  gas      ↓  brake      SHIFT  drift → boost      SPACE  use item      P  pause      M  mute      R  restart',
    W / 2, H - 17, clamp(14.5 * s, 11, 16), '#e8dcc8', 'center', 700);

  // Centre message banner.
  if (game.message) {
    const m = game.message;
    const pop = 1 + 0.25 * Math.max(0, 1 - m.t * 5);
    const fade = clamp((m.dur - m.t) / 0.35, 0, 1);
    ctx.globalAlpha = fade;
    ctx.save();
    ctx.translate(W / 2, H * 0.225);
    ctx.scale(pop, pop);
    ctx.font = `900 ${54 * s}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 9 * s;
    ctx.strokeStyle = 'rgba(26,8,20,0.85)';
    ctx.strokeText(m.text, 0, 0);
    ctx.fillStyle = m.color;
    ctx.fillText(m.text, 0, 0);
    ctx.restore();
    if (m.sub) text(m.sub, W / 2, H * 0.225 + 44 * s, 18 * s, '#f5ead2', 'center', 800);
    ctx.globalAlpha = 1;
  }
}

function drawTitle() {
  const s = clamp(Math.min(W / 1280, H / 800), 0.72, 1.25);
  const titleY = 96 * s;
  ctx.save();
  ctx.font = `900 ${86 * s}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 14 * s;
  ctx.strokeStyle = 'rgba(26,8,20,0.9)';
  ctx.strokeText('VOLCANO RUSH', W / 2, titleY);
  const grad = ctx.createLinearGradient(0, titleY - 46 * s, 0, titleY + 46 * s);
  grad.addColorStop(0, '#fff3c4');
  grad.addColorStop(0.45, '#ffb300');
  grad.addColorStop(0.8, '#ff5a00');
  grad.addColorStop(1, '#e63c00');
  ctx.fillStyle = grad;
  ctx.fillText('VOLCANO RUSH', W / 2, titleY);
  ctx.restore();
  text('Kart racing on the rim of fire — 3 laps, 8 karts, one very angry mountain',
    W / 2, titleY + 58 * s, 19 * s, '#f5ead2', 'center', 700);

  // How to race, left.
  const pw = 300 * s, ph = 250 * s, py = H * 0.34;
  panel(22 * s, py, pw, ph, 0.93);
  text('HOW TO RACE', 22 * s + pw / 2, py + 26 * s, 17 * s, '#ffb300', 'center', 900);
  const rows = [
    ['↑ / W', 'Gas'], ['↓ / S', 'Brake / reverse'], ['← → / A D', 'Steer'],
    ['SHIFT', 'Hold in bends to drift'], ['release', '…for a magma boost'],
    ['SPACE', 'Use your item'], ['P · M · R', 'Pause · mute · restart'],
  ];
  rows.forEach(([key, what], i) => {
    const y = py + 58 * s + i * 25 * s;
    text(key, 40 * s, y, 14.5 * s, '#ffd21f', 'left', 900);
    text(what, 142 * s, y, 14.5 * s, '#f5ead2', 'left', 700);
  });

  // Item legend, right.
  const ix = W - pw - 22 * s;
  panel(ix, py, pw, ph, 0.93);
  text('ITEM BOXES', ix + pw / 2, py + 26 * s, 17 * s, '#ffb300', 'center', 900);
  const legend = [
    ['magma', 'Magma Ball', 'Homes in, spins a rival'],
    ['ash', 'Ash Cloud', 'Drop it behind you'],
    ['boost', 'Magma Boost', 'Full eruption speed'],
  ];
  legend.forEach(([type, name, desc], i) => {
    const y = py + 76 * s + i * 56 * s;
    drawItemIcon(ctx, type, ix + 44 * s, y, 52 * s, game.time);
    text(name, ix + 82 * s, y - 11 * s, 16 * s, '#ffffff', 'left', 900);
    text(desc, ix + 82 * s, y + 13 * s, 13.5 * s, '#cbb8d8', 'left', 700);
  });
  text('Ash slows you. Lava really slows you.', ix + pw / 2, py + ph - 18 * s, 13 * s, '#ffb98a', 'center', 700);

  drawButton(W / 2 - 150 * s, H * 0.60, 300 * s, 62 * s, 'START RACE', startCountdown, true);
  text('or press ENTER', W / 2, H * 0.60 + 84 * s, 14 * s, '#e8dcc8', 'center', 700);
}

function drawCountdown() {
  const s = clamp(Math.min(W / 1280, H / 800), 0.72, 1.25);
  const stage = clamp(Math.ceil(game.countdown - 0.6), 1, 3);
  const lit = 4 - stage;
  for (let i = 0; i < 3; i++) {
    const x = W / 2 + (i - 1) * 74 * s;
    const y = H * 0.24;
    ctx.beginPath();
    ctx.arc(x, y, 27 * s, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(22,10,30,0.8)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 21 * s, 0, Math.PI * 2);
    ctx.fillStyle = i < lit ? '#ff2a1a' : 'rgba(120,90,110,0.5)';
    ctx.fill();
    if (i < lit) {
      const glow = ctx.createRadialGradient(x, y, 4, x, y, 52 * s);
      glow.addColorStop(0, 'rgba(255,60,30,0.55)');
      glow.addColorStop(1, 'rgba(255,60,30,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(x - 52 * s, y - 52 * s, 104 * s, 104 * s);
    }
  }
  ctx.font = `900 ${92 * s}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 12 * s;
  ctx.strokeStyle = 'rgba(26,8,20,0.9)';
  ctx.strokeText(String(stage), W / 2, H * 0.24 + 96 * s);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(String(stage), W / 2, H * 0.24 + 96 * s);
  text('Hold ↑ to rev. Drift the hairpins, grab the ? boxes, mind the lava.',
    W / 2, H * 0.24 + 162 * s, 17 * s, '#f5ead2', 'center', 700);
}

function drawResults() {
  const s = clamp(Math.min(W / 1280, H / 800), 0.72, 1.25);
  const order = standings();
  const p = player();
  const pw = 580 * s, ph = 540 * s;
  const px = W / 2 - pw / 2, py = H / 2 - ph / 2 - 16 * s;
  panel(px, py, pw, ph, 0.94);
  text('RACE RESULTS', W / 2, py + 40 * s, 34 * s, '#ffb300', 'center', 900);
  const headline = p.position === 1 ? '🏆 YOU WIN THE CRATER CUP!'
    : p.position <= 3 ? `Podium finish — ${ordinal(p.position)} place!`
    : `You finished ${ordinal(p.position)} of 8`;
  text(headline, W / 2, py + 80 * s, 21 * s, '#ffffff', 'center', 900);
  order.forEach((racer, i) => {
    const y = py + 122 * s + i * 40 * s;
    if (racer.isPlayer) {
      rr(ctx, px + 18 * s, y - 17 * s, pw - 36 * s, 34 * s, 9);
      ctx.fillStyle = 'rgba(255,122,0,0.32)';
      ctx.fill();
    }
    text(ordinal(i + 1), px + 52 * s, y, 19 * s, i === 0 ? '#ffd21f' : '#ffb98a', 'center', 900);
    rr(ctx, px + 92 * s, y - 9 * s, 18 * s, 18 * s, 4);
    ctx.fillStyle = racer.color;
    ctx.fill();
    text(racer.name, px + 124 * s, y, 19 * s, racer.isPlayer ? '#ffffff' : '#e8dcc8', 'left', 900);
    const detail = racer.finishTime !== null
      ? (i === 0 ? fmtTime(racer.finishTime) : `${fmtTime(racer.finishTime)}  (+${(racer.finishTime - order[0].finishTime).toFixed(1)}s)`)
      : 'still racing…';
    text(detail, px + pw - 34 * s, y, 17 * s, '#cbb8d8', 'right', 800);
  });
  text(`Your best lap: ${fmtTime(p.bestLap)}    ·    Total: ${fmtTime(p.finishTime)}`,
    W / 2, py + ph - 74 * s, 16.5 * s, '#ffb98a', 'center', 800);
  drawButton(W / 2 - 210 * s, py + ph - 52 * s, 196 * s, 42 * s, 'RACE AGAIN', startCountdown, true);
  drawButton(W / 2 + 14 * s, py + ph - 52 * s, 196 * s, 42 * s, 'TITLE', enterTitle);
}

function drawPaused() {
  const s = clamp(Math.min(W / 1280, H / 800), 0.72, 1.25);
  ctx.fillStyle = 'rgba(14,6,22,0.62)';
  ctx.fillRect(0, 0, W, H);
  text('PAUSED', W / 2, H * 0.36, 58 * s, '#ffffff', 'center', 900);
  drawButton(W / 2 - 130 * s, H * 0.46, 260 * s, 54 * s, 'RESUME', () => { game.paused = false; }, true);
  drawButton(W / 2 - 130 * s, H * 0.46 + 70 * s, 260 * s, 54 * s, 'RESTART RACE', startCountdown);
  text('P or ESC to resume', W / 2, H * 0.46 + 152 * s, 15 * s, '#e8dcc8', 'center', 700);
}

function render() {
  buttons = [];
  game.frame++;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.save();
  if (game.shake > 0) {
    ctx.translate((rng() - 0.5) * game.shake * 16, (rng() - 0.5) * game.shake * 12);
  }
  drawSky();
  drawRoad();
  drawSprites();
  drawWorldParticles();
  drawPlayerKart();
  drawScreenParticles();
  ctx.restore();

  if (game.state === 'race' || game.state === 'countdown' || game.state === 'results') drawHUD();
  if (game.state === 'title') drawTitle();
  if (game.state === 'countdown') drawCountdown();
  if (game.state === 'results') drawResults();
  if (game.paused) drawPaused();
  canvas.style.cursor = buttons.some((b) =>
    mouse.x >= b.x && mouse.x <= b.x + b.w && mouse.y >= b.y && mouse.y <= b.y + b.h) ? 'pointer' : 'default';
}

// ---------------------------------------------------------------- shots
// Deterministic scenes for the entry screenshots: real race states posed at
// the moments that show the game best, rendered by the same code as play.
function placeRacer(index, z, x, speedFrac, extra = {}) {
  const racer = game.racers[index];
  racer.z = z;
  racer.prevZ = z;
  racer.x = x;
  racer.speed = MAX_SPEED * speedFrac;
  Object.assign(racer, extra);
  return racer;
}

function findShotSegment(predicate) {
  for (let i = 120; i < track.count; i++) {
    if (predicate(track.segments[i], i)) return track.segments[i];
  }
  return track.segments[200];
}

function setupShot(name) {
  resetRace();
  game.shotFrozen = true;
  const lap = track.trackLength;
  const p = player();

  if (name === 'cover') {
    const seg = findShotSegment((sg, i) =>
      sg.lavaL && sg.lavaR && sg.curve > 1.4 && sg.curve < 4.4
      && track.segments.slice(i + 9, i + 15).some((s2) => s2.itemRow));
    const base = lap + seg.index * SEG_LEN + 120;
    placeRacer(0, base, -0.28, 1.16, { item: 'magma', boostTimer: 1.4, boostPower: 1, steerVis: 0.55 });
    placeRacer(1, base + 980, 0.42, 0.97, { steerVis: 0.4 });
    placeRacer(2, base + 2150, -0.52, 0.95, { boostTimer: 1.1, boostPower: 1, steerVis: 0.3 });
    placeRacer(3, base + 3500, 0.18, 0.94, { steerVis: 0.5 });
    placeRacer(4, base - 950, 0.5, 0.93);
    placeRacer(5, base - 2100, -0.4, 0.92);
    placeRacer(6, base - 3400, 0.1, 0.9);
    placeRacer(7, base - 4800, -0.2, 0.89);
    game.raceTime = 47.2;
    p.lapTimes = [49.8];
    p.bestLap = 49.8;
    p.lapStart = 29.4;
    game.state = 'race';
    for (let i = 0; i < 26; i++) {
      spawnScreen(W / 2 + (rng() - 0.5) * W * 0.92, rng() * H * 0.75,
        (rng() - 0.5) * 100, 420 + rng() * 420, 0.5 + rng() * 0.4, 'rgba(255,200,120,0.6)', 2.6);
    }
    spawnWorldBurst(base - 350, -0.28, 16, ['#ff5a00', '#ffb300', '#fff3c4'], 0.8);
  } else if (name === 'drift') {
    const seg = findShotSegment((sg, i) => i > 600 && sg.curve < -3.3 && (sg.lavaL || sg.lavaR)
      && Math.abs(sg.p2.world.y - sg.p1.world.y) < 60);
    const base = lap + seg.index * SEG_LEN + 60;
    placeRacer(0, base, 0.34, 0.86, {
      item: 'ash', drifting: true, driftDir: -1, driftCharge: 1.3, steerVis: -1,
    });
    placeRacer(1, base + 1450, -0.35, 0.4, { spinTimer: 1.1, spinAngle: 2.3 });
    placeRacer(2, base + 3150, 0.45, 0.95, { steerVis: -0.6 });
    placeRacer(3, base - 800, -0.55, 0.94);
    placeRacer(4, base - 1900, 0.3, 0.92);
    placeRacer(5, base - 3100, -0.15, 0.91);
    placeRacer(6, base - 4300, 0.55, 0.9);
    placeRacer(7, base - 5600, -0.45, 0.88);
    game.projectiles.push({ z: base + 1300, x: -0.3, owner: p, speed: 14000, life: 1 });
    game.raceTime = 63.5;
    p.lapTimes = [51.2];
    p.bestLap = 51.2;
    p.lapStart = 40.1;
    game.state = 'race';
    game.message = { text: 'DIRECT HIT!', sub: 'KIRA spins in the hairpin', t: 0.4, dur: 99, color: '#7ac74f' };
    spawnWorldBurst(base + 1450, -0.35, 34, ['#ffb300', '#ff5a00', '#fff3c4', '#8d8496'], 1.1);
    for (let i = 0; i < 70; i++) {
      spawnScreen(W / 2 + 118 + (rng() - 0.5) * 90, H - 52 - rng() * 26,
        150 + rng() * 340, -60 - rng() * 240, 0.9 + rng() * 0.6,
        i % 3 ? '#ffb300' : '#fff3c4', 3.2 + rng() * 4.2, 420);
    }
    for (let i = 0; i < 12; i++) {
      spawnScreen(W / 2 + 130 + (rng() - 0.5) * 70, H - 66 - rng() * 30,
        50 + rng() * 90, -50 - rng() * 70, 0.9 + rng() * 0.5, 'rgba(180,170,190,0.5)', 14 + rng() * 18, -50);
    }
  } else if (name === 'final') {
    const base = TOTAL_LAPS * lap - 3300;
    placeRacer(0, base, -0.2, 1.14, { item: 'magma', boostTimer: 1.3, boostPower: 1, steerVis: 0.25 });
    placeRacer(1, base + 1450, 0.3, 0.97, { steerVis: 0.2 });
    placeRacer(2, base - 850, 0.52, 0.95, { boostTimer: 0.9, boostPower: 1 });
    placeRacer(3, base - 2050, -0.45, 0.93);
    placeRacer(4, base - 3300, 0.15, 0.92);
    placeRacer(5, base - 4600, -0.3, 0.9);
    placeRacer(6, base - 5900, 0.4, 0.89);
    placeRacer(7, base - 7200, -0.1, 0.87);
    game.raceTime = 96.4;
    p.lapTimes = [49.8, 47.9];
    p.bestLap = 47.9;
    p.lapStart = 49.8;
    game.state = 'race';
    game.message = { text: 'FINAL LAP!', sub: 'One kart between you and the cup', t: 0.4, dur: 99, color: '#ff5a1f' };
    spawnWorldBurst(base - 350, -0.2, 14, ['#ff5a00', '#ffb300', '#fff3c4'], 0.8);
  } else if (name === 'results') {
    const seg = findShotSegment((sg, i) => sg.lavaL && sg.lavaR && Math.abs(sg.curve) < 2
      && !track.segments.slice(i - 6, i + 14).some((s2) => s2.itemRow));
    const base = 2 * lap + seg.index * SEG_LEN;
    placeRacer(0, base, 0, 0.55);
    placeRacer(1, base + 900, 0.45, 0.6);
    placeRacer(2, base + 1900, -0.4, 0.6);
    placeRacer(3, base - 900, -0.5, 0.55);
    placeRacer(4, base - 2000, 0.3, 0.5);
    placeRacer(5, base - 3200, -0.2, 0.5);
    placeRacer(6, base - 4500, 0.5, 0.48);
    placeRacer(7, base - 5800, -0.4, 0.46);
    const times = [141.2, 143.5, 146.3, 149.8, 152.4, 155.1, 158.6, 162.0];
    game.racers.forEach((racer, i) => { racer.finishTime = times[i]; });
    p.lapTimes = [48.2, 46.9, 46.1];
    p.bestLap = 46.1;
    game.raceTime = 141.2;
    game.state = 'results';
    for (let i = 0; i < 110; i++) {
      spawnScreen(rng() * W, rng() * H * 0.55, (rng() - 0.5) * 70, 90 + rng() * 170,
        2.2 + rng(), ['#ffb300', '#ff5a00', '#7ac74f', '#12b5cb', '#f5ead2'][i % 5], 3 + rng() * 4, 90);
    }
  }
  updatePositions();
}

// ---------------------------------------------------------------- tests
function runAutotest() {
  resetRace();
  game.state = 'race';
  game.autopilot = true;
  let steps = 0;
  let sawPositionChange = false;
  let startPosition = player().position;
  while (game.state !== 'results' && steps < 60 * 280) {
    const p = player();
    if (p.item) {
      const ahead = game.racers.some((o) => o !== p && o.z - p.z > 300 && o.z - p.z < 8000);
      const behind = game.racers.some((o) => o !== p && p.z - o.z > 300 && p.z - o.z < 4000);
      if (p.item === 'boost' || (p.item === 'magma' && ahead) || (p.item === 'ash' && behind)) useItem(p);
    }
    update(1 / 60);
    if (player().position !== startPosition) sawPositionChange = true;
    steps++;
  }
  const p = player();
  const result = {
    finished: p.finishTime !== null,
    state: game.state,
    raceTime: Math.round(game.raceTime * 10) / 10,
    playerPosition: p.position,
    lapTimes: p.lapTimes.map((t) => Math.round(t * 10) / 10),
    bestLap: p.bestLap && Math.round(p.bestLap * 10) / 10,
    itemsPicked: game.stats.itemsPicked,
    itemsUsed: game.stats.itemsUsed,
    driftBoosts: game.stats.driftBoosts,
    spins: game.stats.spins,
    positionChanges: game.stats.positionChanges,
    sawPositionChange,
    aiFinished: game.racers.filter((r) => !r.isPlayer && r.finishTime !== null).length,
    standings: standings().map((r) => r.name),
  };
  result.ok = result.finished && result.lapTimes.length === 3
    && result.itemsPicked > 0 && result.itemsUsed > 0
    && result.driftBoosts > 0 && result.sawPositionChange;
  statusEl.textContent = `AUTOTEST ${JSON.stringify(result)}`;
  document.title = `AUTOTEST ok=${result.ok}`;
  render();
}

function runPlaytest() {
  const press = (code, type = 'keydown') =>
    window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
  const steps = [
    [150, () => press('Enter')],
    [4200, () => press('ArrowUp')],
    [5200, () => press('ArrowRight')],
    [6000, () => press('ArrowRight', 'keyup')],
    [6100, () => press('ArrowLeft')],
    [6900, () => press('ArrowLeft', 'keyup')],
    [7000, () => press('ShiftLeft')],
    [7600, () => press('ArrowRight')],
    [8600, () => { press('ArrowRight', 'keyup'); press('ShiftLeft', 'keyup'); }],
    [8800, () => press('Space')],
    [9200, () => press('KeyP')],
    [9800, () => press('KeyP')],
    [10200, () => press('KeyM')],
    [10600, () => press('KeyM')],
    [11200, () => {
      const p = player();
      const result = {
        state: game.state, paused: game.paused,
        speed: Math.round(p.speed), z: Math.round(p.z),
        position: p.position, lap: lapOf(p), raceTime: Math.round(game.raceTime * 10) / 10,
      };
      result.ok = game.state === 'race' && p.z > 3000 && p.speed > 1000;
      statusEl.textContent = `PLAYTEST ${JSON.stringify(result)}`;
      document.title = `PLAYTEST ok=${result.ok}`;
    }],
  ];
  for (const [delay, fn] of steps) setTimeout(fn, delay);
}

// ---------------------------------------------------------------- boot
enterTitle();
if (shotMode) setupShot(shotMode);
else statusEl.textContent = 'Volcano Rush. Press Enter or click Start Race.';
window.__volcano = {
  game, track, player, startCountdown, useItem,
  state: () => ({
    state: game.state, position: player().position, lap: lapOf(player()),
    speed: Math.round(player().speed), z: Math.round(player().z),
  }),
};
window.addEventListener('error', (e) => {
  statusEl.textContent = `ERROR ${e.message}`;
  document.title = 'ERROR';
});

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (game.shotFrozen) {
    game.time += dt;
    updateParticles(dt);
  } else if (!params.has('autotest')) {
    update(dt);
  }
  // The volcano keeps erupting whatever the race is doing.
  if (game.craterX && rng() < 0.55) {
    spawnScreen(game.craterX + (rng() - 0.5) * 26, game.craterY - 6,
      (rng() - 0.5) * 60, -(120 + rng() * 190), 1.1 + rng() * 0.9,
      rng() < 0.6 ? '#ffb300' : '#ff5a00', 2 + rng() * 3.2, 340);
  }
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
if (params.has('autotest')) runAutotest();
if (params.has('playtest')) runPlaytest();
