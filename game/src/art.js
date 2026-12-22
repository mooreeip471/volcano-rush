// Volcano Rush art: every kart, item and piece of scenery is drawn with
// canvas shapes at runtime. No images anywhere in the game.

export function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// Darken (f < 1) or lighten (f > 1) a #rrggbb colour.
export function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  const r = c((n >> 16) & 255), g = c((n >> 8) & 255), b = c(n & 255);
  return `rgb(${r},${g},${b})`;
}

function poly(ctx, points, fill) {
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

// A kart seen from behind and slightly above: fat rear tyres, side pods,
// spoiler, driver with a striped helmet, twin exhausts. `w` is the kart's
// screen width, (x, y) is the ground point under its centre.
// opts: { color, suit, helmet, steer, drift (-1..1), boost 0..1, spin rad,
//         number, time, seed, braking }
export function drawKart(ctx, x, y, w, opts) {
  const { color, suit, helmet, steer = 0, drift = 0, boost = 0, spin = 0,
    number = 1, time = 0, seed = 0, braking = false } = opts;
  const u = w / 100; // one design unit

  ctx.save();
  ctx.translate(x, y);
  // Ground shadow stays flat even while the kart spins above it.
  ellipse(ctx, 0, -2 * u, 52 * u, 9 * u, 'rgba(0,0,0,0.42)');
  if (spin) { ctx.translate(0, -34 * u); ctx.rotate(spin); }
  else if (drift) ctx.rotate(drift * 0.16);
  else if (steer) ctx.rotate(steer * 0.045);

  // Boost flames first, so the exhausts overlap their roots.
  if (boost > 0) {
    for (const side of [-1, 1]) {
      const flicker = 0.8 + 0.35 * Math.sin(time * 47 + seed * 9 + side * 2.1);
      const len = (34 + 30 * boost) * flicker * u;
      const fx = side * 13 * u, fy = -13 * u;
      poly(ctx, [[fx - 7 * u, fy], [fx + 7 * u, fy], [fx + side * 3 * u, fy + len]], 'rgba(255,90,0,0.85)');
      poly(ctx, [[fx - 4.5 * u, fy], [fx + 4.5 * u, fy], [fx + side * 2 * u, fy + len * 0.72]], 'rgba(255,176,0,0.95)');
      poly(ctx, [[fx - 2.2 * u, fy], [fx + 2.2 * u, fy], [fx, fy + len * 0.45]], 'rgba(255,246,200,0.98)');
    }
  }

  // Rear tyres: tall, wide, with glowing-hot rims.
  for (const side of [-1, 1]) {
    const tx = side * 38 * u;
    rr(ctx, tx - 13 * u, -34 * u, 26 * u, 34 * u, 8 * u);
    ctx.fillStyle = '#141017';
    ctx.fill();
    rr(ctx, tx - 13 * u, -34 * u, 26 * u, 10 * u, 5 * u);
    ctx.fillStyle = '#2b2230';
    ctx.fill();
    ellipse(ctx, tx, -13 * u, 7.5 * u, 7.5 * u, '#3a2f42');
    ellipse(ctx, tx, -13 * u, 4 * u, 4 * u, braking ? '#ff2a1a' : '#ffb300');
    // Tread slashes.
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 2.4 * u;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(tx - 11 * u, (-28 + i * 9) * u);
      ctx.lineTo(tx + 11 * u, (-23 + i * 9) * u);
      ctx.stroke();
    }
  }
  // Front tyres peeking out ahead of the pods.
  for (const side of [-1, 1]) {
    const tx = side * 34 * u;
    rr(ctx, tx - 8 * u, -40 * u, 16 * u, 22 * u, 6 * u);
    ctx.fillStyle = '#191320';
    ctx.fill();
    ellipse(ctx, tx, -24 * u, 3.4 * u, 3.4 * u, '#ffb300');
  }

  // Chassis: wide at the back, tapering to the nose.
  poly(ctx, [[-40 * u, -14 * u], [40 * u, -14 * u], [30 * u, -46 * u], [-30 * u, -46 * u]], shade(color, 0.72));
  poly(ctx, [[-34 * u, -20 * u], [34 * u, -20 * u], [26 * u, -46 * u], [-26 * u, -46 * u]], color);
  // Side pods.
  for (const side of [-1, 1]) {
    poly(ctx, [
      [side * 26 * u, -16 * u], [side * 44 * u, -18 * u],
      [side * 40 * u, -34 * u], [side * 27 * u, -38 * u],
    ], shade(color, 1.12));
  }
  // Nose cone and centre stripe.
  poly(ctx, [[-15 * u, -44 * u], [15 * u, -44 * u], [7 * u, -58 * u], [-7 * u, -58 * u]], shade(color, 1.18));
  poly(ctx, [[-4.5 * u, -18 * u], [4.5 * u, -18 * u], [3 * u, -58 * u], [-3 * u, -58 * u]], 'rgba(255,244,214,0.92)');
  // Rear panel with the race number.
  rr(ctx, -17 * u, -34 * u, 34 * u, 17 * u, 4 * u);
  ctx.fillStyle = shade(color, 0.55);
  ctx.fill();
  ellipse(ctx, 0, -25.5 * u, 8.5 * u, 8.5 * u, '#fff4d6');
  ctx.fillStyle = '#241423';
  ctx.font = `900 ${13 * u}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(number), 0, -25 * u);
  // Exhaust pipes.
  for (const side of [-1, 1]) {
    rr(ctx, side * 13 * u - 4.5 * u, -17 * u, 9 * u, 7 * u, 2.5 * u);
    ctx.fillStyle = '#574b63';
    ctx.fill();
    ellipse(ctx, side * 13 * u, -11.5 * u, 3.4 * u, 2.2 * u, '#120a16');
  }

  // Seat back, then the driver.
  rr(ctx, -16 * u, -58 * u, 32 * u, 24 * u, 7 * u);
  ctx.fillStyle = '#241a2e';
  ctx.fill();
  // Torso in the racing suit, leaning with the steering.
  const lean = steer * 4 * u + drift * 5 * u;
  poly(ctx, [
    [-13 * u, -44 * u], [13 * u, -44 * u],
    [10 * u + lean, -66 * u], [-10 * u + lean, -66 * u],
  ], suit);
  poly(ctx, [[-3.5 * u + lean * 0.4, -44 * u], [3.5 * u + lean * 0.4, -44 * u],
    [2.5 * u + lean, -66 * u], [-2.5 * u + lean, -66 * u]], shade(suit, 1.35));
  // Arms reaching to the wheel.
  ctx.strokeStyle = suit;
  ctx.lineWidth = 7 * u;
  ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 11 * u + lean, -62 * u);
    ctx.lineTo(side * 9 * u + lean * 0.6, -52 * u);
    ctx.stroke();
  }
  // Steering wheel.
  ctx.strokeStyle = '#17101f';
  ctx.lineWidth = 3.4 * u;
  ctx.beginPath();
  ctx.ellipse(lean * 0.6, -53 * u, 10.5 * u, 6 * u, steer * 0.5, 0, Math.PI * 2);
  ctx.stroke();
  // Helmet: shell, centre stripe, dark visor band at the back rim.
  const hx = lean, hy = -76 * u;
  ellipse(ctx, hx, hy, 12.4 * u, 12 * u, helmet);
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(hx, hy, 12.4 * u, 12 * u, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = shade(helmet, 1.45);
  ctx.fillRect(hx - 4 * u, hy - 14 * u, 8 * u, 28 * u);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath();
  ctx.ellipse(hx - 6 * u, hy - 6 * u, 4.5 * u, 3 * u, -0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = shade(helmet, 0.55);
  ctx.fillRect(hx - 14 * u, hy + 8.5 * u, 28 * u, 5 * u);
  ctx.restore();

  // Spoiler on two struts, above everything at the back.
  for (const side of [-1, 1]) {
    poly(ctx, [[side * 20 * u, -34 * u], [side * 25 * u, -34 * u],
      [side * 27 * u, -56 * u], [side * 22 * u, -56 * u]], '#241a2e');
  }
  rr(ctx, -42 * u, -63 * u, 84 * u, 9 * u, 3.5 * u);
  ctx.fillStyle = shade(color, 0.85);
  ctx.fill();
  rr(ctx, -42 * u, -63 * u, 84 * u, 3.6 * u, 1.8 * u);
  ctx.fillStyle = shade(color, 1.3);
  ctx.fill();
  for (const side of [-1, 1]) {
    rr(ctx, side * 42 * u - (side > 0 ? 0 : 5 * u), -68 * u, 5 * u, 17 * u, 2 * u);
    ctx.fillStyle = shade(color, 0.65);
    ctx.fill();
  }

  ctx.restore();
}

// Item icons, drawn centred at (x, y) inside a box of side s.
export function drawItemIcon(ctx, type, x, y, s, time = 0) {
  ctx.save();
  ctx.translate(x, y);
  const u = s / 100;
  if (type === 'magma') {
    const glow = ctx.createRadialGradient(0, 0, 4 * u, 0, 0, 46 * u);
    glow.addColorStop(0, 'rgba(255,190,60,0.95)');
    glow.addColorStop(0.55, 'rgba(255,90,0,0.75)');
    glow.addColorStop(1, 'rgba(255,60,0,0)');
    ellipse(ctx, 0, 0, 46 * u, 46 * u, glow);
    ellipse(ctx, 0, 0, 30 * u, 30 * u, '#e63c00');
    ellipse(ctx, -7 * u, -8 * u, 19 * u, 17 * u, '#ff7a00');
    ellipse(ctx, -11 * u, -13 * u, 9 * u, 8 * u, '#ffc21f');
    // Crust cracks.
    ctx.strokeStyle = '#5c1400';
    ctx.lineWidth = 3.4 * u;
    ctx.lineCap = 'round';
    const cracks = [[-24, 8, -8, 2], [-8, 2, 4, 14], [4, 14, 20, 10], [-2, -26, 2, -10], [2, -10, 16, -16]];
    for (const [x1, y1, x2, y2] of cracks) {
      ctx.beginPath();
      ctx.moveTo(x1 * u, y1 * u);
      ctx.lineTo(x2 * u, y2 * u);
      ctx.stroke();
    }
  } else if (type === 'ash') {
    const puffs = [[-22, 10, 20], [0, -6, 27], [23, 9, 21], [-4, 16, 24], [14, -16, 17]];
    for (const [px, py, pr] of puffs) ellipse(ctx, px * u, py * u, pr * u, pr * 0.82 * u, '#8d8496');
    for (const [px, py, pr] of puffs) ellipse(ctx, (px - 4) * u, (py - 5) * u, pr * 0.62 * u, pr * 0.5 * u, '#b7aec2');
    ellipse(ctx, -8 * u, 2 * u, 5 * u, 5 * u, '#3c3348');
    ellipse(ctx, 13 * u, 0, 5 * u, 5 * u, '#3c3348');
    ctx.strokeStyle = '#3c3348';
    ctx.lineWidth = 4 * u;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(2 * u, 14 * u, 10 * u, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else if (type === 'boost') {
    const flicker = 1 + 0.08 * Math.sin(time * 31);
    const flame = (scale, fill) => {
      ctx.beginPath();
      ctx.moveTo(0, -44 * u * scale * flicker);
      ctx.bezierCurveTo(24 * u * scale, -16 * u, 30 * u * scale, 8 * u, 18 * u * scale, 30 * u);
      ctx.bezierCurveTo(10 * u * scale, 44 * u, -10 * u * scale, 44 * u, -18 * u * scale, 30 * u);
      ctx.bezierCurveTo(-30 * u * scale, 8 * u, -24 * u * scale, -16 * u, 0, -44 * u * scale * flicker);
      ctx.fillStyle = fill;
      ctx.fill();
    };
    flame(1, '#ff5a00');
    flame(0.68, '#ffb300');
    flame(0.38, '#fff3c4');
  }
  ctx.restore();
}

// A floating item box: obsidian cube with a molten question mark.
export function drawItemBox(ctx, x, y, w, time, seed) {
  const bob = Math.sin(time * 2.6 + seed * 6.28) * w * 0.07;
  const squash = 0.72 + 0.28 * Math.abs(Math.cos(time * 1.9 + seed * 6.28));
  const bw = w * squash, bh = w;
  ctx.save();
  ctx.translate(x, y + bob);
  const glow = ctx.createRadialGradient(0, 0, w * 0.1, 0, 0, w * 0.95);
  glow.addColorStop(0, 'rgba(255,140,0,0.5)');
  glow.addColorStop(1, 'rgba(255,90,0,0)');
  ellipse(ctx, 0, 0, w * 0.95, w * 0.95, glow);
  rr(ctx, -bw / 2, -bh / 2, bw, bh, w * 0.16);
  const grad = ctx.createLinearGradient(0, -bh / 2, 0, bh / 2);
  grad.addColorStop(0, '#4a2b57');
  grad.addColorStop(0.5, '#2c1838');
  grad.addColorStop(1, '#1b0f26');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = '#ff8a00';
  ctx.lineWidth = Math.max(1.5, w * 0.045);
  ctx.stroke();
  ctx.fillStyle = '#ffb300';
  ctx.font = `900 ${bh * 0.62}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, bh * 0.03);
  ctx.restore();
}

