import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const C = (hex) => new THREE.Color(hex);
const PASS_VERT = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }';

const NAN_FRAG = /* glsl */`
  uniform sampler2D tDiffuse; uniform vec2 uTexel; varying vec2 vUv;
  bool badPix(vec4 v){ return any(isnan(v)) || any(isinf(v)); }
  void main(){
    vec4 c=texture2D(tDiffuse,vUv);
    if(badPix(c)){
      vec3 acc=vec3(0.0); float w=0.0;
      vec4 a=texture2D(tDiffuse,vUv+vec2(uTexel.x*2.0,0.0)); if(!badPix(a)){acc+=a.rgb;w+=1.0;}
      vec4 b=texture2D(tDiffuse,vUv-vec2(uTexel.x*2.0,0.0)); if(!badPix(b)){acc+=b.rgb;w+=1.0;}
      vec4 d=texture2D(tDiffuse,vUv+vec2(0.0,uTexel.y*2.0)); if(!badPix(d)){acc+=d.rgb;w+=1.0;}
      vec4 e=texture2D(tDiffuse,vUv-vec2(0.0,uTexel.y*2.0)); if(!badPix(e)){acc+=e.rgb;w+=1.0;}
      c=vec4(w>0.5?acc/w:vec3(0.55,0.65,0.78),1.0);
    }
    gl_FragColor=vec4(clamp(c.rgb,vec3(0.0),vec3(10.0)),1.0);
  }`;

const GOD_FRAG = /* glsl */`
  uniform sampler2D tDiffuse; uniform vec2 uSunUv; uniform vec3 uRayCol; uniform float uRayStrength; varying vec2 vUv;
  void main(){
    vec4 base=texture2D(tDiffuse,vUv);
    float inFrame=smoothstep(-0.12,0.15,uSunUv.x)*smoothstep(1.12,0.85,uSunUv.x)*smoothstep(-0.12,0.15,uSunUv.y)*smoothstep(1.12,0.85,uSunUv.y);
    float str=uRayStrength*inFrame;
    if(str<0.004){gl_FragColor=base;return;}
    vec2 delta=(vUv-uSunUv)*(0.36/12.0); vec2 tc=vUv; float decay=1.0; vec3 acc=vec3(0.0);
    for(int i=0;i<12;i++){ tc-=delta; if(tc.x<0.002||tc.x>0.998||tc.y<0.002||tc.y>0.998)break; vec3 s=texture2D(tDiffuse,tc).rgb; float lum=dot(s,vec3(0.299,0.587,0.114)); acc+=s*smoothstep(1.05,1.85,lum)*decay; decay*=0.88; }
    float radial=smoothstep(0.85,0.0,length(vUv-uSunUv));
    vec3 rgb=base.rgb+acc*(1.0/12.0)*uRayCol*str*radial; vec4 o=vec4(min(rgb,vec3(10.0)),1.0);
    if(any(isnan(o))||any(isinf(o)))o=vec4(base.rgb,1.0); gl_FragColor=o;
  }`;

const SPEED_FRAG = /* glsl */`
  uniform sampler2D tDiffuse; uniform float uBoostFx; uniform float uBurst; uniform vec3 uTintCol; uniform vec3 uAltCol; varying vec2 vUv;
  void main(){
    vec4 base=texture2D(tDiffuse,vUv); float fx=clamp(uBoostFx+uBurst*0.35,0.0,1.0); if(fx<0.01){gl_FragColor=base;return;}
    vec2 dir=vUv-vec2(0.5,0.52); float dist=length(dir); float edge=smoothstep(0.24,0.86,dist)*fx; vec2 span=dir*(0.095*edge); vec3 blur=base.rgb; float ws=1.0;
    for(int i=1;i<=10;i++){float w=1.0-float(i)*0.075; blur+=texture2D(tDiffuse,clamp(vUv-span*(float(i)/10.0),0.002,0.998)).rgb*w; ws+=w;}
    blur/=ws; vec2 ca=dir*(0.028*edge); float r=texture2D(tDiffuse,clamp(vUv+ca,0.002,0.998)).r; float b=texture2D(tDiffuse,clamp(vUv-ca,0.002,0.998)).b;
    vec3 col=mix(blur,vec3(r,blur.g,b),clamp(edge*0.72,0.0,0.72)); float lum=dot(col,vec3(0.2126,0.7152,0.0722)); col=mix(vec3(lum),col,1.0+0.20*edge);
    float vig=smoothstep(0.50,0.96,dist)*fx; float ang=0.5+0.5*sin(atan(dir.y,dir.x)*2.0+1.2); col=mix(col,col*0.90+mix(uTintCol,uAltCol,ang)*0.10,clamp(vig*0.34,0.0,0.34));
    vec4 o=vec4(clamp(col,vec3(0.0),vec3(12.0)),1.0); if(any(isnan(o))||any(isinf(o)))o=base; gl_FragColor=o;
  }`;

