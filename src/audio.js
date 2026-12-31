// S08 音频：CC0 采样 + Web Audio 动态配乐/引擎/漂移/海港环境声。
// 所有 AudioParam 写入均经过有限数校验，避免 NaN 导致整条音频图失效。

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const finite = (x, fallback = 0) => (Number.isFinite(x) ? x : fallback);
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
const MUTE_KEY = 'k19_audio_muted';

const FILES = {
  perfect_start: ['perfect_start_1.ogg', 'perfect_start_2.ogg'],
  ui_click: ['ui_click_1.ogg', 'ui_click_2.ogg'],
  item_hit: ['item_hit_1.ogg', 'item_hit_2.ogg'],
  warning_alert: ['warning_alert_1.ogg', 'warning_alert_2.wav'],
  bgm_victory: ['bgm_victory.ogg'],
  bgm_defeat: ['bgm_defeat.ogg'],
  wall_bump: ['wall_bump_1.wav', 'wall_bump_2.wav'],
  item_pickup: ['item_pickup_1.wav', 'item_pickup_2.wav'],
  shield_reflect: ['shield_reflect.wav'],
  drift_slide: ['drift_slide.wav'],
  nitro_burst: ['nitro_burst.wav'],
  ramp_jump: ['ramp_jump.wav'],
  ramp_land: ['ramp_land.wav'],
  ui_hover: ['ui_hover.wav'],
  ui_confirm: ['ui_confirm.wav'],
  ui_back: ['ui_back.wav'],
  checkpoint_lap: ['checkpoint_lap.wav'],
  item_zap: ['item_zap_1.ogg', 'item_zap_2.ogg'],
};

const N = null;
const motif = (rows) => rows.map((r) => r.slice());
const repeat = (row, count) => Array.from({ length: count }, () => row.slice());
const MENU_MELODY = motif([
  [74, N, 78, N, 81, N, 78, 80, N, 81, N, 78, 76, N, 73, N],
  [74, N, 78, N, 81, N, 85, N, 83, N, 81, N, 78, N, N, N],
  [76, N, 80, N, 83, N, 80, 81, N, 83, N, 80, 78, N, 76, N],
  [78, N, 81, N, 85, N, 88, N, 86, N, 85, N, 81, N, N, N],
  [74, N, 78, N, 81, N, 78, 80, N, 81, N, 85, 86, N, 85, N],
  [83, N, 81, N, 78, N, 81, N, 80, N, 78, N, 76, N, 74, N],
  [76, N, 80, N, 83, N, 86, N, 85, N, 83, N, 80, N, 78, N],
  [81, N, 85, N, 88, N, 90, N, 88, N, 85, N, 86, N, N, N],
]);
const RACE_A = [
  [74, N, 74, 78, N, 81, N, 78, 74, N, 76, 78, N, 81, 83, N],
  [81, N, 78, N, 74, 78, N, 81, 83, N, 81, N, 78, N, 76, N],
  [76, N, 76, 80, N, 83, N, 80, 76, N, 78, 80, N, 83, 85, N],
  [83, N, 80, N, 76, 80, N, 83, 85, N, 86, N, 88, N, 85, N],
];
const RACE_B = [
  [86, N, 85, N, 81, N, 78, N, 81, 83, N, 85, N, 83, 81, N],
  [90, N, 88, N, 85, N, 81, N, 83, 85, N, 88, N, 90, N, N],
  [88, N, 86, N, 83, N, 80, N, 83, 85, N, 86, N, 88, N, N],
  [93, N, 90, N, 88, N, 85, N, 88, 90, N, 93, N, 95, N, N],
];
const RACE_MELODY = motif([...repeat(RACE_A[0], 1), ...repeat(RACE_A[1], 1), ...repeat(RACE_A[2], 1), ...repeat(RACE_A[3], 1), ...repeat(RACE_A[0], 1), ...repeat(RACE_A[1], 1), ...repeat(RACE_A[2], 1), ...repeat(RACE_A[3], 1), ...repeat(RACE_B[0], 1), ...repeat(RACE_B[1], 1), ...repeat(RACE_B[2], 1), ...repeat(RACE_B[3], 1), ...repeat(RACE_B[0], 1), ...repeat(RACE_B[1], 1), ...repeat(RACE_B[2], 1), ...repeat(RACE_B[3], 1)]);
const MENU_CHORDS = [[50, 57, 62, 66], [50, 56, 59, 64], [55, 59, 62, 66], [57, 61, 64, 69], [50, 57, 62, 66], [50, 56, 59, 64], [55, 59, 62, 67], [57, 61, 64, 69]];
const RACE_CHORDS = [[50, 57, 62, 66], [47, 54, 59, 62], [43, 50, 55, 59], [45, 52, 57, 61], [50, 57, 62, 66], [47, 54, 59, 62], [43, 50, 55, 59], [45, 52, 57, 61], [55, 59, 62, 66], [57, 61, 64, 69], [59, 62, 66, 71], [62, 66, 69, 74], [55, 59, 62, 66], [57, 61, 64, 69], [59, 62, 66, 71], [62, 66, 69, 74]];
const SONGS = {
  menu: { bpm: 112, melody: MENU_MELODY, chords: MENU_CHORDS, bars: 8, lead: 'steel', bass: [0, N, N, 0, N, 0, N, N, 0, N, N, 0, N, 0, 7, N], kick: [1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0], snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1], hat: [1, 0, 1, 1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 1], arp: false },
  race: { bpm: 136, melody: RACE_MELODY, chords: RACE_CHORDS, bars: 16, lead: 'steel', bass: [0, N, 0, N, 12, N, 0, N, 0, N, 7, N, 12, N, 0, 7], kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0], snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0], hat: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], arp: true },
};

