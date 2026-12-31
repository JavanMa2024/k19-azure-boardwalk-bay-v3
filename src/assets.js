import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const C = (hex) => new THREE.Color(hex);
const WHEEL_R = 0.25;
const KART_LENGTH = 2.75;
const KART_CALIBRATION = {
  // 轴位与轮距来自 scene_blueprint 的四视图实测校准；轮距过大会让轮胎外侧插入轮眉内壁。
  kart_body_1: { halfTrack: 0.546, frontHalfTrack: 0.546, rearHalfTrack: 0.546, frontZ: 0.889, rearZ: -0.596, bodyClear: 0.145 },
  kart_body_2: { halfTrack: 0.603, frontHalfTrack: 0.603, rearHalfTrack: 0.603, frontZ: 0.678, rearZ: -0.807, bodyClear: 0.145 },
  kart_body_3: { halfTrack: 0.655, frontHalfTrack: 0.655, rearHalfTrack: 0.655, frontZ: 0.918, rearZ: -0.567, bodyClear: 0.145 }
};

function prepMaterial(m) {
  if (!m || m.userData.__k19Prepared) return m;
  m.userData.__k19Prepared = true;
  // 记录原始透明语义，供道具礼盒在关闭 transmission 后恢复安全的卡通半透明外壳。
  m.userData.__k19HadTransmission = typeof m.transmission === 'number' && m.transmission > 0;
  m.userData.__k19WasTransparent = m.transparent === true;
  if (typeof m.transmission === 'number' && m.transmission > 0) {
    m.transmission = 0; m.thickness = 0; m.transparent = false; m.opacity = 1; m.depthWrite = true;
  }
  if (m.transparent && m.depthWrite) m.depthWrite = false;
  m.shadowSide = THREE.FrontSide;
  if (m.metalnessMap) {
    m.metalness = Math.min(m.metalness ?? 1, 0.96);
    m.envMapIntensity = Math.max(m.envMapIntensity ?? 1, 1.85);
  }
  if (m.roughnessMap) m.roughness = 1;
  if (m.map) m.map.anisotropy = 8;
  return m;
}

function prepObject(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach(prepMaterial);
  });
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (Number.isFinite(box.min.y)) { root.position.y -= box.min.y; root.updateMatrixWorld(true); }
  return root;
}

function cloneModel(model) {
  const c = model.clone(true);
  c.position.set(0, 0, 0); c.rotation.set(0, 0, 0); c.scale.set(1, 1, 1);
  return c;
}

function measure(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  return { box, size: box.getSize(new THREE.Vector3()), center: box.getCenter(new THREE.Vector3()) };
}

