import * as THREE from 'three';

const TIER_PRIMARY = [0x00d4e8, 0xffb703, 0xffffff];
const TIER_ACCENT = [0x7ef9ff, 0xffe08a, 0xffffff];
const UP = new THREE.Vector3(0, 1, 0);

const FLOOR_PUFF_VERT = /* glsl */`
  attribute float aGroundY; attribute float aAlpha;
  varying vec2 vUv; varying float vGroundY; varying float vWorldY; varying float vAlpha;
  void main(){
    vUv=uv; vec4 center=modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0); float size=length(instanceMatrix[0].xyz);
    vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]); vec3 up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
    vec3 wp=center.xyz+(right*position.x+up*position.y)*size; vWorldY=wp.y; vGroundY=aGroundY; vAlpha=aAlpha;
    gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.0);
  }
`;
const FLOOR_PUFF_FRAG = /* glsl */`
  varying vec2 vUv; varying float vGroundY; varying float vWorldY; varying float vAlpha;
  float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
  float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
  float fbm(vec2 p){ float a=.5,s=0.0; for(int i=0;i<4;i++){ s+=a*noise(p); p*=2.03; a*=.5; } return s; }
  void main(){
    vec2 q=vUv*2.0-1.0; float r2=dot(q,q); float cloud=fbm(vUv*4.2+vGroundY*3.1);
    float groundFade=smoothstep(vGroundY+0.02,vGroundY+0.30,vWorldY);
    float a=exp(-r2*3.1)*(1.0-smoothstep(.52,1.0,r2))*smoothstep(.16,.72,cloud)*groundFade*vAlpha;
    if(a<.004) discard; vec3 col=mix(vec3(.86,.97,1.0),vec3(1.0,.99,.95),cloud); gl_FragColor=vec4(col,a);
  }
`;
const SPRAY_VERT = /* glsl */`
  attribute float aSize; attribute float aAlpha; attribute float aGroundY;
  varying float vAlpha; varying float vViewZ; varying float vFade;
  void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); vViewZ=-mv.z; vAlpha=aAlpha; vFade=smoothstep(aGroundY,aGroundY+0.25,position.y); gl_PointSize=min(aSize*420.0/max(-mv.z,1.0),22.0); gl_Position=projectionMatrix*mv; }
`;
const SPRAY_FRAG = /* glsl */`
  varying float vAlpha; varying float vViewZ; varying float vFade;
  void main(){ vec2 q=gl_PointCoord*2.0-1.0; float r=dot(q,q); float a=(1.0-smoothstep(.25,1.0,r))*vAlpha*vFade*smoothstep(2.2,4.8,vViewZ); if(a<.004) discard; vec3 col=mix(vec3(.62,.95,1.0),vec3(1.0),smoothstep(.1,.8,1.0-r)); gl_FragColor=vec4(col,a); }
`;
const RING_VERT = /* glsl */`varying vec3 vWorld; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vWorld=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;
const RING_FRAG = /* glsl */`
  uniform float uAlpha; uniform float uFloorY; varying vec3 vWorld;
  void main(){ float floorFade=smoothstep(uFloorY+0.02,uFloorY+0.28,vWorld.y); gl_FragColor=vec4(mix(vec3(.62,.95,1.0),vec3(1.0),.55),uAlpha*floorFade); }