// Roadside scenery. (x, y) is the ground point, w the sprite width.
export function drawDecor(ctx, kind, x, y, w, time, seed) {
  const u = w / 100;
  ctx.save();
  ctx.translate(x, y);
  if (kind === 'rock') {
    const lean = (seed - 0.5) * 22;
    ellipse(ctx, 0, -2 * u, 46 * u, 8 * u, 'rgba(0,0,0,0.35)');
    poly(ctx, [[-38 * u, 0], [-26 * u, -62 * u], [lean * u, -118 * u], [24 * u, -70 * u], [40 * u, 0]], '#1d1426');
    poly(ctx, [[lean * u, -118 * u], [24 * u, -70 * u], [40 * u, 0], [6 * u, 0], [2 * u, -64 * u]], '#2e1f3d');
    // Molten rim light down one edge.
    ctx.strokeStyle = 'rgba(255,122,0,0.85)';
    ctx.lineWidth = 3 * u;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(lean * u, -118 * u);
    ctx.lineTo(24 * u, -70 * u);
    ctx.lineTo(38 * u, -4 * u);
    ctx.stroke();
    poly(ctx, [[-44 * u, 0], [-36 * u, -26 * u], [-18 * u, -8 * u], [-16 * u, 0]], '#261a33');
  } else if (kind === 'tree') {
    ellipse(ctx, 0, -2 * u, 34 * u, 7 * u, 'rgba(0,0,0,0.35)');
    ctx.strokeStyle = '#120b18';
    ctx.lineCap = 'round';
    const branch = (x1, y1, x2, y2, lw) => {
      ctx.lineWidth = lw * u;
      ctx.beginPath();
      ctx.moveTo(x1 * u, y1 * u);
      ctx.lineTo(x2 * u, y2 * u);
      ctx.stroke();
    };
    branch(0, 0, (seed - 0.5) * 16, -74, 11);
    branch(0, -40, -34, -78, 6);
    branch(2, -52, 32, -92, 6);
    branch(-18, -60, -44, -66, 3.6);
    branch(18, -72, 44, -84, 3.6);
    branch(0, -70, -6, -104, 4);
    // Embers still glowing in the bark.
    ctx.fillStyle = 'rgba(255,122,0,0.9)';
    for (let i = 0; i < 4; i++) {
      const ey = -18 - i * 16 - seed * 8;
      ellipse(ctx, Math.sin(seed * 20 + i * 2.4) * 5 * u, ey * u, 2.2 * u, 2.2 * u, 'rgba(255,140,0,0.9)');
    }
  } else if (kind === 'crystal') {
    ellipse(ctx, 0, -2 * u, 40 * u, 7 * u, 'rgba(0,0,0,0.35)');
    const shard = (cx, h, lean, fill) => {
      poly(ctx, [[(cx - 11) * u, 0], [(cx + lean) * u, -h * u], [(cx + 11) * u, 0]], fill);
    };
    shard(-20, 52, -8, '#b34a00');
    shard(18, 64, 10, '#d95d00');
    shard(0, 92, 2, '#ff7a00');
    poly(ctx, [[-2 * u, -92 * u], [11 * u, 0], [0, 0]], '#ffb300');
    const glow = ctx.createRadialGradient(0, -30 * u, 2, 0, -30 * u, 62 * u);
    glow.addColorStop(0, 'rgba(255,150,0,0.4)');
    glow.addColorStop(1, 'rgba(255,90,0,0)');
    ellipse(ctx, 0, -30 * u, 62 * u, 62 * u, glow);
  } else if (kind === 'torch') {
    ellipse(ctx, 0, -2 * u, 16 * u, 4 * u, 'rgba(0,0,0,0.35)');
    poly(ctx, [[-3.4 * u, 0], [3.4 * u, 0], [2.2 * u, -86 * u], [-2.2 * u, -86 * u]], '#241a2e');
    rr(ctx, -10 * u, -98 * u, 20 * u, 14 * u, 3 * u);
    ctx.fillStyle = '#3a2a1a';
    ctx.fill();
    const flicker = 1 + 0.16 * Math.sin(time * 13 + seed * 40);
    const flame = (scale, fill) => {
      ctx.beginPath();
      ctx.moveTo(0, (-98 - 44 * scale * flicker) * u);
      ctx.bezierCurveTo(13 * u * scale, -112 * u, 12 * u * scale, -96 * u, 0, -90 * u);
      ctx.bezierCurveTo(-12 * u * scale, -96 * u, -13 * u * scale, -112 * u, 0, (-98 - 44 * scale * flicker) * u);
      ctx.fillStyle = fill;
      ctx.fill();
    };
    flame(1, 'rgba(255,90,0,0.92)');
    flame(0.62, '#ffb300');
    flame(0.34, '#fff3c4');
    const glow = ctx.createRadialGradient(0, -108 * u, 2, 0, -108 * u, 58 * u);
    glow.addColorStop(0, 'rgba(255,150,0,0.38)');
    glow.addColorStop(1, 'rgba(255,90,0,0)');
    ellipse(ctx, 0, -108 * u, 58 * u, 58 * u, glow);
  } else if (kind === 'arch') {
    // w spans the whole road here; pillars stand just off each edge.
    const pillarW = w * 0.055, pillarH = w * 0.34;
    for (const side of [-1, 1]) {
      const px = side * w * 0.56;
      rr(ctx, px - pillarW / 2, -pillarH, pillarW, pillarH, pillarW * 0.18);
      ctx.fillStyle = '#2c1838';
      ctx.fill();
      ctx.fillStyle = '#ff7a00';
      ctx.fillRect(px - pillarW / 2, -pillarH, pillarW, pillarH * 0.05);
      // Flame bowl on top of each pillar.
      const flicker = 1 + 0.15 * Math.sin(time * 12 + side);
      poly(ctx, [
        [px - pillarW * 0.42, -pillarH], [px + pillarW * 0.42, -pillarH],
        [px, -pillarH - w * 0.075 * flicker],
      ], 'rgba(255,110,0,0.95)');
      poly(ctx, [
        [px - pillarW * 0.24, -pillarH], [px + pillarW * 0.24, -pillarH],
        [px, -pillarH - w * 0.045 * flicker],
      ], '#ffc21f');
    }
    // Beam with checkered band and the race name.
    const beamY = -pillarH, beamH = w * 0.085;
    rr(ctx, -w * 0.60, beamY - beamH, w * 1.20, beamH, beamH * 0.16);
    const grad = ctx.createLinearGradient(0, beamY - beamH, 0, beamY);
    grad.addColorStop(0, '#4a2b57');
    grad.addColorStop(1, '#241231');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = '#ff8a00';
    ctx.lineWidth = Math.max(1.5, w * 0.006);
    ctx.stroke();
    const sq = beamH * 0.34;
    for (let i = 0; i < Math.floor((w * 1.16) / sq); i++) {
      ctx.fillStyle = i % 2 ? '#f5ead2' : '#17101f';
      ctx.fillRect(-w * 0.58 + i * sq, beamY - sq, sq, sq);
    }
    if (w > 260) {
      ctx.fillStyle = '#ffb300';
      ctx.font = `900 ${beamH * 0.52}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('VOLCANO RUSH', 0, beamY - beamH * 0.62);
    }
  }
  ctx.restore();
}
