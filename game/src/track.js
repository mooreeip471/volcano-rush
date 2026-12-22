// Volcano Rush track: a closed loop of road segments around the crater rim.
// Each segment knows its curve, its height, the scenery standing beside it,
// and whether a row of item boxes floats over it. Everything is generated
// from a fixed recipe, so every race runs on the same mountain.

export const SEG_LEN = 300;      // world units per segment
export const ROAD_W = 2100;      // half-width of the road in world units
export const RUMBLE = 3;         // segments per colour band
export const TOTAL_LAPS = 3;

const easeIn = (a, b, t) => a + (b - a) * t * t;
const easeInOut = (a, b, t) => a + (b - a) * (-Math.cos(t * Math.PI) / 2 + 0.5);

// Small deterministic generator so the mountain is identical on every load.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildTrack() {
  const segments = [];
  const lastY = () => (segments.length === 0 ? 0 : segments[segments.length - 1].p2.world.y);

  function addSegment(curve, y) {
    const n = segments.length;
    segments.push({
      index: n,
      curve,
      p1: { world: { y: lastY(), z: n * SEG_LEN }, camera: {}, screen: {} },
      p2: { world: { y, z: (n + 1) * SEG_LEN }, camera: {}, screen: {} },
      sprites: [],
      itemRow: null,      // array of lateral offsets when boxes float here
      lavaL: false,
      lavaR: false,
      clip: 0,
      fog: 0,
      looped: false,
    });
  }

  // A stretch of road: curve and height ease in, hold, then ease back out.
  function addRoad(enter, hold, leave, curve, hill) {
    const startY = lastY();
    const endY = startY + hill * SEG_LEN;
    const total = enter + hold + leave;
    for (let n = 0; n < enter; n++) {
      addSegment(easeIn(0, curve, n / enter), easeInOut(startY, endY, n / total));
    }
    for (let n = 0; n < hold; n++) {
      addSegment(curve, easeInOut(startY, endY, (enter + n) / total));
    }
    for (let n = 0; n < leave; n++) {
      addSegment(easeInOut(curve, 0, n / leave), easeInOut(startY, endY, (enter + hold + n) / total));
    }
  }

  // The lap, in order. Positive curve bends right, negative bends left;
  // hill is the height gained over the stretch, in segment lengths.
  addRoad(25, 25, 25, 0, 0);        // start straight under the arch
  addRoad(30, 30, 30, 2, 6);        // gentle right, climbing the flank
  addRoad(25, 25, 25, -3, 4);       // left sweeper past the ash fields
  addRoad(20, 20, 20, 0, -8);       // plunge down the far side
  addRoad(35, 35, 35, 4, 0);        // long right along the lava river
  addRoad(20, 20, 20, -5, 10);      // tight left hairpin, steep climb
  addRoad(15, 15, 15, 0, 6);        // short straight to the rim
  addRoad(30, 30, 30, 3, -4);       // right over the crater rim
  addRoad(25, 25, 25, -2, -6);      // left, dropping through the torches
  addRoad(20, 30, 20, 5, 2);        // fast right kink by the obsidian spires
  addRoad(30, 30, 30, -4, 0);       // left bowl around the lava lake
  addRoad(25, 25, 25, 2, -10);      // right and down toward home
  addRoad(20, 20, 20, 0, 0);        // flat run to the finish arch

  const count = segments.length;
  const trackLength = count * SEG_LEN;
  const rng = mulberry32(20261222);

  // Lava rivers run beside chosen stretches of the lap. Fractions of the lap:
  // [from, to, side] where side is -1 left, +1 right, 0 both.
  const lavaRuns = [
    [0.02, 0.10, 1], [0.16, 0.24, -1], [0.30, 0.42, 0],
    [0.48, 0.55, 1], [0.60, 0.68, 0], [0.74, 0.82, -1],
    [0.86, 0.93, 0], [0.96, 1.00, 1],
  ];
  for (const seg of segments) {
    const f = seg.index / count;
    for (const [from, to, side] of lavaRuns) {
      if (f >= from && f < to) {
        if (side <= 0) seg.lavaL = true;
        if (side >= 0) seg.lavaR = true;
      }
    }
  }

  // Scenery: obsidian spires, charred trees, ember crystals, torch poles.
  const decorKinds = ['rock', 'rock', 'tree', 'crystal', 'rock', 'tree'];
  for (const seg of segments) {
    const i = seg.index;
    if (i % 9 === 4) seg.sprites.push({ kind: 'torch', offset: -1.32, seed: rng() });
    if (i % 9 === 0 && i > 0) seg.sprites.push({ kind: 'torch', offset: 1.32, seed: rng() });
    if (rng() < 0.42) {
      const side = rng() < 0.5 ? -1 : 1;
      seg.sprites.push({
        kind: decorKinds[Math.floor(rng() * decorKinds.length)],
        offset: side * (1.85 + rng() * 1.7),
        seed: rng(),
      });
    }
    if (rng() < 0.16) {
      const side = rng() < 0.5 ? -1 : 1;
      seg.sprites.push({ kind: 'rock', offset: side * (3.6 + rng() * 2.2), seed: rng(), far: true });
    }
  }

  // The finish arch straddles segment 0; a start gantry sits a little before it.
  segments[0].sprites.push({ kind: 'arch', offset: 0, seed: 0 });

  // Item boxes: a row of three every so often, never right at the start.
  const itemEvery = 78;
  for (let i = 62; i < count; i += itemEvery) {
    segments[i].itemRow = [-0.55, 0, 0.55];
  }

  // Minimap outline: walk the lap integrating the curve into a heading.
  // Pseudo-3D curves are exaggerated, so the turn rate is scaled by total
  // absolute curve (keeps bends readable) and a steady correction is spread
  // around the lap so the loop closes.
  let totalAbsCurve = 0, totalCurve = 0;
  for (const seg of segments) {
    totalAbsCurve += Math.abs(seg.curve);
    totalCurve += seg.curve;
  }
  const turnRate = (Math.PI * 2) / Math.max(1, totalAbsCurve);
  const correction = (Math.PI * 2 - totalCurve * turnRate) / count;
  const raw = [];
  let heading = 0, mx = 0, my = 0;
  for (const seg of segments) {
    heading += seg.curve * turnRate + correction;
    mx += Math.sin(heading);
    my -= Math.cos(heading);
    raw.push({ x: mx, y: my });
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const pt of raw) {
    minX = Math.min(minX, pt.x); maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y); maxY = Math.max(maxY, pt.y);
  }
  const span = Math.max(maxX - minX, maxY - minY) || 1;
  const mapPoints = raw.map((pt) => ({
    x: 0.08 + ((pt.x - minX) / span) * 0.84,
    y: 0.08 + ((pt.y - minY) / span) * 0.84,
  }));

  return { segments, count, trackLength, mapPoints };
}

export function segmentAt(track, z) {
  const wrapped = ((z % track.trackLength) + track.trackLength) % track.trackLength;
  return track.segments[Math.floor(wrapped / SEG_LEN) % track.count];
}

// Average curve a little ahead of a position, for AI braking and racing lines.
export function curveAhead(track, z, lookSegments = 14) {
  const base = segmentAt(track, z).index;
  let sum = 0;
  for (let i = 4; i < 4 + lookSegments; i++) {
    sum += track.segments[(base + i) % track.count].curve;
  }
  return sum / lookSegments;
}