export function createAudio({ getPhase = () => 'menu' } = {}) {
  let ctx = null; let master = null; let bgmGain = null; let bgmFilter = null; let sfxGain = null; let engineGain = null; let driftGain = null; let envGain = null;
  let muted = localStorage.getItem(MUTE_KEY) === '1'; let phase = getPhase(); let songId = null; let songBuses = {}; let scheduler = null; let nextTime = 0; let step = 0; let raceBpm = SONGS.race.bpm;
  let buffers = {}; let loading = null; let noiseBuffer = null; let driftSample = null; let driftNoise = null; let driftBand = null; let engine = null; let ocean = null;
  let lastTier = 0; let wasDrifting = false; let wallAt = -10; let scrapeAt = -10; let alertUntil = 0; let plankDistance = 0; let gullAt = 0; let clock = 0; let lastPlayer = null; let lastRank = 1; let resultSource = null; let disposed = false;

  const safe = (param, value, tc = 0.03) => { if (!param || !Number.isFinite(value)) return; param.setTargetAtTime(value, ctx.currentTime, tc); };
  const now = () => (ctx ? ctx.currentTime : 0);

  function makeNoise() {
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = noiseBuffer.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  function loopNoise() { const s = ctx.createBufferSource(); s.buffer = noiseBuffer; s.loop = true; s.start(); return s; }

  function buildGraph() {
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.9; master.connect(ctx.destination);
    bgmFilter = ctx.createBiquadFilter(); bgmFilter.type = 'lowpass'; bgmFilter.frequency.value = 18000; bgmFilter.Q.value = 0.5; bgmGain = ctx.createGain(); bgmGain.gain.value = 0; bgmFilter.connect(bgmGain); bgmGain.connect(master);
    sfxGain = ctx.createGain(); sfxGain.gain.value = 0.82; sfxGain.connect(master);
    envGain = ctx.createGain(); envGain.gain.value = 0; envGain.connect(master);
    // 引擎：双锯齿波 + 涡轮啸叫 + 排气噪声，末级总增益严格限制在 0.18。
    engineGain = ctx.createGain(); engineGain.gain.value = 0; const ef = ctx.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 900; ef.Q.value = 1.2; ef.connect(engineGain); engineGain.connect(master);
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), turbo = ctx.createOscillator(); o1.type = 'sawtooth'; o2.type = 'sawtooth'; turbo.type = 'sine'; const g1 = ctx.createGain(), g2 = ctx.createGain(), gt = ctx.createGain(); g1.gain.value = 0.5; g2.gain.value = 0.34; gt.gain.value = 0.13; o1.connect(g1); o2.connect(g2); turbo.connect(gt); g1.connect(ef); g2.connect(ef); gt.connect(ef); const en = loopNoise(); const eng = ctx.createGain(); eng.gain.value = 0.2; en.connect(eng); eng.connect(ef); o1.start(); o2.start(); turbo.start(); engine = { o1, o2, turbo, filter: ef };
    // 漂移：CC0 采样循环 + 高 Q 带通白噪声。
    driftGain = ctx.createGain(); driftGain.gain.value = 0; driftGain.connect(sfxGain); driftNoise = loopNoise(); driftBand = ctx.createBiquadFilter(); driftBand.type = 'bandpass'; driftBand.frequency.value = 1300; driftBand.Q.value = 3.5; const ng = ctx.createGain(); ng.gain.value = 0.3; driftNoise.connect(driftBand); driftBand.connect(ng); ng.connect(driftGain);
    // 海浪环境：低通噪声，update 中按相位与预警状态调制。
    ocean = ctx.createGain(); ocean.gain.value = 0; const of = ctx.createBiquadFilter(); of.type = 'lowpass'; of.frequency.value = 620; of.Q.value = 0.4; const on = loopNoise(); on.connect(of); of.connect(ocean); ocean.connect(envGain);
    for (const id of Object.keys(SONGS)) { const g = ctx.createGain(); g.gain.value = 0; g.connect(bgmFilter); songBuses[id] = g; }
  }

  async function loadSamples() {
    const jobs = [];
    for (const [role, files] of Object.entries(FILES)) files.forEach((file, index) => jobs.push(fetch(`./audio/${file}`).then((r) => { if (!r.ok) throw new Error(`audio ${r.status}`); return r.arrayBuffer(); }).then((ab) => ctx.decodeAudioData(ab)).then((buffer) => { (buffers[role] ||= [])[index] = buffer; if (role === 'drift_slide' && !driftSample) startDriftSample(buffer); }).catch(() => {})));
    await Promise.all(jobs);
  }
  function startDriftSample(buffer) {
    const s = ctx.createBufferSource(); s.buffer = buffer; s.loop = true; const g = ctx.createGain(); g.gain.value = 0.78; s.connect(g); g.connect(driftGain); s.start(); driftSample = s;
  }

  function unlock() {
    if (disposed) return;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { return; }
      makeNoise(); buildGraph(); loading = loadSamples(); scheduler = window.setInterval(tick, 25);
    }
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    setPhase(getPhase());
  }
  const unlockEvents = ['pointerdown', 'keydown', 'touchstart'];
  unlockEvents.forEach((name) => window.addEventListener(name, unlock, { passive: true, once: true }));

  function tone(note, dur, type = 'sine', vol = 0.2, when = now(), dest = sfxGain, attack = 0.005) {
    if (!ctx || !Number.isFinite(note) || !Number.isFinite(dur) || dur <= 0 || !Number.isFinite(vol)) return null;
    const f = note > 200 ? note : midi(note); if (!Number.isFinite(f) || f <= 0) return null;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(f, when); g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), when + attack); g.gain.exponentialRampToValueAtTime(0.0001, when + dur); o.connect(g); g.connect(dest); o.start(when); o.stop(when + dur + 0.03); return o;
  }
  function noiseHit(dur, vol, when, filterType = 'highpass', freq = 5000, q = 0.7, dest = sfxGain) {
    if (!ctx || !Number.isFinite(dur) || dur <= 0 || !Number.isFinite(vol)) return; const s = ctx.createBufferSource(); s.buffer = noiseBuffer; const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = finite(freq, 5000); f.Q.value = finite(q, 0.7); const g = ctx.createGain(); g.gain.setValueAtTime(Math.max(0.0002, vol), when); g.gain.exponentialRampToValueAtTime(0.0001, when + dur); s.connect(f); f.connect(g); g.connect(dest); s.start(when, Math.random() * 1.2, dur + 0.02);
  }
  function steel(note, when, vol, dest, dur = 0.34) { tone(note, dur, 'sine', vol, when, dest, 0.003); tone(note + 12, dur * 0.55, 'sine', vol * 0.24, when, dest, 0.002); tone(note + 19, dur * 0.3, 'triangle', vol * 0.1, when, dest, 0.002); }
  function guitar(note, when, vol, dest, dur = 0.22) { const o = tone(note, dur, 'triangle', vol, when, dest, 0.002); if (o) tone(note - 12, dur * 0.8, 'sine', vol * 0.45, when, dest, 0.002); }
  function bass(note, when, vol, dest, dur = 0.2) { tone(note, dur, 'sawtooth', vol * 0.42, when, dest, 0.004); tone(note - 12, dur, 'sine', vol * 0.7, when, dest, 0.004); }
  function kick(when, dest, vol = 0.55) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(150, when); o.frequency.exponentialRampToValueAtTime(42, when + 0.13); g.gain.setValueAtTime(vol, when); g.gain.exponentialRampToValueAtTime(0.0001, when + 0.2); o.connect(g); g.connect(dest); o.start(when); o.stop(when + 0.22); }
  function drum(kind, when, dest) { if (kind === 'kick') kick(when, dest); else if (kind === 'snare') { noiseHit(0.13, 0.22, when, 'bandpass', 1900, 0.8, dest); tone(185, 0.08, 'triangle', 0.12, when, dest); } else noiseHit(0.035, 0.07, when, 'highpass', 7200, 0.7, dest); }

  function scheduleStep(s, bar, i, when, bus) {
    const lead = s.melody[bar % s.melody.length]; const n = lead ? lead[i] : N; if (n != null && Number.isFinite(n)) steel(n, when, 0.2, bus, i % 4 === 0 ? 0.42 : 0.3);
    const chord = s.chords[bar % s.chords.length]; if (!chord) return;
    if (i % 4 === 0) chord.forEach((c, j) => guitar(c + 12, when + j * 0.012, 0.07, bus, 0.3));
    const b = s.bass[i]; if (b != null && Number.isFinite(b)) bass(chord[0] - 12 + b, when, 0.2, bus, s === SONGS.race ? 0.16 : 0.22);
    if (s.kick[i]) drum('kick', when, bus); if (s.snare[i]) drum('snare', when, bus); if (s.hat[i]) drum('hat', when, bus);
    if (s.arp && i % 2 === 0) { const a = chord[(i / 2) % chord.length] + 24; if (Number.isFinite(a)) tone(a, 0.09, 'square', 0.028, when, bus, 0.002); }
  }
  function tick() {
    if (!ctx || ctx.state !== 'running' || !songId) return; const s = SONGS[songId]; if (!s) return; const stepDur = 60 / finite(songId === 'race' ? raceBpm : s.bpm, s.bpm) / 4;
    if (nextTime < ctx.currentTime - 0.2) { nextTime = ctx.currentTime + 0.05; step = 0; }
    while (nextTime < ctx.currentTime + 0.14) { const bar = Math.floor(step / 16) % s.bars, i = step % 16; scheduleStep(s, bar, i, nextTime, songBuses[songId]); nextTime += stepDur; step++; }
  }
  function stopResult() { if (resultSource) { try { resultSource.stop(); } catch (e) { /* 已停止 */ } resultSource = null; } }
  function setSong(id) {
    if (!ctx) return; if (id === songId) return; songId = id; step = 0; nextTime = ctx.currentTime + 0.06;
    for (const [key, bus] of Object.entries(songBuses)) safe(bus.gain, key === id ? 1 : 0, key === id ? 0.35 : 0.08);
  }
  function setPhase(p) {
    phase = p || phase; if (!ctx) return;
    const active = phase === 'menu' || phase === 'playing' || phase === 'pause';
    if (phase === 'menu') { stopResult(); setSong('menu'); } else if (phase === 'playing' || phase === 'pause') { stopResult(); setSong('race'); } else { setSong(null); }
    const paused = phase === 'pause'; safe(bgmGain.gain, active ? (paused ? 0.36 * 0.32 : 0.36) : 0, paused ? 0.08 : 0.25); safe(bgmFilter.frequency, paused ? 800 : 18000, 0.12);
    if (phase === 'menu' || phase === 'countdown' || phase === 'finished' || phase === 'pause') { safe(engineGain.gain, 0, 0.05); safe(driftGain.gain, 0, 0.03); }
    if (phase !== 'playing' && phase !== 'countdown') { lastTier = 0; wasDrifting = false; }
  }

  function sample(role, { vol = 0.5, rate = 1, jitter = 0.06, offset = 0, lowpass = 0, q = 0.7, dest = sfxGain } = {}) {
    const list = buffers[role]; if (!ctx || !list || !list.length) return null; const s = ctx.createBufferSource(); s.buffer = list[Math.floor(Math.random() * list.length)]; s.playbackRate.value = clamp(finite(rate, 1) * (1 + (Math.random() * 2 - 1) * jitter), 0.25, 3); const g = ctx.createGain(); g.gain.value = finite(vol, 0.5); let node = s; if (lowpass > 0) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lowpass; f.Q.value = q; s.connect(f); node = f; } node.connect(g); g.connect(dest); s.start(ctx.currentTime + Math.max(0, finite(offset))); return s;
  }
  function whoosh(vol = 0.16, dur = 0.42, rate = 1) { if (!ctx) return; const s = ctx.createBufferSource(); s.buffer = noiseBuffer; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.1; f.frequency.setValueAtTime(500 * rate, ctx.currentTime); f.frequency.exponentialRampToValueAtTime(3200 * rate, ctx.currentTime + dur); const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(vol, ctx.currentTime + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur); s.connect(f); f.connect(g); g.connect(sfxGain); s.start(); s.stop(ctx.currentTime + dur + 0.03); }
  function chime(notes, gap = 0.045, vol = 0.2) { notes.forEach((n, i) => { if (Number.isFinite(n)) { tone(n, 0.24, 'sine', vol, now() + i * gap); tone(n + 12, 0.12, 'triangle', vol * 0.3, now() + i * gap); } }); }
  function softBump(vol) { sample('wall_bump', { vol, rate: 0.64 + Math.random() * 0.12, jitter: 0, lowpass: 520, q: 0.7 }); }
  function alert() { alertUntil = now() + 1.2; }

  function event(e) {
    if (!ctx || !e) return; const k = e.k; let distanceGain = 1;
    if (k && !k.isPlayer && lastPlayer) { const d = Math.hypot(k.pos.x - lastPlayer.pos.x, k.pos.z - lastPlayer.pos.z); distanceGain = clamp(1 - d / 75, 0, 1) * 0.34; if (distanceGain <= 0.01) return; }
    const mine = !k || k.isPlayer;
    switch (e.type) {
      case 'count': tone(69, 0.16, 'square', 0.2); tone(57, 0.2, 'sine', 0.2); break;
      case 'go': chime([81, 85, 88], 0.01, 0.22); tone(57, 0.5, 'triangle', 0.2); break;
      case 'perfect': sample('perfect_start', { vol: 0.62 }); whoosh(0.14, 0.5, 1.2); break;
      case 'boost': if (mine) { sample('nitro_burst', { vol: 0.66, rate: 1.0 }); whoosh(0.2, 0.55, 1); } break;
      case 'driftBoost': if (mine) { sample('nitro_burst', { vol: 0.46, rate: 1.38, jitter: 0.03 }); whoosh(0.1, 0.24, 1.5); } break;
      case 'air': sample('ramp_jump', { vol: 0.52 }); break;
      case 'land': sample('ramp_land', { vol: 0.5 }); break;
      case 'stunt': if (mine) { sample('ramp_land', { vol: 0.56 }); sample('perfect_start', { vol: 0.34, rate: 1.25, offset: 0.08 }); chime([78, 81, 86, 90], 0.05, 0.13); } break;
      case 'gate': if (mine) { sample('checkpoint_lap', { vol: 0.2, rate: 1.45 }); chime(e.gate?.kind === 'high' ? [81, 85, 88, 93] : [76, 81, 85], 0.04, 0.14); whoosh(0.1, 0.3, 1.6); } break;
      case 'pickup': if (mine) sample('item_pickup', { vol: 0.5, rate: 1.08 }); break;
      case 'item': if (mine) { if (e.item === '浪花水炮') sample('item_zap', { vol: 0.42, rate: 1.2 }); else if (e.item === '顺风涡轮瓶') { sample('nitro_burst', { vol: 0.38, rate: 1.25 }); whoosh(0.1, 0.3, 1.4); } else sample('ui_confirm', { vol: 0.3, rate: 1.3 }); } break;
      case 'shield': if (mine) sample('shield_reflect', { vol: 0.42, rate: 1.12 }); break;
      case 'reflect': if (mine) { sample('shield_reflect', { vol: 0.66 }); chime([86, 93], 0.05, 0.14); } break;
      case 'hit': sample('item_hit', { vol: 0.5 * distanceGain, rate: 0.9 }); if (mine) alert(); break;
      case 'trap': sample('item_hit', { vol: 0.42 * distanceGain, rate: 1.2 }); break;
      case 'warning': if (mine) { alert(); sample('warning_alert', { vol: 0.5 }); } break;
      case 'wrongWay': if (mine && now() - (event._wrongAt || -9) > 1.6) { event._wrongAt = now(); alert(); sample('warning_alert', { vol: 0.34, rate: 0.9 }); } break;
      case 'wall': case 'bump': if (now() - wallAt >= 0.28) { wallAt = now(); softBump((e.hard ? 0.24 : 0.18) * distanceGain); } break;
      case 'scrape': if (mine && now() - scrapeAt >= 0.28) { scrapeAt = now(); softBump(0.18); } break;
      case 'lap': if (mine) { sample('checkpoint_lap', { vol: 0.5 }); if (e.lap === 3) chime([81, 85, 88, 93], 0.06, 0.13); } break;
      case 'skill': if (mine) { sample('nitro_burst', { vol: 0.34, rate: 1.5 }); whoosh(0.09, 0.28, 1.7); } break;
      case 'finish': if (mine) { const win = (k.rank || lastRank) <= 2; setSong(null); safe(bgmGain.gain, 0, 0.12); stopResult(); resultSource = sample(win ? 'bgm_victory' : 'bgm_defeat', { vol: 0.72, jitter: 0 }); if (resultSource) resultSource.onended = () => { resultSource = null; }; } break;
      default: break;
    }
  }

  function ui(action) {
    if (action !== 'hover') unlock(); if (!ctx) return;
    if (action === 'start' || action === 'resume') sample('ui_confirm', { vol: 0.5 });
    else if (action === 'menu' || action === 'ftue-close' || action === 'ftue-prev') sample('ui_back', { vol: 0.46 });
    else if (action === 'hover') sample('ui_hover', { vol: 0.22, jitter: 0.03 });
    else if (action === 'mute') sample('ui_click', { vol: 0.34 });
    else sample('ui_click', { vol: 0.42 });
  }

  function gull() { const base = 1500 + Math.random() * 500; for (let i = 0; i < 3; i++) { const t = now() + i * 0.2; const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(base, t); o.frequency.exponentialRampToValueAtTime(base * 1.5, t + 0.07); o.frequency.exponentialRampToValueAtTime(base * 0.82, t + 0.17); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18); o.connect(g); g.connect(envGain); o.start(t); o.stop(t + 0.2); } }
  function plank(speed) { const v = clamp(speed / 34, 0, 1); tone(92 + Math.random() * 18, 0.055, 'sine', 0.05 + v * 0.05, now(), envGain, 0.002); noiseHit(0.03, 0.018 + v * 0.02, now(), 'bandpass', 900, 1.2, envGain); }

  function update(dt, state = {}) {
    if (!ctx || ctx.state !== 'running') return; dt = finite(dt, 0); clock += dt; const p = state.player || null; if (p) lastPlayer = p; if (p && Number.isFinite(p.rank)) lastRank = p.rank;
    const playing = state.phase === 'playing'; const inRace = playing || state.phase === 'countdown'; const speed = p ? finite(p.speed) : 0; const boost = p && p.boostT > 0;
    // 最后一圈提速 +12 BPM；氮气时打开主低通。
    raceBpm = p && state.race && p.completed >= state.race.lapsTotal - 1 ? SONGS.race.bpm + 12 : SONGS.race.bpm; safe(bgmFilter.frequency, state.phase === 'pause' ? 800 : boost ? 20000 : 15000, boost ? 0.08 : 0.3);
    // 引擎：速度 + 氮气 + 腾空共同决定转速。
    const rev = clamp(speed / 36, 0, 1.3) + (boost ? 0.2 : 0) + (p && !p.grounded ? 0.12 : 0); const f = 54 + rev * 150; safe(engine.o1.frequency, f, 0.06); safe(engine.o2.frequency, f * 1.012 + 2, 0.06); safe(engine.turbo.frequency, 520 + rev * 1250, 0.08); safe(engine.filter.frequency, 520 + rev * 1500, 0.08); safe(engineGain.gain, playing ? (p && p.grounded ? 0.18 : 0.14) : 0, 0.06);
    // 漂移：按住 Shift 且落地，速度 > 6m/s 即激活；松手/腾空 0.08s 内淡出。
    const d = state.drift || {}; const active = playing && !!p && !!d.active && p.grounded && speed > 6; const slip = clamp(finite(d.slip), 0, 1); const tier = finite(d.tier);
    if (active) { const rate = clamp(0.95 + speed / 120 + tier * 0.055, 0.95, 1.35); if (driftSample) safe(driftSample.playbackRate, rate, 0.05); safe(driftBand.frequency, clamp(1100 + slip * 700 + tier * 220 + speed * 9, 1100, 2400), 0.05); safe(driftGain.gain, 0.62 + tier * 0.08, 0.035); } else safe(driftGain.gain, 0, 0.025);
    if (active && tier > lastTier && tier >= 1 && tier <= 3) { if (tier === 1) chime([84], 0, 0.2); else if (tier === 2) chime([88], 0, 0.2); else chime([91, 96], 0.045, 0.2); }
    lastTier = active ? tier : 0; wasDrifting = active;
    // 海港环境与木栈板：预警时环境声让位，暂停/菜单不残留竞速连续声。
    const envOn = state.phase === 'menu' || inRace; const alertDuck = now() < alertUntil ? 0.3 : 1; const wave = 0.5 + 0.5 * Math.sin(clock * 0.72) * Math.sin(clock * 0.19 + 1.1); safe(envGain.gain, envOn ? 0.5 * alertDuck : 0, 0.2); safe(ocean.gain, envOn ? 0.11 + wave * 0.13 : 0, 0.25);
    if (envOn && clock > gullAt) { gullAt = clock + 7 + Math.random() * 9; if (now() >= alertUntil) gull(); }
    if (playing && p && p.grounded && speed > 3) { plankDistance += speed * dt; if (plankDistance > 5.2) { plankDistance = 0; plank(speed); } }
  }

  function setMuted(value) { muted = !!value; localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); if (ctx) safe(master.gain, muted ? 0 : 0.9, 0.03); return muted; }
  function toggleMute() { return setMuted(!muted); }
  function resetRace() { lastTier = 0; wasDrifting = false; plankDistance = 0; alertUntil = 0; stopResult(); if (ctx) { safe(driftGain.gain, 0, 0.02); safe(engineGain.gain, 0, 0.03); } }
  function beep(freq, dur, type = 'sine', vol = 0.2) { if (!ctx) return; tone(finite(freq, 440), finite(dur, 0.1), type, finite(vol, 0.2)); }
  function destroy() { disposed = true; if (scheduler) clearInterval(scheduler); unlockEvents.forEach((name) => window.removeEventListener(name, unlock)); if (ctx) ctx.close().catch(() => {}); }

  return { unlock, update, event, ui, setPhase, setMuted, toggleMute, resetRace, beep, destroy, get muted() { return muted; }, get ready() { return !!ctx && ctx.state === 'running'; }, get loading() { return loading; }, stats: () => ({ unlocked: !!ctx, state: ctx ? ctx.state : 'locked', muted, song: songId, bpm: songId === 'race' ? raceBpm : songId ? SONGS[songId].bpm : 0, buffers: Object.values(buffers).reduce((n, l) => n + l.length, 0), driftActive: wasDrifting, driftGain: driftGain ? driftGain.gain.value : 0, engineGain: engineGain ? engineGain.gain.value : 0 }) };
}