function scanArchFit(source, scale, fallback) {
  const bins = new Map(), sampleVerts = [], v = new THREE.Vector3();
  source.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(source); const rawMinY = box.min.y, cz = (box.min.z + box.max.z) / 2, cx = (box.min.x + box.max.x) / 2, L = box.max.z - box.min.z;
  source.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const pos = o.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / 18000));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      const ax = Math.abs(v.x - cx), y0 = v.y - rawMinY, z0 = v.z - cz, bk = Math.round(z0 * 20);
      let b = bins.get(bk); if (!b) { b = { z: bk / 20, maxX: 0, outerMinY: 9 }; bins.set(bk, b); }
      if (ax > b.maxX) b.maxX = ax;
      if (y0 >= 0 && y0 <= 0.65) sampleVerts.push(ax, y0, bk);
    }
  });
  for (let i = 0; i < sampleVerts.length; i += 3) { const b = bins.get(sampleVerts[i + 2]); if (b && sampleVerts[i] >= b.maxX - 0.10 && sampleVerts[i + 1] < b.outerMinY) b.outerMinY = sampleVerts[i + 1]; }
  const sortedBins = [...bins.values()].sort((a, b) => a.z - b.z);
  const detectArch = (zLo, zHi) => {
    let best = null;
    // 模型源单位约为成品车的 1/2.5；拱顶阈值必须换算到成品尺度，否则真实拱顶会被误判为“无轮拱”。
    const minRoofScaled = 0.16;
    for (const b of sortedBins) if (b.z >= zLo && b.z <= zHi && b.outerMinY < 1.5 && (!best || b.outerMinY > best.outerMinY)) best = b;
    if (!best || best.outerMinY * scale < minRoofScaled) return null;
    const th = best.outerMinY * 0.45; let zL = best.z, zR = best.z;
    for (let z = best.z; z >= best.z - 0.36; z -= 0.05) { const b = bins.get(Math.round(z * 20)); if (b && b.outerMinY >= th) zL = b.z; else break; }
    for (let z = best.z; z <= best.z + 0.36; z += 0.05) { const b = bins.get(Math.round(z * 20)); if (b && b.outerMinY >= th) zR = b.z; else break; }
    return { z: cz + (zL + zR) * 0.5, roofY: best.outerMinY, halfSpan: Math.max(0.21, (zR - zL) * 0.5 + 0.035), fenderOuterX: best.maxX };
  };
  const frontArch = detectArch(0.20 * L, 0.34 * L), rearArch = detectArch(-0.34 * L, -0.20 * L);
  if (!frontArch || !rearArch) return { ...fallback, detected: false };
  // 扫描值是源模型米制；先换算到“车身包围盒居中并统一缩放”后的装配坐标。
  const minRoof = Math.min(frontArch.roofY, rearArch.roofY) * scale, minSpan = Math.min(frontArch.halfSpan, rearArch.halfSpan) * scale;
  const wheelRadius = Math.max(0.225, Math.min(0.275, Math.min(minSpan * 0.90, minRoof * 0.94)));
  const wheelThick = wheelRadius * 2 * 0.37;
  let bodyClear = Math.max(0.065, Math.min(0.145, wheelRadius * 2 - minRoof + 0.026));
  let frontHalfTrack = Math.max(0.42, frontArch.fenderOuterX * scale - wheelThick * 0.5 - 0.012);
  let rearHalfTrack = Math.max(0.44, rearArch.fenderOuterX * scale - wheelThick * 0.5 - 0.012);
  // 3D 实测微调：轮胎顶面或内侧与真实车身顶点仍有轻微交叠时，按厘米步长消除穿插。
  for (let step = 0; step < 4; step++) {
    let topHit = 0, sideHit = 0;
    for (const [hx, hz] of [[frontHalfTrack, frontArch.z - cz], [rearHalfTrack, rearArch.z - cz]]) {
      for (let i = 0; i < sampleVerts.length; i += 3) {
        const vx = sampleVerts[i] * scale, vy = sampleVerts[i + 1] * scale + bodyClear, vz = bins.get(sampleVerts[i + 2]).z * scale;
        if (Math.abs(vx - hx) < wheelThick * 0.5 + 0.008 && Math.hypot(vy - wheelRadius, vz - hz) < wheelRadius + 0.012) {
          if (vy > wheelRadius * 1.45) topHit++; else sideHit++;
        }
      }
    }
    if (!topHit && !sideHit) break;
    if (topHit) bodyClear = Math.min(0.175, bodyClear + 0.012);
    if (sideHit) { frontHalfTrack += 0.014; rearHalfTrack += 0.014; }
  }
  return {
    frontZ: (frontArch.z - cz) * scale, rearZ: (rearArch.z - cz) * scale,
    frontHalfTrack, rearHalfTrack, halfTrack: Math.max(frontHalfTrack, rearHalfTrack),
    wheelRadius, wheelThick, bodyClear, detected: true
  };
}

function resolveWheelFit(source, scale, reference, fit) {
  // 用运行版车身全部真实顶点做最终 3D 净空求解；不能用抽样扫描结果覆盖美术总监校准值。
  const verts = []; const v = new THREE.Vector3(); source.updateMatrixWorld(true);
  source.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      verts.push((v.x - reference.center.x) * scale, (v.y - reference.box.min.y) * scale, (v.z - reference.center.z) * scale);
    }
  });
  const radius = fit.wheelRadius, halfT = fit.wheelThick * 0.5 + 0.008, radial = radius + 0.012;
  const hits = (hx, hz, clear) => {
    let count = 0;
    for (let i = 0; i < verts.length; i += 3) {
      if (Math.abs(Math.abs(verts[i]) - hx) >= halfT) continue;
      if (Math.hypot(verts[i + 1] + clear - radius, verts[i + 2] - hz) < radial) count++;
    }
    return count;
  };
  // scanArchFit 返回的轴位已经以车身包围盒中心为原点；这里绝不能再次减去源中心。
  // 二次求解只允许在真实轮拱中心附近微调，禁止 ±0.20m 的大范围搜索误把保险杠当轮拱。
  let best = null;
  const solveAxle = (baseX, baseZ, clear) => {
    let winner = null;
    for (let dz = -0.06; dz <= 0.0601; dz += 0.01) {
      for (let dx = 0; dx <= 0.08; dx += 0.01) {
        const x = baseX + dx, z = baseZ + dz, count = hits(x, z, clear);
        const score = Math.abs(dz) + dx * 1.6 + count * 0.02;
        if (!winner || score < winner.score) winner = { x, z, count, score };
      }
    }
    return winner;
  };
  // 拱顶净空由 scanArchFit 的黄金间隙公式锁定；最终求解只微调轴位，不再抬升底盘，
  // 否则会把轮胎顶到轮拱顶的空隙重新拉大到 14cm 以上。
  const clear = fit.bodyClear;
  const front = solveAxle(fit.frontHalfTrack, fit.frontZ, clear);
  const rear = solveAxle(fit.rearHalfTrack, fit.rearZ, clear);
  best = { front, rear, clear, score: front.score + rear.score };
  return {
    ...fit, frontZ: best.front.z, rearZ: best.rear.z,
    frontHalfTrack: best.front.x, rearHalfTrack: best.rear.x, halfTrack: Math.max(best.front.x, best.rear.x),
    bodyClear: best.clear, penetrationHits: best.front.count + best.rear.count
  };
}