`;

function flatGeometry() { const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); return g; }
function makeLayer(scene, count, material, name) {
  const mesh = new THREE.InstancedMesh(flatGeometry(), material, count);
  mesh.name = name; mesh.count = 0; mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(mesh);
  return mesh;
}

/** 6 层坡度贴合漂移 + FBM 柔边水雾 + 扇形海浪水花 + 落地激波环。 */
export function createDriftSystem(scene, world) {
  const CAP = 420; const markData = [];
  const skidMarks = makeLayer(scene, CAP, new THREE.MeshBasicMaterial({ color: 0x0b0d14, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), 'drift_skid_marks');
  const neonMarks = makeLayer(scene, CAP, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }), 'drift_neon_marks');
  const coreMarks = makeLayer(scene, CAP, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }), 'drift_core_marks');
  const filaments = makeLayer(scene, CAP, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }), 'drift_filaments');
  const groundHalos = makeLayer(scene, 12, new THREE.MeshBasicMaterial({ color: 0x7ef9ff, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }), 'drift_ground_halos');
  const layers = [skidMarks, neonMarks, coreMarks, filaments];
  const m4 = new THREE.Matrix4(), basis = new THREE.Matrix4(), right = new THREE.Vector3(), normal = new THREE.Vector3(), dir = new THREE.Vector3(), center = new THREE.Vector3(), scl = new THREE.Vector3();
  const history = new Map(); let cursor = 0;

  function addMark(a, b, width, tier, side, time) {
    dir.subVectors(b, a); const len = dir.length(); if (len < 0.05) return; dir.multiplyScalar(1 / len);
    right.crossVectors(dir, UP).normalize(); normal.crossVectors(right, dir).normalize(); basis.makeBasis(right, normal, dir);
    center.addVectors(a, b).multiplyScalar(0.5); const index = cursor % CAP; cursor++;
    const lift = [0.005, 0.012, 0.022, 0.085]; const widths = [width * 1.05, width * 0.92, width * 0.24, 0.035];
    layers.forEach((mesh, li) => {
      const c = center.clone().addScaledVector(normal, lift[li]); if (li === 3) c.addScaledVector(right, width * 0.72 * side);
      scl.set(widths[li], 1, len * 1.02); m4.copy(basis).scale(scl).setPosition(c); mesh.setMatrixAt(index, m4);
      mesh.setColorAt(index, new THREE.Color(li === 0 ? 0x0b0d14 : (li === 2 ? 0xffffff : TIER_PRIMARY[Math.max(0, tier - 1)])));
      mesh.count = Math.min(CAP, cursor); mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });
    markData[index] = { birth: time, tier };
  }

  const PUFFS = 72; const puffGeo = new THREE.PlaneGeometry(1, 1); const puffGround = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS), 1); const puffAlpha = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS), 1);
  puffGeo.setAttribute('aGroundY', puffGround); puffGeo.setAttribute('aAlpha', puffAlpha);
  const smokePool = new THREE.InstancedMesh(puffGeo, new THREE.ShaderMaterial({ vertexShader: FLOOR_PUFF_VERT, fragmentShader: FLOOR_PUFF_FRAG, transparent: true, depthWrite: false }), PUFFS);
  smokePool.name = 'drift_fbm_mist'; smokePool.frustumCulled = false; smokePool.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(smokePool);
  const puffs = Array.from({ length: PUFFS }, () => ({ life: 0, max: 1, pos: new THREE.Vector3(), vel: new THREE.Vector3(), size: 1, ground: 0 })); let puffCursor = 0;
  function spawnPuff(pos, vel, size, ground, life) { const p = puffs[puffCursor++ % PUFFS]; p.pos.copy(pos); p.vel.copy(vel); p.size = size; p.ground = ground; p.life = p.max = life; }

  const SPRAY = 90; const sprayGeo = new THREE.BufferGeometry(); const sPos = new Float32Array(SPRAY * 3), sSize = new Float32Array(SPRAY), sAlpha = new Float32Array(SPRAY), sGround = new Float32Array(SPRAY);
  sprayGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3)); sprayGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1)); sprayGeo.setAttribute('aAlpha', new THREE.BufferAttribute(sAlpha, 1)); sprayGeo.setAttribute('aGroundY', new THREE.BufferAttribute(sGround, 1));
  const spray = new THREE.Points(sprayGeo, new THREE.ShaderMaterial({ vertexShader: SPRAY_VERT, fragmentShader: SPRAY_FRAG, transparent: true, depthWrite: false })); spray.name = 'wheel_sea_spray_fan'; spray.frustumCulled = false; scene.add(spray);
  const drops = Array.from({ length: SPRAY }, () => ({ life: 0, max: 1, pos: new THREE.Vector3(), vel: new THREE.Vector3(), ground: 0, size: 0.1 })); let dropCursor = 0;
  function spawnDrop(pos, vel, ground, size, life) { const d = drops[dropCursor++ % SPRAY]; d.pos.copy(pos); d.vel.copy(vel); d.ground = ground; d.size = size; d.life = d.max = life; }

  const SPARKS = 96; const sparkMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }), SPARKS);
  sparkMesh.name = 'drift_bounce_sparks'; sparkMesh.frustumCulled = false; sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(sparkMesh);
  const sparks = Array.from({ length: SPARKS }, () => ({ life: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), ground: 0 })); let sparkCursor = 0; const quat = new THREE.Quaternion(), zAxis = new THREE.Vector3(0, 0, 1);

  const rings = Array.from({ length: 8 }, (_, i) => {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(1, 0.045, 6, 56), new THREE.ShaderMaterial({ uniforms: { uAlpha: { value: 0 }, uFloorY: { value: 0 } }, vertexShader: RING_VERT, fragmentShader: RING_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    mesh.name = `landing_splash_ring_${i}`; mesh.rotation.x = Math.PI / 2; mesh.visible = false; scene.add(mesh); return { mesh, t: 1, scale: 1 };
  }); let ringCursor = 0;
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), vel = new THREE.Vector3();

  function wheelPos(k, side, out) {
    const d = k.rig.dim, fx = Math.sin(k.yaw), fz = Math.cos(k.yaw), rx = -Math.cos(k.yaw), rz = Math.sin(k.yaw);
    out.set(k.pos.x + rx * d.rearHalfTrack * side + fx * d.rearZ, k.pos.y, k.pos.z + rz * d.rearHalfTrack * side + fz * d.rearZ); out.y = world.surfaceY(out.x, out.z, k.s, k.pos.y) + 0.02; return out;
  }
  function emitKart(k, hist, wl, wr, dt, haloState) {
    const fx = Math.sin(k.yaw), fz = Math.cos(k.yaw), sx = -Math.cos(k.yaw), sz = Math.sin(k.yaw);
    if (hist.has && (hist.l.distanceTo(wl) > 0.2 || hist.r.distanceTo(wr) > 0.2)) { const tier = Math.max(1, k.driftTier || 0); addMark(hist.l, wl, 0.2, tier, -1, haloState.time); addMark(hist.r, wr, 0.2, tier, 1, haloState.time); hist.l.copy(wl); hist.r.copy(wr); }
    else if (!hist.has) { hist.l.copy(wl); hist.r.copy(wr); hist.has = true; }
    for (const p of [wl, wr]) {
      const side = p === wl ? -1 : 1; const out = (k.driftDir || 1) * side;
      vel.set(sx * out * (2.4 + Math.random() * 2.2) - fx * k.speed * 0.16, 2.2 + Math.random() * 2.5, sz * out * (2.4 + Math.random() * 2.2) - fz * k.speed * 0.16); spawnDrop(p, vel, p.y - 0.02, 0.06 + Math.random() * 0.07, 0.55 + Math.random() * 0.35);
      if (haloState.halo < 12) { m4.makeScale(1.25, 1, 1.25).setPosition(p.x, p.y + 0.012, p.z); groundHalos.setMatrixAt(haloState.halo++, m4); }
    }
    if (Math.random() < dt * 30) { const p = Math.random() < 0.5 ? wl : wr; vel.set(-fx * 1.2, 0.8 + Math.random(), -fz * 1.2); spawnPuff(p, vel, 0.55 + Math.random() * 0.4, p.y - 0.02, 0.7); }
    if (Math.random() < dt * (18 + (k.driftTier || 0) * 10)) { const p = Math.random() < 0.5 ? wl : wr; vel.set((Math.random() - 0.5) * 7 - fx * 4, 2.5 + Math.random() * 3.5, (Math.random() - 0.5) * 7 - fz * 4); const s = sparks[sparkCursor++ % SPARKS]; s.pos.copy(p); s.vel.copy(vel); s.ground = p.y - 0.02; s.life = 0.7; }
  }

  return {
    smokePool, spray, rings,
    landingSplash(pos, floorY, scale = 1) { const r = rings[ringCursor++ % rings.length]; r.t = 0; r.scale = scale; r.mesh.position.set(pos.x, floorY + 0.08, pos.z); r.mesh.material.uniforms.uFloorY.value = floorY; r.mesh.visible = true; },
    update(dt, time, karts, { rain = false } = {}) {
      const haloState = { halo: 0, time };
      for (const k of karts) {
        const active = k.drift && k.grounded && k.speed > 6; const wet = rain && k.grounded && k.speed > 10; const hist = history.get(k) || { l: new THREE.Vector3(), r: new THREE.Vector3(), has: false }; history.set(k, hist);
        if (active || wet) emitKart(k, hist, wheelPos(k, -1, tmpA), wheelPos(k, 1, tmpB), dt, haloState); else hist.has = false;
      }
      groundHalos.count = haloState.halo; groundHalos.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < Math.min(CAP, cursor); i++) { const d = markData[i]; if (!d) continue; const age = time - d.birth; const pulse = 1 + 0.34 * Math.cos(age * 14 - time * 22); const fade = Math.max(0, 1 - age / 2.4); neonMarks.setColorAt(i, new THREE.Color(TIER_PRIMARY[Math.max(0, d.tier - 1)]).multiplyScalar(fade * pulse)); filaments.setColorAt(i, new THREE.Color(TIER_ACCENT[Math.max(0, d.tier - 1)]).multiplyScalar(fade)); }
      if (neonMarks.instanceColor) neonMarks.instanceColor.needsUpdate = true; if (filaments.instanceColor) filaments.instanceColor.needsUpdate = true;
      puffs.forEach((p, i) => { if (p.life > 0) { p.life -= dt; p.pos.addScaledVector(p.vel, dt); p.vel.multiplyScalar(Math.exp(-2.2 * dt)); p.pos.y += dt * 0.5; } const u = 1 - Math.max(0, p.life) / p.max; const size = p.size * (0.7 + u * 1.5); m4.makeScale(size, size, size).setPosition(p.pos); smokePool.setMatrixAt(i, m4); puffGround.setX(i, p.ground); puffAlpha.setX(i, p.life > 0 ? Math.sin(Math.PI * Math.min(1, u * 1.15)) * 0.16 : 0); });
      smokePool.instanceMatrix.needsUpdate = true; puffGround.needsUpdate = true; puffAlpha.needsUpdate = true;
      drops.forEach((d, i) => { if (d.life > 0) { d.life -= dt; d.vel.y -= 13 * dt; d.pos.addScaledVector(d.vel, dt); if (d.pos.y < d.ground) { d.pos.y = d.ground; d.vel.y = Math.abs(d.vel.y) * 0.25; } } sPos[i * 3] = d.pos.x; sPos[i * 3 + 1] = d.pos.y; sPos[i * 3 + 2] = d.pos.z; sSize[i] = d.size; sAlpha[i] = d.life > 0 ? Math.min(1, d.life / d.max * 1.6) * 0.82 : 0; sGround[i] = d.ground; });
      sprayGeo.attributes.position.needsUpdate = true; sprayGeo.attributes.aSize.needsUpdate = true; sprayGeo.attributes.aAlpha.needsUpdate = true; sprayGeo.attributes.aGroundY.needsUpdate = true;
      sparks.forEach((s, i) => { if (s.life > 0) { s.life -= dt; s.vel.y -= 17 * dt; s.pos.addScaledVector(s.vel, dt); if (s.pos.y < s.ground) { s.pos.y = s.ground; s.vel.y = -s.vel.y * 0.45; } } const speed = s.vel.length(); quat.setFromUnitVectors(zAxis, tmpA.copy(s.vel).normalize()); scl.set(0.012, 0.012, Math.max(0.05, speed * 0.028)); m4.compose(s.pos, quat, scl); sparkMesh.setMatrixAt(i, m4); sparkMesh.setColorAt(i, new THREE.Color(s.life > 0.35 ? 0xffffff : 0xffb703).multiplyScalar(Math.max(0, s.life / 0.7))); });
      sparkMesh.instanceMatrix.needsUpdate = true; if (sparkMesh.instanceColor) sparkMesh.instanceColor.needsUpdate = true;
      for (const r of rings) if (r.mesh.visible) { r.t += dt / 0.7; const e = 1 - Math.pow(1 - Math.min(1, r.t), 3); r.mesh.scale.setScalar((1.2 + e * 4.6) * r.scale); r.mesh.material.uniforms.uAlpha.value = (1 - r.t) * 0.58; if (r.t >= 1) r.mesh.visible = false; }
    },
  };
}