const SKY_VERT = /* glsl */`varying vec3 vDir; void main(){ vDir=normalize(position); vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position=p.xyww; }`;
const SKY_FRAG = /* glsl */`
  varying vec3 vDir; uniform float uTime,uNight,uRain,uStars,uCloudCover; uniform vec3 uSun,uZenith,uMid,uHorizon,uCloudLit,uCloudShade,uSunCol;
  float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
  float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
  float fbm(vec2 p){float a=.5,s=0.0;for(int i=0;i<5;i++){s+=a*noise(p);p*=2.03;a*=.5;}return s;}
  void main(){
    vec3 d=normalize(vDir); float h=clamp(d.y,0.0,1.0); vec3 c=mix(uHorizon,uMid,smoothstep(.01,.13,h)); c=mix(c,uZenith,smoothstep(.14,.55,h));
    float sd=max(dot(d,normalize(uSun)),0.0); float dayGlow=(1.0-uNight)*(1.0-uRain);
    vec2 uv=d.xz/(max(d.y,0.0)+.20)*.85+vec2(uTime*.008,0.0); uv+=vec2(fbm(uv*.55+3.7),fbm(uv*.55+11.9))*.55; float body=fbm(uv*.72),puff=fbm(uv*1.9+7.3); float cl=smoothstep(.18,1.08,body*.74+puff*.26)*smoothstep(.02,.11,d.y)*.30;
    float lit=smoothstep(.30,.78,fbm(uv*1.25+vec2(1.7,3.1))); vec3 cloud=mix(uCloudShade,uCloudLit,lit); cloud=mix(cloud,cloud*uSunCol,0.35*dayGlow); c=mix(c,cloud,cl*(.96-uRain*.20));
    c+=uSunCol*(pow(max(sd,.0001),16.0)*.30+pow(max(sd,.0001),220.0)*.90)*dayGlow;
    vec2 sp=d.xz/(abs(d.y)+.12)*46.0; vec2 id=floor(sp); float star=step(.985,hash(id))*smoothstep(.42,.0,length(fract(sp)-.5)); float tw=.55+.45*sin(uTime*(2.0+hash(id+3.1)*4.0)+hash(id)*6.28); c+=vec3(.82,.92,1.0)*star*tw*uStars*smoothstep(.04,.24,d.y)*(1.0-cl);
    float moon=smoothstep(.99945,.99982,sd); c+=vec3(.92,.96,1.0)*moon*uNight*(1.0-cl)*1.35; c+=vec3(.30,.42,.70)*pow(max(sd,.0001),90.0)*uNight*.35;
    if(d.y<0.0)c=uHorizon; gl_FragColor=vec4(c,1.0);
  }`;

const RAIN_VERT = /* glsl */`
  attribute float aSeed; attribute float aEnd; uniform float uTime; varying float vA;
  void main(){ vec3 p=position; p.y=mod(p.y-uTime*(26.0+aSeed*8.0),26.0)-4.0; p.xz=mod(p.xz+vec2(1.8,0.9)*uTime+32.0,64.0)-32.0; vec3 dir=normalize(vec3(0.08,-1.0,0.04)); vec4 mv0=modelViewMatrix*vec4(p,1.0); float dist=-mv0.z; float len=clamp(dist*.04,.07,.75)*(0.75+aSeed*.5); p+=dir*aEnd*len; vA=(.34+.30*aSeed)*smoothstep(2.0,7.0,dist)*(1.0-smoothstep(30.0,62.0,dist)); gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0); }`;
