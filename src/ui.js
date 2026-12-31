const $ = (s) => document.querySelector(s);
const fmt = (t) => { if (!isFinite(t)) return '--'; const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(2).padStart(5, '0')}`; };
const DIFFS = [['rookie', '新手', 'AI 0.82× · 首圈提示'], ['normal', '标准', 'AI 0.96× · 完整攻防'], ['master', '大师', 'AI 1.08× · 抢跳台']];
const WEATHERS = [['day', '☀ 晴空万里'], ['sunset', '🌅 黄金黄昏'], ['rain', '🌧 绵绵落雨'], ['night', '🌙 星夜霓虹']];

export function createUI(gdd, world, handlers) {
  const drivers = gdd.assets?.drivers || gdd.drivers, karts = gdd.assets?.karts || gdd.karts;
  const state = { selection: 0, difficulty: localStorage.getItem('k19_difficulty') || 'normal', bannerPrio: 0, bannerT: 0, ftueStep: 0, tutorialT: 0, tutorialSeen: {}, mute: localStorage.getItem('k19_audio_muted') === '1', weather: 0, cruise: false, racesStarted: 0, maxOverdrive: 0, lastRace: null };

  const comboDock = $('#combo-dock');
  comboDock.innerHTML = drivers.map((d, i) => {
    const k = karts[i], t = k.tuning;
    return `<button class="combo-card" data-action="select" data-index="${i}" aria-label="选择${d.name}与${k.name}"><img src="./art/ui_thumb_pair_${i + 1}.png" alt="${d.name}与${k.name}"><span class="card-info"><b>${d.name} · ${k.name}</b><span class="bars"><em><i style="width:${Math.round(t.speed_mult / 1.1 * 100)}%"></i><small>极速</small></em><em><i style="width:${Math.round(t.acceleration_mult / 1.12 * 100)}%"></i><small>加速</small></em><em><i style="width:${Math.round(t.turn_mult / 1.18 * 100)}%"></i><small>操控</small></em></span></span></button>`;
  }).join('');

  const trackStrip = $('#track-strip');
  const tracks = [...gdd.tracks.map((t) => ({ ...t, playable: true })), { id: 'soon_1', name: '珊瑚礁夜航', playable: false }, { id: 'soon_2', name: '风车群岛', playable: false }, { id: 'soon_3', name: '风暴灯塔', playable: false }];
  trackStrip.innerHTML = tracks.map((t, i) => `<button class="track-card ${i === 0 ? 'active' : ''} ${t.playable ? '' : 'soon'}" data-action="track" data-index="${i}"><img src="./art/ui_thumb_track_${i + 1}.png" alt="${t.name}"><span class="tn">${t.playable ? '' : '<i>🔒</i>'}${t.name}</span></button>`).join('');

  const diffEl = $('#difficulty');
  const renderDiff = () => { diffEl.innerHTML = DIFFS.map(([id, n]) => `<button class="ui-btn ui-pill ${state.difficulty === id ? 'active' : ''}" data-action="difficulty" data-id="${id}"><span>${n}</span></button>`).join(''); };
  renderDiff();
  const refreshSelection = () => { comboDock.querySelectorAll('.combo-card').forEach((c, i) => c.classList.toggle('active', i === state.selection)); };
  const setTool = (action, active, title) => { const b = document.querySelector(`.tool[data-action="${action}"]`); b.classList.toggle('active', active); if (title) { b.title = title; b.setAttribute('aria-label', title); } };
  const setMute = (mute) => { state.mute = !!mute; setTool('mute', state.mute, state.mute ? '开启声音' : '关闭声音'); };
  setMute(state.mute);
  let lastHover = null;
  document.addEventListener('pointerover', (e) => { const b = e.target.closest('button'); if (!b || b === lastHover) return; lastHover = b; handlers.onSound?.('hover'); });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-action]'); if (!b) return; const a = b.dataset.action; handlers.onSound?.(a);
    if (a === 'select') { state.selection = Number(b.dataset.index); refreshSelection(); handlers.onSelect?.(state.selection); }
    else if (a === 'track') { const i = Number(b.dataset.index); if (!tracks[i].playable) { toast(`「${tracks[i].name}」正在铺设栈道，敬请期待`); return; } trackStrip.querySelectorAll('.track-card').forEach((c, j) => c.classList.toggle('active', j === i)); }
    else if (a === 'difficulty') { state.difficulty = b.dataset.id; localStorage.setItem('k19_difficulty', state.difficulty); renderDiff(); if (!$('#ftue-modal').hidden) renderFtue(); handlers.onDifficulty?.(state.difficulty); }
    else if (a === 'start') { state.racesStarted++; handlers.onStart?.(state.selection, state.difficulty); }
    else if (a === 'resume') handlers.onResume?.(); else if (a === 'restart') { state.racesStarted++; handlers.onRestart?.(); } else if (a === 'menu') handlers.onMenu?.();
    else if (a === 'promote') { const i = DIFFS.findIndex((d) => d[0] === state.difficulty); state.difficulty = DIFFS[Math.min(DIFFS.length - 1, i + 1)][0]; localStorage.setItem('k19_difficulty', state.difficulty); renderDiff(); state.racesStarted++; handlers.onRestart?.(); }
    else if (a === 'ftue-open') openFtue(); else if (a === 'ftue-close') closeFtue();
    else if (a === 'ftue-next') { if (state.ftueStep < 2) { state.ftueStep++; renderFtue(); } else closeFtue(); }
    else if (a === 'ftue-prev') { state.ftueStep = Math.max(0, state.ftueStep - 1); renderFtue(); }
    else if (a === 'mute') { state.mute = !state.mute; setTool('mute', state.mute, state.mute ? '开启声音' : '关闭声音'); handlers.onMute?.(state.mute); toast(state.mute ? '🔇 已静音' : '🔊 声音已开启'); }
    else if (a === 'weather') { state.weather = (state.weather + 1) % WEATHERS.length; const [id] = WEATHERS[state.weather]; const label = handlers.onWeather?.(id); toast(label ? `天气切换 · ${label}` : WEATHERS[state.weather][1]); }
    else if (a === 'cruise') { state.cruise = !state.cruise; setTool('cruise', state.cruise, state.cruise ? '停止巡游' : '自动巡游赏车'); handlers.onCruise?.(state.cruise); toast(state.cruise ? '🎥 自动巡游赏车' : '🖐 已切换为手动赏车'); }
    else if (a === 'reset-camera') { state.cruise = false; setTool('cruise', false, '自动巡游赏车'); handlers.onResetCamera?.(); toast('🧭 镜头已重置'); }
  });

  function toast(text) { const t = $('#toast'); t.textContent = text; t.hidden = false; clearTimeout(t._timer); t._timer = setTimeout(() => { t.hidden = true; }, 1900); }
  function renderFtue() {
    const body = $('#ftue-body'), s = state.ftueStep;
    if (s === 0) body.innerHTML = `<div class="ftue-hero"></div><small>世界观 · 晴湾</small><h2>盛夏海湾，栈道冠军之争</h2><p>${gdd.world_bible}</p><p class="quote">阿汐：「敢不敢冲上跨海木跳台？完成 360° 特技，再穿过潮汐光门叠满 OVERDRIVE Lv.3，把海风留在身后！」</p>`;
    else if (s === 1) body.innerHTML = `<small>操作图解</small><h2>三圈冲线，保持超频</h2><div class="key-grid"><div><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd><span>油门 / 转向 / 刹车</span></div><div><kbd>Shift</kbd><span>配合转向漂移集气</span></div><div><kbd>Space</kbd><span>氮气喷射 / 空中炫技</span></div><div><kbd>F</kbd><span>空中 360° 特技</span></div><div><kbd>E</kbd><kbd>Q</kbd><span>道具 / 护盾反弹</span></div><div><kbd>X</kbd><kbd>Esc</kbd><span>车手技能 / 暂停</span></div></div><p>腾空超过 0.65 米即可炫技；连续 7 秒未穿门或未做特技，超频会降低 1 档。倒计时最后 1 秒按住 W 可完美起步。</p>`;
    else body.innerHTML = `<small>难度渐进</small><h2>选择你的海风</h2><div class="diff-cards">${DIFFS.map(([id, n, d]) => `<button class="ui-btn ui-pill ${state.difficulty === id ? 'active' : ''}" data-action="difficulty" data-id="${id}"><span>${n}</span><small>${d}</small></button>`).join('')}</div><p>完赛进入前 2 名，即可在结算卡一键晋级下一难度。</p>`;
    $('#ftue-prev').hidden = s === 0; $('#ftue-next span').textContent = s === 2 ? '进入车库' : '下一步';
  }
  function openFtue() { state.ftueStep = 0; renderFtue(); $('#ftue-modal').hidden = false; }
  function closeFtue() { $('#ftue-modal').hidden = true; localStorage.setItem('k19_ftue_seen', '1'); }

  const mm = $('#minimap'), mctx = mm.getContext('2d'); let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of world.loop) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  const scale = 190 / Math.max(maxX - minX, maxZ - minZ), mx = (x) => 110 + (x - (minX + maxX) / 2) * scale, mz = (z) => 110 + (z - (minZ + maxZ) / 2) * scale;
  function drawMinimap(race) {
    mctx.clearRect(0, 0, 220, 220); mctx.lineJoin = 'round'; mctx.beginPath();
    world.loop.forEach((p, i) => { if (i % 4) return; const x = mx(p.x), y = mz(p.z); if (i === 0) mctx.moveTo(x, y); else mctx.lineTo(x, y); });
    mctx.closePath(); mctx.strokeStyle = 'rgba(23,50,77,.42)'; mctx.lineWidth = 11; mctx.stroke(); mctx.strokeStyle = '#fff8ea'; mctx.lineWidth = 6; mctx.stroke();
    world.gates.forEach((g) => { mctx.fillStyle = g.kind === 'high' ? '#ffd026' : '#00cfe0'; mctx.beginPath(); mctx.arc(mx(g.p.x), mz(g.p.z), 3.4, 0, 6.3); mctx.fill(); });
    for (const k of race.karts) { mctx.fillStyle = k.isPlayer ? '#ff5d47' : '#17324d'; mctx.beginPath(); mctx.arc(mx(k.pos.x), mz(k.pos.z), k.isPlayer ? 6 : 4.5, 0, 6.3); mctx.fill(); if (k.isPlayer) { mctx.strokeStyle = '#fff'; mctx.lineWidth = 2.5; mctx.stroke(); } }
  }

  function banner(text, prio = 1, dur = 1.4) { if (state.bannerT > 0 && prio < state.bannerPrio) return; const b = $('#banner'); b.textContent = text; b.className = `show ${prio >= 9 ? 'p9' : ''}`; state.bannerPrio = prio; state.bannerT = dur; }
  function tutorial(text, key) { if (state.tutorialSeen[key]) return; state.tutorialSeen[key] = true; const t = $('#tutorial'); t.textContent = `💡 ${text}`; t.classList.add('show'); state.tutorialT = 4.2; }

  const els = { pos: $('#hud-pos'), total: $('#hud-total'), lap: $('#hud-lap'), time: $('#hud-time'), best: $('#hud-best'), item: $('#hud-item'), shield: $('#hud-shield'), shieldBar: $('#hud-shield-bar'), skill: $('#hud-skill'), skillBar: $('#hud-skill-bar'), speed: $('#hud-speed'), arc: $('#hud-speed-arc'), od: $('#hud-od'), odBar: $('#hud-od-bar'), drift: $('#hud-drift'), nitroTip: $('#hud-nitro-tip'), cells: [...document.querySelectorAll('.nitro-cells i')], air: $('#air-hint'), wrong: $('#wrong-way'), over: $('#overhead-ranks'), count: $('#countdown'), rankings: $('#hud-rankings') };
  function update(race, camera, dt) {
    const p = race.player; if (!p) return; if (state.currentRace !== race) { state.currentRace = race; state.maxOverdrive = 0; } state.lastRace = race;
    state.maxOverdrive = Math.max(state.maxOverdrive, p.overdrive);
    els.pos.textContent = p.rank; els.total.textContent = race.karts.length; els.lap.textContent = `${Math.min(race.lapsTotal, p.completed + 1)} / ${race.lapsTotal}`; els.time.textContent = fmt(race.time); els.best.textContent = fmt(p.bestLap);
    els.item.textContent = p.item || '空'; els.shield.textContent = p.shieldT > 0 ? `生效 ${p.shieldT.toFixed(1)}s` : p.shieldCd > 0 ? `冷却 ${p.shieldCd.toFixed(0)}s` : '就绪'; els.shieldBar.style.width = `${p.shieldT > 0 ? p.shieldT / 5 * 100 : (1 - p.shieldCd / 9) * 100}%`; els.skill.textContent = p.skillCd > 0 ? `冷却 ${p.skillCd.toFixed(0)}s` : '就绪'; els.skillBar.style.width = `${(1 - p.skillCd / 14) * 100}%`;
    els.speed.textContent = Math.round(p.speed * 3.6); els.arc.style.strokeDashoffset = 100 - Math.min(100, p.speed / 38 * 100);
    els.od.className = `od-badge lv${p.overdrive}`; els.od.querySelector('b').textContent = `Lv.${p.overdrive}`; els.odBar.style.width = `${p.overdrive > 0 ? p.overdriveT / 7 * 100 : 0}%`;
    els.cells.forEach((c, i) => { c.classList.toggle('on', p.nitro >= i + 1); c.classList.toggle('charging', p.nitro > i && p.nitro < i + 1); }); const ready = p.nitro >= 1; els.nitroTip.textContent = ready ? 'SPACE 氮气喷射' : '漂移集气'; els.nitroTip.classList.toggle('ready', ready);
    const dtier = p.driftTier; els.drift.style.width = `${p.drift ? Math.min(100, p.driftT / 2.4 * 100) : 0}%`; els.drift.className = dtier === 3 ? 't3' : dtier === 2 ? 't2' : '';
    const ground = world.surfaceY(p.pos.x, p.pos.z, p.s, p.pos.y); els.air.classList.toggle('show', !p.grounded && p.pos.y - ground > 0.65 && !p.trick.active && !p.trick.done); els.wrong.classList.toggle('show', p.wrongWay && race.phase === 'playing');
    if (state.bannerT > 0) { state.bannerT -= dt; if (state.bannerT <= 0) { $('#banner').className = ''; state.bannerPrio = 0; } }
    if (state.tutorialT > 0) { state.tutorialT -= dt; if (state.tutorialT <= 0) $('#tutorial').classList.remove('show'); }
    if ((race.difficulty === 'rookie' || state.racesStarted <= 1) && p.completed === 0) { if (race.phase === 'countdown') tutorial('倒计时最后 1 秒按住 W 可触发「完美起步」！', 'start'); else if (p.s > 60 && p.s < 220) tutorial('入弯按住 Shift + A/D 漂移集气，松手触发出弯小喷！', 'drift'); else if (p.nitro >= 1) tutorial('氮气已满 1 格！按 Space 释放极速爆发！', 'nitro'); else if (p.s > 240) tutorial('腾空按 F / Space 炫技；遇干扰弹预警按 Q 护盾反弹！', 'stunt'); }
    drawMinimap(race);
    els.rankings.innerHTML = [...race.karts].sort((a, b) => a.rank - b.rank).map((k) => `<div class="rank-row ${k.isPlayer ? 'me' : ''}"><span class="rank-badge r${k.rank}">${k.rank}</span><b>${k.name}${k.isPlayer ? '（你）' : ''}</b></div>`).join('');
    const playing = race.phase === 'playing'; els.over.style.display = playing ? 'block' : 'none';
    if (playing) { let html = ''; for (const k of race.karts) { const v = k.pos.clone(); v.y += 2.35; v.project(camera); if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) continue; html += `<span class="overhead-rank-badge r${k.rank}" style="left:${(v.x * 0.5 + 0.5) * 100}%;top:${(-v.y * 0.5 + 0.5) * 100}%">${k.rank}</span>`; } els.over.innerHTML = html; }
  }
  function count(n) { const c = els.count; c.textContent = n; c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); }
  function showFinish(race, best) {
    const p = race.player; $('#finish-title').textContent = `第 ${p.rank} 名`; $('#finish-time').textContent = fmt(p.finishTime || race.time); $('#finish-best').textContent = fmt(isFinite(p.bestLap) ? p.bestLap : best); $('#finish-stunts').textContent = p.stuntsLanded; $('#finish-gates').textContent = p.gatesCleared; $('#finish-od').textContent = `Lv.${state.maxOverdrive}`; $('#finish-bonus').textContent = `+${state.maxOverdrive * 6}%`;
    $('#finish-rankings').innerHTML = race.ranking.map((k) => `<div class="${k.isPlayer ? 'me' : ''}"><span class="rank-badge r${k.rank}">${k.rank}</span><b>${k.kartDef?.name || k.kart?.name || k.name}${k.isPlayer ? '（你）' : ''}</b><span>${k.finished ? fmt(k.finishTime) : '行驶中'}</span></div>`).join('');
    const i = DIFFS.findIndex((d) => d[0] === race.difficulty), promote = $('#promote-btn'); promote.hidden = !(p.rank <= 2 && i < DIFFS.length - 1); if (!promote.hidden) promote.querySelector('span').textContent = `晋级「${DIFFS[i + 1][1]}」难度`; $('#finish').hidden = false;
  }
  function fillPause() { const race = state.lastRace; if (!race) return; const p = race.player; $('#pause-lap').textContent = `${Math.min(race.lapsTotal, p.completed + 1)} / ${race.lapsTotal}`; $('#pause-pos').textContent = `${p.rank} / ${race.karts.length}`; $('#pause-time').textContent = fmt(race.time); }
  function setPhase(phase) { document.body.dataset.phase = phase; $('#menu').hidden = !(phase === 'menu' || phase === 'loading'); $('#hud').hidden = !['countdown', 'playing', 'pause', 'finished'].includes(phase); $('#pause-overlay').hidden = phase !== 'pause'; if (phase !== 'finished') $('#finish').hidden = true; if (phase === 'finished') { $('#toast').hidden = true; $('#banner').className = ''; state.bannerT = 0; $('#tutorial').classList.remove('show'); } if (phase === 'pause') fillPause(); if (phase === 'menu') { els.over.innerHTML = ''; $('#banner').className = ''; } }
  return { state, update, banner, count, toast, showFinish, setPhase, openFtue, closeFtue, refreshSelection, setMute, get selection() { return state.selection; }, get difficulty() { return state.difficulty; } };
}
