import * as THREE from 'three';

const JET_VERT = /* glsl */`
  varying vec3 vLocal;
  void main(){ vLocal=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }
`;

// 100% GLSL 1.00 纯数学 3D 噪声；全部由 hash3/noise3/fbm3 程序化生成。
const JET_FRAG = /* glsl */`
  precision highp float;
  uniform vec3 uCamLocal;
  uniform float uTime,uThrust,uBoxW,uBoxH,uBoxL,uBoxY,uFloorY;
  varying vec3 vLocal;
  float hash3(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
  float noise3(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),
               mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z); }
  float fbm3(vec3 p){ float a=.5,s=0.0; for(int i=0;i<4;i++){ s+=a*noise3(p); p=p*2.03+vec3(7.1,3.3,5.7); a*=.5; } return s; }
  vec2 boxHit(vec3 ro,vec3 rd){
    // 保留 rd 每个分量的正负号；追尾相机 rd.y<0 时仍能正确进入盒体。
    vec3 sgn=vec3(rd.x<0.0?-1.0:1.0,rd.y<0.0?-1.0:1.0,rd.z<0.0?-1.0:1.0);
    vec3 inv=1.0/(sgn*max(abs(rd),vec3(.0001)));
    vec3 t0=(-vec3(.5)-ro)*inv,t1=(vec3(.5)-ro)*inv;
    vec3 lo=min(t0,t1),hi=max(t0,t1);
    return vec2(max(max(lo.x,lo.y),lo.z),min(min(hi.x,hi.y),hi.z));
  }
  vec3 jet(vec3 p){
    float axial=(.5-p.z)*uBoxL; float ax=clamp(axial/uBoxL,0.0,1.0);
    float taper=mix(.115,.30,pow(max(ax,.0001),.72));
    float d1=length(vec2(p.x*uBoxW-.29,p.y*uBoxH))/taper;
    float d2=length(vec2(p.x*uBoxW+.29,p.y*uBoxH))/taper;
    float d=min(d1,d2);
    float n=fbm3(vec3(p.x*uBoxW*3.2,p.y*uBoxH*3.2,axial*2.1+uTime*7.0));
    float outer=exp(-d*d*2.2)*(1.0-smoothstep(.55,1.0,ax))*(.55+.9*n);
    float core=exp(-d*d*13.0)*exp(-ax*2.6);
    float wave=.5+.5*cos(axial*9.5-uTime*19.0);
    float diamonds=exp(-d*d*6.5)*pow(max(wave,.0001),5.0)*(1.0-ax)*.85;
    vec3 cOuter=vec3(0.0,.706,.847); vec3 cCore=vec3(.494,.976,1.0); vec3 cGold=vec3(1.0,.718,.012);
    // 外层保持海青体积感，核心只做暖金高亮；压低 Bloom 峰值，避免车尾被纯白光团吞没。
    vec3 col=cOuter*outer*1.05+cCore*(core*1.15+diamonds*.72)+cGold*(diamonds*.9+core*.55);
    return col*(.34+.52*uThrust);
  }
  void main(){
    vec3 rd=normalize(vLocal-uCamLocal); vec2 hit=boxHit(vLocal,rd);
    if(hit.y<=max(hit.x,0.0)) discard;
    float t0=max(hit.x,0.0),dt=(hit.y-t0)/22.0; vec3 acc=vec3(0.0);
    for(int i=0;i<22;i++){
      vec3 p=vLocal+rd*(t0+(float(i)+.5)*dt);
      // 步进点真实世界高度；绝不使用盒面 vWorld.y。
      float floorFade=smoothstep(uFloorY+.02,uFloorY+.30,uBoxY+p.y*uBoxH);
      acc+=jet(p)*floorFade*dt*2.4;
    }
    float lum=dot(acc,vec3(.2126,.7152,.0722)); acc=acc/(1.0+lum*.95);
    float alpha=clamp(lum*.82,0.0,.78); if(alpha<.004) discard;
    gl_FragColor=vec4(acc,alpha);
  }
`;