const RAIN_FRAG = 'varying float vA; uniform float uRain; void main(){ gl_FragColor=vec4(vec3(.84,.92,1.0),vA*uRain); }';

const SHAFT_VERT = 'varying vec3 vW; varying vec2 vUv; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }';
const SHAFT_FRAG = /* glsl */`varying vec3 vW; varying vec2 vUv; uniform float uStrength; uniform vec3 uColor; void main(){ float edge=smoothstep(0.0,.42,vUv.x)*smoothstep(1.0,.58,vUv.x); float ends=smoothstep(0.0,.2,vUv.y)*smoothstep(1.0,.55,vUv.y); float nearFade=smoothstep(20.0,44.0,length(cameraPosition-vW)); float a=edge*ends*nearFade*uStrength; if(a<.002)discard; gl_FragColor=vec4(uColor,a); }`;

const MOODS = {
  day: { label: '晴空碧海', zenith: '#2b84f6', mid: '#6bc2ff', horizon: '#d6ecff', cloudLit: '#fffdf7', cloudShade: '#a9cfea', sun: '#fff2d8', sunI: 2.3, hemiSky: '#b4e0ff', hemiGround: '#e8c298', hemiI: 1.08, fog: 0.0029, exposure: 0.90, bloom: [1.85, 0.14, 0.32], glow: 0.0, wet: 0, rain: 0, night: 0, stars: 0, cloud: 0.25, ray: 0.10, shaft: 0.055, env: 1.0, water: ['#29ebd8', '#0c74d4', 0.24, 1.15, 0.52], sunDir: [0.45, 0.72, 0.35] },
  sunset: { label: '黄金晚霞海面', zenith: '#354978', mid: '#e67e66', horizon: '#ffc785', cloudLit: '#ffd9a8', cloudShade: '#7a6688', sun: '#ffb46a', sunI: 2.35, hemiSky: '#f0a37e', hemiGround: '#6b5468', hemiI: 1.0, fog: 0.0018, exposure: 0.92, bloom: [1.55, 0.20, 0.36], glow: 0.55, wet: 0.06, rain: 0, night: 0, stars: 0, cloud: 0.42, ray: 0.16, shaft: 0.085, env: 1.0, water: ['#24b2c4', '#1c3f80', 0.28, 1.05, 0.36], sunDir: [0.72, 0.25, 0.42] },
  rain: { label: '海风骤雨碎浪', zenith: '#31465c', mid: '#5f788c', horizon: '#8fa3b2', cloudLit: '#aebcc6', cloudShade: '#4d6070', sun: '#c9d8e4', sunI: 0.34, hemiSky: '#8ea7ba', hemiGround: '#4f5a60', hemiI: 0.62, fog: 0.0086, exposure: 0.90, bloom: [1.65, 0.18, 0.35], glow: 1.9, wet: 1, rain: 1, night: 0.45, stars: 0, cloud: 1.0, ray: 0, shaft: 0, env: 1.12, water: ['#3f9aa6', '#174a73', 0.35, 1.55, 0.20], sunDir: [0.45, 0.72, 0.35] },
  night: { label: '星月灯塔夜海', zenith: '#061433', mid: '#12295c', horizon: '#27457d', cloudLit: '#6f86b8', cloudShade: '#1a2a55', sun: '#9db8ff', sunI: 0.58, hemiSky: '#334a86', hemiGround: '#1b2440', hemiI: 0.48, fog: 0.0018, exposure: 0.90, bloom: [1.25, 0.28, 0.42], glow: 2.4, wet: 0.25, rain: 0, night: 1, stars: 1, cloud: 0.12, ray: 0.04, shaft: 0.02, env: 1.18, water: ['#1f6f9a', '#0a2f6b', 0.20, 0.9, 0.16], sunDir: [-0.42, 0.58, 0.36] },
};