function makeWheel(source, side, showcaseSource, radius = WHEEL_R, thickness = 0.18) {
  const steer = new THREE.Group();
  const roll = new THREE.Group();
  roll.name = 'wheel_roll';
  const face = new THREE.Group();
  const build = (src) => {
    // 保留 GLB 根节点原有旋转/平移，只在外层做精确缩放与包围盒归中。
    const raw = src.clone(true);
    const rawSize = measure(raw).size; const diameter = Math.max(rawSize.x, rawSize.y);
    const holder = new THREE.Group(); holder.add(raw);
    // 轮径一步精确；轮厚按轮拱净宽收敛，避免厚胎侧面插入翼子板。
    holder.scale.set((radius * 2) / diameter, (radius * 2) / diameter, thickness / rawSize.z);
    const scaled = measure(holder);
    holder.position.sub(scaled.center);
    return holder;
  };
  const runtime = build(source);
  const showcase = build(showcaseSource || source);
  showcase.visible = false;
  // wheel_1 的轮轴为源 Z；旋转后轮轴对齐车辆 X，-Z 轮毂面朝外。
  face.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
  face.add(runtime, showcase); roll.add(face); steer.add(roll);
  steer.userData.parts = { runtime, showcase };
  return { steer, roll };
}

function buildBody(source, scale, bodyClear, reference) {
  const body = source.clone(true);
  const holder = new THREE.Group(); holder.add(body); holder.scale.setScalar(scale);
  // 运行版与展示版必须共享同一源坐标原点，避免高模包围盒中心偏移造成四轮错位。
  holder.position.set(-reference.center.x * scale, bodyClear - reference.box.min.y * scale, -reference.center.z * scale);
  return holder;
}

/** 载入全部运行版与主菜单展示版 GLB。 */
export async function createAssetLibrary(onProgress = () => {}) {
  const assembly = await fetch('./assembly.json').then((r) => r.json());
  const loader = new GLTFLoader();
  const entries = Object.values(assembly);
  let done = 0;
  const loaded = await Promise.all(entries.map(async (m) => {
    const g = await loader.loadAsync(`./${m.file}`);
    const model = prepObject(g.scene);
    let showcase = null;
    if (m.showcase_file) {
      const sg = await loader.loadAsync(`./${m.showcase_file}`);
      showcase = prepObject(sg.scene);
    }
    done++; onProgress(done / entries.length, m.id);
    return [m.id, { def: m, model, showcase, size: measure(model).size }];
  }));
  const models = Object.fromEntries(loaded);
  const get = (id) => { if (!models[id]) throw new Error(`缺少模型 ${id}`); return models[id]; };

  function instantiateBatch(id, transforms, parent) {
    const src = get(id).model;
    const meshes = []; src.updateMatrixWorld(true);
    src.traverse((o) => { if (o.isMesh) meshes.push(o); });
    const group = new THREE.Group(); group.name = `batch_${id}`;
    for (const mesh of meshes) {
      const im = new THREE.InstancedMesh(mesh.geometry, mesh.material, transforms.length);
      const local = new THREE.Matrix4(); const world = new THREE.Matrix4();
      transforms.forEach((t, i) => {
        const pos = t.position || new THREE.Vector3();
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, t.yaw || 0, 0));
        const s = t.scale || 1; const sc = typeof s === 'number' ? new THREE.Vector3(s, s, s) : s;
        world.compose(pos, q, sc); local.multiplyMatrices(world, mesh.matrixWorld); im.setMatrixAt(i, local);
      });
      im.instanceMatrix.needsUpdate = true; im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
      im.name = `inst_${id}_${mesh.name || meshes.indexOf(mesh)}`; group.add(im);
    }
    parent.add(group); return group;
  }

  return { assembly, models, get, clone: (id) => cloneModel(get(id).model), size: (id) => get(id).size.clone(), instantiateBatch };
}

