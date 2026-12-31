import * as THREE from 'three';

const CONE_VERT = /* glsl */`
  varying vec2 vUv; varying vec3 vNormalW; varying vec3 vWorldPos;
  void main(){ vUv=uv; vec4 wp=modelMatrix*vec4(position,1.0); vWorldPos=wp.xyz; vNormalW=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*wp; }
`;
const CONE_FRAG = /* glsl */`
  uniform vec3 uColor; uniform float uIntensity; uniform float uFogBoost; uniform float uFloorY;
  varying vec2 vUv; varying vec3 vNormalW; varying vec3 vWorldPos;
  void main(){
    vec3 viewDir=normalize(cameraPosition-vWorldPos);
    float edgeSoft=pow(max(abs(dot(normalize(vNormalW),viewDir)),0.0001),1.35);
    float along=smoothstep(0.0,0.85,vUv.y)*smoothstep(1.0,0.96,vUv.y);
    float floorFade=smoothstep(uFloorY+0.02,uFloorY+0.42,vWorldPos.y);
    float alpha=edgeSoft*along*floorFade*uIntensity*mix(0.32,0.62,uFogBoost);
    if(alpha<0.003) discard;
    gl_FragColor=vec4(uColor*(1.15+0.65*vUv.y),alpha);
  }
`;
const POOL_VERT = /* glsl */`varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const POOL_FRAG = /* glsl */`
  uniform vec3 uColor; uniform float uIntensity; varying vec2 vUv;
  void main(){
    float fwd=1.0-vUv.y; float spread=mix(0.24,0.49,fwd);
    float lobeL=abs((vUv.x-0.36)/max(spread*0.72,0.0001)); float lobeR=abs((vUv.x-0.64)/max(spread*0.72,0.0001));
    float lat=max(pow(max(1.0-smoothstep(0.0,1.0,lobeL),0.0001),1.5),pow(max(1.0-smoothstep(0.0,1.0,lobeR),0.0001),1.5));
    float fwdMask=smoothstep(0.0,0.14,fwd)*pow(max(1.0-smoothstep(0.18,1.0,fwd),0.0001),1.45);
    float alpha=lat*fwdMask*uIntensity*0.56; if(alpha<0.003) discard;
    gl_FragColor=vec4(uColor*(1.25-0.25*fwd),alpha);
  }
`;

const MOOD_LEVEL = { day: 0, sunset: 0.52, rain: 1, night: 0.96 };

/** 为玩家与 AI 车挂载双前灯、体积光锥、贴地亮斑与响应式尾灯。 */
export function attachKartLights(rig, opts = {}) {
  const isPlayer = !!opts.isPlayer; const dim = rig.dim || {};
  const halfW = Math.max(0.45, Number(dim.bodyHalfW || 0.62));
  const frontZ = Number(dim.frontBumperZ != null ? dim.frontBumperZ : (dim.halfLen || 1.3));
  const rearZ = Number(dim.rearBumperZ != null ? dim.rearBumperZ : -(dim.halfLen || 1.3));
  const wheelR = Number(dim.wheelRadius || 0.26);
  const headColor = new THREE.Color(opts.headlightColor || '#fff0b5'); const tailColor = new THREE.Color(opts.taillightColor || '#ff1f4b');
  const group = new THREE.Group(); group.name = 'vfx-kart-lights'; if (opts.parent) opts.parent.add(group); else (rig.bodyGroup || rig.pivot || rig.root).add(group);
  const coneLen = isPlayer ? 10.5 : 7; const coneGeo = new THREE.CylinderGeometry(0.11, isPlayer ? 1.55 : 1.12, coneLen, 18, 1, true);
  coneGeo.rotateX(-Math.PI / 2); coneGeo.translate(0, 0, coneLen * 0.5);
  const coneMat = new THREE.ShaderMaterial({ uniforms: { uColor: { value: headColor.clone() }, uIntensity: { value: 0 }, uFogBoost: { value: 0 }, uFloorY: { value: 0 } }, vertexShader: CONE_VERT, fragmentShader: CONE_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const bulbMat = new THREE.MeshBasicMaterial({ color: headColor.clone().multiplyScalar(1.4), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  const cones = [];
  for (const [sx, tag] of [[-1, 'l'], [1, 'r']]) {
    const x = sx * halfW * 0.56, y = wheelR + 0.28;
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), bulbMat); bulb.name = `headlight-glow-${tag}`; bulb.position.set(x, y, frontZ + 0.03); group.add(bulb);
    const cone = new THREE.Mesh(coneGeo, coneMat); cone.name = `headlight-cone-${tag}`; cone.position.set(x, y, frontZ + 0.05); cone.rotation.x = 0.035; cone.frustumCulled = false; group.add(cone); cones.push(cone);
  }
  const poolGeo = new THREE.PlaneGeometry(isPlayer ? 5.2 : 3.4, isPlayer ? 11.5 : 7); poolGeo.rotateX(-Math.PI / 2);
  const poolMat = new THREE.ShaderMaterial({ uniforms: { uColor: { value: headColor.clone() }, uIntensity: { value: 0 } }, vertexShader: POOL_VERT, fragmentShader: POOL_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2 });
  const pool = new THREE.Mesh(poolGeo, poolMat); pool.name = 'headlight-pool-glow'; pool.position.set(0, 0.06, frontZ + (isPlayer ? 5.8 : 3.6)); pool.frustumCulled = false; group.add(pool);
  let spot = null;
  if (isPlayer) {
    spot = new THREE.SpotLight(headColor, 0, 56, 0.68, 0.68, 1.25); spot.castShadow = false; spot.name = 'player-headlight-spot'; spot.visible = true; spot.position.set(0, wheelR + 0.55, frontZ + 0.15);
    const target = new THREE.Object3D(); target.position.set(0, 0, frontZ + 20); group.add(target); spot.target = target; group.add(spot);
  }
  const tailMat = new THREE.MeshBasicMaterial({ color: tailColor.clone(), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }); const tails = [];
  for (const [sx, tag] of [[-1, 'l'], [1, 'r']]) { const tail = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.085, 0.06), tailMat); tail.name = `taillight-glow-${tag}`; tail.position.set(sx * halfW * 0.54, wheelR + 0.30, rearZ - 0.03); group.add(tail); tails.push(tail); }
  let level = 0;
  return {
    group, spot,
    update(dt, { mood = 'day', inTunnel = false, braking = false, drifting = false, floorY = 0 } = {}) {
      const base = MOOD_LEVEL[mood] ?? 0.2; const target = inTunnel ? Math.max(base, 1) : base; level += (target - level) * Math.min(1, dt * 6);
      coneMat.uniforms.uIntensity.value = level; coneMat.uniforms.uFogBoost.value = mood === 'rain' || inTunnel ? 1 : 0.15; coneMat.uniforms.uFloorY.value = floorY; poolMat.uniforms.uIntensity.value = level;
      bulbMat.opacity = 0.25 + 0.75 * level; for (const c of cones) c.visible = level > 0.06; pool.visible = level > 0.08;
      if (spot) { spot.visible = true; spot.intensity = level * (mood === 'rain' ? 88 : 68); }
      const hot = braking || drifting; const mul = hot ? 2.15 : 0.45 + 0.55 * level; tailMat.color.copy(tailColor).multiplyScalar(mul); tailMat.opacity = hot ? 0.98 : 0.35 + 0.55 * level;
      for (const t of tails) t.scale.set(hot ? 1.38 : 1, hot ? 1.38 : 1, 1);
    },
  };
}