function patchWetRoad(material, shared) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRoadWorld;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRoadWorld=(modelMatrix*vec4(transformed,1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vRoadWorld; uniform sampler2D uReflTex; uniform vec2 uReflRes; uniform float uWetness,uRain,uTime;
      float rHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float rNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(rHash(i),rHash(i+vec2(1,0)),f.x),mix(rHash(i+vec2(0,1)),rHash(i+vec2(1,1)),f.x),f.y);}
      float rFbm(vec2 p){return rNoise(p)*.55+rNoise(mat2(.8,-.6,.6,.8)*p*2.7+4.1)*.30+rNoise(mat2(.6,.8,-.8,.6)*p*7.1+9.3)*.15;}
      vec4 rpHash4(vec2 p){return vec4(rHash(p),rHash(p+17.1),rHash(p+41.7),rHash(p+73.9));}
      vec3 prismRainRippleLayer(vec2 wp,float cellSize,float t,float seedOff){vec2 g=wp/cellSize;vec2 id=floor(g);vec2 gv=fract(g)-.5;vec3 acc=vec3(0.0);
        for(int iy=-1;iy<=1;iy++)for(int ix=-1;ix<=1;ix++){vec2 nb=vec2(float(ix),float(iy));vec4 h=rpHash4(id+nb+vec2(seedOff,seedOff*1.7));float age=fract(t*(.85+.55*h.z)+h.w);vec2 rel=gv-(nb+(h.xy-.5)*.68);float r=length(rel)*2.15;float front=.04+.86*pow(max(age,.0001),.74);float d=r-front;float width=.055+.068*age;float env=(1.0-smoothstep(.04,.94,age))*smoothstep(0.0,.045,r);float p1=d/width;float p2=(d+.11+.06*age)/(width*.83);float pulse=p1*exp(-p1*p1)+.46*p2*exp(-p2*p2);vec2 dir=rel/max(length(rel),.005);acc.xy+=dir*pulse*env*(.62+.58*h.z);acc.z+=max(0.0,-pulse)*env*(.65+.55*h.z);}return acc;}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      vec2 wetWarp=vRoadWorld.xz+vec2(rNoise(vRoadWorld.xz*.045),rNoise(vRoadWorld.zx*.045+8.0))*9.0; float wetPud=smoothstep(.26,.78,rFbm(wetWarp/14.0)*.62+rFbm(wetWarp/5.2)*.28+rFbm(wetWarp/1.8)*.10); float wetF=uWetness; diffuseColor.rgb*=mix(1.0,mix(.68,.56,wetPud),wetF);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,mix(.50,.30,wetPud),wetF);`)
      .replace('#include <opaque_fragment>', `vec3 rip=prismRainRippleLayer(vRoadWorld.xz,1.55,uTime,1.3)+.72*prismRainRippleLayer(vRoadWorld.xz,.88,uTime*1.18,7.9); vec2 screenUv=gl_FragCoord.xy/max(uReflRes,vec2(1.0)); vec2 ruv=clamp(vec2(screenUv.x,1.0-screenUv.y)+rip.xy*(.026*mix(.45,1.0,wetPud)*uRain),.002,.998); vec3 sceneRefl=texture2D(uReflTex,ruv).rgb*.34+texture2D(uReflTex,clamp(ruv+vec2(0.0,.012),.002,.998)).rgb*.22+texture2D(uReflTex,clamp(ruv-vec2(0.0,.012),.002,.998)).rgb*.22+texture2D(uReflTex,clamp(ruv+vec2(.006,.028),.002,.998)).rgb*.11+texture2D(uReflTex,clamp(ruv-vec2(.006,.028),.002,.998)).rgb*.11; sceneRefl=clamp(max(sceneRefl*.55,vec3(.05,.10,.16)*.16),vec3(0.0),vec3(.46)); float reflLum=dot(sceneRefl,vec3(.299,.587,.114)); sceneRefl=mix(vec3(reflLum),sceneRefl,.62); float reflAmt=mix(.05,.14,smoothstep(.20,.86,wetPud))*wetF; outgoingLight=mix(outgoingLight,sceneRefl,reflAmt); float nearFade=1.0-smoothstep(14.0,58.0,length(vViewPosition)); outgoingLight+=vec3(.68,.90,1.0)*rip.z*mix(.35,1.0,wetPud)*uRain*nearFade*.48;\n      #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'k19-wet-boardwalk-v3';
}

