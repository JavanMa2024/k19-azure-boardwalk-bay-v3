import * as THREE from 'three';
import { buildWorld } from './track.js';
import { createAssetLibrary, createKartRig } from './assets.js';
import { createRace } from './gameplay.js';
import { createUI } from './ui.js';
import { createAtmosphere } from './atmosphere.js';
import { createVfx } from './vfx.js';
import { createAudio } from './audio.js';

const $ = (s) => document.querySelector(s);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

async function boot() {
  const [gdd, blueprint, staging] = await Promise.all([fetch('./gdd.json').then((r) => r.json()), fetch('./level_blueprint.json').then((r) => r.json()), fetch('./scene_staging.json').then((r) => r.json())]);
  const canvas = $('#game'); const loadingText = $('#loading-text');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5)); renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.9; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#d6ecff'); scene.fog = new THREE.FogExp2('#d6ecff', 0.0029);
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.5, 2600);
  const hemi = new THREE.HemisphereLight('#b4e0ff', '#e8c298', 1.08); scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff2d8', 2.3); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.left = -65; sun.shadow.camera.right = 65; sun.shadow.camera.top = 65; sun.shadow.camera.bottom = -65; sun.shadow.camera.near = 1; sun.shadow.camera.far = 260; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.06; scene.add(sun, sun.target);
  const sunOffset = new THREE.Vector3(48, 78, 36);
  // 官方 PMREM IBL：白天使用晴空环境；雨夜/星夜由 atmosphere 切换为高对比霓虹反射棚。
  const envTex = await new THREE.TextureLoader().loadAsync('./textures/sky_dome.jpg'); envTex.mapping = THREE.EquirectangularReflectionMapping; envTex.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer); scene.environment = pmrem.fromEquirectangular(envTex).texture; scene.environmentIntensity = 1; envTex.dispose(); pmrem.dispose();

  const assets = await createAssetLibrary((p, id) => { if (loadingText) loadingText.textContent = `正在装载高精资产 ${Math.round(p * 100)}% · ${id}`; });
  const world = await buildWorld(scene, blueprint, staging, assets);
  const vfx = createVfx(scene, world);
  const atmo = createAtmosphere({ renderer, scene, camera, sun, hemi, roadMat: world.roadMat, world, vfx });
  const drivers = gdd.assets?.drivers || gdd.drivers, karts = gdd.assets?.karts || gdd.karts;
  const garageHolder = new THREE.Group(); garageHolder.name = 'garageHolder'; scene.add(garageHolder);
  const gp = world.pointAt(24, 0); const trackYaw = Math.atan2(gp.tx, gp.tz); garageHolder.position.set(gp.x, gp.y, gp.z); garageHolder.rotation.y = trackYaw;
  let garageRig = null;
  function setGarage(i) { if (garageRig) garageHolder.remove(garageRig.root); garageRig = createKartRig(karts[i], drivers[i], assets); garageRig.setLod('showcase'); garageHolder.add(garageRig.root); world.audit.garageFit = garageRig.root.userData.fitDebug; }
  setGarage(0);

  let race = null; let phase = 'menu'; let resumePhase = 'playing'; let orbitYaw = 0.58; let orbitPitch = 0.1; let dragging = false; let cruise = false; let lastX = 0, lastY = 0; let muted = false; let lastInput = { brake: 0 };
  const audio = createAudio({ getPhase: () => phase }); muted = audio.muted;
  const camLook = new THREE.Vector3(); const camDesired = new THREE.Vector3(); const tmp = new THREE.Vector3(); const camRight = new THREE.Vector3(); const camUp = new THREE.Vector3();
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
  const ui = createUI(gdd, world, {
    onSelect: (i) => setGarage(i), onDifficulty: () => {}, onStart: (i, d) => startRace(i, d), onResume: () => setPhase(resumePhase), onRestart: () => startRace(ui.selection, ui.difficulty), onMenu: () => toMenu(), onMute: (m) => { muted = audio.setMuted(m); }, onWeather: (id) => atmo.setMood(id), onCruise: (on) => { cruise = on; }, onResetCamera: () => { cruise = false; orbitYaw = 0.58; orbitPitch = 0.1; }, onSound: (action) => audio.ui(action),
  });
  ui.refreshSelection();

  function setPhase(p) { phase = p; audio.setPhase(p); ui.setPhase(p); garageHolder.visible = p === 'menu'; if (garageRig) garageRig.setLod(p === 'menu' ? 'showcase' : 'runtime'); if (p === 'pause' || p === 'menu' || p === 'finished') { vfx.clear(); atmo.clearSpeedFx(); } }
  function toMenu() { if (race) { vfx.clearKarts(); race.dispose(); race = null; } for (const b of world.itemBoxes) { b.active = true; b.group.visible = true; } setPhase('menu'); camera.clearViewOffset(); camera.fov = 46; camera.updateProjectionMatrix(); }
  function startRace(sel, difficulty) {
    audio.resetRace(); if (race) { vfx.clearKarts(); race.dispose(); } for (const b of world.itemBoxes) { b.active = true; b.group.visible = true; }
    vfx.clear(); race = createRace({ scene, world, gdd, assets, selection: sel, difficulty, onEvent }); garageHolder.visible = false; setPhase('countdown'); camera.fov = 60; camera.updateProjectionMatrix();
    // 倒计时与正赛共用同一追尾目标；仅在创建比赛时放置一次，开赛绝不切镜。
    const p = race.player; const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw); camera.position.set(p.pos.x - fx * 6, p.pos.y + 3.1, p.pos.z - fz * 6); camLook.set(p.pos.x + fx * 4, p.pos.y + 1.2, p.pos.z + fz * 4); camera.lookAt(camLook);
    ui.banner('准备 · 最后 1 秒按住 W 完美起步', 2, 2.2);
  }
  function floorOf(k) { return world.surfaceY(k.pos.x, k.pos.z, k.s, k.pos.y); }
  function onEvent(e) {
    audio.event(e);
    if (e.type === 'banner') ui.banner(e.text, e.prio, e.dur);
    else if (e.type === 'count') ui.count(e.n); else if (e.type === 'go') { setPhase('playing'); ui.count('GO!'); ui.banner('出发！', 4, 0.9); }
    else if (e.type === 'lap' && e.k.isPlayer) { const key = 'k19_best_lap'; const best = Number(localStorage.getItem(key) || Infinity); if (e.time < best) { localStorage.setItem(key, String(e.time)); ui.banner(`新最佳圈 ${e.time.toFixed(2)}s`, 5, 1.4); } }
    else if (e.type === 'finish' && e.k.isPlayer) { const finishedRace = race; setTimeout(() => { if (!race || race !== finishedRace) return; setPhase('finished'); ui.showFinish(race, Number(localStorage.getItem('k19_best_lap') || Infinity)); }, 900); }
    else if (race && (e.type === 'boost' || e.type === 'driftBoost' || e.type === 'stunt' || e.type === 'gate') && e.k?.isPlayer) vfx.ignite(e.k.pos, floorOf(e.k), e.type === 'gate' ? 0.8 : 1);
    else if (race && e.type === 'perfect') { setPhase('playing'); ui.count('GO!'); vfx.ignite(race.player.pos, floorOf(race.player), 1); }
    else if (e.type === 'pickup') vfx.itemBurst(new THREE.Vector3(e.box.x, e.box.y, e.box.z));
    else if (race && (e.type === 'land' || e.type === 'stunt') && e.k?.isPlayer) vfx.landingSplash(e.k.pos, floorOf(e.k), e.type === 'stunt' ? 1.25 : 1);
    else if (e.type === 'hit' || e.type === 'reflect') vfx.landingSplash(e.k.pos, floorOf(e.k), 0.8);
  }

  const keys = new Set(); const pressed = new Set();
  window.addEventListener('keydown', (e) => { if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault(); if (!keys.has(e.code)) pressed.add(e.code); keys.add(e.code); if (e.code === 'KeyM' && !e.repeat) { muted = audio.toggleMute(); ui.setMute(muted); } if (e.code === 'Escape') { if (phase === 'playing' || phase === 'countdown') { resumePhase = phase; setPhase('pause'); } else if (phase === 'pause') setPhase(resumePhase); } });
  window.addEventListener('keyup', (e) => keys.delete(e.code)); window.addEventListener('blur', () => keys.clear());
  function readInput() { const p = race?.player; const left = keys.has('KeyA') || keys.has('ArrowLeft'), right = keys.has('KeyD') || keys.has('ArrowRight'); const air = p && !p.grounded; const space = pressed.has('Space'), eKey = pressed.has('KeyE'); return { throttle: keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0, brake: keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0, steer: (right ? 1 : 0) - (left ? 1 : 0), drift: keys.has('ShiftLeft') || keys.has('ShiftRight'), nitro: space && !air, trick: pressed.has('KeyF') || (air && (space || eKey)), item: eKey && !air, shield: pressed.has('KeyQ'), skill: pressed.has('KeyX') }; }
  canvas.addEventListener('pointerdown', (e) => { if (phase !== 'menu') return; dragging = true; lastX = e.clientX; lastY = e.clientY; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (!dragging) return; orbitYaw -= (e.clientX - lastX) * 0.008; orbitPitch = clamp(orbitPitch + (e.clientY - lastY) * 0.004, 0.04, 0.7); lastX = e.clientX; lastY = e.clientY; });
  canvas.addEventListener('pointerup', () => { dragging = false; });
  window.addEventListener('resize', () => { renderer.setSize(window.innerWidth, window.innerHeight, false); camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); atmo.resize(window.innerWidth, window.innerHeight); });

  function chaseCamera(dt, time) {
    const p = race.player; const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw); const boosting = p.boostT > 0; const back = boosting ? 6.3 : 6.0;
    camDesired.set(p.pos.x - fx * back, p.pos.y + 3.1, p.pos.z - fz * back); camDesired.y = Math.max(camDesired.y, p.pos.y + 2.85, world.surfaceY(camDesired.x, camDesired.z, p.s, p.pos.y) + 2.2);
    camera.position.lerp(camDesired, Math.min(1, dt * 7)); tmp.set(p.pos.x + fx * 4, p.pos.y + 1.2, p.pos.z + fz * 4); camLook.lerp(tmp, Math.min(1, dt * 9)); camera.lookAt(camLook);
    const fov = boosting ? 65 : 60; camera.fov += (fov - camera.fov) * Math.min(1, dt * 5); camera.updateProjectionMatrix();
    if (boosting && !reducedMotion) { camRight.setFromMatrixColumn(camera.matrixWorld, 0); camUp.setFromMatrixColumn(camera.matrixWorld, 1); const amp = 0.045; camera.position.addScaledVector(camRight, Math.sin(time * 61) * amp * 0.7).addScaledVector(camUp, Math.sin(time * 47 + 1.3) * amp); camera.rotation.z += Math.sin(time * 53) * 0.004; }
  }
  function menuCamera(dt) { const c = garageHolder.position; const base = trackYaw + orbitYaw; const r = 5.9; camDesired.set(c.x + Math.sin(base) * r, c.y + 1.15 + orbitPitch * 3, c.z + Math.cos(base) * r); camera.position.lerp(camDesired, Math.min(1, dt * 6)); tmp.set(c.x, c.y + 0.55, c.z); camLook.lerp(tmp, Math.min(1, dt * 8)); camera.lookAt(camLook); }
  // 主菜单展车保持静止：车轮不空转，仅保留极轻微车身呼吸与前轮展示角。
  function menuAnimate(t) { if (!garageRig) return; garageRig.bodyGroup.position.y = -garageRig.pivot.position.y + Math.sin(t * 2) * 0.012; garageRig.frontSteerPivots.forEach((p) => { p.rotation.y = Math.sin(t * 0.8) * 0.22; }); }

  const clock = new THREE.Clock(); let time = 0; let sceneMeshes = 0;
  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05); time += dt;
    if (race && (phase === 'countdown' || phase === 'playing' || phase === 'finished')) {
      lastInput = readInput(); race.step(dt, lastInput); chaseCamera(dt, time); ui.update(race, camera, dt);
      const p = race.player; const inTunnel = p.s >= world.tunnel.t0 && p.s <= world.tunnel.t1; const state = vfx.update(dt, time, race.karts, { mood: atmo.mood, inTunnel, braking: lastInput.brake > 0, camera });
      // 只有真实 boostT 驱动后处理与速度线；普通巡航和仅 Overdrive 都不伪造氮气。
      atmo.setSpeedFx(p.boostT > 0 ? 1 : 0, p.boostT > 0, state.impact);
    } else if (phase === 'menu') { if (cruise && !dragging) orbitYaw += dt * 0.32; menuCamera(dt); menuAnimate(time); }
    const ap = race?.player; const lateral = ap ? Math.abs(-ap.vx * Math.cos(ap.yaw) + ap.vz * Math.sin(ap.yaw)) : 0; audio.update(dt, { phase, player: ap, race, drift: { active: !!ap && lastInput.drift && ap.grounded, tier: ap?.driftTier || 0, charge: ap ? ap.driftT / 2.4 : 0, slip: ap && ap.speed > 0.1 ? lateral / ap.speed : 0 } });
    pressed.clear(); world.update(dt, time, camera);
    const focus = race && phase !== 'menu' ? race.player.pos : garageHolder.position; sun.position.copy(focus).add(sunOffset); sun.target.position.copy(focus);
    atmo.render(dt, focus.y);
  }
  sceneMeshes = 0; scene.traverse((o) => { if (o.isMesh) sceneMeshes++; });
  window.__RACE_DEBUG__ = { scene, world, race: () => race, vfx, atmo, stats: () => ({ mode: 'asset', gameMode: 'M4_stunt_gates', lookdev: true, sceneMeshes, wheelCount: race ? race.player.rig.wheels.length : (garageRig ? garageRig.wheels.length : 0), rivalCount: race ? race.karts.length - 1 : drivers.length - 1, distanceMoved: race ? race.player.distance : 0, speed: race ? race.player.speed : 0, phase: document.body.dataset.phase, overdriveLevel: race ? race.player.overdrive : 0, stuntsLanded: race ? race.player.stuntsLanded : 0, gatesCleared: race ? race.player.gatesCleared : 0, audit: world.audit, muted, audio: audio.stats(), mood: atmo.mood, boostActive: !!(race && race.player.boostT > 0), speedFx: atmo.speedFilterPass.uniforms.uBoostFx.value }) };

  camera.clearViewOffset(); camera.position.set(gp.x + Math.sin(trackYaw + 0.58) * 5.9, gp.y + 1.45, gp.z + Math.cos(trackYaw + 0.58) * 5.9); camLook.set(gp.x, gp.y + 0.55, gp.z); camera.lookAt(camLook); camera.fov = 46; camera.updateProjectionMatrix(); atmo.setMood('day');
  setPhase('menu'); $('#loading').classList.add('done'); setTimeout(() => { $('#loading').hidden = true; }, 600);
  if (!localStorage.getItem('k19_ftue_seen')) ui.openFtue();
  requestAnimationFrame(frame);
}
boot().catch((err) => { console.error(err); const t = $('#loading-text'); if (t) t.textContent = `加载失败：${err.message}`; });
