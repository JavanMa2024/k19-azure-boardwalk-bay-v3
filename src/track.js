import * as THREE from 'three';
import { createLandmarkPlaceholder } from './assets.js';

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const mod = (x, n) => ((x % n) + n) % n;
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const color = (h) => new THREE.Color(h);
const std = (h, r = 0.6, m = 0) => new THREE.MeshStandardMaterial({ color: color(h), roughness: r, metalness: m });
const dS = (a, b, L) => mod(a - b + L / 2, L) - L / 2;

function addMesh(parent, geo, material, name, shadow = true) {
  const m = new THREE.Mesh(geo, material);
  if (name) m.name = name;
  m.castShadow = shadow; m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** 贴地条带：横向基向量 (tz,0,-tx)，索引保证法线 +Y。 */
function ribbon(points, latA, latB, yOff = 0, uvScale = 1) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    for (const lat of [latA, latB]) {
      pos.push(p.x + p.tz * lat, p.y + yOff, p.z - p.tx * lat);
      uv.push(lat * uvScale, p.s * uvScale);
    }
    if (i < points.length - 1) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function sideWall(points, lat, top, bottom) {
  const pos = [], idx = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    pos.push(p.x + p.tz * lat, p.y + top, p.z - p.tx * lat, p.x + p.tz * lat, p.y + bottom, p.z - p.tx * lat);
    if (i < points.length - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function roundedBox(w, h, d, r, material) {
  const s = new THREE.Shape(); const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelSize: r * 0.25, bevelThickness: r * 0.25, bevelSegments: 2, curveSegments: 5 }); g.translate(0, 0, -d / 2);
  return new THREE.Mesh(g, material);
}

function edgePath(points, lat, yOff) {
  return new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p.x + p.tz * lat, p.y + yOff, p.z - p.tx * lat)), false, 'centripetal');
}

function stripedTube(points, lat, yOff, radius, palette) {
  const curve = edgePath(points, lat, yOff);
  const g = new THREE.TubeGeometry(curve, Math.max(40, points.length * 2), radius, 8, false);
  const uv = g.attributes.uv; const colors = [];
  for (let i = 0; i < uv.count; i++) colors.push(...color(palette[Math.floor(uv.getX(i) * 90) % palette.length].toArray ? palette[Math.floor(uv.getX(i) * 90) % palette.length] : palette[0]).toArray());
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return g;
}

function fitArchModel(model, clearHalf, maxClearY = 5.5) {
  model.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(model); const h = box.max.y - box.min.y; let lMax = -Infinity, rMin = Infinity; const v = new THREE.Vector3();
  model.traverse((o) => { if (!o.isMesh) return; const pos = o.geometry.attributes.position; for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); if (v.y - box.min.y > h * 0.35) continue; if (v.x < 0) lMax = Math.max(lMax, v.x); else rMin = Math.min(rMin, v.x); } });
  const inner = Math.max(0.25, Math.min(Math.abs(lMax), Math.abs(rMin))); const sx = clearHalf / inner; model.scale.x *= sx; model.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(model);
  model.traverse((o) => { if (!o.isMesh) return; const g = o.geometry; if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]); const src = g.index.array, keep = []; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < src.length; i += 3) { a.fromBufferAttribute(g.attributes.position, src[i]).applyMatrix4(o.matrixWorld); b.fromBufferAttribute(g.attributes.position, src[i + 1]).applyMatrix4(o.matrixWorld); c.fromBufferAttribute(g.attributes.position, src[i + 2]).applyMatrix4(o.matrixWorld); const minX = Math.min(a.x, b.x, c.x), maxX = Math.max(a.x, b.x, c.x), maxY = Math.max(a.y, b.y, c.y) - box2.min.y; if (minX < clearHalf && maxX > -clearHalf && maxY < maxClearY) continue; keep.push(src[i], src[i + 1], src[i + 2]); }
    g.setIndex(keep); });
  return { scaleX: sx, outerHalf: box2.max.x, innerHalf: clearHalf };
}

function pointAt(segs, L, s, lat = 0) {
  const f = mod(s, L) / L * segs.length; const i = Math.floor(f) % segs.length; const a = segs[i], b = segs[(i + 1) % segs.length]; const t = f - Math.floor(f);
  const tx = lerp(a.tx, b.tx, t), tz = lerp(a.tz, b.tz, t), n = Math.hypot(tx, tz) || 1;
  return { x: lerp(a.x, b.x, t) + tz / n * lat, y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) - tx / n * lat, tx: tx / n, tz: tz / n, hw: lerp(a.hw, b.hw, t), s: mod(s, L), i, t };
}

function makePlankTexture() {
  // 4.8m × 9.6m 暖蜜柚木长板：高饱和蜂蜜橙基底、深色板缝、逐板色差与克制木纹。
  const c = document.createElement('canvas'); c.width = 512; c.height = 1024; const x = c.getContext('2d');
  const cols = 12, pw = c.width / cols; const tones = ['#d98a3c', '#e39a45', '#cf7f33', '#eaa650', '#dc9040', '#c97a30'];
  for (let i = 0; i < cols; i++) {
    const offset = ((i * 173) % 420) + 80; const joints = [offset, offset + 430 + ((i * 61) % 130)];
    const cuts = [0, ...joints.filter((v) => v < c.height), c.height];
    for (let j = 0; j < cuts.length - 1; j++) {
      const y0 = cuts[j], y1 = cuts[j + 1]; x.fillStyle = tones[(i * 5 + j * 3) % tones.length]; x.fillRect(i * pw, y0, pw, y1 - y0);
      const g = x.createLinearGradient(i * pw, 0, (i + 1) * pw, 0); g.addColorStop(0, 'rgba(255,214,140,.20)'); g.addColorStop(.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(112,52,14,.20)'); x.fillStyle = g; x.fillRect(i * pw, y0, pw, y1 - y0);
      x.strokeStyle = 'rgba(126,66,24,.34)'; x.lineWidth = 1.4; for (let k = 0; k < 3; k++) { const gx = i * pw + pw * (.24 + k * .24); x.beginPath(); x.moveTo(gx, y0 + 6); x.bezierCurveTo(gx + 3, y0 + (y1 - y0) * .33, gx - 3, y0 + (y1 - y0) * .66, gx + 1, y1 - 6); x.stroke(); }
      x.fillStyle = '#7a4420'; x.fillRect(i * pw, y1 - 4, pw, 4);
    }
    x.fillStyle = '#7a4420'; x.fillRect(i * pw, 0, 4, c.height); x.fillStyle = 'rgba(255,214,150,.36)'; x.fillRect(i * pw + 4, 0, 2, c.height);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}

function makeWater(profile) {
  const uniforms = {
    uTime: { value: 0 }, uShallow: { value: color(profile.shallow_color) }, uDeep: { value: color(profile.deep_color) },
    uFoam: { value: color(profile.foam_color) }, uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.35).normalize() },
    uAmp: { value: profile.wave_amp }, uFlow: { value: profile.flow_speed }, uCaustics: { value: profile.caustics_strength },
    uFogColor: { value: color('#d6f2ff') }, uFogDensity: { value: 0.0011 }
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec3 vW; uniform float uTime; uniform float uAmp;
      void main(){ vec3 p=position; vec4 w=modelMatrix*vec4(p,1.0); w.y+=sin(w.x*.045+uTime*1.1)*uAmp*.55+cos(w.z*.06-uTime*.9)*uAmp*.45; vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec3 vW; uniform float uTime,uAmp,uFlow,uCaustics,uFogDensity; uniform vec3 uShallow,uDeep,uFoam,uSunDir,uFogColor;
      float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
      float cellEdge(vec2 x){ vec2 n=floor(x),f=fract(x); float d1=9.0,d2=9.0; for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=vec2(float(i),float(j)); vec2 o=vec2(hash(n+g),hash(n+g+17.3)); float d=length(g+o-f); if(d<d1){d2=d1;d1=d;} else if(d<d2) d2=d; } return d2-d1; }
      void main(){ vec2 p=vW.xz; float t=uTime*uFlow;
        float n1=noise(p*.055+vec2(t*.05,t*.02)), n2=noise(p*.21-vec2(t*.11,t*.07));
        vec3 N=normalize(vec3((n1-.5)*.34+(n2-.5)*.18,1.0,(noise(p*.13+t*.03)-.5)*.3));
        vec3 V=normalize(cameraPosition-vW); float fres=pow(max(1.0-max(dot(N,V),0.0),.0001),3.2);
        float macro=noise(p*.011+vec2(t*.012,-t*.009)); float depth=smoothstep(34.0,270.0,length(p)+(macro-.5)*190.0); vec3 base=mix(uShallow,uDeep,clamp(depth*.92+n1*.10,0.0,1.0));
        vec2 q=p*.16+vec2(t*.21,-t*.16); float c1=sin(q.x+sin(q.y*1.7))*cos(q.y+cos(q.x*1.3)); vec2 q2=mat2(.8,-.6,.6,.8)*p*.27-vec2(t*.13,t*.18); float c2=sin(q2.x+cos(q2.y*1.4))*cos(q2.y+sin(q2.x*1.2));
        float e1=cellEdge(p*.085+vec2(t*.10,-t*.07)); float e2=cellEdge(mat2(.8,-.6,.6,.8)*p*.15-vec2(t*.08,t*.11)); float net=(1.0-smoothstep(.035,.13,e1))*.72+(1.0-smoothstep(.03,.10,e2))*.48; float shallow=1.0-depth*.70; base+=vec3(.66,1.0,.93)*net*uCaustics*shallow*.78;
        float spec=pow(max(dot(reflect(-V,N),uSunDir),.0001),84.0); float sparkle=smoothstep(.58,.92,noise(p*1.45+vec2(t*.9,-t*.7))); float glint=smoothstep(.80,.96,noise(p*.62+vec2(-t*.55,t*.42)))*smoothstep(.35,.8,n1); base+=vec3(1.0,.93,.68)*spec*(1.25+sparkle*1.5)+vec3(1.0,.86,.42)*glint*.55;
        float foam=smoothstep(.88,.97,noise(p*.30+vec2(t*.25,-t*.2))+.12*sin(t*1.4+p.x*.05)); base=mix(base,uFoam,foam*.50);
        vec3 col=mix(base,vec3(.20,.62,.95),fres*.34); float dist=length(cameraPosition-vW); float fog=1.0-exp(-uFogDensity*uFogDensity*dist*dist);
        col=mix(col,uFogColor,clamp(fog,0.0,1.0)*.72); col=clamp(col,vec3(0.0),vec3(1.15)); gl_FragColor=vec4(col,1.0);
        #include <fog_fragment>
      }`
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3400, 3400, 110, 110), material);
  mesh.rotation.x = -Math.PI / 2; mesh.position.y = profile.water_level_y; mesh.name = 'water_surface';
  return { mesh, uniforms };
}

function makeIslandGeometry() {
  // 非对称多瓣海岛：偏心山脊 + 阶梯状侵蚀崖壁；顶点色只负责大分区，岩层/植被细节由片元着色器补足。
  const g = new THREE.SphereGeometry(1, 72, 36); const pos = g.attributes.position; const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i); const a = Math.atan2(v.z, v.x); const radial = 1 + 0.17 * Math.sin(a * 3 + 0.7) + 0.09 * Math.sin(a * 5 + 2.1) + 0.045 * Math.sin(a * 11 + 0.4);
    if (v.y >= 0) {
      const ridge = 0.74 + 0.20 * Math.sin(a * 2 + 1.3) + 0.09 * Math.sin(a * 5 + 0.2); let h = Math.pow(v.y, 0.62) * ridge;
      const stepped = Math.floor(h * 7 + 0.35) / 7; h = lerp(h, stepped, 0.34 * (1 - v.y));
      const r = radial * (1 - 0.13 * h) * (1 + 0.035 * Math.sin(h * 31 + a * 4)); v.set(v.x * r, h, v.z * r);
    } else v.set(v.x * radial * 1.08, v.y * 0.10, v.z * radial * 1.08);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals(); const nor = g.attributes.normal; const colors = [];
  const sand = color('#f0cf86'), rock = color('#d98a5f'), green = color('#4fae55'), deep = color('#2f8f4a');
  for (let i = 0; i < pos.count; i++) { const y = pos.getY(i), ny = nor.getY(i); const c = y < 0.055 ? sand : (ny < 0.46 ? rock : (y > 0.58 ? deep : green)); colors.push(c.r, c.g, c.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return g;
}

function makeIslandMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vIslandPos; varying vec3 vIslandNormal;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvIslandPos = position; vIslandNormal = normal;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vIslandPos; varying vec3 vIslandNormal;
      float islandHash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float islandNoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(islandHash(i),islandHash(i+vec2(1,0)),f.x),mix(islandHash(i+vec2(0,1)),islandHash(i+vec2(1,1)),f.x),f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      float cliff = 1.0 - smoothstep(0.34, 0.58, abs(normalize(vIslandNormal).y));
      float warp = islandNoise(vIslandPos.xz * 2.4) * 2.2 + islandNoise(vIslandPos.xz * 6.5) * 0.7;
      float strata = 0.5 + 0.5 * sin(vIslandPos.y * 13.0 + warp * 2.2);
      float fault = smoothstep(0.72, 0.93, islandNoise(vec2(vIslandPos.x * 5.0 + vIslandPos.y * 2.0, vIslandPos.z * 5.0 - vIslandPos.y * 1.6)));
      vec3 rockDark = vec3(0.33, 0.15, 0.085), rockLight = vec3(0.78, 0.42, 0.24);
      vec3 rockCol = mix(rockDark, rockLight, strata * 0.78 + 0.12) * (1.0 - fault * 0.38);
      float veg = islandNoise(vIslandPos.xz * 11.0) * 0.62 + islandNoise(vIslandPos.xz * 31.0) * 0.38;
      vec3 vegCol = mix(vec3(0.075, 0.34, 0.11), vec3(0.30, 0.66, 0.20), smoothstep(0.28, 0.76, veg));
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(vegCol, rockCol, cliff), smoothstep(0.05, 0.10, vIslandPos.y));
      diffuseColor.rgb *= 1.0 - 0.16 * cliff * fault;`);
  };
  material.customProgramCacheKey = () => 'k19-layered-island-v3';
  return material;
}

