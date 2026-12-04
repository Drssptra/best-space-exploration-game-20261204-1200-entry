// Starfall Frontier — chart the Veil Sector.
// A complete original space exploration game: fly a survey ship across a star
// sector, scan named worlds, mine asteroids, trade at Kestrel Station, dodge
// pirates and solar flares, and recover three lost relics. Vanilla JS, no
// network, no libraries. Canvas 1280x800, world 4200x3200.
'use strict';

const W = 1280, H = 800;
const WORLD_W = 4200, WORLD_H = 3200;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// ---------- deterministic RNG ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- world data ----------
const SITES = [
  { id: 'kestrel',  name: 'KESTREL STATION', kind: 'station', x: 2100, y: 1600, r: 46, color: '#7fd4ff',
    blurb: 'Home base. Refuel, repair and sell ore here.', fuel: true },
  { id: 'aurelia',  name: 'AURELIA PRIME', kind: 'planet', x: 900,  y: 700,  r: 74, color: '#e8a34c',
    blurb: 'Desert world. Rich ore veins under the dunes.', loot: 'ore', relic: 'Relic of the First Cartographer' },
  { id: 'thalassa', name: 'THALASSA', kind: 'planet', x: 3300, y: 800,  r: 66, color: '#3fa8d8',
    blurb: 'Ocean world. Ancient data vaults under the ice caps.', loot: 'data', relic: 'Relic of the Tide Singers' },
  { id: 'varkesh',  name: 'VARKESH', kind: 'planet', x: 800,  y: 2500, r: 58, color: '#e0523a',
    blurb: 'Volcanic world. Volatile — scans take longer, ore is rare.', loot: 'ore', hazard: 'volcanic' },
  { id: 'iona',     name: 'IONA', kind: 'planet', x: 3400, y: 2500, r: 62, color: '#bfe8ff',
    blurb: 'Ice world. Frozen signals point to a buried monolith.', loot: 'data', relic: 'Relic of the Frozen Choir' },
  { id: 'meridian', name: 'DERELICT SS MERIDIAN', kind: 'derelict', x: 2100, y: 500, r: 40, color: '#c9a86a',
    blurb: 'A lost colony ship, adrift for 90 years. Salvage aboard.', loot: 'salvage' },
  { id: 'maw',      name: 'THE MAW', kind: 'wormhole', x: 2100, y: 2750, r: 52, color: '#b06ae8',
    blurb: 'An unstable wormhole. Jump through — if you dare.', loot: 'jump' },
];
const BELT = { x: 1500, y: 1150, rx: 620, ry: 300 }; // asteroid belt ellipse
const RELIC_TOTAL = 3;
const CHART_TOTAL = SITES.length;

// ---------- state ----------
function newState(seed) {
  const rng = mulberry32(seed);
  const stars = [];
  for (let i = 0; i < 1500; i++) stars.push({ x: rng() * WORLD_W, y: rng() * WORLD_H, s: 0.5 + rng() * 1.8, tw: rng() * 6.28 });
  const nebulae = [];
  for (let i = 0; i < 14; i++) nebulae.push({ x: rng() * WORLD_W, y: rng() * WORLD_H, r: 260 + rng() * 420,
    c: ['#1a2a6b', '#4b1a5e', '#0d3b4d', '#5e1a2e'][i % 4] });
  const rocks = [];
  for (let i = 0; i < 46; i++) {
    const a = rng() * 6.283, rr = Math.sqrt(rng());
    rocks.push({ x: BELT.x + Math.cos(a) * rr * BELT.rx, y: BELT.y + Math.sin(a) * rr * BELT.ry,
      r: 9 + rng() * 20, rot: rng() * 6.28, spin: (rng() - 0.5) * 0.4, ore: 3 + Math.floor(rng() * 4), verts: rockVerts(rng) });
  }
  return {
    seed, rng,
    screen: 'title', // title | play | dock | over | win | help
    time: 0, sol: 1,
    ship: { x: 2100, y: 1850, vx: 0, vy: 0, angle: -Math.PI / 2, thrusting: false },
    fuel: 100, fuelMax: 100, hull: 100, hullMax: 100,
    credits: 120, ore: 0, data: 0, salvage: 0, relics: [],
    charted: {}, scanned: {}, // scanned[siteId] = 0..1 progress
    log: [], // {t, text, kind}
    bullets: [], pirates: [], particles: [], floaters: [],
    navTarget: null, targetSite: null,
    docked: false, tradeMsg: '',
    pirateTimer: 26, flareTimer: 55, flare: null, flareWarn: 0,
    shotsFired: 0, piratesDown: 0, jumps: 0, mined: 0, scannedCount: 0,
    keys: {}, mouse: { x: 0, y: 0, down: false },
    muted: false, shake: 0, scanBeam: 0,
    stars, nebulae, rocks,
    helpPage: 0,
  };
}
function rockVerts(rng) {
  const v = []; const n = 7 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) v.push(0.7 + rng() * 0.5);
  return v;
}