export function createAtmosphere({ renderer, scene, camera, sun, hemi, roadMat, world, vfx }) {
  const state = { mood: 'day', wet: 0, rain: 0, night: 0, stars: 0, cloud: 0.25, glow: 0, ray: 0.1, shaft: 0.055, time: 0 };
  const target = { ...MOODS.day };
  const dayEnvironment = scene.environment;
  const neonScene = new THREE.Scene(); neonScene.background = C('#03060d');
  const strip = (x, y, z, sx, sy, sz, color, intensity) => { const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), new THREE.MeshBasicMaterial({ color: C(color).multiplyScalar(intensity) })); m.position.set(x, y, z); neonScene.add(m); };
  strip(0, 9, 0, 18, 0.5, 2.2, '#dff4ff', 5); strip(-9, 3, 2, 0.5, 9, 1.2, '#00d4e8', 5); strip(9, 2, -3, 0.5, 8, 1.2, '#ff4fb8', 4.5); strip(0, 2, -10, 14, 1.0, 0.5, '#ffd026', 4); strip(0, 1, 10, 12, 0.7, 0.5, '#7aa8ff', 3.5);
  const pmrem = new THREE.PMREMGenerator(renderer); const nightEnvironment = pmrem.fromScene(neonScene, 0.04).texture; pmrem.dispose(); neonScene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });

  const skyU = { uTime: { value: 0 }, uNight: { value: 0 }, uRain: { value: 0 }, uStars: { value: 0 }, uCloudCover: { value: 0.25 }, uSun: { value: new THREE.Vector3(0.45, 0.72, 0.35).normalize() }, uZenith: { value: C(MOODS.day.zenith) }, uMid: { value: C(MOODS.day.mid) }, uHorizon: { value: C(MOODS.day.horizon) }, uCloudLit: { value: C(MOODS.day.cloudLit) }, uCloudShade: { value: C(MOODS.day.cloudShade) }, uSunCol: { value: C(MOODS.day.sun) } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1200, 32, 20), new THREE.ShaderMaterial({ uniforms: skyU, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false })); sky.name = 'atmosphere_sky'; sky.frustumCulled = false; sky.renderOrder = -100; scene.add(sky);
  if (world?.sky?.mesh) world.sky.mesh.visible = false;

  const rainGeo = new THREE.BufferGeometry(); const rp = new Float32Array(2400 * 2 * 3), rs = new Float32Array(2400 * 2), re = new Float32Array(2400 * 2);
  for (let i = 0; i < 2400; i++) { const x = (Math.random() - 0.5) * 64, y = Math.random() * 26, z = (Math.random() - 0.5) * 64, s = Math.random(); for (let j = 0; j < 2; j++) { const o = i * 2 + j; rp[o * 3] = x; rp[o * 3 + 1] = y; rp[o * 3 + 2] = z; rs[o] = s; re[o] = j; } }
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rp, 3)); rainGeo.setAttribute('aSeed', new THREE.BufferAttribute(rs, 1)); rainGeo.setAttribute('aEnd', new THREE.BufferAttribute(re, 1));
  const rainU = { uTime: { value: 0 }, uRain: { value: 0 } }; const rain = new THREE.LineSegments(rainGeo, new THREE.ShaderMaterial({ uniforms: rainU, vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG, transparent: true, depthWrite: false, fog: false })); rain.name = 'atmosphere_rain'; rain.frustumCulled = false; rain.visible = false; rain.renderOrder = 30; scene.add(rain);

  const shaftU = { uStrength: { value: 0 }, uColor: { value: C('#fff0c8') } }; const shaftMat = new THREE.ShaderMaterial({ uniforms: shaftU, vertexShader: SHAFT_VERT, fragmentShader: SHAFT_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }); const shafts = new THREE.Group(); shafts.name = 'atmo_sun_shafts';
  for (let i = 0; i < 8; i++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(12, 56), shaftMat); const a = i / 8 * Math.PI * 2 + 0.4, r = 38 + (i % 4) * 19; m.position.set(Math.cos(a) * r, 18 + (i % 3) * 5, Math.sin(a) * r); m.rotation.set(0.18, -a + Math.PI / 2, 0.42); m.castShadow = false; m.receiveShadow = false; m.raycast = () => {}; m.userData.noContactShadow = true; shafts.add(m); } scene.add(shafts);

  const reflRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true }); reflRT.texture.generateMipmaps = false;
  const reflCam = new THREE.PerspectiveCamera(); const emptyRefl = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); emptyRefl.needsUpdate = true;
  const shared = { uReflTex: { value: reflRT.texture }, uReflRes: { value: new THREE.Vector2(4, 4) }, uWetness: { value: 0 }, uRain: { value: 0 }, uTime: { value: 0 } };
  if (roadMat) patchWetRoad(roadMat, shared);
  const hidden = []; scene.traverse((o) => { if (!o.isMesh && !o.isPoints && !o.isLine) return; const n = o.name || ''; if (/^(road_main|road_shoulder|soffit_deck|bridge_skirt|boardwalk_pilings|piling_foam|atmosphere_rain|atmo_sun_shafts|start_checker|boost_gate_(flow_ring|tide_film|stars))/.test(n)) hidden.push(o); });

  const glowMats = []; const seen = new Set(); scene.traverse((o) => { if (!o.isMesh) return; const mats = Array.isArray(o.material) ? o.material : [o.material]; for (const m of mats) { if (!m || seen.has(m) || !m.emissive) continue; const tag = `${o.name} ${m.name}`.toLowerCase(); if (!/emissive|bulb|window_glow|neon/.test(tag) || /itembox|gift|baked/.test(tag)) continue; seen.add(m); m.userData.baseGlow = m.emissiveIntensity; glowMats.push(m); } });
  for (const m of glowMats) if (!(m.userData.baseGlow > 0)) m.userData.baseGlow = 1;

  const composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));
  const nanPass = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) } }, vertexShader: PASS_VERT, fragmentShader: NAN_FRAG }); nanPass.name = 'nanGuardPass'; composer.addPass(nanPass);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.14, 0.32, 1.85); composer.addPass(bloomPass);
  const godPass = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uSunUv: { value: new THREE.Vector2(0.5, 0.5) }, uRayCol: { value: C('#fff1cf') }, uRayStrength: { value: 0.1 } }, vertexShader: PASS_VERT, fragmentShader: GOD_FRAG }); godPass.name = 'godRayPass'; composer.addPass(godPass);
  const speedFilterPass = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uBoostFx: { value: 0 }, uBurst: { value: 0 }, uTintCol: { value: C('#00d4e8') }, uAltCol: { value: C('#ffb703') } }, vertexShader: PASS_VERT, fragmentShader: SPEED_FRAG }); speedFilterPass.name = 'speedFilterPass'; composer.addPass(speedFilterPass); composer.addPass(new OutputPass());
  let fx = 0, burst = 0; const tmp = new THREE.Vector3(), fwd = new THREE.Vector3(), sunWorld = new THREE.Vector3(), db = new THREE.Vector2(); const waterBase = { shallow: world?.water?.uniforms?.uShallow?.value?.clone(), deep: world?.water?.uniforms?.uDeep?.value?.clone(), amp: world?.water?.uniforms?.uAmp?.value ?? 0.24, flow: world?.water?.uniforms?.uFlow?.value ?? 1.15, caustics: world?.water?.uniforms?.uCaustics?.value ?? 0.5 };
  const col = { zenith: C(MOODS.day.zenith), mid: C(MOODS.day.mid), horizon: C(MOODS.day.horizon), cloudLit: C(MOODS.day.cloudLit), cloudShade: C(MOODS.day.cloudShade), sun: C(MOODS.day.sun), hemiSky: C(MOODS.day.hemiSky), hemiGround: C(MOODS.day.hemiGround), waterShallow: C(MOODS.day.water[0]), waterDeep: C(MOODS.day.water[1]) };
  const applyWater = (k) => { const w = world?.water?.uniforms; if (!w) return; w.uShallow.value.copy(waterBase.shallow).lerp(col.waterShallow, k); w.uDeep.value.copy(waterBase.deep).lerp(col.waterDeep, k); w.uAmp.value = THREE.MathUtils.lerp(waterBase.amp, target.water[2], k); w.uFlow.value = THREE.MathUtils.lerp(waterBase.flow, target.water[3], k); w.uCaustics.value = THREE.MathUtils.lerp(waterBase.caustics, target.water[4], k); w.uSunDir.value.lerp(tmp.fromArray(target.sunDir).normalize(), k).normalize(); };

  function setMood(id) { state.mood = MOODS[id] ? id : 'day'; Object.assign(target, MOODS[state.mood]); const nightish = state.mood === 'night' || state.mood === 'rain'; scene.environment = nightish ? nightEnvironment : dayEnvironment; scene.environmentIntensity = target.env; if (roadMat) roadMat.envMapIntensity = nightish ? 0.16 : 0.62; return target.label; }
  function update(dt, focus) {
    const k = Math.min(1, dt * 3.5); state.time += dt; state.wet += (target.wet - state.wet) * k; state.rain += (target.rain - state.rain) * k; state.night += (target.night - state.night) * k; state.stars += (target.stars - state.stars) * k; state.cloud += (target.cloud - state.cloud) * k; state.glow += (target.glow - state.glow) * k; state.ray += (target.ray - state.ray) * k; state.shaft += (target.shaft - state.shaft) * k;
    col.zenith.lerp(C(target.zenith), k); col.mid.lerp(C(target.mid), k); col.horizon.lerp(C(target.horizon), k); col.cloudLit.lerp(C(target.cloudLit), k); col.cloudShade.lerp(C(target.cloudShade), k); col.sun.lerp(C(target.sun), k); col.hemiSky.lerp(C(target.hemiSky), k); col.hemiGround.lerp(C(target.hemiGround), k); col.waterShallow.lerp(C(target.water[0]), k); col.waterDeep.lerp(C(target.water[1]), k);
    skyU.uZenith.value.copy(col.zenith); skyU.uMid.value.copy(col.mid); skyU.uHorizon.value.copy(col.horizon); skyU.uCloudLit.value.copy(col.cloudLit); skyU.uCloudShade.value.copy(col.cloudShade); skyU.uSunCol.value.copy(col.sun); skyU.uNight.value = state.night; skyU.uRain.value = state.rain; skyU.uStars.value = state.stars; skyU.uCloudCover.value = state.cloud; skyU.uTime.value = state.time; skyU.uSun.value.lerp(tmp.fromArray(target.sunDir).normalize(), k).normalize();
    scene.background.copy(col.horizon); scene.fog.color.copy(col.horizon); scene.fog.density += (target.fog - scene.fog.density) * k; sun.color.copy(col.sun); sun.intensity += (target.sunI - sun.intensity) * k; hemi.color.copy(col.hemiSky); hemi.groundColor.copy(col.hemiGround); hemi.intensity += (target.hemiI - hemi.intensity) * k; renderer.toneMappingExposure += (target.exposure - renderer.toneMappingExposure) * k;
    bloomPass.threshold += (target.bloom[0] - bloomPass.threshold) * k; bloomPass.strength += (target.bloom[1] - bloomPass.strength) * k; bloomPass.radius += (target.bloom[2] - bloomPass.radius) * k; for (const m of glowMats) m.emissiveIntensity = m.userData.baseGlow * Math.max(0.02, state.glow / 1.25);
    shared.uWetness.value = state.wet; shared.uRain.value = state.rain; shared.uTime.value = state.time; rainU.uTime.value = state.time; rainU.uRain.value = state.rain; rain.visible = state.rain > 0.01; shaftU.uStrength.value = 0; shafts.visible = false; applyWater(k);
    sky.position.copy(camera.position); rain.position.copy(camera.position); shafts.position.set(focus.x, focus.y, focus.z); burst = Math.max(0, burst - dt * 2.6); speedFilterPass.uniforms.uBurst.value = burst;
  }
  function renderReflection(focusY) { if (state.rain < 0.02) return; const mirrorY = Math.min(focusY, camera.position.y - 0.15); camera.getWorldDirection(fwd); reflCam.fov = camera.fov; reflCam.aspect = camera.aspect; reflCam.near = camera.near; reflCam.far = camera.far; reflCam.updateProjectionMatrix(); reflCam.position.set(camera.position.x, 2 * mirrorY - camera.position.y, camera.position.z); reflCam.up.set(0, 1, 0); reflCam.lookAt(camera.position.x + fwd.x * 20, 2 * mirrorY - (camera.position.y + fwd.y * 20), camera.position.z + fwd.z * 20); reflCam.updateMatrixWorld();
    const vis = hidden.map((o) => o.visible); hidden.forEach((o) => { o.visible = false; }); const shadows = renderer.shadowMap.enabled; renderer.shadowMap.enabled = false; renderer.getDrawingBufferSize(db); shared.uReflRes.value.copy(db); shared.uReflTex.value = emptyRefl; const rt = renderer.getRenderTarget(); renderer.setRenderTarget(reflRT); renderer.clear(); renderer.render(scene, reflCam); renderer.setRenderTarget(rt); shared.uReflTex.value = reflRT.texture; renderer.shadowMap.enabled = shadows; hidden.forEach((o, i) => { o.visible = vis[i]; }); }
  function render(dt, focusY = 0) {
    update(dt, tmp.set(camera.position.x, focusY, camera.position.z)); renderReflection(focusY);
    sunWorld.copy(skyU.uSun.value).multiplyScalar(1000).add(camera.position).project(camera); godPass.uniforms.uSunUv.value.set(sunWorld.x * 0.5 + 0.5, sunWorld.y * 0.5 + 0.5); godPass.uniforms.uRayStrength.value = 0; composer.render(dt);
  }
  function resize(w, h) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); renderer.getDrawingBufferSize(db); reflRT.setSize(Math.max(2, Math.floor(db.x / 2)), Math.max(2, Math.floor(db.y / 2))); nanPass.uniforms.uTexel.value.set(1 / Math.max(1, db.x), 1 / Math.max(1, db.y)); }
  resize(window.innerWidth, window.innerHeight);
  return { composer, bloomPass, speedFilterPass, godPass, nanPass, state, setMood, update, render, resize, get mood() { return state.mood; }, setSpeedFx(level, isNitro = false, impact = 0) { fx += (Math.min(1, Math.max(0, level)) - fx) * 0.16; burst = Math.max(burst, Math.min(1, impact)); speedFilterPass.uniforms.uBoostFx.value = fx; speedFilterPass.uniforms.uBurst.value = burst; speedFilterPass.uniforms.uTintCol.value.set(isNitro ? '#7ef9ff' : '#00d4e8'); speedFilterPass.uniforms.uAltCol.value.set(isNitro ? '#ffb703' : '#ffffff'); }, clearSpeedFx() { fx = 0; burst = 0; speedFilterPass.uniforms.uBoostFx.value = 0; speedFilterPass.uniforms.uBurst.value = 0; }, dispose() { reflRT.dispose(); nightEnvironment.dispose(); sky.geometry.dispose(); sky.material.dispose(); rainGeo.dispose(); rain.material.dispose(); } };
}