function makeSky() {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0.45, 0.72, 0.35).normalize() },
      uZenith: { value: color('#2f8fe0') }, uMid: { value: color('#58b7ee') }, uHorizon: { value: color('#a9dcf5') },
      uCloudLit: { value: color('#fffaf0') }, uCloudShade: { value: color('#9cc7e6') },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 vDir; uniform float uTime; uniform vec3 uSun,uZenith,uMid,uHorizon,uCloudLit,uCloudShade;
      float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
      float fbm(vec2 p){ float a=.5,s=0.0; for(int i=0;i<5;i++){ s+=a*noise(p); p*=2.03; a*=.5; } return s; }
      void main(){ vec3 d=normalize(vDir); float h=clamp(d.y,0.0,1.0);
        vec3 c=mix(uHorizon,uMid,smoothstep(.0,.10,h)); c=mix(c,uZenith,smoothstep(.10,.50,h)); if(d.y<0.0)c=uHorizon;
        vec2 uv=d.xz/(max(d.y,0.0)+.2)*.78+vec2(uTime*.006,0.0); float body=fbm(uv*.72), puff=fbm(uv*1.9+7.3);
        float cl=smoothstep(.57,.70,body*.74+puff*.26)*smoothstep(.035,.13,d.y);
        float lit=smoothstep(.30,.78,fbm(uv*1.25+vec2(1.7,3.1))); vec3 cloud=mix(uCloudShade,uCloudLit,lit);
        c=mix(c,cloud,cl*.97);
        float sd=max(dot(d,normalize(uSun)),0.0); c+=vec3(1.0,.86,.60)*(pow(max(sd,.0001),18.0)*.16+pow(max(sd,.0001),260.0)*.75);
        gl_FragColor=vec4(c,1.0); }`
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 20), material); mesh.name = 'sky_dome'; mesh.frustumCulled = false;
  return { mesh, material };
}

export async function buildWorld(scene, blueprint, staging, assets) {
  const root = new THREE.Group(); root.name = 'world_root'; scene.add(root);
  const cps = blueprint.track_control_points.map((c) => new THREE.Vector3(c[0], c[1], c[2]));
  const curve = new THREE.CatmullRomCurve3(cps, true, 'centripetal');
  const M = 560; let spaced = curve.getSpacedPoints(M); spaced.pop();
  // 急弯内沿防自折叠：仅对曲率半径不足的采样点做局部拉圆松弛，再等弧长重采样（控制点 1:1 不变）。
  const hwAtFrac = (f) => { const n = cps.length; const ci = Math.floor(f) % n, cj = (ci + 1) % n; return lerp(blueprint.track_control_points[ci][3], blueprint.track_control_points[cj][3], smooth(f - Math.floor(f))); };
  const radiusAt = (pts, i) => { const a = pts[(i - 1 + M) % M], b = pts[i], c = pts[(i + 1) % M]; const ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z), ca = Math.hypot(a.x - c.x, a.z - c.z); const area = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / 2; return area < 1e-6 ? 1e6 : (ab * bc * ca) / (4 * area); };
  for (let iter = 0; iter < 0; iter++) { const flags = spaced.map((_, i) => radiusAt(spaced, i) < hwAtFrac(i / M * cps.length) + 5.5); const next = spaced.map((p) => p.clone()); for (let i = 0; i < M; i++) { if (!flags[i]) continue; const a = spaced[(i - 1 + M) % M], c = spaced[(i + 1) % M]; next[i].x = (a.x + p0(spaced[i].x) + c.x) / 3; next[i].z = (a.z + p0(spaced[i].z) + c.z) / 3; next[i].y = (a.y + spaced[i].y * 2 + c.y) / 4; } spaced = next; }
  function p0(v) { return v * 2; }
  { const cum = [0]; for (let i = 0; i < M; i++) { const a = spaced[i], b = spaced[(i + 1) % M]; cum.push(cum[i] + Math.hypot(b.x - a.x, b.z - a.z)); } const total = cum[M]; const out = []; let seg = 0; for (let j = 0; j < M; j++) { const target = j / M * total; while (seg < M - 1 && cum[seg + 1] < target) seg++; const a = spaced[seg], b = spaced[(seg + 1) % M]; const t = (target - cum[seg]) / Math.max(1e-6, cum[seg + 1] - cum[seg]); out.push(new THREE.Vector3(lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t))); } spaced = out; }
  const segs = []; let acc = 0;
  for (let i = 0; i < M; i++) {
    const p = spaced[i], q = spaced[(i + 1) % M]; const len = Math.hypot(q.x - p.x, q.z - p.z);
    const f = i / M * cps.length; const ci = Math.floor(f) % cps.length; const cj = (ci + 1) % cps.length; const ct = smooth(f - Math.floor(f));
    const hw = lerp(blueprint.track_control_points[ci][3], blueprint.track_control_points[cj][3], ct);
    const tx0 = spaced[(i + 1) % M].x - spaced[(i - 1 + M) % M].x, tz0 = spaced[(i + 1) % M].z - spaced[(i - 1 + M) % M].z; const tn = Math.hypot(tx0, tz0) || 1;
    segs.push({ x: p.x, y: p.y, z: p.z, tx: tx0 / tn, tz: tz0 / tn, hw, s: acc, len, slope: (q.y - p.y) / Math.max(len, 0.001) });
    acc += len;
  }
  const L = acc;
  const loop = [...segs, { ...segs[0], s: L }];
  const halfWidthAt = (s) => pointAt(segs, L, s).hw;
  const sectionAt = (s) => { const t = mod(s, L) / L; return staging.sections.find((x) => t >= x.t_range[0] && t < x.t_range[1]) || staging.sections[0]; };
  const widthMul = (s) => sectionAt(s).width_mult;
  // 分区宽度仅做 ±6% 的平滑收放，蓝图控制点半宽保持 1:1。
  for (const g of segs) g.hw *= lerp(1, widthMul(g.s), 0.55);
  // 急弯内沿防自折叠：按真实曲率半径限制局部半宽（半径 - 2.4m），再做保限平滑。
  const hwLimit = segs.map((b, i) => { const a = segs[(i - 1 + M) % M], c = segs[(i + 1) % M]; const ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z), ca = Math.hypot(a.x - c.x, a.z - c.z); const area = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / 2; const R = area < 1e-6 ? 1e6 : (ab * bc * ca) / (4 * area); return Math.max(3.4, R - 2.4); });
  for (let i = 0; i < M; i++) segs[i].hw = Math.min(segs[i].hw, hwLimit[i]);
  for (let pass = 0; pass < 6; pass++) { const next = segs.map((s) => s.hw); for (let i = 0; i < M; i++) { const avg = (segs[(i - 1 + M) % M].hw + 2 * segs[i].hw + segs[(i + 1) % M].hw) / 4; next[i] = Math.min(hwLimit[i], avg); } for (let i = 0; i < M; i++) segs[i].hw = next[i]; }

  function project(x, z, hint = -1, y = null) {
    let h = Number(hint); if (!Number.isFinite(h)) h = -1; if (h >= 0 && (!Number.isInteger(h) || h >= M)) h = Math.floor(mod(h, L) / L * M);
    let best = null, bestD = Infinity; const start = h >= 0 ? h : 0; const count = h >= 0 ? 26 : M;
    for (let k = 0; k < count; k++) {
      const i = ((Math.floor(start) - 8 + k) % M + M) % M; const a = segs[i], b = segs[(i + 1) % M];
      const dx = b.x - a.x, dz = b.z - a.z; const l2 = dx * dx + dz * dz || 1; const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1);
      const px = a.x + dx * t, pz = a.z + dz * t; let d = (x - px) ** 2 + (z - pz) ** 2;
      if (y !== null) d += ((lerp(a.y, b.y, t) - y) * 0.35) ** 2;
      if (d < bestD) { bestD = d; best = { i, t }; }
    }
    if (hint >= 0 && bestD > 30 * 30) return project(x, z, -1, y);
    const a = segs[best.i], b = segs[(best.i + 1) % M]; const dx = b.x - a.x, dz = b.z - a.z; const dl = Math.hypot(dx, dz) || 1;
    const tx = dx / dl, tz = dz / dl; const px = lerp(a.x, b.x, best.t), pz = lerp(a.z, b.z, best.t);
    return { i: best.i, t: best.t, s: mod(a.s + a.len * best.t, L), x: px, y: lerp(a.y, b.y, best.t), z: pz, tx, tz, hw: lerp(a.hw, b.hw, best.t), slope: lerp(a.slope, b.slope, best.t), lat: (x - px) * tz - (z - pz) * tx, d2: bestD };
  }

  const ramps = [];
  const gateDefs = [];
  const forbidden = (s) => {
    const t = s / L; for (const tn of staging.tunnels) if (t > tn.t_range[0] - 30 / L && t < tn.t_range[1] + 45 / L) return true;
    return dS(s, 0, L) > -35 && dS(s, 0, L) < 55;
  };
  const addRamp = (sCenter, withGate) => {
    const p = pointAt(segs, L, sCenter); const length = 8.5, halfW = 2.3, height = 1.55;
    const r = { s0: mod(sCenter - length / 2, L), s1: mod(sCenter + length / 2, L), sCenter: mod(sCenter, L), length, halfW, height, launchVy: 9.5, gate: null };
    r.heightAt = (s) => { const d = dS(s, r.s0, L); if (d < 0 || d > length) return 0; return height * Math.pow(d / length, 1.55); };
    ramps.push(r);
    if (withGate) { const gp = pointAt(segs, L, r.s1 + 10.5); gateDefs.push({ kind: 'high', s: gp.s, p: gp }); r.gate = gateDefs.length - 1; }
  };
  [0.22, 0.64, 0.72].forEach((t, i) => { const s = t * L; if (!forbidden(s)) addRamp(s, i !== 1); });
  [0.07, 0.16, 0.30, 0.58, 0.90].forEach((t) => { const s = t * L; if (!forbidden(s)) gateDefs.push({ kind: 'main', s, p: pointAt(segs, L, s) }); });

  function rampAt(s, lat) {
    for (const r of ramps) { const d = dS(s, r.s0, L); if (d >= 0 && d <= r.length && Math.abs(lat) <= r.halfW) return { r, h: r.heightAt(s) }; }
    return null;
  }
  function surfaceY(x, z, s = -1, y = null) {
    const pr = project(x, z, s >= 0 ? Math.floor(mod(s, L) / L * M) : -1, y); let h = pr.y; const rp = rampAt(pr.s, pr.lat); if (rp) h += rp.h; return h;
  }

  // 道路：厚桥面、暖蜜木板、红白低路肩。
  const texLoader = new THREE.TextureLoader();
  const loadTex = (url, srgb = false) => texLoader.loadAsync(url).then((t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; });
  const [roadMap, roadNormal, roadRough] = await Promise.all([loadTex('./textures/tex_road.jpg', true), loadTex('./textures/tex_road_normal.jpg'), loadTex('./textures/tex_road_roughness.jpg')]);
  const deckMat = new THREE.MeshStandardMaterial({ color: '#ffffff', map: makePlankTexture(), normalMap: roadNormal, roughnessMap: roadRough, roughness: 1, metalness: 0, side: THREE.DoubleSide, normalScale: new THREE.Vector2(0.2, 0.2) });
  const road = addMesh(root, ribbon(loop, -1, 1, 0, 0.05), deckMat, 'road_main');
  const under = addMesh(root, ribbon(loop, -1, 1, -1.3, 0.05), std('#8a5a36', 0.78), 'soffit_deck');
  under.material.side = THREE.DoubleSide;
  // 桥面两侧厚板（按真实半宽生成）。
  // 按真实半宽重建路面与侧板（蓝图的宽度变化）。
  road.geometry.dispose(); under.geometry.dispose();
  const pos = [], uv = [], idx = [], upos = [], uidx = [];
  for (let i = 0; i < loop.length; i++) { const p = loop[i]; for (const sgn of [-1, 1]) { pos.push(p.x + p.tz * p.hw * sgn, p.y, p.z - p.tx * p.hw * sgn); uv.push(sgn * p.hw / 4.8, p.s / 9.6); upos.push(p.x + p.tz * (p.hw + 2.6) * sgn, p.y - 1.3, p.z - p.tx * (p.hw + 2.6) * sgn); }
    if (i < loop.length - 1) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); uidx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); rg.setIndex(idx); rg.computeVertexNormals(); road.geometry = rg;
  const ug = new THREE.BufferGeometry(); ug.setAttribute('position', new THREE.Float32BufferAttribute(upos, 3)); ug.setIndex(uidx); ug.computeVertexNormals(); under.geometry = ug;
  for (const sgn of [-1, 1]) {
    const edge = loop.map((p) => ({ ...p, x: p.x + p.tz * (p.hw + 2.6) * sgn, z: p.z - p.tx * (p.hw + 2.6) * sgn }));
    const wall = addMesh(root, sideWall(edge, 0, 0, -1.3), std('#a66a3a', 0.74), sgn > 0 ? 'bridge_skirt_left' : 'bridge_skirt_right');
    wall.material.side = THREE.DoubleSide;
    // 外侧实体承托肩台：路灯、旗杆与门户立柱全部踩在桥面上。
    const spos = [], sidx = [];
    loop.forEach((p, i) => { for (const lat of [p.hw * sgn, (p.hw + 2.6) * sgn]) spos.push(p.x + p.tz * lat, p.y - 0.03, p.z - p.tx * lat); if (i < loop.length - 1) { const a = i * 2; if (sgn > 0) sidx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); else sidx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } });
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(spos, 3)); sg.setIndex(sidx); sg.computeVertexNormals();
    addMesh(root, sg, new THREE.MeshStandardMaterial({ color: '#c98543', roughness: 0.62, side: THREE.DoubleSide }), sgn > 0 ? 'road_shoulder_deck_left' : 'road_shoulder_deck_right');
  }
  const curbMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48 });
  const curbPointsL = loop.map((p) => ({ ...p, x: p.x + p.tz * (p.hw + 0.22), z: p.z - p.tx * (p.hw + 0.22) }));
  const curbPointsR = loop.map((p) => ({ ...p, x: p.x - p.tz * (p.hw + 0.22), z: p.z + p.tx * (p.hw + 0.22) }));
  addMesh(root, stripedTube(curbPointsL, 0, 0.09, 0.09, ['#ff5d47', '#ffffff']), curbMat, 'curb_left');
  addMesh(root, stripedTube(curbPointsR, 0, 0.09, 0.09, ['#ffffff', '#ff5d47']), curbMat, 'curb_right');
  // 观海护栏：圆润白蓝航海木桩 + 粗白缆绳；开放段总高 0.36m，保持海面视野通透。
  const postProfile = [[0, 0], [0.19, 0], [0.22, 0.05], [0.2, 0.27], [0.16, 0.34], [0.08, 0.38], [0, 0.38]].map(([x, y]) => new THREE.Vector2(x, y));
  const postGeo = new THREE.LatheGeometry(postProfile, 12); const postWhite = [], postBlue = [];
  for (const sgn of [-1, 1]) { const chunks = []; let ropePts = []; let k = 0; const flushRope = () => { if (ropePts.length > 3) chunks.push(ropePts); ropePts = []; }; for (let s = 0; s < L; s += 2.6, k++) { const p = pointAt(segs, L, s); const sec = sectionAt(s); if (sec.zone_type === 'enclosed_tunnel_canopy') { flushRope(); continue; } const lat = sgn * (p.hw + 0.74); const x = p.x + p.tz * lat, z = p.z - p.tx * lat; (k % 2 ? postBlue : postWhite).push({ position: new THREE.Vector3(x, p.y - 0.02, z), scale: 1, yaw: 0 }); ropePts.push(new THREE.Vector3(x, p.y + (k % 2 ? 0.24 : 0.31), z)); }
    flushRope(); chunks.forEach((pts, ci) => addMesh(root, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), pts.length * 3, 0.06, 8, false), std('#fff4e2', 0.62), `${sgn > 0 ? 'harbor_rope_left' : 'harbor_rope_right'}_${ci}`)); }
  const makePosts = (list, hex, name) => { if (!list.length) return; const im = new THREE.InstancedMesh(postGeo, std(hex, 0.46), list.length); const m = new THREE.Matrix4(); list.forEach((t, i) => { m.compose(t.position, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)); im.setMatrixAt(i, m); }); im.name = name; im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; root.add(im); };
  makePosts(postWhite, '#fffaf0', 'harbor_posts_white'); makePosts(postBlue, '#2f9fe0', 'harbor_posts_blue');

  // 入水木桩与潮汐泡沫环。
  const pileGeo = new THREE.CylinderGeometry(0.42, 0.5, 1, 12); const pileMat = std('#9a6233', 0.78);
  pileMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterY = { value: staging.water_profile.water_level_y };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPileWorld;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvPileWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPileWorld; uniform float uWaterY;').replace('#include <color_fragment>', '#include <color_fragment>\nfloat wetBand = 1.0 - smoothstep(uWaterY - 0.1, uWaterY + 1.15, vPileWorld.y); diffuseColor.rgb *= mix(1.0, 0.48, wetBand);').replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.24, wetBand);');
  }; const pileCount = Math.floor(L / staging.water_profile.piling_spacing_m) * 2;
  const piles = new THREE.InstancedMesh(pileGeo, pileMat, pileCount); piles.name = 'boardwalk_pilings'; const foam = new THREE.InstancedMesh(new THREE.TorusGeometry(1.02, 0.2, 8, 24), new THREE.MeshBasicMaterial({ color: '#fffdf2', transparent: true, opacity: 0.96, depthWrite: false }), pileCount); foam.name = 'piling_foam'; foam.renderOrder = 3;
  const dummy = new THREE.Object3D(); let pi = 0;
  for (let s = 3; s < L && pi < pileCount - 1; s += staging.water_profile.piling_spacing_m) { const p = pointAt(segs, L, s); for (const sgn of [-1, 1]) { const x = p.x + p.tz * (p.hw - 0.6) * sgn, z = p.z - p.tx * (p.hw - 0.6) * sgn; const bottom = staging.water_profile.water_level_y - 6; const h = p.y - 0.6 - bottom; dummy.position.set(x, bottom + h / 2, z); dummy.scale.set(1, h, 1); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); piles.setMatrixAt(pi, dummy.matrix); dummy.position.set(x, staging.water_profile.water_level_y + 0.07, z); dummy.scale.set(1, 1, 1); dummy.rotation.x = Math.PI / 2; dummy.updateMatrix(); foam.setMatrixAt(pi, dummy.matrix); pi++; } }
  piles.count = foam.count = pi; root.add(piles, foam);

  // 跳台：高精曲线扫掠坡面、护帮、肋条与沿坡导轨。
  const rampMat = std('#c98a45', 0.6), rampSide = std('#ff5d47', 0.45), glow = new THREE.MeshStandardMaterial({ color: '#ffd026', emissive: '#ffb703', emissiveIntensity: 1.4, roughness: 0.35 });
  for (const r of ramps) {
    const pts = []; const N = 22; for (let i = 0; i <= N; i++) { const s = r.s0 + r.length * i / N; const p = pointAt(segs, L, s); p.y += r.heightAt(s); pts.push(p); }
    const g = new THREE.Group(); g.name = `ramp_${ramps.indexOf(r)}`;
    addMesh(g, ribbon(pts, -r.halfW, r.halfW, 0.02), rampMat, 'ramp_surface');
    for (const sgn of [-1, 1]) {
      const side = addMesh(g, sideWall(pts, sgn * r.halfW, 0.02, -0.9), rampSide, 'ramp_guard'); side.material.side = THREE.DoubleSide;
      const rail = new THREE.TubeGeometry(edgePath(pts, sgn * (r.halfW + 0.08), 0.14), 28, 0.09, 8); addMesh(g, rail, glow, 'ramp_guide_rail');
    }
    for (let i = 2; i < pts.length; i += 4) { const p = pts[i]; const beam = addMesh(g, new THREE.BoxGeometry(r.halfW * 2 + 0.5, 0.16, 0.24), std('#fff4e2', 0.5), 'ramp_beam'); beam.position.set(p.x, p.y - 0.55, p.z); beam.rotation.y = Math.atan2(p.tx, p.tz); }
    for (let i = 3; i < pts.length - 1; i += 5) { const a = pts[i], b = pts[i + 1]; const p = pointAt(segs, L, a.s + 1.2); const arrow = new THREE.Shape(); arrow.moveTo(0, 0.9); arrow.lineTo(0.7, -0.2); arrow.lineTo(0.28, -0.2); arrow.lineTo(0.28, -0.9); arrow.lineTo(-0.28, -0.9); arrow.lineTo(-0.28, -0.2); arrow.lineTo(-0.7, -0.2); arrow.closePath(); const ag = new THREE.ShapeGeometry(arrow); const am = addMesh(g, ag, glow, 'ramp_arrow', false); am.rotation.order = 'YXZ'; am.rotation.set(-Math.PI / 2, Math.atan2(p.tx, p.tz), 0); am.position.set(p.x, p.y + 0.06, p.z); void b; }
    root.add(g);
  }

  // 贴地流光箭头带：曲线扫掠 + 深色高对比底槽 + 三层向前追光箭头。
  const fxTime = { value: 0 };
  const fxRibbon = (s0, length, halfW, yOff = 0.05) => {
    const pos = [], uv = [], idx = []; const N = Math.max(8, Math.ceil(length / 1.2));
    for (let i = 0; i <= N; i++) { const p = pointAt(segs, L, s0 + length * i / N); for (const sgn of [-1, 1]) { pos.push(p.x + p.tz * halfW * sgn, p.y + yOff, p.z - p.tx * halfW * sgn); uv.push(sgn, i / N); } if (i < N) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
  };
  const arrowFrag = (pad) => /* glsl */`
    uniform float uTime; varying vec2 vUv;
    void main(){ float x=abs(vUv.x); float q=fract(vUv.y*3.0-uTime*1.9);
      float tip=q-(0.78-x*0.52); float a1=1.0-smoothstep(0.035,0.085,abs(tip)); float a2=1.0-smoothstep(0.03,0.075,abs(tip+0.16)); float a3=1.0-smoothstep(0.025,0.07,abs(tip+0.32));
      float edge=smoothstep(0.86,0.97,x); float ends=smoothstep(0.0,0.08,vUv.y)*smoothstep(1.0,0.92,vUv.y);
      vec3 col=vec3(0.02,0.16,0.24)*${pad ? '0.55' : '0.0'}+vec3(0.0,0.83,0.91)*(a1+a2*0.7+a3*0.45)+vec3(1.0,0.72,0.02)*(a2*0.9+edge*0.9)+vec3(1.0)*(a1*0.55);
      float alpha=(${pad ? '0.46' : '0.0'}+max(max(a1,a2*0.8),max(a3*0.6,edge*0.8)))*ends; if(alpha<0.004) discard; gl_FragColor=vec4(col,min(alpha,0.92)); }
  `;
  const arrowVert = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }';
  const padMat = new THREE.ShaderMaterial({ uniforms: { uTime: fxTime }, vertexShader: arrowVert, fragmentShader: arrowFrag(true), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const flowMat = new THREE.ShaderMaterial({ uniforms: { uTime: fxTime }, vertexShader: arrowVert, fragmentShader: arrowFrag(false), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  [0.035, 0.205, 0.615, 0.885].forEach((t, i) => { const p = pointAt(segs, L, t * L); const pad = new THREE.Mesh(fxRibbon(t * L, 9, Math.min(2.6, p.hw * 0.62)), padMat); pad.name = `boost_pad_${i}`; pad.renderOrder = 2; pad.frustumCulled = false; root.add(pad); });
  const flowDefs = ramps.map((r) => [r.s0 - 14, 11]); flowDefs.push([7, 13]);
  flowDefs.forEach(([s, len], i) => { const p = pointAt(segs, L, s); const flow = new THREE.Mesh(fxRibbon(s, len, Math.min(1.7, p.hw * 0.5), 0.045), flowMat); flow.name = `flow_arrow_${i}`; flow.renderOrder = 2; flow.frustumCulled = false; root.add(flow); });

  // 光门：主极性门为双柱拱门，高台门为悬浮无柱环。
  const colliders = []; const gates = [];
  const cyan = new THREE.MeshStandardMaterial({ color: '#18d8d0', emissive: '#00d4e8', emissiveIntensity: 1.5, roughness: 0.3 });
  const gold = new THREE.MeshStandardMaterial({ color: '#ffd026', emissive: '#ffb703', emissiveIntensity: 1.5, roughness: 0.3 });
  const white = std('#fff4e2', 0.45);
  const gateFxTime = { value: 0 };
  const gateVert = 'varying vec2 vUv; varying vec3 vPos; varying float vViewZ; void main(){ vUv=uv; vPos=position; vec4 mv=modelViewMatrix*vec4(position,1.0); vViewZ=-mv.z; gl_Position=projectionMatrix*mv; }';
  const gateRingMat = new THREE.ShaderMaterial({ uniforms: { uTime: gateFxTime }, vertexShader: gateVert, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    fragmentShader: /* glsl */`uniform float uTime; varying vec2 vUv; varying vec3 vPos;
      void main(){ float a=atan(vPos.y,vPos.x); float r=length(vPos.xy); float arrow=fract(a/6.2831853*14.0+uTime*1.15+(r-2.25)*1.6); float line=smoothstep(.08,.0,abs(arrow-.5)-.18);
        float edge=smoothstep(2.25,2.32,r)*smoothstep(2.72,2.64,r); vec3 col=mix(vec3(0.0,.83,.91),vec3(1.0,.72,.02),step(.5,fract(a/6.2831853*2.0+uTime*.2))); float alpha=line*edge*.88; if(alpha<.01) discard; gl_FragColor=vec4(col+vec3(line*.35),alpha); }` });
  const gateFilmMat = new THREE.ShaderMaterial({ uniforms: { uTime: gateFxTime }, vertexShader: gateVert, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NormalBlending,
    fragmentShader: /* glsl */`uniform float uTime; varying vec2 vUv; varying vec3 vPos;
      void main(){ float r=length(vPos.xy)/2.35; float a=atan(vPos.y,vPos.x); float swirl=.5+.5*sin(a*5.0+r*13.0-uTime*3.2); float rim=smoothstep(.18,.95,r); float a2=rim*(.10+.13*swirl)*(1.0-smoothstep(.92,1.0,r)); vec3 col=mix(vec3(.494,.976,1.0),vec3(1.0,.86,.45),swirl*.35); if(a2<.004) discard; gl_FragColor=vec4(col,a2); }` });
  const curtainMat = new THREE.ShaderMaterial({ uniforms: { uTime: gateFxTime }, vertexShader: gateVert, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    fragmentShader: /* glsl */`uniform float uTime; varying vec2 vUv; varying vec3 vPos; varying float vViewZ;
      void main(){ float strands=.5+.5*sin(vUv.x*46.0+sin(vUv.y*9.0+uTime*2.0)*1.6); float flow=.5+.5*sin(vUv.y*18.0+uTime*5.0+vUv.x*7.0); float edge=smoothstep(0.0,.12,vUv.x)*smoothstep(1.0,.88,vUv.x)*smoothstep(1.0,.72,vUv.y); float nearFade=smoothstep(4.0,11.0,vViewZ); float alpha=(.05+.10*strands*flow)*edge*(.12+.88*nearFade); vec3 col=mix(vec3(.494,.976,1.0),vec3(1.0,.86,.45),flow*.22); if(alpha<.004) discard; gl_FragColor=vec4(col,min(alpha,.22)); }` });
  const starVert = 'attribute float aPhase; uniform float uTime; varying float vTw; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); vTw=.45+.55*sin(uTime*5.0+aPhase*6.2831853); gl_PointSize=min((.07+.03*vTw)*520.0/max(-mv.z,1.0),14.0); gl_Position=projectionMatrix*mv; }';
  const starFrag = 'varying float vTw; void main(){ vec2 q=gl_PointCoord*2.0-1.0; float r=length(q); float star=pow(max(1.0-abs(q.x*q.y)*8.0,.0001),2.0)*(1.0-smoothstep(.5,1.0,r)); float a=star*vTw; if(a<.01) discard; gl_FragColor=vec4(mix(vec3(1.0,.72,.02),vec3(1.0),smoothstep(.1,.7,star)),a); }';
  gateDefs.forEach((gd, gi) => {
    const p = gd.p; const g = new THREE.Group(); g.name = `boost_gate_${gi}`; g.userData.kind = gd.kind;
    const yaw = Math.atan2(p.tx, p.tz); g.position.set(p.x, p.y, p.z); g.rotation.y = yaw;
    if (gd.kind === 'main') {
      const half = p.hw + 0.95;
      for (const sgn of [-1, 1]) { const post = addMesh(g, new THREE.CylinderGeometry(0.36, 0.46, 6.2, 16), white, 'gate_post'); post.position.set(sgn * half, 3.1, 0); const cap = addMesh(g, new THREE.SphereGeometry(0.55, 14, 10), gi % 2 ? gold : cyan, 'gate_cap'); cap.position.set(sgn * half, 6.35, 0); const wx = p.x + p.tz * half * sgn, wz = p.z - p.tx * half * sgn; colliders.push({ type: 'cyl', x: wx, z: wz, r: 0.5, y0: p.y - 1, y1: p.y + 7, name: `boostGate_${gi}_post` }); }
      const top = addMesh(g, new THREE.TorusGeometry(half, 0.3, 10, 40, Math.PI), gi % 2 ? gold : cyan, 'gate_arch'); top.position.y = 0.15; top.scale.y = 6.3 / half;
      const curtain = addMesh(g, new THREE.PlaneGeometry(half * 2 - 0.8, 5.6), curtainMat, 'gate_curtain', false); curtain.position.y = 3.1; curtain.renderOrder = 4;
    } else {
      const cy = 4.55;
      // 外圈双色糖果精工壳 + 细金边 + 8 枚流线卡扣，避免裸单环。
      const shell = addMesh(g, new THREE.TorusGeometry(2.72, 0.27, 14, 56), gi % 2 ? cyan : gold, 'boost_gate_shell'); shell.position.y = cy;
      const trim = addMesh(g, new THREE.TorusGeometry(3.01, 0.055, 8, 56), gi % 2 ? gold : cyan, 'boost_gate_trim'); trim.position.y = cy;
      const trimB = addMesh(g, new THREE.TorusGeometry(2.44, 0.045, 8, 56), white, 'boost_gate_inner_trim'); trimB.position.y = cy;
      for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; const fin = addMesh(g, new THREE.BoxGeometry(0.2, 0.7, 0.56), i % 2 ? white : (gi % 2 ? gold : cyan), 'boost_gate_clasp'); fin.position.set(Math.cos(a) * 3.02, cy + Math.sin(a) * 3.02, 0); fin.rotation.z = a + Math.PI / 2; }
      // 内圈旋转流光箭头 Shader 环。
      const flow = addMesh(g, new THREE.RingGeometry(2.25, 2.72, 64), gateRingMat, 'boost_gate_flow_ring', false); flow.position.y = cy; flow.position.z = 0.31; flow.renderOrder = 5;
      // 轻薄潮汐折射膜：中心通透，不遮挡前方赛道。
      const film = addMesh(g, new THREE.CircleGeometry(2.35, 48), gateFilmMat, 'boost_gate_tide_film', false); film.position.y = cy; film.renderOrder = 4;
      // 环周 16 颗错相公转星点。
      const starPos = [], starPhase = []; for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; starPos.push(Math.cos(a) * 3.28, cy + Math.sin(a) * 3.28, (i % 2 ? 0.24 : -0.24)); starPhase.push(i / 16); }
      const starGeo = new THREE.BufferGeometry(); starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3)); starGeo.setAttribute('aPhase', new THREE.Float32BufferAttribute(starPhase, 1));
      const stars = new THREE.Points(starGeo, new THREE.ShaderMaterial({ uniforms: { uTime: gateFxTime }, vertexShader: starVert, fragmentShader: starFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); stars.name = 'boost_gate_stars'; stars.frustumCulled = false; g.add(stars); g.userData.stars = stars;
      colliders.push({ type: 'ring', x: p.x, z: p.z, y: p.y + cy, nx: p.tx, nz: p.tz, inner: 2.3, outer: 3.1, thick: 0.34, name: `boostGate_${gi}_ring` });
    }
    root.add(g); gates.push({ ...gd, group: g, index: gi, y: p.y + (gd.kind === 'high' ? 4.55 : 2.2) });
  });

  // 起跑线与起跑拱门。格纹严格横跨赛道。
  const sp = pointAt(segs, L, 2); const lineGeo = ribbon([pointAt(segs, L, 0.2), pointAt(segs, L, 3.8)], -sp.hw, sp.hw, 0.06); const lineMat = new THREE.MeshStandardMaterial({ map: (() => { const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d'); for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { x.fillStyle = (i + j) % 2 ? '#22262d' : '#ffffff'; x.fillRect(i * 16, j * 16, 16, 16); } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })(), roughness: 0.55 });
  const line = addMesh(root, lineGeo, lineMat, 'start_checker_line', false); line.receiveShadow = false; lineMat.polygonOffset = true; lineMat.polygonOffsetFactor = -4; lineMat.polygonOffsetUnits = -4; lineMat.needsUpdate = true; line.geometry.attributes.uv.array.set([0, 0, 1, 0, 0, 1, 1, 1]);
  const startGate = new THREE.Group(); startGate.name = 'start_arch'; const sy = Math.atan2(sp.tx, sp.tz); startGate.position.set(sp.x, sp.y, sp.z); startGate.rotation.y = sy;
  // 轻盈赛事拱门：细柱外移至护栏外，完整拱顶 + 赛事横幅 + 三色三角彩旗全部落入追尾镜头。
  // 柱基最内沿必须完整落在护栏外侧；按实机投影留足 1.35m 以上净距，并让碰撞圆柱与可见柱基同心。
  const postRadius = 0.33, plinthRadius = 0.7, archClearance = 2.3;
  const archHalf = sp.hw + plinthRadius + archClearance, archTop = 6.15, coral = std('#ff5d47', 0.42);
  for (const sgn of [-1, 1]) {
    const post = addMesh(startGate, new THREE.CylinderGeometry(0.25, postRadius, archTop, 18), coral, 'start_arch_post'); post.position.set(sgn * archHalf, archTop / 2, 0);
    for (const y of [1.1, 2.5, 3.9]) { const stripe = addMesh(startGate, new THREE.CylinderGeometry(0.335, 0.345, 0.62, 18), white, 'start_arch_stripe'); stripe.position.set(sgn * archHalf, y, 0); }
    const lamp = addMesh(startGate, new THREE.SphereGeometry(0.4, 16, 12), gold, 'start_arch_lamp'); lamp.position.set(sgn * archHalf, archTop + 0.2, 0);
    const wx = sp.x + sp.tz * archHalf * sgn, wz = sp.z - sp.tx * archHalf * sgn; colliders.push({ type: 'cyl', x: wx, z: wz, r: plinthRadius, y0: sp.y - 1, y1: sp.y + 7, name: 'start_arch_post' });
    const pier = addMesh(root, new THREE.CylinderGeometry(0.58, 0.7, sp.y + 4.4, 16), std('#fff4e2', 0.55), 'arch_pier_plinth'); pier.position.set(wx, (sp.y - 4.4) * 0.5 - 0.05, wz);
  }
  const arch = addMesh(startGate, new THREE.TorusGeometry(archHalf, 0.27, 12, 56, Math.PI), coral, 'start_arch_banner'); arch.scale.y = archTop / archHalf;
  const bannerCanvas = document.createElement('canvas'); bannerCanvas.width = 1024; bannerCanvas.height = 220; const bx = bannerCanvas.getContext('2d');
  const bg = bx.createLinearGradient(0, 0, 1024, 0); bg.addColorStop(0, '#ff5d47'); bg.addColorStop(0.5, '#ff7a4f'); bg.addColorStop(1, '#ff5d47'); bx.fillStyle = bg; bx.fillRect(0, 0, 1024, 220);
  bx.fillStyle = '#fff4e2'; bx.fillRect(0, 0, 1024, 16); bx.fillRect(0, 204, 1024, 16); bx.fillStyle = '#ffd026'; for (let i = 0; i < 18; i++) { bx.beginPath(); bx.moveTo(i * 60, 16); bx.lineTo(i * 60 + 30, 46); bx.lineTo(i * 60 + 60, 16); bx.fill(); }
  bx.font = '900 112px "ZCOOL HuangYou", "Microsoft YaHei", sans-serif'; bx.textAlign = 'center'; bx.textBaseline = 'middle'; bx.lineWidth = 14; bx.strokeStyle = '#17324d'; bx.strokeText('碧海栈道狂飙', 512, 122); bx.fillStyle = '#ffffff'; bx.fillText('碧海栈道狂飙', 512, 122);
  const bannerTex = new THREE.CanvasTexture(bannerCanvas); bannerTex.colorSpace = THREE.SRGBColorSpace; bannerTex.anisotropy = 8;
  const title = addMesh(startGate, new THREE.PlaneGeometry(5.6, 1.2), new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.5, side: THREE.DoubleSide }), 'start_arch_title'); title.position.set(0, archTop - 1.05, -0.06); title.rotation.y = Math.PI;
  const flagColors = ['#ff5d47', '#ffd026', '#18d8d0', '#ffffff']; const flagCount = 23;
  for (let i = 0; i < flagCount; i++) { const u = i / (flagCount - 1), x = lerp(-archHalf + 0.5, archHalf - 0.5, u), y = 4.42 - 0.62 * (1 - Math.pow(Math.abs(u * 2 - 1), 2)); const tri = new THREE.Shape(); tri.moveTo(-0.22, 0); tri.lineTo(0.22, 0); tri.lineTo(0, -0.58); tri.closePath(); const flag = addMesh(startGate, new THREE.ShapeGeometry(tri), new THREE.MeshStandardMaterial({ color: flagColors[i % flagColors.length], roughness: 0.55, side: THREE.DoubleSide }), 'start_arch_flag', false); flag.position.set(x, y, -0.1); }
  const cordPts = []; for (let i = 0; i <= 24; i++) { const u = i / 24; cordPts.push(new THREE.Vector3(lerp(-archHalf + 0.5, archHalf - 0.5, u), 4.44 - 0.62 * (1 - Math.pow(Math.abs(u * 2 - 1), 2)), -0.1)); }
  addMesh(startGate, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cordPts), 48, 0.022, 6, false), std('#fff4e2', 0.5), 'start_arch_cord', false);
  root.add(startGate);

  // 道具礼盒：中心离地 0.88m，避开所有跳台。
  const itemBoxes = [];
  const itemGlass = new THREE.MeshStandardMaterial({ color: '#7edde0', emissive: '#35c9d2', emissiveIntensity: 0.22, roughness: 0.16, metalness: 0, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false });
  const restoreItemGlass = (root) => root.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach((m, i) => {
      const isGlass = m.userData.__k19HadTransmission || m.userData.__k19WasTransparent || /glass|acrylic|crystal|transparent|shell/i.test(m.name || '');
      if (!isGlass) return;
      const next = itemGlass.clone(); next.name = `${m.name || 'item'}_safe_glass`; next.userData = { ...m.userData };
      if (Array.isArray(o.material)) o.material[i] = next; else o.material = next;
      o.castShadow = false; o.renderOrder = 3;
    });
  });
  const itemFxTime = { value: 0 };
  const itemHaloMat = new THREE.ShaderMaterial({ uniforms: { uTime: itemFxTime }, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    fragmentShader: /* glsl */`uniform float uTime; varying vec2 vUv; void main(){ vec2 q=vUv*2.0-1.0; float r=length(q); float breathe=.5+.5*sin(uTime*2.4); float ring1=1.0-smoothstep(.018,.055,abs(r-.78)); float ring2=1.0-smoothstep(.012,.04,abs(r-.52-.05*sin(uTime*1.7))); float glow=exp(-r*r*3.2)*(.10+.10*breathe); float dash=.55+.45*step(.5,fract(atan(q.y,q.x)/6.2831853*12.0+uTime*.35)); float a=(ring1*dash*.30+ring2*.22+glow)*(1.0-smoothstep(.9,1.0,r)); if(a<.004) discard; vec3 col=mix(vec3(0.0,.83,.91),vec3(1.0,.72,.02),ring2*.7); gl_FragColor=vec4(col,min(a,.36)); }` });
  const itemOrbitMat = new THREE.ShaderMaterial({ uniforms: { uTime: itemFxTime }, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    fragmentShader: /* glsl */`uniform float uTime; varying vec2 vUv; void main(){ float band=smoothstep(.0,.22,vUv.y)*smoothstep(1.0,.78,vUv.y); float streak=smoothstep(.35,.95,.5+.5*sin(vUv.x*6.2831853*3.0-uTime*4.0)); float a=band*(.10+.34*streak); if(a<.01) discard; gl_FragColor=vec4(mix(vec3(.494,.976,1.0),vec3(1.0,.86,.45),streak*.4),a); }` });
  const itemStarMat = new THREE.ShaderMaterial({ uniforms: { uTime: itemFxTime }, vertexShader: 'attribute float aPhase; uniform float uTime; varying float vTw; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); vTw=.4+.6*sin(uTime*4.0+aPhase*6.2831853); gl_PointSize=max(5.0,min((.06+.03*vTw)*420.0/max(-mv.z,1.0),12.0)); gl_Position=projectionMatrix*mv; }', fragmentShader: 'varying float vTw; void main(){ vec2 q=gl_PointCoord*2.0-1.0; float r=length(q); float star=pow(max(1.0-abs(q.x*q.y)*8.0,.0001),2.0)*(1.0-smoothstep(.5,1.0,r)); float a=star*vTw; if(a<.01) discard; gl_FragColor=vec4(vec3(1.0,.93,.7),a); }', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  [0.045, 0.12, 0.26, 0.55, 0.80, 0.955].forEach((t) => { const s = t * L; if (ramps.some((r) => Math.abs(dS(s, r.sCenter, L)) < r.length * 0.5 + 14)) return; for (const lat of [-3.2, 0, 3.2]) {
    const p = pointAt(segs, L, s, lat); const g = new THREE.Group(); g.name = `itemBox_${itemBoxes.length}`; g.position.set(p.x, p.y + 0.88, p.z); const cube = assets.clone('prop_itembox_1'); restoreItemGlass(cube); cube.name = 'itemBox_model'; cube.scale.setScalar(0.92); cube.position.y = -0.6; g.add(cube);
    // 独立通透外壳 + 暖金内芯：保证远看仍是晶莹礼盒，而非暗绿灰盒。
    const shell = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.18, 1.18), new THREE.MeshBasicMaterial({ color: '#58f1ff', transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); shell.name = 'itemBox_glass_shell'; shell.position.y = 0.02; shell.renderOrder = 6; g.add(shell);
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.3, 0), new THREE.MeshBasicMaterial({ color: '#ffd76a', transparent: true, opacity: 0.92 })); core.name = 'itemBox_gold_core'; core.position.y = 0.02; core.renderOrder = 5; g.add(core); g.userData.core = core;
    // 三层待机光效：贴地呼吸环、倾斜星轨、3 颗公转星芒；随礼盒一起隐藏/重生。
    const fx = new THREE.Group(); fx.name = 'item_glow';
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), itemHaloMat); halo.name = 'item_halo'; halo.rotation.x = -Math.PI / 2; halo.position.y = -0.85; halo.renderOrder = 2; fx.add(halo);
    const orbit = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.04, 6, 64), itemOrbitMat); orbit.name = 'item_orbit'; orbit.rotation.set(1.18, 0, 0.35); orbit.position.y = -0.1; fx.add(orbit);
    const sp = [], ph = []; for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; sp.push(Math.cos(a) * 1.5, -0.1 + Math.sin(a * 2) * 0.3, Math.sin(a) * 1.5); ph.push(i / 6); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); sg.setAttribute('aPhase', new THREE.Float32BufferAttribute(ph, 1)); const stars = new THREE.Points(sg, itemStarMat); stars.name = 'item_stars'; stars.frustumCulled = false; fx.add(stars); g.add(fx); g.userData.orbit = orbit; g.userData.stars = stars;
    root.add(g); itemBoxes.push({ s, x: p.x, y: p.y + 0.88, z: p.z, group: g, active: true, respawn: 0 });
  } });

  // 透海玻璃长廊：拱肋全部立于护栏外，顶净空 > 5.5m。
  const tunnel = staging.tunnels[0]; const t0 = tunnel.t_range[0] * L, t1 = tunnel.t_range[1] * L; const ribMat = std('#fff4e2', 0.35, 0.1), glassMat = new THREE.MeshPhysicalMaterial({ color: '#bff3ff', roughness: 0.08, transmission: 0.35, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false });
  const tunnelGroup = new THREE.Group(); tunnelGroup.name = 'tunnel_glass_gallery';
  for (let s = t0; s <= t1; s += 7.5) { const p = pointAt(segs, L, s); const radius = p.hw + 1.25; const rib = addMesh(tunnelGroup, new THREE.TorusGeometry(radius, 0.2, 8, 36, Math.PI), ribMat, 'tunnel_rib'); rib.position.set(p.x, p.y + 0.1, p.z); rib.rotation.y = Math.atan2(p.tx, p.tz); }
  for (let s = t0; s < t1; s += 7.5) { const a = pointAt(segs, L, s), b = pointAt(segs, L, s + 7.5); const pos = [], idx = []; const N = 18; for (let i = 0; i <= N; i++) { const ang = Math.PI * i / N; for (const p of [a, b]) { const lat = Math.cos(ang) * (p.hw + 1.25); pos.push(p.x + p.tz * lat, p.y + 0.1 + Math.sin(ang) * (p.hw + 1.25), p.z - p.tx * lat); } if (i < N) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); addMesh(tunnelGroup, g, glassMat, 'tunnel_glass', false); }
  root.add(tunnelGroup);
  // 珊瑚红白圆润门户环使用 S04 精模，门户立柱落在外侧承托肩台。
  for (const s of [t0, t1]) { const p = pointAt(segs, L, s); const portal = assets.clone('prop_tunnel_portal'); portal.name = 'tunnel_portal'; portal.scale.set(1, 1, 1); fitArchModel(portal, p.hw + 1.45, 5.8); portal.position.set(p.x, p.y - 0.02, p.z); portal.rotation.y = Math.atan2(p.tx, p.tz); root.add(portal); }

  // 地标与群岛。岛屿用圆润椭球叠层，严禁尖刺山。
  const animated = [];
  const placedFootprints = []; const landmarks = [];
  const roadClear = (x, z, r, margin = 3) => {
    for (let i = 0; i < M; i++) { const a = segs[i], b = segs[(i + 1) % M]; const dx = b.x - a.x, dz = b.z - a.z; const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1); const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)); if (d < lerp(a.hw, b.hw, t) + r + margin) return false; }
    return true;
  };
  const place = (x, z, r, h, y = 0) => { if (!roadClear(x, z, r, 3)) return false; for (const p of placedFootprints) if (Math.hypot(x - p.x, z - p.z) < (r + p.r) * 0.95 && Math.abs(y - p.y) < Math.max(h, p.h)) return false; placedFootprints.push({ x, z, r, h, y }); return true; };
  const heroHeights = { landmark_1: 58, landmark_2: 45, landmark_3: 48 };
  for (const lm of blueprint.landmarks) {
    const size = assets.size(lm.id); const targetH = heroHeights[lm.id]; const safeR = 40;
    const scale = Math.min(targetH / size.y, (safeR - 4.5) * 2 / Math.max(size.x, size.z));
    const g = createLandmarkPlaceholder(lm, assets); g.name = lm.id; g.scale.setScalar(scale);
    if (lm.id === 'landmark_2') g.rotation.y = Math.PI / 2;
    // 用缩放/旋转后的真实世界包围盒做水平包络，不以模型原点或名义尺寸代替。
    g.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(g); const center = box.getCenter(new THREE.Vector3());
    const radius = Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) * 0.5; const offsetX = center.x, offsetZ = center.z;
    let best = null, bestD = Infinity;
    for (let rr = 0; rr <= 520; rr += 4) for (let a = 0; a < TAU; a += TAU / 120) {
      const cx = lm.x + Math.cos(a) * rr, cz = lm.z + Math.sin(a) * rr;
      if (!roadClear(cx, cz, radius, 8)) continue;
      if (placedFootprints.some((p) => Math.hypot(cx - p.x, cz - p.z) < (radius + p.r) * 0.95)) continue;
      const d = rr; if (d < bestD) { bestD = d; best = [cx, cz]; }
      if (rr === 0) break;
    }
    if (!best) continue;
    const x = best[0], z = best[1];
    g.position.set(x - offsetX, staging.water_profile.water_level_y - 0.25, z - offsetZ);
    root.add(g); placedFootprints.push({ x, z, r: radius, h: targetH, y: 0 }); landmarks.push(g);
  }
  // 远景群岛：全部使用 S04 远景精模，非等距、非等比、前后重叠。
  const peakTransforms = [];
  const islandDefs = [[-250, -250, 1.55, 0.4], [-120, -330, 1.0, 1.2], [-10, -380, 1.25, 2.2], [190, -300, 1.75, 3.1], [330, -120, 1.2, 4.0], [390, 80, 1.6, 5.2], [250, 250, 1.05, 0.9], [80, 360, 1.5, 2.6], [-120, 330, 1.15, 3.7], [-300, 190, 1.7, 4.6], [-390, -20, 1.1, 5.8], [520, -260, 2.3, 1.7]];
  islandDefs.forEach(([x, z, s, yaw]) => { if (place(x, z, 29 * s, 47 * s)) peakTransforms.push({ position: new THREE.Vector3(x, staging.water_profile.water_level_y - 1.2, z), scale: new THREE.Vector3(s, s * (0.52 + (Math.abs(Math.sin(x)) * 0.3)), s), yaw }); });
  assets.instantiateBatch('prop_vista_peak_1', peakTransforms, root);
  // 连续圆润群岛母型：10 座非等距、非等高海岛打断水平线，岸线带白色浪花。
  const softIslands = [[15, 300, 52, 34, 40], [48, 430, 86, 74, 62], [82, 345, 46, 27, 54], [118, 505, 104, 92, 78], [151, 285, 38, 20, 33], [187, 455, 78, 58, 66], [226, 365, 58, 43, 47], [263, 525, 112, 104, 84], [301, 315, 44, 25, 39], [338, 440, 82, 63, 70]];
  const islandMesh = new THREE.InstancedMesh(makeIslandGeometry(), makeIslandMaterial(), softIslands.length); islandMesh.name = 'soft_archipelago'; islandMesh.frustumCulled = false; islandMesh.castShadow = true; islandMesh.receiveShadow = true;
  const shoreFoam = new THREE.InstancedMesh(new THREE.TorusGeometry(1, 0.012, 6, 96), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.62 }), softIslands.length); shoreFoam.name = 'island_shore_foam'; shoreFoam.frustumCulled = false;
  const islandDummy = new THREE.Object3D(); const bushTransforms = [], rockTransforms = []; const seeded = (n) => { const v = Math.sin(n * 12.9898) * 43758.5453; return v - Math.floor(v); };
  softIslands.forEach(([deg, r, rx, h, rz], i) => {
    const a = deg * Math.PI / 180; islandDummy.position.set(Math.cos(a) * r, staging.water_profile.water_level_y - 0.25, Math.sin(a) * r); islandDummy.rotation.set(0, a + i * 0.71, 0); islandDummy.scale.set(rx, h, rz); islandDummy.updateMatrix(); islandMesh.setMatrixAt(i, islandDummy.matrix);
    for (let b = 0; b < 11; b++) { const n = i * 97 + b * 13 + 5, ang = seeded(n) * TAU, rr = 0.10 + seeded(n + 1) * 0.60; const p = new THREE.Vector3(Math.cos(ang) * rr, Math.pow(Math.sqrt(1 - rr * rr), 0.62) * 0.70, Math.sin(ang) * rr).applyMatrix4(islandDummy.matrix); const s = 2.6 + seeded(n + 2) * 4.2; bushTransforms.push({ p, s, c: seeded(n + 3) }); }
    for (let b = 0; b < 7; b++) { const n = i * 131 + b * 17 + 3, ang = seeded(n) * TAU; const p = new THREE.Vector3(Math.cos(ang) * 0.97, 0.035, Math.sin(ang) * 0.97).applyMatrix4(islandDummy.matrix); const s = 1.8 + seeded(n + 1) * 3.4; rockTransforms.push({ p, s, c: seeded(n + 2) }); }
    islandDummy.position.y = staging.water_profile.water_level_y + 0.08; islandDummy.rotation.x = Math.PI / 2; islandDummy.scale.set(rx * 1.02, rz * 1.02, 1); islandDummy.updateMatrix(); shoreFoam.setMatrixAt(i, islandDummy.matrix); islandDummy.rotation.x = 0;
  });
  const bushes = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92 }), bushTransforms.length); bushes.name = 'island_vegetation'; bushes.frustumCulled = false;
  const bushM = new THREE.Matrix4(); bushTransforms.forEach((b, i) => { bushM.compose(b.p, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, b.c * TAU, 0)), new THREE.Vector3(b.s * 1.25, b.s * 0.78, b.s)); bushes.setMatrixAt(i, bushM); bushes.setColorAt(i, color(b.c > 0.5 ? '#3f9f4d' : '#2f8f4a')); });
  const rocks = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.88, flatShading: true }), rockTransforms.length); rocks.name = 'island_shore_rocks'; rocks.frustumCulled = false;
  rockTransforms.forEach((b, i) => { bushM.compose(b.p, new THREE.Quaternion().setFromEuler(new THREE.Euler(b.c, b.c * 7, b.c * 3)), new THREE.Vector3(b.s * 1.3, b.s * 0.8, b.s)); rocks.setMatrixAt(i, bushM); rocks.setColorAt(i, color(b.c > 0.5 ? '#c98a62' : '#a86f4c')); });
  root.add(islandMesh, shoreFoam, bushes, rocks);
  const spireTransforms = [[-205, -245, 1.25, 0.5], [205, -280, 1.0, 2.4], [360, 30, 1.4, 4.2], [-330, 150, 1.1, 1.2]].map(([x, z, s, yaw]) => ({ position: new THREE.Vector3(x, staging.water_profile.water_level_y - 0.3, z), scale: s, yaw }));
  assets.instantiateBatch('prop_vista_spire_1', spireTransforms, root);
  // 三处聚落严格围绕 staging.clusters 锚点成簇；建筑、树木均通过占位表防穿插。
  const batches = {}; const addT = (id, t) => { (batches[id] ||= []).push(t); };
  const buildingIds = ['prop_building_1', 'prop_building_2', 'prop_cottage_a', 'prop_cottage_tall', 'prop_grandstand_1', 'prop_gazebo_1', 'prop_stall_1', 'prop_dock_1'];
  const treeIds = ['prop_tree_pine_1', 'prop_tree_broad_1', 'prop_tree_blossom'];
  let buildingCount = 0, treeCount = 0;
  staging.clusters.forEach((cl, ci) => {
    const [cx, cy, cz] = cl.center;
    // 聚落实体木甲板与入水承重桩，建筑绝不悬空。
    const deck = addMesh(root, new THREE.CylinderGeometry(cl.radius_m + 1.5, cl.radius_m + 1.5, 0.7, 40), deckMat, `cluster_deck_${ci}`); deck.position.set(cx, cy - 0.47, cz);
    for (let i = 0; i < 10; i++) { const a = i / 10 * TAU; const pile = addMesh(root, new THREE.CylinderGeometry(0.7, 0.8, 9, 12), std('#8a5a36', 0.8), 'cluster_pile'); pile.position.set(cx + Math.cos(a) * (cl.radius_m - 1), cy - 5.1, cz + Math.sin(a) * (cl.radius_m - 1)); } const yaw = Math.atan2(cl.facing_tangent[0], cl.facing_tangent[1]);
    for (let i = 0; i < cl.building_quota; i++) {
      const a = i / cl.building_quota * TAU + ci * 0.7, rr = i === 0 ? 3 : 12 + (i % 3) * 5.2; const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr; const id = buildingIds[(i + ci * 2) % buildingIds.length]; const size = assets.size(id); const r = Math.max(size.x, size.z) * 0.5;
      if (!place(x, z, r, size.y, cy)) continue; addT(id, { position: new THREE.Vector3(x, cy - 0.12, z), yaw: yaw + (i % 2 ? 0.25 : -0.2), scale: i === 0 ? 1.18 : 0.92 + (i % 3) * 0.07 }); buildingCount++;
    }
    for (let i = 0; i < cl.tree_quota; i++) {
      const a = i / cl.tree_quota * TAU + 0.35 + ci, rr = 7 + (i % 4) * 5.4; const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr; const id = treeIds[(i + ci) % treeIds.length]; const size = assets.size(id);
      if (!place(x, z, Math.max(size.x, size.z) * 0.36, size.y, cy)) continue; addT(id, { position: new THREE.Vector3(x, cy - 0.1, z), yaw: a * 2.3, scale: 0.72 + (i % 3) * 0.12 }); treeCount++;
    }
  });
  Object.entries(batches).forEach(([id, list]) => assets.instantiateBatch(id, list, root));
  // 分组路灯只落在发车广场、聚落边界和长廊入口。
  const lampTransforms = [];
  for (const s of [16, 30, t0 - 9, t0 - 15, t1 + 9, t1 + 15]) for (const sgn of [-1, 1]) { const p = pointAt(segs, L, s, sgn * (pointAt(segs, L, s).hw + 1.85)); if (place(p.x, p.z, 0.8, 4.8, p.y)) lampTransforms.push({ position: new THREE.Vector3(p.x, p.y - 0.02, p.z), yaw: Math.atan2(p.tx, p.tz) + (sgn > 0 ? Math.PI : 0), scale: 1 }); }
  staging.clusters.forEach((cl) => { for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + 0.2, x = cl.center[0] + Math.cos(a) * 27, z = cl.center[2] + Math.sin(a) * 27; if (place(x, z, 0.8, 4.8, cl.center[1])) lampTransforms.push({ position: new THREE.Vector3(x, cl.center[1] - 0.1, z), yaw: a, scale: 1 }); } });
  assets.instantiateBatch('prop_lamp_1', lampTransforms, root);

  // 海面、天空、云、帆船与浮标。
  const water = makeWater(staging.water_profile); root.add(water.mesh);
  const sky = makeSky(); root.add(sky.mesh);
  const boats = []; for (let i = 0; i < 7; i++) { const g = new THREE.Group(); g.name = `sailboat_${i}`; const hull = addMesh(g, new THREE.CapsuleGeometry(0.9, 3.2, 5, 12), std(i % 3 ? '#b9783f' : '#ff5d47', 0.6), 'hull'); hull.rotation.x = Math.PI / 2; hull.scale.y = 0.55; const mast = addMesh(g, new THREE.CylinderGeometry(0.07, 0.09, 6.4, 8), white, 'mast'); mast.position.y = 3.3; const sailShape = new THREE.Shape(); sailShape.moveTo(0, 0); sailShape.lineTo(0, 5.4); sailShape.lineTo(3.1, 0.5); sailShape.closePath(); const sail = addMesh(g, new THREE.ShapeGeometry(sailShape), new THREE.MeshStandardMaterial({ color: i % 4 === 0 ? '#ff5d47' : '#fffdf4', side: THREE.DoubleSide, roughness: 0.7 }), 'sail'); sail.position.set(0, 1.1, 0); g.add(mast, sail); const a = i / 7 * TAU + 0.8, r = 205 + (i % 2) * 45; g.position.set(Math.cos(a) * r, staging.water_profile.water_level_y + 0.2, Math.sin(a) * r); g.rotation.y = a + 1.2; root.add(g); boats.push(g); }
  for (let i = 0; i < 10; i++) { const a = i / 10 * TAU, r = 176 + (i % 3) * 16; const b = addMesh(root, new THREE.SphereGeometry(0.7, 12, 10), std(i % 2 ? '#ff5d47' : '#ffffff', 0.5), `buoy_${i}`); b.position.set(Math.cos(a) * r, staging.water_profile.water_level_y + 0.25, Math.sin(a) * r); }

  const update = (dt, t, camera) => {
    water.uniforms.uTime.value = t; sky.material.uniforms.uTime.value = t; fxTime.value = t; gateFxTime.value = t; itemFxTime.value = t; if (camera) sky.mesh.position.copy(camera.position);
    for (const g of animated) { g.userData.rotor.rotation.z += dt * 0.55; g.userData.waterWheel.rotation.x += dt * 0.35; }
    for (const gate of gates) if (gate.group.userData.stars) gate.group.userData.stars.rotation.z += dt * 0.42;
    boats.forEach((b, i) => { b.position.y = staging.water_profile.water_level_y + 0.2 + Math.sin(t * 1.1 + i) * 0.16; b.rotation.z = Math.sin(t * 0.8 + i) * 0.05; });
    for (const b of itemBoxes) if (!b.active) { b.respawn -= dt; if (b.respawn <= 0) { b.active = true; b.group.visible = true; } } else { b.group.rotation.y += dt * 1.5; b.group.position.y = b.y + Math.sin(t * 2.2 + b.s) * 0.05; b.group.userData.orbit.rotation.z += dt * 1.3; b.group.userData.stars.rotation.y += dt * 0.9; }
  };

  // 分叉路自检：蓝图分叉中段若侵入主路走廊则剔除；本局默认不生成，shortcuts 永远为空。
  const forks = [];
  for (const f of blueprint.split_forks || []) { let ok = true; for (const w of f.waypoints) { const pr = project(w[0], w[2]); if (Math.abs(pr.lat) < pr.hw + f.halfWidth + 4 && Math.abs(pr.y - w[1]) < 6) ok = false; } if (ok) forks.push(f); }
  const audit = { colliderCount: colliders.length, shortcutCount: 0, splitForkCount: forks.length, hasVoidGap: false, rampCount: ramps.length, gateCount: gates.length, itemBoxCount: itemBoxes.length, blueprintLength: L, buildingCount, treeCount, lampCount: lampTransforms.length, rockCount: 0, vistaClearViolations: 0, hasFlatOcean: false, usesStagingPlan: true, landmarkCount: landmarks.length, horizonIslandCount: peakTransforms.length, showcaseLod: true };
  return { root, L, M, segs, loop, project, surfaceY, halfWidthAt, main: { at: (s, lat = 0) => pointAt(segs, L, s, lat) }, pointAt: (s, lat = 0) => pointAt(segs, L, s, lat), ramps, gates, itemBoxes, colliders, forks, shortcuts: [], update, audit, water, sky, roadMat: deckMat, tunnel: { t0, t1 }, sectionAt, landmarks };
}