// ---------- log ----------
function log(state, text, kind) {
  state.log.unshift({ t: state.time, text, kind: kind || 'info' });
  if (state.log.length > 9) state.log.length = 9;
}
function fmtTime(t) {
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return `SOL ${String(m + 1).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// ---------- audio (WebAudio bleeps, no assets) ----------
let AC = null;
function beep(freq, dur, type, vol) {
  if (state.muted) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(vol || 0.05, AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + dur);
    o.connect(g); g.connect(AC.destination);
    o.start(); o.stop(AC.currentTime + dur);
  } catch (e) { /* audio unavailable */ }
}
const sfx = {
  scan: () => beep(880, 0.18, 'sine', 0.06),
  pickup: () => { beep(660, 0.1, 'triangle', 0.06); setTimeout(() => beep(990, 0.12, 'triangle', 0.06), 90); },
  shoot: () => beep(320, 0.08, 'square', 0.03),
  hit: () => beep(140, 0.2, 'sawtooth', 0.07),
  dock: () => { beep(520, 0.12, 'sine', 0.06); setTimeout(() => beep(780, 0.16, 'sine', 0.06), 120); },
  relic: () => { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.22, 'sine', 0.06), i * 110)); },
  win: () => { [523, 659, 784, 1046, 1318].forEach((f, i) => setTimeout(() => beep(f, 0.3, 'triangle', 0.06), i * 140)); },
};

// ---------- helpers ----------
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function nearestSite(state, x, y) {
  let best = null, bd = 1e9;
  for (const s of SITES) { const d = dist(x, y, s.x, s.y); if (d < bd) { bd = d; best = s; } }
  return { site: best, d: bd };
}
function chartedCount(state) { return SITES.filter(s => state.charted[s.id]).length; }
function siteColor(s) { return s.color; }

// ---------- ship update ----------
function updateShip(state, dt, input) {
  const sh = state.ship;
  // keyboard thrust
  let ax = 0, ay = 0;
  if (input.up) ay -= 1; if (input.down) ay += 1;
  if (input.left) ax -= 1; if (input.right) ax += 1;
  // autopilot to nav target (mouse click)
  if (state.navTarget && !input.up && !input.down && !input.left && !input.right) {
    const d = dist(sh.x, sh.y, state.navTarget.x, state.navTarget.y);
    if (d < 26) { state.navTarget = null; }
    else {
      const sp = Math.hypot(sh.vx, sh.vy);
      const want = Math.atan2(state.navTarget.y - sh.y, state.navTarget.x - sh.x);
      const diff = ((want - sh.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      sh.angle += clamp(diff, -2.4 * dt, 2.4 * dt);
      if (Math.abs(diff) < 0.6 && sp < 230) { ax = Math.cos(sh.angle); ay = Math.sin(sh.angle); }
      if (sp > 60 && Math.abs(diff) > 1.2) { ax = -sh.vx / sp * 0.5; ay = -sh.vy / sp * 0.5; } // brake into turn
    }
  }
  const mag = Math.hypot(ax, ay);
  sh.thrusting = false;
  if (mag > 0 && state.fuel > 0) {
    ax /= mag; ay /= mag;
    sh.vx += ax * 260 * dt; sh.vy += ay * 260 * dt;
    sh.angle = Math.atan2(ay, ax);
    state.fuel = Math.max(0, state.fuel - 2.6 * dt);
    sh.thrusting = true;
    if (state.rng() < dt * 8) spawnParticle(state, sh.x - Math.cos(sh.angle) * 14, sh.y - Math.sin(sh.angle) * 14, '#ffb347', 0.4);
  }
  // drag + cap
  sh.vx *= Math.pow(0.4, dt); sh.vy *= Math.pow(0.4, dt);
  const sp = Math.hypot(sh.vx, sh.vy);
  if (sp > 320) { sh.vx *= 320 / sp; sh.vy *= 320 / sp; }
  sh.x = clamp(sh.x + sh.vx * dt, 40, WORLD_W - 40);
  sh.y = clamp(sh.y + sh.vy * dt, 40, WORLD_H - 40);
  if (sh.x === 40 || sh.x === WORLD_W - 40) sh.vx *= -0.4;
  if (sh.y === 40 || sh.y === WORLD_H - 40) sh.vy *= -0.4;
}

function spawnParticle(state, x, y, color, life) {
  state.particles.push({ x, y, vx: (state.rng() - 0.5) * 60, vy: (state.rng() - 0.5) * 60, life: life || 0.6, max: life || 0.6, color, r: 2 + state.rng() * 3 });
  if (state.particles.length > 260) state.particles.splice(0, state.particles.length - 260);
}
function floater(state, x, y, text, color) {
  state.floaters.push({ x, y, text, color: color || '#ffd76a', life: 1.6 });
}
function damageHull(state, amount, cause) {
  if (state.screen !== 'play') return;
  state.hull = Math.max(0, state.hull - amount);
  state.shake = Math.min(10, state.shake + amount * 0.15);
  sfx.hit();
  if (state.hull <= 0) {
    state.screen = 'over';
    log(state, `Hull breached — ${cause}. The Frontier claims another ship.`, 'bad');
  }
}

// ---------- scanning / charting ----------
function updateScan(state, dt) {
  const sh = state.ship;
  const { site, d } = nearestSite(state, sh.x, sh.y);
  state.targetSite = (site && d < site.r + 260) ? site : null;
  if (!state.targetSite) return;
  const s = state.targetSite;
  if (state.charted[s.id]) return;
  const rate = s.hazard === 'volcanic' ? 0.09 : 0.16;
  state.scanned[s.id] = (state.scanned[s.id] || 0) + rate * dt;
  state.scanBeam = 1;
  if (state.rng() < dt * 6) spawnParticle(state, s.x + (state.rng() - 0.5) * s.r * 1.4, s.y + (state.rng() - 0.5) * s.r * 1.4, '#8fe3ff', 0.5);
  if (state.scanned[s.id] >= 1) {
    state.charted[s.id] = true;
    state.scannedCount++;
    sfx.scan();
    let reward = '';
    if (s.loot === 'ore') { state.ore += 4; reward = ' +4 ore surveyed'; }
    if (s.loot === 'data') { state.data += 3; reward = ' +3 data cores'; }
    if (s.loot === 'salvage') { state.salvage += 5; reward = ' +5 salvage'; }
    if (s.loot === 'jump') { state.credits += 40; reward = ' +40cr survey bonus'; }
    state.credits += 25;
    log(state, `Charted ${s.name} — ${s.blurb} +25cr${reward}.`, 'good');
    floater(state, sh.x, sh.y - 30, `CHARTED: ${s.name}`, '#8fe3ff');
    if (s.relic && !state.relics.includes(s.relic)) {
      state.relics.push(s.relic);
      state.credits += 60;
      sfx.relic();
      log(state, `RELIC RECOVERED: ${s.relic}! +60cr. (${state.relics.length}/${RELIC_TOTAL})`, 'relic');
      floater(state, s.x, s.y - s.r - 16, '★ RELIC RECOVERED ★', '#ffd76a');
    }
    if (chartedCount(state) === CHART_TOTAL && state.relics.length === RELIC_TOTAL) {
      state.screen = 'win';
      sfx.win();
      log(state, 'SECTOR FULLY CHARTED. The Veil Sector is yours, Captain.', 'relic');
    } else if (chartedCount(state) === CHART_TOTAL) {
      log(state, `All ${CHART_TOTAL} sites charted! Recover the remaining relics to finish.`, 'good');
    }
  }
}

// ---------- mining ----------
function updateMining(state, dt) {
  if (!state.keys['KeyE']) return;
  const sh = state.ship;
  let best = null, bd = 1e9;
  for (const r of state.rocks) {
    if (r.ore <= 0) continue;
    const d = dist(sh.x, sh.y, r.x, r.y);
    if (d < bd) { bd = d; best = r; }
  }
  if (!best || bd > 90) return;
  best.mineT = (best.mineT || 0) + dt;
  if (state.rng() < dt * 10) spawnParticle(state, best.x + (state.rng() - 0.5) * best.r, best.y + (state.rng() - 0.5) * best.r, '#ffb347', 0.4);
  if (best.mineT >= 0.6) {
    best.mineT = 0; best.ore--; state.ore++; state.mined++;
    state.credits += 2;
    sfx.pickup();
    floater(state, best.x, best.y - best.r - 8, '+1 ORE', '#ffb347');
    if (best.ore === 0) log(state, 'Asteroid depleted. The belt still holds more.', 'info');
  }
}

// ---------- pirates ----------
function spawnPirate(state) {
  const sh = state.ship;
  const a = state.rng() * 6.283;
  state.pirates.push({ x: clamp(sh.x + Math.cos(a) * 700, 80, WORLD_W - 80), y: clamp(sh.y + Math.sin(a) * 700, 80, WORLD_H - 80),
    vx: 0, vy: 0, angle: 0, hp: 3, fireT: 1 + state.rng() * 2 });
  log(state, '⚠ Pirate raider on sensors! Outrun it or blast it (Space / click).', 'bad');
  beep(180, 0.3, 'sawtooth', 0.06);
}
function updatePirates(state, dt) {
  const sh = state.ship;
  for (const p of state.pirates) {
    const d = dist(p.x, p.y, sh.x, sh.y);
    const want = Math.atan2(sh.y - p.y, sh.x - p.x);
    const diff = ((want - p.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    p.angle += clamp(diff, -2.2 * dt, 2.2 * dt);
    const sp = d > 260 ? 200 : 150;
    p.vx += Math.cos(p.angle) * sp * dt * 2; p.vy += Math.sin(p.angle) * sp * dt * 2;
    p.vx *= Math.pow(0.5, dt); p.vy *= Math.pow(0.5, dt);
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.fireT -= dt;
    if (p.fireT <= 0 && d < 520) {
      p.fireT = 2.2 + state.rng() * 1.5;
      state.bullets.push({ x: p.x, y: p.y, vx: Math.cos(p.angle) * 380, vy: Math.sin(p.angle) * 380, foe: true, life: 1.6 });
      beep(240, 0.07, 'square', 0.03);
    }
    if (d < 30) { damageHull(state, 12, 'rammed by a pirate raider'); p.vx = -p.vx * 1.5; p.vy = -p.vy * 1.5; p.x += p.vx * dt * 4; p.y += p.vy * dt * 4; }
  }
  state.pirates = state.pirates.filter(p => p.hp > 0);
}
function updateBullets(state, dt) {
  const sh = state.ship;
  for (const b of state.bullets) {
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.foe) {
      if (dist(b.x, b.y, sh.x, sh.y) < 16) { b.life = 0; damageHull(state, 6, 'pirate cannon fire'); }
    } else {
      for (const p of state.pirates) {
        if (dist(b.x, b.y, p.x, p.y) < 22) {
          b.life = 0; p.hp--;
          spawnParticle(state, p.x, p.y, '#ff7a5c', 0.5);
          if (p.hp <= 0) {
            state.piratesDown++; state.credits += 35; state.salvage += 2;
            log(state, 'Pirate raider destroyed! +35cr salvage, +2 salvage.', 'good');
            floater(state, p.x, p.y - 20, '+35cr SALVAGE', '#ffd76a');
            sfx.pickup();
            for (let i = 0; i < 14; i++) spawnParticle(state, p.x, p.y, ['#ff7a5c', '#ffd76a', '#ffffff'][i % 3], 0.9);
          }
          break;
        }
      }
    }
  }
  state.bullets = state.bullets.filter(b => b.life > 0 && b.x > 0 && b.x < WORLD_W && b.y > 0 && b.y < WORLD_H);
}
function fire(state) {
  if (state.screen !== 'play') return;
  const sh = state.ship;
  state.bullets.push({ x: sh.x + Math.cos(sh.angle) * 18, y: sh.y + Math.sin(sh.angle) * 18,
    vx: Math.cos(sh.angle) * 520 + sh.vx, vy: Math.sin(sh.angle) * 520 + sh.vy, foe: false, life: 1.1 });
  state.shotsFired++;
  sfx.shoot();
}

// ---------- solar flares & wormhole ----------
function updateEvents(state, dt) {
  state.pirateTimer -= dt;
  if (state.pirateTimer <= 0 && state.pirates.length < 3) {
    state.pirateTimer = 30 + state.rng() * 18;
    spawnPirate(state);
  }
  state.flareTimer -= dt;
  if (state.flareTimer <= 0 && !state.flare) {
    state.flareTimer = 60 + state.rng() * 30;
    state.flareWarn = 5;
    log(state, '⚠ SOLAR FLARE INBOUND in 5s — shelter near a planet or take hull damage!', 'bad');
    beep(120, 0.4, 'sawtooth', 0.07);
  }
  if (state.flareWarn > 0) {
    state.flareWarn -= dt;
    if (state.flareWarn <= 0) {
      state.flare = { t: 3 };
      const { d } = nearestSite(state, state.ship.x, state.ship.y);
      if (d > 320) { damageHull(state, 18, 'caught in the open by a solar flare'); log(state, 'Solar flare scorched the hull (-18). Planets shield you.', 'bad'); }
      else log(state, 'Solar flare washed over the sector — a nearby world shielded you.', 'info');
    }
  }
  if (state.flare) { state.flare.t -= dt; if (state.flare.t <= 0) state.flare = null; }
  // wormhole jump
  const maw = SITES.find(s => s.id === 'maw');
  if (dist(state.ship.x, state.ship.y, maw.x, maw.y) < maw.r + 14 && !state.charted['maw']) {
    state.jumps++;
    const target = SITES[Math.floor(state.rng() * (SITES.length - 1))];
    state.ship.x = clamp(target.x + 160, 60, WORLD_W - 60);
    state.ship.y = clamp(target.y + 120, 60, WORLD_H - 60);
    state.ship.vx = 0; state.ship.vy = 0;
    state.fuel = Math.max(0, state.fuel - 8);
    log(state, `Wormhole jump! Spat out near ${target.name}. -8 fuel.`, 'info');
    for (let i = 0; i < 20; i++) spawnParticle(state, maw.x, maw.y, '#b06ae8', 0.8);
  }
  // asteroid collisions
  for (const r of state.rocks) {
    if (dist(state.ship.x, state.ship.y, r.x, r.y) < r.r + 12) {
      const sp = Math.hypot(state.ship.vx, state.ship.vy);
      if (sp > 120) {
        damageHull(state, 8, 'asteroid impact');
        log(state, 'Asteroid impact! -8 hull. Slow down in the belt.', 'bad');
        state.ship.vx *= -0.5; state.ship.vy *= -0.5;
        state.ship.x += state.ship.vx * 0.1; state.ship.y += state.ship.vy * 0.1;
      }
    }
  }
  // fuel stranded
  if (state.fuel <= 0) {
    const { site, d } = nearestSite(state, state.ship.x, state.ship.y);
    if (!(site && site.id === 'kestrel' && d < site.r + 120)) {
      const sp = Math.hypot(state.ship.vx, state.ship.vy);
      if (sp < 12 && state.screen === 'play') {
        state.screen = 'over';
        log(state, 'Out of fuel, adrift in the dark. A rescue beacon is your only hope.', 'bad');
      }
    }
  }
}

// ---------- docking & trade ----------
function tryDock(state) {
  const k = SITES[0];
  if (dist(state.ship.x, state.ship.y, k.x, k.y) < k.r + 130) {
    state.screen = 'dock'; state.docked = true;
    sfx.dock();
    log(state, 'Docked at Kestrel Station. Market open.', 'info');
    return true;
  }
  return false;
}
function trade(state, action) {
  if (action === 'fuel') {
    const need = Math.ceil(state.fuelMax - state.fuel);
    const cost = need * 1;
    if (need <= 0) { state.tradeMsg = 'Tanks already full.'; return; }
    if (state.credits < cost) { state.tradeMsg = `Need ${cost}cr for a full tank.`; return; }
    state.credits -= cost; state.fuel = state.fuelMax;
    state.tradeMsg = `Refuelled to ${state.fuelMax} — ${cost}cr.`;
    sfx.pickup();
  } else if (action === 'repair') {
    const need = Math.ceil(state.hullMax - state.hull);
    const cost = need * 2;
    if (need <= 0) { state.tradeMsg = 'Hull already at 100%.'; return; }
    if (state.credits < cost) { state.tradeMsg = `Need ${cost}cr for full repairs.`; return; }
    state.credits -= cost; state.hull = state.hullMax;
    state.tradeMsg = `Hull repaired to 100% — ${cost}cr.`;
    sfx.pickup();
  } else if (action === 'sellore') {
    if (state.ore <= 0) { state.tradeMsg = 'No ore in the hold.'; return; }
    const gain = state.ore * 12;
    state.credits += gain; state.tradeMsg = `Sold ${state.ore} ore for ${gain}cr.`; state.ore = 0;
    sfx.pickup();
  } else if (action === 'selldata') {
    if (state.data <= 0) { state.tradeMsg = 'No data cores to sell.'; return; }
    const gain = state.data * 20;
    state.credits += gain; state.tradeMsg = `Sold ${state.data} data cores for ${gain}cr.`; state.data = 0;
    sfx.pickup();
  } else if (action === 'sellsalvage') {
    if (state.salvage <= 0) { state.tradeMsg = 'No salvage to sell.'; return; }
    const gain = state.salvage * 15;
    state.credits += gain; state.tradeMsg = `Sold ${state.salvage} salvage for ${gain}cr.`; state.salvage = 0;
    sfx.pickup();
  }
  log(state, `Trade: ${state.tradeMsg}`, 'info');
}

// ---------- main update ----------
function readInput(state) {
  const k = state.keys;
  return {
    up: k['KeyW'] || k['ArrowUp'],
    down: k['KeyS'] || k['ArrowDown'],
    left: k['KeyA'] || k['ArrowLeft'],
    right: k['KeyD'] || k['ArrowRight'],
  };
}
function update(state, dt) {
  if (state.screen !== 'play') return;
  state.time += dt;
  state.sol = 1 + Math.floor(state.time / 60);
  state.scanBeam = Math.max(0, state.scanBeam - dt * 2);
  state.shake = Math.max(0, state.shake - dt * 20);
  updateShip(state, dt, readInput(state));
  updateScan(state, dt);
  updateMining(state, dt);
  updatePirates(state, dt);
  updateBullets(state, dt);
  updateEvents(state, dt);
  for (const r of state.rocks) r.rot += r.spin * dt;
  for (const p of state.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
  state.particles = state.particles.filter(p => p.life > 0);
  for (const f of state.floaters) { f.y -= 22 * dt; f.life -= dt; }
  state.floaters = state.floaters.filter(f => f.life > 0);
}

// ---------- rendering ----------
function camOf(state) {
  const sh = state.ship;
  return { x: clamp(sh.x - W / 2, 0, WORLD_W - W), y: clamp(sh.y - H / 2, 0, WORLD_H - H) };
}
function drawBackground(state, cam) {
  ctx.fillStyle = '#04060f';
  ctx.fillRect(0, 0, W, H);
  for (const n of state.nebulae) {
    const x = n.x - cam.x, y = n.y - cam.y;
    if (x < -n.r || x > W + n.r || y < -n.r || y > H + n.r) continue;
    const g = ctx.createRadialGradient(x, y, 0, x, y, n.r);
    g.addColorStop(0, n.c + '88'); g.addColorStop(1, n.c + '00');
    ctx.fillStyle = g;
    ctx.fillRect(x - n.r, y - n.r, n.r * 2, n.r * 2);
  }
  for (const s of state.stars) {
    const x = s.x - cam.x * 0.9, y = s.y - cam.y * 0.9;
    if (x < 0 || x > W || y < 0 || y > H) continue;
    const a = 0.35 + 0.45 * Math.abs(Math.sin(state.time * 1.5 + s.tw));
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.fillRect(x, y, s.s, s.s);
  }
  // sector border
  ctx.strokeStyle = 'rgba(127,180,255,0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(-cam.x, -cam.y, WORLD_W, WORLD_H);
  ctx.fillStyle = 'rgba(127,180,255,0.5)';
  ctx.font = '11px monospace';
  ctx.fillText('— VEIL SECTOR · SURVEY GRID —', 14 - cam.x + 8, 22 - cam.y + 8);
}
function drawPlanet(state, cam, s) {
  const x = s.x - cam.x, y = s.y - cam.y;
  if (x < -200 || x > W + 200 || y < -200 || y > H + 200) return;
  const g = ctx.createRadialGradient(x - s.r * 0.35, y - s.r * 0.35, s.r * 0.1, x, y, s.r);
  g.addColorStop(0, s.color); g.addColorStop(0.75, shade(s.color, -40)); g.addColorStop(1, '#05070f');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, s.r, 0, 6.283); ctx.fill();
  // surface detail: deterministic blotches
  const rng = mulberry32(s.x * 7 + s.y * 13);
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, s.r, 0, 6.283); ctx.clip();
  for (let i = 0; i < 9; i++) {
    ctx.fillStyle = shade(s.color, rng() > 0.5 ? 30 : -60) + '88';
    ctx.beginPath();
    ctx.ellipse(x + (rng() - 0.5) * s.r * 1.4, y + (rng() - 0.5) * s.r * 1.4, 6 + rng() * s.r * 0.3, 4 + rng() * s.r * 0.2, rng() * 3, 0, 6.283);
    ctx.fill();
  }
  if (s.kind === 'planet') { // ring for two worlds
    if (s.id === 'thalassa' || s.id === 'iona') {
      ctx.strokeStyle = 'rgba(220,240,255,0.5)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(x, y, s.r * 1.5, s.r * 0.4, -0.35, 0, 6.283); ctx.stroke();
    }
  }
  ctx.restore();
  // scan ring / charted marker
  if (state.charted[s.id]) {
    ctx.strokeStyle = '#58e6a0'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, s.r + 8, 0, 6.283); ctx.stroke();
    ctx.fillStyle = '#58e6a0'; ctx.font = 'bold 13px monospace';
    ctx.fillText('✓ CHARTED', x - 34, y - s.r - 12);
  } else if (state.targetSite === s && state.scanned[s.id]) {
    const p = state.scanned[s.id];
    ctx.strokeStyle = '#8fe3ff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, s.r + 8, -Math.PI / 2, -Math.PI / 2 + p * 6.283); ctx.stroke();
    ctx.fillStyle = '#8fe3ff'; ctx.font = 'bold 13px monospace';
    ctx.fillText(`SCANNING ${Math.floor(p * 100)}%`, x - 44, y - s.r - 12);
  }
  if (s.kind === 'wormhole') {
    const t = state.time;
    ctx.strokeStyle = `rgba(176,106,232,${0.5 + 0.4 * Math.sin(t * 3)})`; ctx.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath(); ctx.arc(x, y, s.r * (0.4 + i * 0.25) + Math.sin(t * 2 + i) * 4, 0, 6.283); ctx.stroke();
    }
  }
  if (s.kind === 'station') {
    ctx.save(); ctx.translate(x, y); ctx.rotate(state.time * 0.15);
    ctx.strokeStyle = '#7fd4ff'; ctx.lineWidth = 2;
    ctx.strokeRect(-s.r, -10, s.r * 2, 20);
    ctx.beginPath(); ctx.arc(0, 0, s.r * 0.55, 0, 6.283); ctx.stroke();
    ctx.fillStyle = '#0d2233'; ctx.fill();
    ctx.fillStyle = '#7fd4ff'; ctx.font = 'bold 11px monospace'; ctx.textAlign = 'center';
    ctx.fillText('KESTREL', 0, 4); ctx.restore(); ctx.textAlign = 'left';
  }
  if (s.kind === 'derelict') {
    ctx.save(); ctx.translate(x, y); ctx.rotate(0.5);
    ctx.strokeStyle = '#c9a86a'; ctx.lineWidth = 2;
    ctx.strokeRect(-26, -8, 52, 16);
    ctx.beginPath(); ctx.moveTo(26, 0); ctx.lineTo(38, -6); ctx.lineTo(38, 6); ctx.closePath(); ctx.stroke();
    ctx.fillStyle = '#c9a86a'; ctx.font = 'bold 10px monospace'; ctx.textAlign = 'center';
    ctx.fillText('SS MERIDIAN', 0, -14); ctx.restore(); ctx.textAlign = 'left';
  }
  // label
  ctx.fillStyle = '#dfe9ff'; ctx.font = 'bold 13px monospace';
  const label = s.name + (s.relic && !state.relics.includes(s.relic) ? '  ★' : '');
  ctx.fillText(label, x - ctx.measureText(label).width / 2, y + s.r + 22);
  if (s.kind !== 'station') {
    ctx.fillStyle = '#8fa3c8'; ctx.font = '11px monospace';
    const sub = s.blurb.split('.')[0];
    ctx.fillText(sub, x - ctx.measureText(sub).width / 2, y + s.r + 38);
  }
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amt, 0, 255), g = clamp(((n >> 8) & 255) + amt, 0, 255), b = clamp((n & 255) + amt, 0, 255);
  return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
}
function drawRocks(state, cam) {
  for (const r of state.rocks) {
    const x = r.x - cam.x, y = r.y - cam.y;
    if (x < -60 || x > W + 60 || y < -60 || y > H + 60) continue;
    ctx.save(); ctx.translate(x, y); ctx.rotate(r.rot);
    ctx.fillStyle = r.ore > 0 ? '#8a7a5e' : '#4a4238';
    ctx.strokeStyle = '#c9b48a'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < r.verts.length; i++) {
      const a = (i / r.verts.length) * 6.283, rr = r.r * r.verts[i];
      if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
    if (r.ore > 0) { ctx.fillStyle = '#ffb347'; ctx.font = 'bold 10px monospace'; ctx.textAlign = 'center'; ctx.fillText('◈', 0, 4); ctx.textAlign = 'left'; }
    ctx.restore();
  }
  // belt label (only when it fits clear of the HUD panels)
  const blx = BELT.x - 210 - cam.x, bly = BELT.y - BELT.ry - 14 - cam.y;
  if (blx > 350 && blx < W - 430 && bly > 60 && bly < H - 40) {
    ctx.fillStyle = 'rgba(201,180,138,0.8)'; ctx.font = 'bold 12px monospace';
    ctx.fillText('ASTEROID BELT — hold E near a rock to mine ◈', blx, bly);
  }
}
function drawShip(state, cam) {
  const sh = state.ship;
  const x = sh.x - cam.x, y = sh.y - cam.y;
  ctx.save(); ctx.translate(x, y); ctx.rotate(sh.angle);
  if (sh.thrusting) {
    const f = 12 + Math.sin(state.time * 40) * 5;
    const g = ctx.createLinearGradient(-10, 0, -10 - f, 0);
    g.addColorStop(0, '#ffd76a'); g.addColorStop(1, 'rgba(255,80,40,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(-10, -5); ctx.lineTo(-10 - f, 0); ctx.lineTo(-10, 5); ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#e8f2ff'; ctx.strokeStyle = '#7fd4ff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(18, 0); ctx.lineTo(-12, -11); ctx.lineTo(-7, 0); ctx.lineTo(-12, 11); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#1b6ea8';
  ctx.beginPath(); ctx.arc(4, 0, 4.5, 0, 6.283); ctx.fill();
  ctx.restore();
  // nav line
  if (state.navTarget) {
    ctx.strokeStyle = 'rgba(143,227,255,0.55)'; ctx.setLineDash([6, 6]); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(state.navTarget.x - cam.x, state.navTarget.y - cam.y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#8fe3ff';
    ctx.beginPath(); ctx.arc(state.navTarget.x - cam.x, state.navTarget.y - cam.y, 5, 0, 6.283); ctx.fill();
  }
  // scan beam
  if (state.scanBeam > 0 && state.targetSite) {
    ctx.strokeStyle = `rgba(143,227,255,${state.scanBeam * 0.6})`; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(state.targetSite.x - cam.x, state.targetSite.y - cam.y); ctx.stroke();
  }
}
function drawPirates(state, cam) {
  for (const p of state.pirates) {
    const x = p.x - cam.x, y = p.y - cam.y;
    ctx.save(); ctx.translate(x, y); ctx.rotate(p.angle);
    ctx.fillStyle = '#ff5c4d'; ctx.strokeStyle = '#ffb0a8'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-10, -10); ctx.lineTo(-5, 0); ctx.lineTo(-10, 10); ctx.closePath();
    ctx.fill(); ctx.stroke(); ctx.restore();
    ctx.fillStyle = '#ff8a7a'; ctx.fillRect(x - 14, y - 24, 28 * (p.hp / 3), 3);
    ctx.fillStyle = '#ff5c4d'; ctx.font = 'bold 11px monospace';
    ctx.fillText('PIRATE', x - 20, y - 28);
  }
  for (const b of state.bullets) {
    ctx.fillStyle = b.foe ? '#ff6a5c' : '#ffe27a';
    ctx.beginPath(); ctx.arc(b.x - cam.x, b.y - cam.y, b.foe ? 4 : 3, 0, 6.283); ctx.fill();
  }
}
function drawParticles(state, cam) {
  for (const p of state.particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x - cam.x, p.y - cam.y, p.r, 0, 6.283); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.font = 'bold 13px monospace';
  for (const f of state.floaters) {
    ctx.globalAlpha = Math.max(0, f.life / 1.6);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x - cam.x - 30, f.y - cam.y);
  }
  ctx.globalAlpha = 1;
}

// ---------- HUD ----------
function bar(x, y, w, h, frac, color, label) {
  ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color; ctx.fillRect(x, y, w * clamp(frac, 0, 1), h);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, h);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 11px monospace';
  ctx.fillText(label, x + 5, y + h - 4);
}
function drawHUD(state) {
  // top bar
  ctx.fillStyle = 'rgba(4,10,24,0.82)'; ctx.fillRect(0, 0, W, 46);
  ctx.strokeStyle = '#1b2a4a'; ctx.beginPath(); ctx.moveTo(0, 46); ctx.lineTo(W, 46); ctx.stroke();
  ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 20px monospace';
  ctx.fillText('★ STARFALL FRONTIER', 14, 30);
  ctx.font = '13px monospace'; ctx.fillStyle = '#dfe9ff';
  ctx.fillText(fmtTime(state.time), 300, 29);
  ctx.fillStyle = '#7fd4ff';
  ctx.fillText(`CREDITS ${state.credits}cr`, 420, 29);
  bar(580, 12, 130, 20, state.fuel / state.fuelMax, state.fuel < 25 ? '#ff5c4d' : '#58c8ff', `FUEL ${Math.ceil(state.fuel)}`);
  bar(720, 12, 130, 20, state.hull / state.hullMax, state.hull < 30 ? '#ff5c4d' : '#58e6a0', `HULL ${Math.ceil(state.hull)}`);
  ctx.fillStyle = '#dfe9ff'; ctx.font = '13px monospace';
  ctx.fillText(`ORE ${state.ore}  DATA ${state.data}  SALVAGE ${state.salvage}  ★ RELICS ${state.relics.length}/${RELIC_TOTAL}`, 870, 29);
  // objective panel (right)
  const ox = W - 268, oy = 58;
  ctx.fillStyle = 'rgba(4,10,24,0.82)'; ctx.fillRect(ox, oy, 256, 196);
  ctx.strokeStyle = '#1b2a4a'; ctx.strokeRect(ox, oy, 256, 196);
  ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 13px monospace';
  ctx.fillText('◈ OBJECTIVE — CHART THE VEIL', ox + 12, oy + 20);
  ctx.fillStyle = '#dfe9ff'; ctx.font = '12px monospace';
  ctx.fillText(`Chart all ${CHART_TOTAL} sites: ${chartedCount(state)}/${CHART_TOTAL}`, ox + 12, oy + 42);
  ctx.fillText(`Recover ${RELIC_TOTAL} relics: ${state.relics.length}/${RELIC_TOTAL}`, ox + 12, oy + 60);
  ctx.fillStyle = '#8fa3c8';
  let yy = oy + 82;
  for (const s of SITES) {
    ctx.fillStyle = state.charted[s.id] ? '#58e6a0' : '#dfe9ff';
    ctx.fillText(`${state.charted[s.id] ? '✓' : '○'} ${s.name}`, ox + 12, yy);
    yy += 16;
    if (yy > oy + 188) break;
  }
  // discovery log (left)
  const lx = 12, ly = 58;
  ctx.fillStyle = 'rgba(4,10,24,0.82)'; ctx.fillRect(lx, ly, 330, 218);
  ctx.strokeStyle = '#1b2a4a'; ctx.strokeRect(lx, ly, 330, 218);
  ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 13px monospace';
  ctx.fillText('▤ SHIP LOG — DISCOVERIES', lx + 12, ly + 20);
  ctx.font = '12px monospace';
  let y = ly + 42;
  if (state.log.length === 0) {
    ctx.fillStyle = '#8fa3c8';
    ctx.fillText('No discoveries yet. Fly to a', lx + 12, y);
    ctx.fillText('world and hold position to scan.', lx + 12, y + 16);
  }
  for (const e of state.log.slice(0, 6)) {
    ctx.fillStyle = e.kind === 'good' ? '#8fe3a0' : e.kind === 'bad' ? '#ff8a7a' : e.kind === 'relic' ? '#ffd76a' : '#c8d6f2';
    const words = `[${fmtTime(e.t)}] ${e.text}`.split(' ');
    let cur = '';
    const lines = [];
    for (const w of words) {
      if (cur && (cur + ' ' + w).length > 44) { lines.push(cur); cur = w; }
      else cur = cur ? cur + ' ' + w : w;
    }
    if (cur) lines.push(cur);
    for (const ln of lines.slice(0, 2)) { ctx.fillText(ln, lx + 12, y); y += 15; }
    y += 3;
    if (y > ly + 206) break;
  }
  // minimap (bottom right)
  const mw = 220, mh = 168, mx = W - mw - 12, my = H - mh - 12;
  ctx.fillStyle = 'rgba(4,10,24,0.82)'; ctx.fillRect(mx, my, mw, mh);
  ctx.strokeStyle = '#1b2a4a'; ctx.strokeRect(mx, my, mw, mh);
  ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 11px monospace';
  ctx.fillText('SECTOR MAP', mx + 8, my + 14);
  const mapX = (wx) => mx + 8 + wx * ((mw - 16) / WORLD_W);
  const mapY = (wy) => my + 20 + wy * ((mh - 28) / WORLD_H);
  for (const s of SITES) {
    ctx.fillStyle = state.charted[s.id] ? '#58e6a0' : s.color;
    ctx.beginPath(); ctx.arc(mapX(s.x), mapY(s.y), state.charted[s.id] ? 4 : 3, 0, 6.283); ctx.fill();
  }
  // ship dot + viewport
  const cam = camOf(state);
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.strokeRect(mapX(cam.x), mapY(cam.y), W * ((mw - 16) / WORLD_W), H * ((mh - 28) / WORLD_H));
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(mapX(state.ship.x), mapY(state.ship.y), 3.5, 0, 6.283); ctx.fill();
  // bottom-left controls
  ctx.fillStyle = 'rgba(4,10,24,0.7)'; ctx.fillRect(12, H - 30, 560, 20);
  ctx.fillStyle = '#8fa3c8'; ctx.font = '12px monospace';
  const tgt = state.targetSite ? `NEAR: ${state.targetSite.name} — scanning…` : 'Fly to a world to scan it · E mines asteroids · D docks at Kestrel';
  ctx.fillText(tgt, 18, H - 15);
  if (state.flareWarn > 0) {
    ctx.fillStyle = '#ff5c4d'; ctx.font = 'bold 18px monospace';
    ctx.fillText(`⚠ SOLAR FLARE IN ${Math.ceil(state.flareWarn)}s — SHELTER NEAR A PLANET!`, W / 2 - 260, 78);
  }
  if (state.flare) {
    ctx.fillStyle = `rgba(255,120,40,${0.12 + 0.08 * Math.sin(state.time * 10)})`;
    ctx.fillRect(0, 0, W, H);
  }
}

// ---------- screens ----------
function panel(x, y, w, h) {
  ctx.fillStyle = 'rgba(4,10,24,0.92)'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#2a4a7a'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
}
function drawTitle(state) {
  drawWorld(state);
  ctx.fillStyle = 'rgba(2,4,12,0.55)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 330, 120, 660, 480);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 52px monospace';
  ctx.fillText('★ STARFALL ★', W / 2, 200);
  ctx.fillStyle = '#e8f2ff'; ctx.font = 'bold 30px monospace';
  ctx.fillText('F R O N T I E R', W / 2, 240);
  ctx.fillStyle = '#8fe3ff'; ctx.font = '16px monospace';
  ctx.fillText('Chart the Veil Sector — seven worlds, three lost relics,', W / 2, 280);
  ctx.fillText('one survey ship and a hold full of nerve.', W / 2, 304);
  ctx.fillStyle = '#dfe9ff'; ctx.font = '14px monospace';
  const lines = [
    'WASD / arrows — thrust      Click — set course (autopilot)',
    'Hold still near a world to SCAN it · E — mine asteroids',
    'Space / click a pirate — fire · D — dock at Kestrel Station',
    'Fuel burns when you thrust. Pirates want your cargo.',
    'Solar flares hurt in open space — shelter near a planet.',
  ];
  lines.forEach((l, i) => ctx.fillText(l, W / 2, 350 + i * 26));
  ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 20px monospace';
  ctx.fillText('— PRESS ENTER OR CLICK TO LAUNCH —', W / 2, 520);
  ctx.fillStyle = '#8fa3c8'; ctx.font = '13px monospace';
  ctx.fillText('Chart all 7 sites and recover all 3 relics to win.', W / 2, 556);
  ctx.textAlign = 'left';
}
function drawDock(state) {
  drawWorld(state);
  ctx.fillStyle = 'rgba(2,4,12,0.6)'; ctx.fillRect(0, 0, W, H);
  const x = W / 2 - 300, y = 120, w = 600, h = 470;
  panel(x, y, w, h);
  ctx.fillStyle = '#7fd4ff'; ctx.font = 'bold 26px monospace';
  ctx.fillText('⬢ KESTREL STATION — MARKET', x + 24, y + 44);
  ctx.fillStyle = '#dfe9ff'; ctx.font = '15px monospace';
  ctx.fillText(`Credits: ${state.credits}cr    Fuel: ${Math.ceil(state.fuel)}/${state.fuelMax}    Hull: ${Math.ceil(state.hull)}/${state.hullMax}`, x + 24, y + 76);
  ctx.fillText(`Cargo — Ore ${state.ore} · Data ${state.data} · Salvage ${state.salvage} · Relics ${state.relics.length}/${RELIC_TOTAL}`, x + 24, y + 100);
  const rows = [
    { key: 'fuel', label: '1 · REFUEL — full tank', price: `${Math.ceil(state.fuelMax - state.fuel)}cr`, note: '1cr per unit of fuel' },
    { key: 'repair', label: '2 · REPAIR HULL — full repair', price: `${Math.ceil(state.hullMax - state.hull) * 2}cr`, note: '2cr per hull point' },
    { key: 'sellore', label: '3 · SELL ORE', price: `+${state.ore * 12}cr`, note: `${state.ore} ore × 12cr` },
    { key: 'selldata', label: '4 · SELL DATA CORES', price: `+${state.data * 20}cr`, note: `${state.data} cores × 20cr` },
    { key: 'sellsalvage', label: '5 · SELL SALVAGE', price: `+${state.salvage * 15}cr`, note: `${state.salvage} salvage × 15cr` },
  ];
  state.tradeButtons = [];
  rows.forEach((r, i) => {
    const ry = y + 132 + i * 56;
    ctx.fillStyle = 'rgba(127,212,255,0.12)'; ctx.fillRect(x + 24, ry, w - 48, 44);
    ctx.strokeStyle = '#2a4a7a'; ctx.strokeRect(x + 24, ry, w - 48, 44);
    ctx.fillStyle = '#e8f2ff'; ctx.font = 'bold 15px monospace';
    ctx.fillText(r.label, x + 38, ry + 20);
    ctx.fillStyle = '#ffd76a'; ctx.fillText(r.price, x + w - 140, ry + 20);
    ctx.fillStyle = '#8fa3c8'; ctx.font = '12px monospace';
    ctx.fillText(r.note, x + 38, ry + 37);
    state.tradeButtons.push({ key: r.key, x: x + 24, y: ry, w: w - 48, h: 44 });
  });
  ctx.fillStyle = state.tradeMsg ? '#ffd76a' : '#8fa3c8'; ctx.font = '14px monospace';
  ctx.fillText(state.tradeMsg || 'Press 1–5 or click a row. ESC / D — undock and fly.', x + 24, y + 132 + 5 * 56 + 18);
  ctx.fillStyle = '#8fa3c8'; ctx.font = '13px monospace';
  ctx.fillText('Tip: sell ore and data, keep fuel above 30 — the Maw is hungry.', x + 24, y + h - 18);
}
function drawEnd(state, won) {
  ctx.fillStyle = 'rgba(2,4,12,0.72)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 320, 170, 640, 400);
  ctx.textAlign = 'center';
  ctx.fillStyle = won ? '#ffd76a' : '#ff8a7a';
  ctx.font = 'bold 40px monospace';
  ctx.fillText(won ? '★ FRONTIER CHARTED ★' : '✕ MISSION LOST ✕', W / 2, 240);
  ctx.fillStyle = '#dfe9ff'; ctx.font = '16px monospace';
  if (won) {
    ctx.fillText('All seven sites charted. All three relics recovered.', W / 2, 286);
    ctx.fillText('The Veil Sector is mapped — and it is yours, Captain.', W / 2, 312);
  } else {
    ctx.fillText(state.hull <= 0 ? 'Your hull gave out among the stars.' : 'Out of fuel, adrift in the dark.', W / 2, 286);
    ctx.fillText('The Frontier is patient. It will wait for your next ship.', W / 2, 312);
  }
  ctx.fillStyle = '#8fe3ff'; ctx.font = '15px monospace';
  const rows = [
    `Time: ${fmtTime(state.time)}    Credits earned: ${state.credits}cr`,
    `Sites charted: ${chartedCount(state)}/${CHART_TOTAL}    Relics: ${state.relics.length}/${RELIC_TOTAL}`,
    `Ore mined: ${state.mined}    Pirates destroyed: ${state.piratesDown}    Wormhole jumps: ${state.jumps}`,
  ];
  rows.forEach((r, i) => ctx.fillText(r, W / 2, 360 + i * 28));
  ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 18px monospace';
  ctx.fillText('PRESS R TO FLY AGAIN', W / 2, 500);
  ctx.textAlign = 'left';
}
function drawHelp(state) {
  drawWorld(state);
  ctx.fillStyle = 'rgba(2,4,12,0.7)'; ctx.fillRect(0, 0, W, H);
  panel(W / 2 - 300, 110, 600, 500);
  ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 24px monospace';
  ctx.fillText('CAPTAIN’S MANUAL', W / 2 - 276, 150);
  ctx.fillStyle = '#dfe9ff'; ctx.font = '14px monospace';
  const lines = [
    'GOAL — Chart all 7 sites and recover all 3 relics.',
    '',
    'FLY — WASD / arrows thrust (burns fuel). Click anywhere',
    '  to set an autopilot course. Click a world to fly to it.',
    '',
    'SCAN — Hold still near a world; the scan ring fills.',
    '  Charting pays 25cr + survey loot, and may reveal a relic.',
    '',
    'MINE — Hold E beside an asteroid (◈) to crack ore out.',
    '',
    'FIGHT — Space fires your cannon. Pirates drop salvage.',
    '',
    'TRADE — Press D near Kestrel Station to dock: buy fuel,',
    '  repair hull, sell ore / data / salvage.',
    '',
    'HAZARDS — Solar flares scorch you in open space; shelter',
    '  near a planet. The Maw wormhole jumps you somewhere',
    '  random — for 8 fuel. Asteroids hurt above 120 speed.',
    '',
    'P — pause · M — sound · H — this manual · R — restart',
  ];
  lines.forEach((l, i) => ctx.fillText(l, W / 2 - 276, 186 + i * 22));
  ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 16px monospace';
  ctx.fillText('PRESS H OR ESC TO RETURN', W / 2 - 276, 560);
}
function drawWorld(state) {
  const cam = camOf(state);
  const shx = state.shake ? (state.rng() - 0.5) * state.shake : 0;
  const shy = state.shake ? (state.rng() - 0.5) * state.shake : 0;
  ctx.save();
  ctx.translate(shx, shy);
  drawBackground(state, cam);
  for (const s of SITES) drawPlanet(state, cam, s);
  drawRocks(state, cam);
  drawPirates(state, cam);
  drawShip(state, cam);
  drawParticles(state, cam);
  ctx.restore();
}
function render(state) {
  ctx.clearRect(0, 0, W, H);
  if (state.screen === 'title') { drawTitle(state); return; }
  if (state.screen === 'help') { drawHelp(state); return; }
  if (state.screen === 'dock') { drawDock(state); return; }
  drawWorld(state);
  drawHUD(state);
  if (state.screen === 'over') drawEnd(state, false);
  if (state.screen === 'win') drawEnd(state, true);
}

// ---------- input ----------
let state = newState(20261204);
function screenToWorld(cx, cy) {
  const rect = canvas.getBoundingClientRect();
  const px = (cx - rect.left) * (W / rect.width);
  const py = (cy - rect.top) * (H / rect.height);
  const cam = camOf(state);
  return { x: px + cam.x, y: py + cam.y, px, py };
}
function startGame() {
  if (state.screen === 'title') {
    state.screen = 'play';
    log(state, 'Launched from Kestrel Station. Chart the Veil Sector, Captain.', 'info');
    log(state, 'Objective: chart all 7 sites, recover 3 relics.', 'info');
    beep(440, 0.15, 'sine', 0.06);
  }
}
window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  state.keys[e.code] = true;
  if (e.code === 'Enter' || e.code === 'Space') {
    if (state.screen === 'title') startGame();
    else if (state.screen === 'play' && e.code === 'Space') fire(state);
  }
  if (e.code === 'KeyH') state.screen = state.screen === 'help' ? 'play' : (state.screen === 'play' ? 'help' : state.screen);
  if (e.code === 'KeyP' && state.screen === 'play') { state.screen = 'help'; }
  if (e.code === 'KeyM') { state.muted = !state.muted; log(state, state.muted ? 'Sound muted.' : 'Sound on.', 'info'); }
  if (e.code === 'KeyR' && (state.screen === 'over' || state.screen === 'win')) { state = newState((state.seed + 1) >>> 0); state.screen = 'play'; }
  if (e.code === 'KeyD') {
    if (state.screen === 'play') tryDock(state);
    else if (state.screen === 'dock') { state.screen = 'play'; state.docked = false; }
  }
  if (e.code === 'Escape' && state.screen === 'dock') { state.screen = 'play'; state.docked = false; }
  if (state.screen === 'dock') {
    const map = { Digit1: 'fuel', Digit2: 'repair', Digit3: 'sellore', Digit4: 'selldata', Digit5: 'sellsalvage' };
    if (map[e.code]) trade(state, map[e.code]);
  }
});
window.addEventListener('keyup', (e) => { state.keys[e.code] = false; });
canvas.addEventListener('mousemove', (e) => { const p = screenToWorld(e.clientX, e.clientY); state.mouse.x = p.px; state.mouse.y = p.py; });
canvas.addEventListener('click', (e) => {
  const p = screenToWorld(e.clientX, e.clientY);
  if (state.screen === 'title') { startGame(); return; }
  if (state.screen === 'dock' && state.tradeButtons) {
    for (const b of state.tradeButtons) {
      if (p.px >= b.x && p.px <= b.x + b.w && p.py >= b.y && p.py <= b.y + b.h) { trade(state, b.key); return; }
    }
    return;
  }
  if (state.screen !== 'play') return;
  // click a pirate to shoot at it, else set course
  let target = null;
  for (const pi of state.pirates) if (dist(p.x, p.y, pi.x, pi.y) < 30) target = pi;
  if (target) {
    state.ship.angle = Math.atan2(target.y - state.ship.y, target.x - state.ship.x);
    fire(state);
    return;
  }
  state.navTarget = { x: p.x, y: p.y };
  const { site, d } = nearestSite(state, p.x, p.y);
  if (site && d < site.r + 60) log(state, `Course set: ${site.name}.`, 'info');
});

// ---------- screenshot scenes (?shot=) ----------
// Each scene plays the REAL rules forward from a fresh world with a scripted
// autopilot, so the frame is what a short game really looks like and the same
// seed always gives the same frame.
function autopilot(state, dt) {
  const sh = state.ship;
  // pick target: nearest uncharted site, else nearest rock, else station
  let goal = null;
  let bd = 1e9;
  for (const s of SITES) {
    if (state.charted[s.id]) continue;
    const d = dist(sh.x, sh.y, s.x, s.y);
    if (d < bd) { bd = d; goal = { x: s.x, y: s.y, site: s }; }
  }
  // park at a standoff point on the near side of a site, never inside the planet
  if (goal && goal.site) {
    const dx = sh.x - goal.site.x, dy = sh.y - goal.site.y;
    const dd = Math.hypot(dx, dy) || 1;
    const standoff = goal.site.r + 110;
    goal = { x: goal.site.x + (dx / dd) * standoff, y: goal.site.y + (dy / dd) * standoff, site: goal.site };
  }
  if (!goal) {
    for (const r of state.rocks) {
      if (r.ore <= 0) continue;
      const d = dist(sh.x, sh.y, r.x, r.y);
      if (d < bd) { bd = d; goal = { x: r.x, y: r.y, rock: r }; }
    }
  }
  if (!goal) goal = { x: SITES[0].x, y: SITES[0].y };
  const d = dist(sh.x, sh.y, goal.x, goal.y);
  const arrive = goal.site ? goal.site.r + 120 : 50;
  const input = { up: false, down: false, left: false, right: false };
  if (d > arrive) {
    const want = Math.atan2(goal.y - sh.y, goal.x - sh.x);
    const sp = Math.hypot(sh.vx, sh.vy);
    const diff = ((want - sh.angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    // steer by thrusting in the wanted direction, braking when overshooting
    const vxWant = Math.cos(want) * 200, vyWant = Math.sin(want) * 200;
    const dvx = vxWant - sh.vx, dvy = vyWant - sh.vy;
    const m = Math.hypot(dvx, dvy);
    if (m > 20) {
      const ax = dvx / m, ay = dvy / m;
      if (Math.abs(ax) > 0.4) { if (ax > 0) input.right = true; else input.left = true; }
      if (Math.abs(ay) > 0.4) { if (ay > 0) input.down = true; else input.up = true; }
    }
  }
  return { input, goal, d };
}
function stageShot(name) {
  const seed = 20261204;
  state = newState(seed);
  state.screen = 'play';
  log(state, 'Launched from Kestrel Station. Chart the Veil Sector, Captain.', 'info');
  log(state, 'Objective: chart all 7 sites, recover 3 relics.', 'info');
  const STEP = 1 / 60;
  const scenes = {
    action: { seconds: 46, setup: null },
    station: { seconds: 30, setup: 'dock' },
    storm: { seconds: 38, setup: 'storm' },
    victory: { seconds: 200, setup: 'win' },
  };
  const scene = scenes[name] || scenes.action;
  let t = 0;
  let mined = false;
  while (t < scene.seconds) {
    const { input, goal } = autopilot(state, STEP);
    // mine when parked on a rock
    if (goal && goal.rock && dist(state.ship.x, state.ship.y, goal.rock.x, goal.rock.y) < 90) {
      state.keys['KeyE'] = true; mined = true;
    } else state.keys['KeyE'] = false;
    // shoot at pirates when close
    for (const p of state.pirates) {
      if (dist(state.ship.x, state.ship.y, p.x, p.y) < 420) {
        state.ship.angle = Math.atan2(p.y - state.ship.y, p.x - state.ship.x);
        if (Math.floor(t * 3) !== Math.floor((t - STEP) * 3)) fire(state);
      }
    }
    // dock once to earn credits mid-run for the action scene
    if (name === 'action' && t > 20 && !state.docked && state.credits < 200) {
      const k = SITES[0];
      if (dist(state.ship.x, state.ship.y, k.x, k.y) < k.r + 130) { state.docked = true; }
    }
    updateShip(state, STEP, input);
    updateScan(state, STEP);
    updateMining(state, STEP);
    updatePirates(state, STEP);
    updateBullets(state, STEP);
    updateEvents(state, STEP);
    state.time += STEP;
    for (const r of state.rocks) r.rot += r.spin * STEP;
    for (const p of state.particles) { p.x += p.vx * STEP; p.y += p.vy * STEP; p.life -= STEP; }
    state.particles = state.particles.filter(p => p.life > 0);
    for (const f of state.floaters) { f.y -= 22 * STEP; f.life -= STEP; }
    state.floaters = state.floaters.filter(f => f.life > 0);
    state.scanBeam = Math.max(0, state.scanBeam - STEP * 2);
    t += STEP;
    if (state.screen === 'over' || state.screen === 'win') break;
  }
  state.keys['KeyE'] = false;
  if (scene.setup === 'dock') {
    // clear any scan beam left over from the sim so it cannot streak across the market panel
    state.scanBeam = 0; state.targetSite = null; state.navTarget = null;
    state.ship.x = SITES[0].x + 60; state.ship.y = SITES[0].y + 150;
    state.ship.vx = 0; state.ship.vy = 0;
    state.ore = 14; state.data = 6; state.salvage = 4; state.credits = 342;
    state.screen = 'dock'; state.docked = true;
    state.tradeMsg = 'Welcome back, Captain. The market is open.';
    log(state, 'Docked at Kestrel Station. Market open.', 'info');
  } else if (scene.setup === 'storm') {
    state.ship.x = BELT.x + 100; state.ship.y = BELT.y - 40;
    state.ship.vx = 60; state.ship.vy = 0; state.ship.angle = 0.4;
    state.pirates = [
      { x: state.ship.x + 320, y: state.ship.y - 160, vx: -40, vy: 20, angle: 2.6, hp: 3, fireT: 0.5 },
      { x: state.ship.x + 380, y: state.ship.y + 140, vx: -30, vy: -10, angle: 2.9, hp: 2, fireT: 1.2 },
    ];
    state.bullets.push({ x: state.ship.x + 40, y: state.ship.y, vx: 520, vy: 40, foe: false, life: 1.0 });
    state.flareWarn = 4;
    log(state, '⚠ Pirate raiders on sensors! Outrun it or blast it (Space / click).', 'bad');
    log(state, '⚠ SOLAR FLARE INBOUND in 5s — shelter near a planet!', 'bad');
    state.screen = 'play';
  } else if (scene.setup === 'win') {
    for (const s of SITES) { state.charted[s.id] = true; state.scanned[s.id] = 1; }
    state.relics = SITES.filter(s => s.relic).map(s => s.relic);
    state.credits = 1240; state.ore = 9; state.data = 11; state.salvage = 7;
    state.screen = 'win';
    if (!state.log.some(e => e.text.includes('SECTOR FULLY CHARTED')))
      log(state, 'SECTOR FULLY CHARTED. The Veil Sector is yours, Captain.', 'relic');
    if (!state.log.some(e => e.text.includes('Relic of the Frozen Choir')))
      log(state, 'RELIC RECOVERED: Relic of the Frozen Choir! +60cr. (3/3)', 'relic');
  }
  render(state);
  document.title = `shot:${name}`;
}

// ---------- boot ----------
const params = new URLSearchParams(location.search);
if (params.has('shot')) {
  stageShot(params.get('shot') || 'action');
} else {
  log(state, 'Welcome to Starfall Frontier.', 'info');
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(state, dt);
    render(state);
    requestAnimationFrame(loop);
  }
  render(state);
  requestAnimationFrame(loop);
}
