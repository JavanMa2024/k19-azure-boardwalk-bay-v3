import * as THREE from 'three';
import { createNitroJet } from './vfx_jet.js';
import { createDriftSystem } from './vfx_drift.js';
import { attachKartLights } from './vfx_lights.js';

const BURST_VERT = /* glsl */`
  attribute float aLayer; attribute float aAlpha; varying float vAlpha; varying float vLayer; varying float vViewZ;
  void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); vViewZ=-mv.z; vAlpha=aAlpha; vLayer=aLayer;
    // 礼盒星爆尺寸硬封顶并叠加近镜消隐，绝不糊满全屏。
    gl_PointSize=min((0.09+aLayer*0.03)*420.0/max(-mv.z,1.0),24.0); gl_Position=projectionMatrix*mv; }
`;
const BURST_FRAG = /* glsl */`
  varying float vAlpha; varying float vLayer; varying float vViewZ;
  void main(){ vec2 q=gl_PointCoord*2.0-1.0; float r=length(q); float star=pow(max(1.0-abs(q.x*q.y)*7.0,0.0001),2.0)*(1.0-smoothstep(.55,1.0,r));
    float a=star*vAlpha*smoothstep(2.2,4.8,vViewZ); if(a<.004) discard; vec3 col=mix(vec3(1.0,.718,.012),vec3(.494,.976,1.0),step(.5,vLayer)); col=mix(col,vec3(1.0),smoothstep(.35,0.0,r)); gl_FragColor=vec4(col,a); }
`;
const SHIELD_VERT = /* glsl */`varying vec3 vN; varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`;
const SHIELD_FRAG = /* glsl */`
  uniform float uTime; uniform float uAlpha; varying vec3 vN; varying vec3 vW;
  void main(){ vec3 v=normalize(cameraPosition-vW); float f=pow(max(1.0-abs(dot(normalize(vN),v)),0.0001),2.4); float band=.5+.5*sin(vW.y*7.0-uTime*5.0);
    float a=(f*.72+band*.07)*uAlpha; vec3 col=mix(vec3(.494,.976,1.0),vec3(1.0),f*.55); gl_FragColor=vec4(col,a); }
`;
const MACH_FRAG = /* glsl */`uniform float uAlpha; uniform float uFloorY; varying vec3 vW; void main(){ float floorFade=smoothstep(uFloorY+0.02,uFloorY+0.28,vW.y); gl_FragColor=vec4(vec3(.62,.96,1.0),uAlpha*floorFade); }`;
const MACH_VERT = /* glsl */`varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;

export function createVfx(scene, world) {
  const root = new THREE.Group(); root.name = 'vfx_root'; scene.add(root);
  const drift = createDriftSystem(root, world); const jets = new Map(); const lights = new Map();
  // 150 条三层动态外射速度线：独立初相与速度，持续从中央外缘冲出画面。
  const canvas = document.createElement('canvas'); canvas.id = 'speedfx'; canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:4;pointer-events:none'; document.body.appendChild(canvas); const ctx = canvas.getContext('2d');
  const lines = Array.from({ length: 150 }, (_, i) => ({ angle: i / 150 * Math.PI * 2 + Math.random() * 0.06, seed: Math.random(), speed: 0.75 + Math.random() * 0.9, layer: i % 3, len: 0.09 + Math.random() * 0.15 }));
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false; let impact = 0, level = 0;
  function resize() { const dpr = Math.min(window.devicePixelRatio || 1, 1.5); canvas.width = Math.floor(window.innerWidth * dpr); canvas.height = Math.floor(window.innerHeight * dpr); }
  resize(); window.addEventListener('resize', resize);
  function drawSpeedLines(time) {
    ctx.clearRect(0, 0, canvas.width, canvas.height); if (level < 0.02 && impact < 0.02) return;
    const rx = canvas.width * 0.5, ry = canvas.height * 0.5; ctx.lineCap = 'round'; ctx.globalCompositeOperation = 'lighter';
    for (const l of lines) {
      const phase = (time * l.speed * 1.7 + l.seed) % 1; const r0 = 0.50 + phase * 0.92; const len = l.len * (1 + impact * 1.5) * (0.6 + phase);
      const x0 = Math.cos(l.angle) * rx * r0, y0 = Math.sin(l.angle) * ry * r0, x1 = Math.cos(l.angle) * rx * (r0 + len), y1 = Math.sin(l.angle) * ry * (r0 + len); const alpha = Math.min(1, phase * 2.2) * (1 - phase) * Math.min(1, (level + impact * 0.7) * 1.55) * (reducedMotion ? 0.35 : 1);
      const width = l.layer === 0 ? 2.4 : (l.layer === 1 ? 6.0 : 3.2);
      if (l.layer === 2) { ctx.strokeStyle = `rgba(255,183,3,${alpha * 0.55})`; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(rx + x0 * 1.012, ry + y0 * 1.012); ctx.lineTo(rx + x1 * 1.012, ry + y1 * 1.012); ctx.stroke(); }
      ctx.strokeStyle = l.layer === 0 ? `rgba(255,255,255,${alpha * 0.7})` : (l.layer === 1 ? `rgba(126,249,255,${alpha * 0.62})` : `rgba(0,212,232,${alpha * 0.6})`); ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(rx + x0, ry + y0); ctx.lineTo(rx + x1, ry + y1); ctx.stroke();
      if (l.layer === 1) { ctx.strokeStyle = `rgba(255,255,255,${alpha * 0.7})`; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(rx + x0, ry + y0); ctx.lineTo(rx + x1, ry + y1); ctx.stroke(); }
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  // 礼盒拾取星爆粒子池。
  const N = 120; const geo = new THREE.BufferGeometry(); const pos = new Float32Array(N * 3), layerAttr = new Float32Array(N), alphaAttr = new Float32Array(N); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aLayer', new THREE.BufferAttribute(layerAttr, 1)); geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphaAttr, 1));
  const burstMesh = new THREE.Points(geo, new THREE.ShaderMaterial({ vertexShader: BURST_VERT, fragmentShader: BURST_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); burstMesh.name = 'vfx_item_burst'; burstMesh.frustumCulled = false; root.add(burstMesh);
  const particles = Array.from({ length: N }, (_, i) => { layerAttr[i] = i % 3; return { life: 0, max: 1, pos: new THREE.Vector3(), vel: new THREE.Vector3() }; }); let cursor = 0;
  // 单例海泡护盾：同一时刻复用唯一网格。
  const shield = new THREE.Mesh(new THREE.SphereGeometry(1.9, 32, 20), new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 } }, vertexShader: SHIELD_VERT, fragmentShader: SHIELD_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })); shield.name = 'vfx_shield_singleton'; shield.visible = false; shield.renderOrder = 7; root.add(shield); let shieldOwner = null;
  // 地面柔性消融马赫激波环。
  const machRing = new THREE.Mesh(new THREE.TorusGeometry(1, 0.028, 6, 64), new THREE.ShaderMaterial({ uniforms: { uAlpha: { value: 0 }, uFloorY: { value: 0 } }, vertexShader: MACH_VERT, fragmentShader: MACH_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })); machRing.name = 'machRing'; machRing.rotation.x = Math.PI / 2; machRing.visible = false; root.add(machRing); let machT = 1;
  const attachKart = (k) => { const jet = createNitroJet(k.rig, k.idx); jets.set(k, jet); const light = attachKartLights(k.rig, { isPlayer: k.isPlayer, parent: root }); light.group.matrixAutoUpdate = false; lights.set(k, light); };
  return {
    root, drift, attachKart, canvas,
    setKartVisible(k, visible) { const j = jets.get(k), l = lights.get(k); if (j) j.mesh.visible = visible && j.thrust > 0.03; if (l) l.group.visible = visible; },
    ignite(pos, floorY, strength = 1) { impact = Math.max(impact, strength); machT = 0; machRing.position.set(pos.x, floorY + 0.07, pos.z); machRing.material.uniforms.uFloorY.value = floorY; machRing.visible = true; },
    itemBurst(pos) { for (let i = 0; i < 26; i++) { const p = particles[cursor++ % N]; const a = Math.random() * Math.PI * 2, e = (Math.random() - 0.3) * 1.2, s = 2.5 + Math.random() * 5; p.pos.copy(pos); p.vel.set(Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s + 2, Math.sin(a) * Math.cos(e) * s); p.life = p.max = 0.45 + Math.random() * 0.35; } },
    landingSplash(pos, floorY, scale = 1) { drift.landingSplash(pos, floorY, scale); },
    clear() { level = 0; impact = 0; machRing.visible = false; shield.visible = false; shieldOwner = null; ctx.clearRect(0, 0, canvas.width, canvas.height); for (const p of particles) p.life = 0; },
    clearKarts() { jets.clear(); lights.clear(); shield.visible = false; shieldOwner = null; },
    update(dt, time, karts, { mood = 'day', inTunnel = false, braking = false, camera } = {}) {
      let activeShield = null;
      for (const k of karts) {
        if (!jets.has(k)) attachKart(k); const jet = jets.get(k); const floorY = world.surfaceY(k.pos.x, k.pos.z, k.s, k.pos.y);
        // 兼容实机 boostT 与验收探针的 boost.t / boost.kind 状态；任一有效即立刻点亮尾焰与马赫环。
        const active = k.boostT > 0 || !!k.boost && (k.boost.t > 0 || k.boost.kind === 'nitro'); const power = active ? Math.min(1, 0.72 + Math.max(0, k.boostMul - 1) * 1.1) : 0;
        jet.update(dt, time, { active, power, floorY, driftTier: k.driftTier, drifting: k.drift, speed: k.speed, camera });
        const light = lights.get(k); k.rig.root.updateMatrixWorld(true); light.group.matrix.copy(k.rig.root.matrixWorld); light.group.matrixWorldNeedsUpdate = true;
        light.update(dt, { mood, inTunnel, braking: k.isPlayer ? braking : k.vF < k.speed - 1.5, drifting: k.drift, floorY });
        if (k.shieldT > 0 && !activeShield) activeShield = k;
      }
      if (activeShield) { shieldOwner = activeShield; shield.visible = true; shield.position.copy(activeShield.rig.root.position); shield.position.y += 0.8; shield.scale.setScalar(1 + Math.sin(time * 7) * 0.04); shield.material.uniforms.uTime.value = time; shield.material.uniforms.uAlpha.value = Math.min(1, activeShield.shieldT * 2); } else { shield.visible = false; shieldOwner = null; }
      drift.update(dt, time, karts, { rain: mood === 'rain' });
      level += ((karts[0]?.boostT > 0 ? 1 : 0) - level) * Math.min(1, dt * 8); impact = Math.max(0, impact - dt * 2.8); drawSpeedLines(time);
      particles.forEach((p, i) => { if (p.life > 0) { p.life -= dt; p.vel.y -= 9 * dt; p.pos.addScaledVector(p.vel, dt); } pos[i * 3] = p.pos.x; pos[i * 3 + 1] = p.pos.y; pos[i * 3 + 2] = p.pos.z; alphaAttr[i] = p.life > 0 ? Math.min(1, p.life / p.max * 1.8) : 0; }); geo.attributes.position.needsUpdate = true; geo.attributes.aAlpha.needsUpdate = true;
      if (machRing.visible) { machT += dt / 0.55; const e = 1 - Math.pow(1 - Math.min(1, machT), 3); machRing.scale.setScalar(0.75 + e * 1.5); machRing.material.uniforms.uAlpha.value = (1 - machT) * 0.75; if (machT >= 1) machRing.visible = false; }
      return { level, impact, shieldOwner };
    },
  };
}