/** 人车一体 GLB + 四只独立车轮；全部挂在 pivot 下供特技整体旋转。 */
export function createKartRig(kartDef, driverDef, assets) {
  const bodyAsset = assets.get(kartDef.id); const wheelAsset = assets.get('wheel_1');
  const cal = KART_CALIBRATION[kartDef.id] || KART_CALIBRATION.kart_body_1;
  const scale = KART_LENGTH / bodyAsset.def.anchors.size[2];
  let fit = scanArchFit(bodyAsset.model, scale, { ...cal, frontHalfTrack: cal.frontHalfTrack ?? cal.halfTrack, rearHalfTrack: cal.rearHalfTrack ?? cal.halfTrack, wheelRadius: WHEEL_R, wheelThick: 0.18, bodyClear: cal.bodyClear ?? 0.105 });
  const wheelRadius = fit.wheelRadius; const wheelThick = fit.wheelThick;
  const root = new THREE.Group(); root.name = `kart_${kartDef.id}`;
  const pivot = new THREE.Group(); pivot.name = 'rig_pivot'; pivot.position.y = wheelRadius + 0.34; root.add(pivot);
  const bodyGroup = new THREE.Group(); bodyGroup.name = 'bodyGroup'; bodyGroup.position.y = -pivot.position.y; pivot.add(bodyGroup);
  const bodyReference = measure(bodyAsset.model);
  fit = resolveWheelFit(bodyAsset.model, scale, bodyReference, fit);
  const bodyClear = fit.bodyClear;
  // KART_CALIBRATION 的轴位已经是“车身包围盒居中后”的装配坐标；不可再次减去源中心，
  // 否则后轴会被错误前移并让轮胎穿入轮拱尾部。检测失败时直接采用美术总监校准值。
  const runtimeBody = buildBody(bodyAsset.model, scale, bodyClear, bodyReference);
  const showcaseBody = buildBody(bodyAsset.showcase || bodyAsset.model, scale, bodyClear, bodyReference);
  runtimeBody.name = 'body_runtime'; showcaseBody.name = 'body_showcase'; showcaseBody.visible = false;
  bodyGroup.add(runtimeBody, showcaseBody);

  const wheels = []; const frontSteerPivots = [];
  const wheelSteers = [];
  const specs = [[-fit.frontHalfTrack, fit.frontZ, 'wheel_fl'], [fit.frontHalfTrack, fit.frontZ, 'wheel_fr'], [-fit.rearHalfTrack, fit.rearZ, 'wheel_rl'], [fit.rearHalfTrack, fit.rearZ, 'wheel_rr']];
  specs.forEach(([x, z, name], i) => {
    const w = makeWheel(wheelAsset.model, x > 0 ? 1 : -1, wheelAsset.showcase, wheelRadius, wheelThick);
    w.steer.name = `steer_${name.slice(-2)}`; w.roll.name = name; w.steer.position.set(x, wheelRadius - pivot.position.y, z);
    pivot.add(w.steer); wheelSteers.push(w.steer); wheels.push(w.roll); if (i < 2) frontSteerPivots.push(w.steer);
  });
  // 轮心低位金属轴，完全埋在车底。
  const axleMat = new THREE.MeshStandardMaterial({ color: '#8b9299', roughness: 0.34, metalness: 0.9 });
  for (const z of [fit.frontZ, fit.rearZ]) {
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, fit.halfTrack * 2 - 0.2, 10), axleMat);
    axle.rotation.z = Math.PI / 2; axle.position.set(0, wheelRadius - pivot.position.y, z); axle.name = 'low_axle'; pivot.add(axle);
  }
  let lod = 'runtime';
  const setLod = (next) => {
    lod = next === 'showcase' ? 'showcase' : 'runtime';
    runtimeBody.visible = lod === 'runtime'; showcaseBody.visible = lod === 'showcase';
    wheelSteers.forEach((steer) => { steer.userData.parts.runtime.visible = lod === 'runtime'; steer.userData.parts.showcase.visible = lod === 'showcase'; });
  };
  const dim = { halfLen: KART_LENGTH / 2, halfTrack: fit.halfTrack, frontHalfTrack: fit.frontHalfTrack, rearHalfTrack: fit.rearHalfTrack, frontZ: fit.frontZ, rearZ: fit.rearZ, bodyHalfW: 0.68, wheelRadius, wheelThick, groundClearance: bodyClear, archDetected: fit.detected };
  root.userData.assetSlot = kartDef.id; root.userData.driver = driverDef.id;
  root.userData.fitDebug = { frontZ: fit.frontZ, rearZ: fit.rearZ, frontHalfTrack: fit.frontHalfTrack, rearHalfTrack: fit.rearHalfTrack, wheelRadius, bodyClear, detected: fit.detected };
  return { root, pivot, bodyGroup, driverGroup: null, wheels, wheelRadius, frontSteerPivots, dim, setLod, get lod() { return lod; } };
}

/** 兼容旧场景调用：直接返回混元 Hero 地标。 */
export function createLandmarkPlaceholder(def, assets) {
  if (!assets) { const g = new THREE.Group(); g.name = def.id; return g; }
  const g = assets.clone(def.id); g.name = def.id; return g;
}

export const assetColors = { coral: C('#ff5d47'), ivory: C('#fff4e2'), gold: C('#ffd026') };
