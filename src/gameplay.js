import * as THREE from 'three';
import { createKartRig } from './assets.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const mod = (x, n) => ((x % n) + n) % n;
const wrapPi = (a) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
const dS = (a, b, L) => mod(a - b + L / 2, L) - L / 2;
const smooth01 = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const P = { top: 30.8, accel: 8.6, launch: 1.82, grip: 13.5, driftGrip: 0.52, baseYaw: 1.92, brake: 26, coast: 4.5, tiers: [0.65, 1.4, 2.4], tierBoost: [1.15, 1.25, 1.35], tierTime: [0.6, 1.0, 1.5] };
const DIFF = { rookie: 0.82, normal: 0.96, master: 1.08 };
const ITEMS = ['浪花水炮', '海泡护盾', '顺风涡轮瓶', '浮标陷阱'];

export function createRace({ scene, world, gdd, assets, selection, difficulty = 'normal', onEvent = () => {} }) {
  const drivers = gdd.assets?.drivers || gdd.drivers; const karts = gdd.assets?.karts || gdd.karts;
  const order = [selection, ...drivers.map((_, i) => i).filter((i) => i !== selection)];
  const all = []; const L = world.L; const lapsTotal = gdd.tracks[0].laps || 3;
  const race = { phase: 'countdown', countdown: 3.6, time: 0, karts: all, projectiles: [], traps: [], finished: false, difficulty, lapsTotal, winner: null, perfectWindow: false, player: null };
  const fxGroup = new THREE.Group(); fxGroup.name = 'race_fx'; scene.add(fxGroup);

  function makeKart(idx, driverIdx) {
    const def = karts[driverIdx], driver = drivers[driverIdx]; const rig = createKartRig(def, driver, assets); rig.setLod('runtime'); scene.add(rig.root);
    const s = mod(L - 7 - idx * 5.4, L), lat = idx % 2 === 0 ? -2.1 : 2.1; const p = world.pointAt(s, lat);
    const k = { idx, driverIdx, def, kartDef: def, kart: def, driver, rig, progress: 0, prog: 0, pos: new THREE.Vector3(p.x, p.y, p.z), vx: 0, vz: 0, vy: 0, yaw: Math.atan2(p.tx, p.tz), steer: 0, s, seg: p.i, surfS: s, mainS: s, speed: 0, vF: 0, grounded: true, slopeVy: 0, jumpCd: 0, wallT: 0, drift: false, driftDir: 0, driftT: 0, driftTier: 0, nitro: 0, boostT: 0, boostMul: 1, overdrive: 0, overdriveT: 0, trick: { active: false, t: 0, done: false, kind: 0 }, stuntsLanded: 0, gatesCleared: 0, gatePrevAl: world.gates.map(() => null), gateLap: world.gates.map(() => -1), item: null, shieldT: 0, shieldCd: 0, skillCd: 0, stun: 0, spin: 0, lap: 1, completed: 0, checkpoint: false, started: false, finished: false, finishTime: 0, lapStart: 0, bestLap: Infinity, lastLap: 0, wrongWay: false, wrongT: 0, rank: idx + 1, ai: idx > 0, aiLane: lat, aiLaneT: 0, aiRamp: false, aiStuntRoll: Math.random(), distance: 0, tuning: def.tuning, isPlayer: idx === 0, shieldMesh: null, name: driver.name };
    rig.root.position.copy(k.pos); rig.root.rotation.order = 'YXZ';
    if (k.isPlayer) race.player = k;
    // 护盾由 vfx.js 的单例海泡统一渲染，避免每车重复透明球。
    k.shieldMesh = null;
    all.push(k); return k;
  }
  order.forEach((d, i) => makeKart(i, d));

  const emit = (type, data = {}) => onEvent({ type, ...data });
  const banner = (text, prio = 1, dur = 1.5) => emit('banner', { text, prio, dur });
  function addNitro(k, n) { k.nitro = clamp(k.nitro + n, 0, 3); if (k.isPlayer && k.nitro >= 1) emit('nitroReady'); }
  function setOverdrive(k, level) { k.overdrive = clamp(level, 0, 3); k.overdriveT = 7; }
  function grantBoost(k, mul, time) { if (mul >= k.boostMul || k.boostT <= 0) { k.boostMul = mul; k.boostT = Math.max(k.boostT, time); } }

  function aiInput(k, dt) {
    const look = world.pointAt(k.s + clamp(k.speed * 0.55, 7, 17), k.aiLane); const dx = look.x - k.pos.x, dz = look.z - k.pos.z; const want = Math.atan2(dx, dz); const err = wrapPi(want - k.yaw);
    const nextRamp = world.ramps.find((r) => { const d = dS(r.s0, k.s, L); return d > 2 && d < 42; });
    if (nextRamp && !nextRamp._aiDecided?.[k.idx]) { nextRamp._aiDecided = nextRamp._aiDecided || {}; nextRamp._aiDecided[k.idx] = true; nextRamp._aiDecided[k.idx + 100] = Math.random() < (race.difficulty === 'master' ? 0.9 : race.difficulty === 'normal' ? 0.72 : 0.45); }
    if (nextRamp) { const d = dS(nextRamp.s0, k.s, L); if (d > 2 && d < 34) k.aiLane = nextRamp._aiDecided[k.idx + 100] ? 0 : (k.aiLane > 0 ? 3.4 : -3.4); }
    k.aiLaneT -= dt; if (k.aiLaneT <= 0 && !nextRamp) { k.aiLaneT = 2 + Math.random() * 3; k.aiLane = (Math.random() - 0.5) * (world.halfWidthAt(k.s) * 1.1); }
    // 前车探测：主动向空车道侧移超车。
    for (const o of all) { if (o === k) continue; const ds = dS(o.s, k.s, L); if (ds > 0.5 && ds < 10 && Math.abs(o.pos.x - k.pos.x) + Math.abs(o.pos.z - k.pos.z) < 9) { const oi = world.project(o.pos.x, o.pos.z, o.seg, o.pos.y); if (Math.abs(oi.lat - k.aiLane) < 2.5) k.aiLane = oi.lat > 0 ? oi.lat - 3 : oi.lat + 3; } }
    const steer = clamp(-err * 2.4, -1, 1); const sharp = Math.abs(err) > 0.34;
    const input = { throttle: 1, brake: 0, steer, drift: sharp && k.speed > 15, nitro: k.nitro >= 1 && Math.abs(err) < 0.12 && k.boostT <= 0, trick: false, item: false, shield: false, skill: false };
    if (!k.grounded && !k.trick.active && !k.trick.done && k.pos.y - world.surfaceY(k.pos.x, k.pos.z, k.s, k.pos.y) > 0.65 && k.aiStuntRoll < (race.difficulty === 'master' ? 0.8 : race.difficulty === 'normal' ? 0.6 : 0.45)) input.trick = true;
    if (k.item && Math.random() < dt * 0.22) input.item = true;
    if (k.skillCd <= 0 && Math.random() < dt * 0.08) input.skill = true;
    return input;
  }

  function useItem(k) {
    if (!k.item) return; const item = k.item; k.item = null; emit('item', { k, item });
    if (item === '浪花水炮') { const ahead = all.filter((o) => o !== k && o.completed * L + o.s > k.completed * L + k.s).sort((a, b) => a.rank - b.rank)[0] || all.find((o) => o !== k); const m = new THREE.Mesh(new THREE.SphereGeometry(0.42, 14, 10), new THREE.MeshStandardMaterial({ color: '#7ef9ff', emissive: '#00d4e8', emissiveIntensity: 1.2, roughness: 0.2 })); m.name = 'water_projectile'; fxGroup.add(m); race.projectiles.push({ owner: k, target: ahead, s: k.s + 2, lat: 0, speed: 52, mesh: m, life: 4, reflected: false }); if (ahead && ahead.isPlayer) { banner('警告：干扰弹接近 · 按 Q 护盾反弹！', 9, 1.6); emit('warning', { k: ahead }); } }
    else if (item === '海泡护盾') { k.shieldT = 5; k.shieldCd = 0; }
    else if (item === '顺风涡轮瓶') { grantBoost(k, 1.3, 0.8); k.airGrace = 2.5; }
    else { const p = world.pointAt(k.s - 4.5, 0); const m = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 1.1, 14), new THREE.MeshStandardMaterial({ color: '#ff5d47', roughness: 0.45 })); m.name = 'buoy_trap'; m.position.set(p.x, p.y + 0.55, p.z); fxGroup.add(m); race.traps.push({ owner: k, s: p.s, x: p.x, z: p.z, y: p.y, mesh: m, life: 14 }); }
  }
  function useSkill(k) { if (k.skillCd > 0) return; k.skillCd = 14; if (k.driverIdx === 0) { grantBoost(k, 1.32, 1.2); banner('阿汐 · 浪花推进！', 5, 1.2); } else if (k.driverIdx === 1) { addNitro(k, 0.5); grantBoost(k, 1.22, 0.9); banner('浪仔 · 侧滚气流！', 5, 1.2); } else { setOverdrive(k, k.overdrive + 1); banner('珊珊 · 潮汐规划！', 5, 1.2); } emit('skill', { k }); }

  function launchFromRamp(k, r, pr) { k.pos.y = pr.y + r.height; k.vy = r.launchVy + k.speed * 0.14 + Math.max(0, k.speed * pr.slope); k.grounded = false; k.jumpCd = 0.65; k.slopeVy = 0; if (k.isPlayer) emit('air'); }

  function stepKart(k, input, dt) {
    const st = k.tuning; const sinY = Math.sin(k.yaw), cosY = Math.cos(k.yaw);
    let vF = k.vx * sinY + k.vz * cosY; let vL = -k.vx * cosY + k.vz * sinY; const speedAbs = Math.hypot(k.vx, k.vz);
    if (k.stun > 0) { k.stun -= dt; input = { ...input, throttle: 0, nitro: false, drift: false }; k.spin += dt * 9; } else k.spin = lerp(k.spin, 0, Math.min(1, dt * 8));
    const odBonus = [0, 0.06, 0.12, 0.18][k.overdrive]; const diff = k.ai ? DIFF[race.difficulty] : 1;
    let top = P.top * st.speed_mult * (1 + odBonus) * diff; if (k.boostT > 0) { top *= k.boostMul; k.boostT -= dt; if (k.boostT <= 0) k.boostMul = 1; }
    if (input.throttle > 0) { const launch = vF < 10 ? P.launch : 1; vF = Math.min(top, vF + P.accel * st.acceleration_mult * input.throttle * launch * (1.25 - 0.5 * clamp(vF / top, 0, 1)) * dt); if (vF > top) vF = Math.max(top, vF - 9 * dt); }
    else vF = Math.max(0, vF - P.coast * dt);
    if (input.brake > 0) { if (vF > 0.5) vF = Math.max(0, vF - P.brake * input.brake * dt); else vF = Math.max(-9, vF - 11 * dt); }
    if (input.nitro && k.nitro >= 1 && k.stun <= 0) { k.nitro -= 1; grantBoost(k, 1.34, 1.4); if (k.isPlayer) banner('氮气喷射！', 4, 1.0); emit('boost', { k }); }
    k.steer += (clamp(input.steer, -1, 1) - k.steer) * Math.min(1, dt * 8);
    const sf = clamp(speedAbs / 8, 0, 1) * (1 - 0.28 * clamp(speedAbs / 34, 0, 1)); const revSign = vF < -0.15 ? -1 : 1;
    if (input.drift && !k.drift && k.grounded && speedAbs >= 12 && Math.abs(k.steer) > 0.15) { k.drift = true; k.driftDir = Math.sign(k.steer); k.driftT = 0; }
    if (k.drift && (!input.drift || speedAbs < 9 || !k.grounded)) { if (k.driftTier > 0) { grantBoost(k, P.tierBoost[k.driftTier - 1], P.tierTime[k.driftTier - 1]); addNitro(k, 0.16 * k.driftTier); if (k.isPlayer) banner(k.driftTier === 3 ? '出弯大喷！' : '出弯小喷！', 3, 0.9); emit('driftBoost', { k }); } k.drift = false; k.driftT = 0; k.driftTier = 0; }
    let yawRate; if (k.drift) { k.driftT += dt; k.driftTier = k.driftT >= P.tiers[2] ? 3 : k.driftT >= P.tiers[1] ? 2 : k.driftT >= P.tiers[0] ? 1 : 0; addNitro(k, 0.30 * dt); yawRate = -(k.driftDir * 0.55 + k.steer * 0.85) * P.baseYaw * st.turn_mult * sf * 1.3; }
    else yawRate = -k.steer * P.baseYaw * st.turn_mult * sf * revSign;
    if (!k.grounded) yawRate *= 0.55 * st.air_control_mult;
    k.yaw += yawRate * dt;
    let grip = P.grip * (k.drift ? P.driftGrip : 1) * (k.grounded ? 1 : 0.15); vL *= Math.exp(-grip * dt);
    const s2 = Math.sin(k.yaw), c2 = Math.cos(k.yaw); k.vx = vF * s2 - vL * c2; k.vz = vF * c2 + vL * s2; k.vF = vF; k.speed = Math.hypot(k.vx, k.vz);
    k.pos.x += k.vx * dt; k.pos.z += k.vz * dt; k.distance += k.speed * dt;

    let pr = world.project(k.pos.x, k.pos.z, k.seg, k.pos.y); k.seg = pr.i; k.s = pr.s; k.surfS = pr.s; k.mainS = pr.s;
    const ground = world.surfaceY(k.pos.x, k.pos.z, k.s, k.pos.y); const rawSlopeVy = k.speed * pr.slope;
    k.jumpCd = Math.max(0, k.jumpCd - dt); k.wallT = Math.max(0, k.wallT - dt);
    if (k.grounded) {
      let onRamp = null; for (const r of world.ramps) { const d = dS(k.s, r.s0, L); if (d >= 0 && d <= r.length && Math.abs(pr.lat) <= r.halfW) onRamp = r; }
      if (k.grounded && k.speed > 12) for (const r of world.ramps) { const prevD = dS(k.prevS ?? k.s, r.s0, L); const nowD = dS(k.s, r.s0, L); if (prevD > r.length - 1.2 && prevD <= r.length && nowD > r.length && nowD < r.length + 2.5 && Math.abs(pr.lat) <= r.halfW + 0.2) { launchFromRamp(k, r, pr); break; } }
      if (k.grounded) { k.slopeVy += (rawSlopeVy - k.slopeVy) * Math.min(1, dt * 10); if (k.jumpCd <= 0 && k.speed > 15 && k.slopeVy > 2.6 && rawSlopeVy < k.slopeVy - 3.2) { k.vy = k.slopeVy; k.grounded = false; k.jumpCd = 0.65; } else k.pos.y = ground; }
    } else {
      k.vy -= 22 * dt; k.pos.y += k.vy * dt;
      if (k.pos.y <= ground) { k.pos.y = ground; k.vy = 0; k.slopeVy = 0; k.jumpCd = 0.65; k.grounded = true; const ok = k.trick.active && k.trick.done; k.trick.active = false; k.trick.t = 0; k.rig.pivot.rotation.set(0, 0, 0); if (ok) { k.stuntsLanded++; addNitro(k, 0.65); grantBoost(k, 1.35, 1.1); setOverdrive(k, Math.max(1, k.overdrive)); if (k.isPlayer) banner('空中特技! +500 · 完美着陆', 7, 1.5); emit('stunt', { k }); } else if (k.isPlayer) emit('land'); }
    }
    k.prevS = k.s;
    if (k.grounded) { k.trick.active = false; k.trick.t = 0; k.rig.pivot.rotation.set(0, 0, 0); }
    const airH = k.pos.y - ground;
    if (!k.grounded && airH > 0.65 && input.trick && !k.trick.active && !k.trick.done) { k.trick.active = true; k.trick.t = 0; k.trick.done = false; k.trick.kind = (k.trick.kind + 1) % 2; if (k.isPlayer) banner('空中特技！', 5, 0.8); emit('trickStart', { k }); }
    if (k.trick.active) { k.trick.t += dt; const u = clamp(k.trick.t / 0.55, 0, 1); const e = smooth01(u); k.rig.pivot.rotation.set(-e * TAU, Math.sin(u * Math.PI) * 0.5, e * TAU); if (u >= 1) { k.trick.active = false; k.trick.done = true; k.rig.pivot.rotation.set(0, 0, 0); } }

    clampToCurb(k, pr, dt); pr = world.project(k.pos.x, k.pos.z, k.seg, k.pos.y); k.seg = pr.i; k.s = pr.s; k.surfS = pr.s; k.mainS = pr.s;
    for (const c of world.colliders) resolveCollider(k, c, dt);
    if (input.shield && k.shieldCd <= 0 && k.shieldT <= 0) { k.shieldT = 5; k.shieldCd = 9; if (k.isPlayer) banner('海泡护盾！', 5, 0.9); emit('shield', { k }); }
    if (k.shieldT > 0) { k.shieldT -= dt; if (k.shieldT <= 0) k.shieldCd = Math.max(k.shieldCd, 4); } k.shieldCd = Math.max(0, k.shieldCd - dt); k.skillCd = Math.max(0, k.skillCd - dt); k.airGrace = Math.max(0, (k.airGrace || 0) - dt);
    if (input.item) useItem(k); if (input.skill) useSkill(k);

    // 光门穿越：每门独立保存上一帧轴向距离。
    world.gates.forEach((g, gi) => { const al = (k.pos.x - g.p.x) * g.p.tx + (k.pos.z - g.p.z) * g.p.tz; const prev = k.gatePrevAl[gi]; k.gatePrevAl[gi] = al; if (prev === null || k.gateLap[gi] === k.completed) return; if (prev < 0 && al >= 0 && Math.abs(al - prev) < 6) { const lat = (k.pos.x - g.p.x) * g.p.tz - (k.pos.z - g.p.z) * g.p.tx; const ok = g.kind === 'main' ? Math.abs(lat) < g.p.hw + 1 : Math.hypot(lat, k.pos.y + 0.6 - g.y) < 2.45; if (!ok) return; k.gateLap[gi] = k.completed; k.gatesCleared++; if (g.kind === 'high') { setOverdrive(k, 3); addNitro(k, 1); if (k.isPlayer) banner('高台潮汐门 · OVERDRIVE Lv.3！', 8, 1.6); } else { setOverdrive(k, k.overdrive + 1); if (k.isPlayer) banner(`潮汐光门 · OVERDRIVE Lv.${k.overdrive}`, 6, 1.1); } emit('gate', { k, gate: g }); } });
    if (k.overdrive > 0) { k.overdriveT -= dt; if (k.overdriveT <= 0) { k.overdrive = Math.max(0, k.overdrive - 1); k.overdriveT = k.overdrive > 0 ? 7 : 0; } }

    // 道具箱拾取：水平半径 2.35m、高度差 2.4m。
    for (const b of world.itemBoxes) { if (!b.active) continue; const dx = k.pos.x - b.x, dz = k.pos.z - b.z; if (dx * dx + dz * dz < 2.35 * 2.35 && Math.abs(k.pos.y + 0.7 - b.y) < 2.4) { b.active = false; b.group.visible = false; b.respawn = 6; if (!k.item) k.item = ITEMS[Math.floor(Math.random() * ITEMS.length)]; if (k.isPlayer) banner(`获得 ${k.item}`, 2, 0.9); emit('pickup', { k, box: b }); } }
    // 逆行检测。
    const fwdDot = Math.sin(k.yaw) * pr.tx + Math.cos(k.yaw) * pr.tz; const velDot = k.vx * pr.tx + k.vz * pr.tz; if (fwdDot < -0.35 || velDot < -4) k.wrongT += dt; else k.wrongT = 0; k.wrongWay = k.wrongT > 0.35;

    // 计圈：先过中段检查点，再跨起跑线。
    const t = k.s / L; if (t > 0.45 && t < 0.65) k.checkpoint = true;
    if (k.prevMain !== undefined) { const crossed = k.prevMain > L * 0.8 && k.s < L * 0.2; if (crossed) { if (!k.started) k.started = true; else if (k.checkpoint) { k.completed++; k.checkpoint = false; k.lastLap = race.time - k.lapStart; k.bestLap = Math.min(k.bestLap, k.lastLap); k.lapStart = race.time; k.lap = Math.min(lapsTotal, k.completed + 1); emit('lap', { k, lap: k.lap, time: k.lastLap }); if (k.completed >= lapsTotal && !k.finished) { k.finished = true; k.finishTime = race.time; if (!race.winner) race.winner = k; emit('finish', { k }); } } } }
    k.prevMain = k.s; k.progress = k.completed * L + k.s; k.prog = k.progress;
  }

  function clampToCurb(k, pr, dt) {
    const roadYaw = Math.atan2(pr.tx, pr.tz); const relYaw = wrapPi(k.yaw - roadYaw); const cR = Math.abs(Math.cos(relYaw)), sR = Math.abs(Math.sin(relYaw)); const d = k.rig.dim;
    const maxTrack = Math.max(d.frontHalfTrack || d.halfTrack, d.rearHalfTrack || d.halfTrack); const maxWheelZ = Math.max(Math.abs(d.frontZ), Math.abs(d.rearZ));
    const dynHalfW = Math.max(maxTrack * cR + maxWheelZ * sR + (d.wheelRadius || 0.26) + 0.05, (d.bodyHalfW || 0.62) * cR + (d.halfLen || 1.12) * sR + 0.05);
    const lim = Math.max(0.5, pr.hw - dynHalfW); const lat = pr.lat; if (Math.abs(lat) <= lim) return;
    const sgn = Math.sign(lat); const push = Math.abs(lat) - lim; const lx = pr.tz, lz = -pr.tx; k.pos.x -= lx * sgn * push; k.pos.z -= lz * sgn * push;
    const vn = (k.vx * lx + k.vz * lz) * sgn; if (vn > 0) { k.vx -= lx * sgn * vn * 1.08; k.vz -= lz * sgn * vn * 1.08; if (vn > 5 && k.wallT <= 0) { k.vx *= 0.9; k.vz *= 0.9; k.wallT = 0.5; emit('wall', { k, hard: true }); } }
    const drag = Math.exp(-0.22 * dt); k.vx *= drag; k.vz *= drag; const wallYaw = roadYaw - sgn * 0.06; k.yaw += wrapPi(wallYaw - k.yaw) * Math.min(1, dt * 6.0); emit('scrape', { k });
  }
  function resolveCollider(k, c, dt) {
    if (c.type === 'cyl') { if (k.pos.y > c.y1 || k.pos.y + 1.4 < c.y0) return; const dx = k.pos.x - c.x, dz = k.pos.z - c.z; const dist = Math.hypot(dx, dz), min = c.r + 0.86; if (dist >= min) return; const nx = dx / (dist || 1), nz = dz / (dist || 1); k.pos.x += nx * (min - dist); k.pos.z += nz * (min - dist); const vn = k.vx * nx + k.vz * nz; if (vn < 0) { k.vx -= nx * vn * 1.45; k.vz -= nz * vn * 1.45; emit('bump', { k, hard: true }); } }
    else if (c.type === 'ring') { const rx = k.pos.x - c.x, rz = k.pos.z - c.z; const al = rx * c.nx + rz * c.nz; if (Math.abs(al) > c.thick + 0.28) return; const lat = rx * c.nz - rz * c.nx; const radial = Math.hypot(lat, k.pos.y + 0.6 - c.y); if (radial < c.inner - 0.25 || radial > c.outer + 0.25) return; const sgn = al >= 0 ? 1 : -1; const push = (c.thick + 0.28) - Math.abs(al); k.pos.x += c.nx * sgn * push; k.pos.z += c.nz * sgn * push; const vn = (k.vx * c.nx + k.vz * c.nz) * sgn; if (vn < 0) { k.vx -= c.nx * sgn * vn * 1.4; k.vz -= c.nz * sgn * vn * 1.4; emit('bump', { k, hard: true }); } }
    void dt;
  }

  function syncRig(k, dt) {
    const rig = k.rig, d = rig.dim; const sinY = Math.sin(k.yaw), cosY = Math.cos(k.yaw); const fx = sinY, fz = cosY; const rx = -cosY, rz = sinY; // 右侧
    const sample = (lx, lz) => world.surfaceY(k.pos.x + rx * lx + fx * lz, k.pos.z + rz * lx + fz * lz, k.s, k.pos.y);
    const hFL = sample(-d.frontHalfTrack, d.frontZ), hFR = sample(d.frontHalfTrack, d.frontZ), hRL = sample(-d.rearHalfTrack, d.rearZ), hRR = sample(d.rearHalfTrack, d.rearZ);
    let pitch = Math.atan2((hFL + hFR) / 2 - (hRL + hRR) / 2, d.frontZ - d.rearZ); let roll = Math.atan2((hFL + hRL) / 2 - (hFR + hRR) / 2, d.frontHalfTrack + d.rearHalfTrack);
    if (!k.grounded) { pitch = clamp(-k.vy * 0.018, -0.3, 0.3); roll *= 0.3; }
    rig.root.position.set(k.pos.x, k.pos.y, k.pos.z); rig.root.rotation.set(-pitch, k.yaw + k.spin, roll);
    if (k.grounded) { const hs = [hFL, hFR, hRL, hRR]; const avg = (hFL + hFR + hRL + hRR) / 4; let lift = 0; const loc = [[-d.frontHalfTrack, d.frontZ], [d.frontHalfTrack, d.frontZ], [-d.rearHalfTrack, d.rearZ], [d.rearHalfTrack, d.rearZ]]; hs.forEach((h, i) => { const pred = avg + Math.tan(pitch) * loc[i][1] + Math.tan(roll) * -loc[i][0]; lift = Math.max(lift, pred - h); }); rig.root.position.y += lift + 0.012; }
    const suspRoll = clamp(-k.steer * Math.min(1, k.speed / 25) * 0.07, -0.075, 0.075); rig.bodyGroup.rotation.z = suspRoll; rig.bodyGroup.position.y = -rig.pivot.position.y + Math.abs(suspRoll) * d.bodyHalfW;
    rig.frontSteerPivots.forEach((p) => { p.rotation.y = -k.steer * 0.42; }); const spin = k.vF * dt / rig.wheelRadius; rig.wheels.forEach((w) => { w.rotation.x += spin; });
  }

  function satPush(a, b) {
    if (Math.abs(a.pos.y - b.pos.y) > 1.85) return false; const da = a.rig.dim, db = b.rig.dim;
    const aHL = Math.max(1.36, (da.halfLen || 1.38) + 0.04), aHW = Math.max(0.78, Math.max(da.bodyHalfW || 0.66, (da.halfTrack || 0.64) + (da.wheelThick || 0.18) * 0.5) + 0.04); const bHL = Math.max(1.36, (db.halfLen || 1.38) + 0.04), bHW = Math.max(0.78, Math.max(db.bodyHalfW || 0.66, (db.halfTrack || 0.64) + (db.wheelThick || 0.18) * 0.5) + 0.04);
    const axes = [[Math.sin(a.yaw), Math.cos(a.yaw)], [Math.cos(a.yaw), -Math.sin(a.yaw)], [Math.sin(b.yaw), Math.cos(b.yaw)], [Math.cos(b.yaw), -Math.sin(b.yaw)]]; const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z; let min = Infinity, nx = 0, nz = 0;
    for (const [ax, az] of axes) { const ra = aHL * Math.abs(Math.sin(a.yaw) * ax + Math.cos(a.yaw) * az) + aHW * Math.abs(Math.cos(a.yaw) * ax - Math.sin(a.yaw) * az); const rb = bHL * Math.abs(Math.sin(b.yaw) * ax + Math.cos(b.yaw) * az) + bHW * Math.abs(Math.cos(b.yaw) * ax - Math.sin(b.yaw) * az); const dist = dx * ax + dz * az; const overlap = ra + rb - Math.abs(dist); if (overlap <= 0) return false; if (overlap < min) { min = overlap; const sg = dist >= 0 ? 1 : -1; nx = ax * sg; nz = az * sg; } }
    const push = min * 0.5 + 0.015; a.pos.x -= nx * push; a.pos.z -= nz * push; b.pos.x += nx * push; b.pos.z += nz * push; const rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz; if (rv < 0) { const j = -(1 + 0.45) * 0.5 * rv; a.vx -= nx * j; a.vz -= nz * j; b.vx += nx * j; b.vz += nz * j; const tx = -nz, tz = nx; const tv = (b.vx - a.vx) * tx + (b.vz - a.vz) * tz; a.vx += tx * tv * 0.04; a.vz += tz * tv * 0.04; b.vx -= tx * tv * 0.04; b.vz -= tz * tv * 0.04; emit('bump', { k: a, other: b, hard: true }); }
    return true;
  }
  function reclamp(k) { const pr = world.project(k.pos.x, k.pos.z, k.seg, k.pos.y); clampToCurb(k, pr, 0); const p2 = world.project(k.pos.x, k.pos.z, k.seg, k.pos.y); k.seg = p2.i; k.s = p2.s; k.surfS = p2.s; k.mainS = p2.s; k.rig.root.position.x = k.pos.x; k.rig.root.position.z = k.pos.z; }

  function updateProjectiles(dt) {
    for (let i = race.projectiles.length - 1; i >= 0; i--) { const p = race.projectiles[i]; p.life -= dt; const t = p.target; p.s += p.speed * dt; const tp = world.pointAt(p.s, 0); const h = Math.sin(p.s * 0.7) * 0.35 + 0.9; p.mesh.position.set(tp.x, tp.y + h, tp.z); const d = Math.hypot(t.pos.x - tp.x, t.pos.z - tp.z);
      if (d < 2.2) { if (t.shieldT > 0) { t.shieldT = 0; t.shieldCd = 4; p.target = p.owner; p.reflected = true; p.s = tp.s; p.speed = 60; if (t.isPlayer) banner('护盾反弹命中！', 9, 1.5); emit('reflect', { k: t }); continue; } t.stun = 1.2; t.vx *= 0.45; t.vz *= 0.45; if (t.isPlayer) banner('被浪花水炮击中！', 6, 1.2); emit('hit', { k: t }); p.life = 0; }
      if (p.life <= 0) { fxGroup.remove(p.mesh); race.projectiles.splice(i, 1); } }
    for (let i = race.traps.length - 1; i >= 0; i--) { const t = race.traps[i]; t.life -= dt; t.mesh.rotation.y += dt * 2; for (const k of all) { if (k === t.owner && t.life > 12.5) continue; if (Math.hypot(k.pos.x - t.x, k.pos.z - t.z) < 1.7 && Math.abs(k.pos.y - t.y) < 1.2) { if (k.shieldT > 0) { k.shieldT = 0; } else { k.stun = 0.9; k.vx *= 0.5; k.vz *= 0.5; if (k.isPlayer) banner('撞上浮标陷阱！', 5, 1); } t.life = 0; emit('trap', { k }); break; } } if (t.life <= 0) { fxGroup.remove(t.mesh); race.traps.splice(i, 1); } }
  }
  function updateRanks() { const sorted = [...all].sort((a, b) => { if (a.finished !== b.finished) return a.finished ? -1 : 1; if (a.finished) return a.finishTime - b.finishTime; return (b.completed * L + b.s) - (a.completed * L + a.s); }); sorted.forEach((k, i) => { k.rank = i + 1; }); race.ranking = sorted; }

  race.step = (dt, playerInput) => {
    dt = Math.min(dt, 1 / 30); if (race.phase === 'countdown') { race.countdown -= dt; const n = Math.ceil(race.countdown); if (n !== race.lastCount && n >= 1 && n <= 3) { race.lastCount = n; emit('count', { n }); } race.perfectWindow = race.countdown < 1.05 && race.countdown > 0; if (race.countdown <= 0) { race.phase = 'playing'; const p = race.player; if (playerInput.throttle > 0 && race.perfectWindow) { grantBoost(p, 1.35, 1.2); banner('完美起步！', 8, 1.4); emit('perfect'); } else emit('go'); } }
    if (race.phase === 'playing' || race.phase === 'finished') { race.time += dt; for (const k of all) { const input = k.isPlayer && !k.finished ? playerInput : aiInput(k, dt); stepKart(k, input, dt); } for (let iter = 0; iter < 3; iter++) for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { if (satPush(all[i], all[j])) { reclamp(all[i]); reclamp(all[j]); } } updateProjectiles(dt); if (all.every((k) => k.finished) && !race.finished) race.finished = true; }
    for (const k of all) syncRig(k, dt); updateRanks(); if (race.player.wrongWay && race.phase === 'playing') emit('wrongWay');
  };
  race.update = (dt, input) => race.step(dt, input);
  race.reset = () => { race.phase = 'playing'; race.countdown = 0; race.time = 0; race.finished = false; race.winner = null; race.projectiles.forEach((p) => fxGroup.remove(p.mesh)); race.projectiles = []; race.traps.forEach((t) => fxGroup.remove(t.mesh)); race.traps = []; all.forEach((k, i) => { const s = mod(L - 7 - i * 5.4, L), lat = i % 2 === 0 ? -2.1 : 2.1; const p = world.pointAt(s, lat); Object.assign(k, { progress: 0, prog: 0, pos: new THREE.Vector3(p.x, p.y, p.z), vx: 0, vz: 0, vy: 0, yaw: Math.atan2(p.tx, p.tz), steer: 0, s, seg: p.i, surfS: s, mainS: s, speed: 0, vF: 0, grounded: true, slopeVy: 0, jumpCd: 0, drift: false, driftT: 0, driftTier: 0, nitro: 0, boostT: 0, boostMul: 1, overdrive: 0, overdriveT: 0, stun: 0, spin: 0, lap: 1, completed: 0, checkpoint: false, started: false, finished: false, finishTime: 0, lapStart: 0, bestLap: Infinity, wrongWay: false, wrongT: 0, prevMain: undefined, prevS: undefined, item: null, shieldT: 0, shieldCd: 0, skillCd: 0, distance: 0, trick: { active: false, t: 0, done: false, kind: 0 }, gatePrevAl: world.gates.map(() => null), gateLap: world.gates.map(() => -1) }); k.pos.copy(k.pos); }); for (const b of world.itemBoxes) { b.active = true; b.group.visible = true; } };
  race.dispose = () => { scene.remove(fxGroup); for (const k of all) scene.remove(k.rig.root); };
  race.getState = () => race;
  return race;
}

const TAU = Math.PI * 2;