const RING_FRAG = /* glsl */`
  uniform vec3 uColor; uniform float uAlpha; varying vec2 vUv;
  void main(){ float edge=smoothstep(0.0,.22,vUv.y)*smoothstep(1.0,.78,vUv.y); gl_FragColor=vec4(uColor,edge*uAlpha); }
`;
const RING_VERT = /* glsl */`varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;

function makeFlowTube(points, radius, color) {
  const curve = new THREE.CatmullRomCurve3(points);
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 14, radius, 5, false), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
  mesh.name = 'vfx-accents-sweep'; mesh.frustumCulled = false;
  return mesh;
}

/** 紧贴轮缘蓄力弧与车身两侧海风流丝；每帧先于尾焰可见性更新。 */
export function createKartAccentsEngine(rig) {
  const d = rig.dim; const root = rig.root; const group = new THREE.Group(); group.name = 'vfx-accents-sweeps'; root.add(group);
  const flows = [];
  for (let i = 0; i < 16; i++) {
    const side = i % 2 ? 1 : -1; const row = Math.floor(i / 2); const x = side * (d.bodyHalfW + 0.12 + (row % 3) * 0.09); const y = 0.32 + (row % 4) * 0.15; const z0 = 0.75 - row * 0.16;
    const pts = [new THREE.Vector3(x, y, z0), new THREE.Vector3(x + side * 0.10, y + 0.03, z0 - 0.8), new THREE.Vector3(x + side * 0.30, y + 0.10, z0 - 1.7), new THREE.Vector3(x + side * 0.52, y + 0.16, z0 - 2.5)];
    const m = makeFlowTube(pts, 0.011 + (i % 3) * 0.004, i % 3 === 0 ? '#ffb703' : '#7ef9ff'); m.userData.phase = i * 0.618; group.add(m); flows.push(m);
  }
  const wheelRings = [];
  for (const wheel of rig.wheels) {
    const side = wheel.parent.parent.position.x >= 0 ? 1 : -1;
    for (let i = 0; i < 3; i++) {
      const geo = new THREE.TorusGeometry(d.wheelRadius * (0.78 + i * 0.17), 0.010 + i * 0.002, 5, 26, Math.PI * (0.72 + i * 0.12));
      const ring = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: i === 1 ? '#ffb703' : '#7ef9ff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      ring.name = 'vfx-wheel-charge-arc'; ring.position.set(side * 0.13, 0, 0); ring.rotation.y = Math.PI / 2; ring.userData.speed = (i + 1) * 2.2 * side; wheel.parent.parent.add(ring); wheelRings.push(ring);
    }
  }
  return {
    group,
    update(dt, time, { thrust = 0, driftTier = 0, drifting = false, speed = 0 } = {}) {
      const flowAlpha = thrust > 0.05 ? Math.min(0.75, thrust * 0.8) : (speed > 21 ? 0.10 : 0);
      flows.forEach((m, i) => { const pulse = 0.5 + 0.5 * Math.sin(time * 13 + m.userData.phase * 6.283); m.material.opacity = flowAlpha * (0.25 + 0.75 * pulse); m.visible = m.material.opacity > 0.01; m.scale.z = 0.72 + 0.28 * pulse; void i; });
      wheelRings.forEach((r, i) => { const charge = drifting ? 0.34 + driftTier * 0.2 : 0; r.material.opacity += (charge - r.material.opacity) * Math.min(1, dt * 10); r.visible = r.material.opacity > 0.01; r.rotation.z += dt * r.userData.speed * (1 + driftTier * 0.7); r.scale.setScalar(1 + 0.05 * Math.sin(time * 9 + i)); });
    },
  };
}

/** 双喷口体积水汽焰 + 实心渐隐焰芯 + 3 枚真实扩张的立体马赫环。 */
export function createNitroJet(rig, index = 0) {
  const d = rig.dim; const rear = -(d.halfLen || 1.3) - 0.02; const width = 1.5, height = 0.88; const jetY = d.wheelRadius + 0.24;
  const material = new THREE.ShaderMaterial({
    uniforms: { uCamLocal: { value: new THREE.Vector3() }, uTime: { value: 0 }, uThrust: { value: 0 }, uBoxW: { value: width }, uBoxH: { value: height }, uBoxL: { value: 2 }, uBoxY: { value: 0 }, uFloorY: { value: 0 } },
    vertexShader: JET_VERT, fragmentShader: JET_FRAG, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, side: THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material); mesh.name = `vfx_jet_${index}`; mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 8; rig.root.add(mesh);
  const ringMat = () => new THREE.ShaderMaterial({ uniforms: { uColor: { value: new THREE.Color('#bffcff') }, uAlpha: { value: 0 } }, vertexShader: RING_VERT, fragmentShader: RING_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const coneVert = 'varying float vT; void main(){ vT=position.y+0.5; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }';
  const coneFrag = 'uniform vec3 uColor; uniform float uAlpha; varying float vT; void main(){ float a=pow(max(1.0-vT,0.0001),0.8)*uAlpha*.62; gl_FragColor=vec4(uColor*(0.72+0.5*(1.0-vT)),a); }';
  const coneGeo = new THREE.ConeGeometry(1, 1, 20, 1, true); const cones = [];
  for (const side of [-1, 1]) for (const [radius, color, ratio] of [[0.25, '#19dff0', 1], [0.12, '#ffd36a', 0.72]]) {
    const m = new THREE.Mesh(coneGeo, new THREE.ShaderMaterial({ uniforms: { uColor: { value: new THREE.Color(color) }, uAlpha: { value: 0 } }, vertexShader: coneVert, fragmentShader: coneFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    m.name = 'vfx_jet_flame_core'; m.rotation.x = -Math.PI / 2; m.visible = false; m.frustumCulled = false; m.renderOrder = 9; m.userData = { side, radius, ratio }; rig.root.add(m); cones.push(m);
  }
  const j = { mesh, machRings: [], cones, accents: createKartAccentsEngine(rig), material, thrust: 0 };
  for (let i = 0; i < 3; i++) { const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.024, 10, 56), ringMat()); ring.name = `mach_ring_${i}`; ring.visible = false; ring.frustumCulled = false; ring.renderOrder = 10; rig.root.add(ring); j.machRings.push(ring); }
  const local = new THREE.Vector3();
  j.update = (dt, time, { active = false, power = 1, floorY = 0, driftTier = 0, drifting = false, speed = 0, camera = null } = {}) => {
    // accents 必须先更新，不能被尾焰 visible 分支跳过。
    j.accents.update(dt, time, { thrust: j.thrust, driftTier, drifting, speed });
    // 点火迅速建立推力；结束后约 0.3s 内收束，避免残余低推力尾焰被误判为“可见但未生效”。
    j.thrust += ((active ? power : 0) - j.thrust) * Math.min(1, dt * (active ? 22 : 12));
    const length = 2.6 + j.thrust * 2.4; const live = j.thrust > 0.03; j.mesh.scale.set(width, height, length); j.mesh.position.set(0, jetY, rear - length * 0.5); j.mesh.visible = live;
    cones.forEach((cone) => { const len = (1.25 + j.thrust * 1.75) * cone.userData.ratio; cone.scale.set(cone.userData.radius, len, cone.userData.radius); cone.position.set(cone.userData.side * 0.29, jetY, rear - len * 0.5); cone.material.uniforms.uAlpha.value = Math.min(1, j.thrust * 1.25); cone.visible = live; });
    if (!live) { for (const r of j.machRings) r.visible = false; return; }
    material.uniforms.uTime.value = time; material.uniforms.uThrust.value = j.thrust; material.uniforms.uBoxL.value = length; material.uniforms.uBoxY.value = j.mesh.position.y; material.uniforms.uFloorY.value = floorY;
    rig.root.updateMatrixWorld(true); if (camera) { local.copy(camera.position); j.mesh.worldToLocal(local); material.uniforms.uCamLocal.value.copy(local); }
    // 每帧真实驱动 3 枚马赫环：后移、扩张、变色、淡出。
    j.machRings.forEach((ring, i) => {
      const phase = (time * 2.4 + i / 3) % 1; const radius = 0.22 + phase * 0.34; ring.visible = live;
      ring.position.set(0, jetY, rear - 0.82 - phase * 2.05); ring.scale.set(radius / 0.2, radius * 0.82 / 0.2, 1); ring.material.uniforms.uAlpha.value = Math.sin(Math.PI * phase) * 0.62 * j.thrust; ring.material.uniforms.uColor.value.set(i === 1 ? '#ffd98a' : '#bffcff');
    });
  };
  return j;
}
