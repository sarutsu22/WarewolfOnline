/* global io */
const socket = io();
const $ = sel => document.querySelector(sel);

// ---------- identity (survives page reload so players can reconnect) ----------
let playerId = localStorage.getItem('ww_playerId');
if (!playerId) {
  playerId = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now());
  localStorage.setItem('ww_playerId', playerId);
}
let state = null;
let pendingState = null;
let clockOffset = 0;
let selected = null; // currently selected target (before confirm)
let roleHidden = true;
let lastPhaseKey = '';

const nameInput = $('#nameInput');
const codeInput = $('#codeInput');
nameInput.value = localStorage.getItem('ww_name') || '';
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) codeInput.value = urlRoom.toUpperCase();

function toast(msg, ms = 2500) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function emit(event, payload = {}) {
  return new Promise(resolve => {
    socket.emit(event, payload, res => {
      if (res?.error && res.error !== 'left') toast('⚠️ ' + res.error);
      resolve(res);
    });
  });
}

// ---------- join / create ----------
async function join(roomCode) {
  const name = nameInput.value.trim();
  if (!name) { toast('กรุณาใส่ชื่อก่อน'); nameInput.focus(); return; }
  localStorage.setItem('ww_name', name);
  const res = await emit('join', { roomCode, name, playerId });
  if (res?.ok) {
    localStorage.setItem('ww_room', res.code);
    history.replaceState(null, '', '?room=' + res.code);
  }
}
$('#createBtn').onclick = () => join(null);
$('#joinBtn').onclick = () => {
  const c = codeInput.value.trim().toUpperCase();
  if (c.length !== 4) return toast('โค้ดห้องมี 4 ตัวอักษร');
  join(c);
};
codeInput.addEventListener('keydown', e => { if (e.key === 'Enter') $('#joinBtn').click(); });

// auto-rejoin after reload / reconnect
socket.on('connect', () => {
  const room = localStorage.getItem('ww_room');
  const name = localStorage.getItem('ww_name');
  if (room && name && (!urlRoom || urlRoom.toUpperCase() === room)) {
    socket.emit('join', { roomCode: room, name, playerId }, res => {
      if (res?.error) { localStorage.removeItem('ww_room'); showHome(); }
    });
  }
});
socket.on('kicked', () => {
  localStorage.removeItem('ww_room');
  state = null;
  showHome();
  toast('คุณถูกเชิญออกจากห้อง');
});

socket.on('state', s => {
  clockOffset = s.serverNow - Date.now();
  // don't wipe out a text field the user is typing in
  const ae = document.activeElement;
  if (ae && ae.closest('#game') && ae.tagName === 'INPUT' && ae.type !== 'checkbox') {
    pendingState = s;
    return;
  }
  applyState(s);
});
document.addEventListener('focusout', () => {
  setTimeout(() => { if (pendingState) { const s = pendingState; pendingState = null; applyState(s); } }, 0);
});

function applyState(s) {
  const key = s.phase + ':' + s.day;
  if (key !== lastPhaseKey) {
    selected = null;
    if (lastPhaseKey && navigator.vibrate) navigator.vibrate(150);
    roleHidden = true; // hide role card on every phase change (privacy)
    lastPhaseKey = key;
  }
  state = s;
  render();
}

function showHome() {
  $('#home').classList.remove('hidden');
  $('#game').classList.add('hidden');
  document.body.className = 'theme-night';
  history.replaceState(null, '', location.pathname);
}

// ---------- timer ----------
function remainingSec() {
  if (!state?.deadline) return null;
  return Math.max(0, Math.ceil((state.deadline - (Date.now() + clockOffset)) / 1000));
}
function fmt(sec) {
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
setInterval(() => {
  const el = $('#timer');
  if (!el) return;
  const r = remainingSec();
  if (r === null) { el.textContent = ''; return; }
  el.textContent = '⏱ ' + fmt(r);
  el.classList.toggle('urgent', r <= 10);
}, 250);

// ---------- rendering helpers ----------
const NIGHT_PHASES = ['lobby', 'roleReveal', 'night', 'hunter'];
const role = k => state.roles[k];
const pById = id => state.players.find(p => p.id === id);

function roleBadge(k) {
  if (!k) return '';
  const r = role(k);
  return `<span class="role-badge team-${r.team}">${r.emoji} ${esc(r.name)}</span>`;
}

function playerChip(p, opts = {}) {
  const classes = ['chip'];
  if (!p.alive) classes.push('dead');
  if (opts.selectable) classes.push('selectable');
  if (opts.selectable && selected === p.id) classes.push('selected');
  if (opts.disabled) classes.push('disabled');
  const isMe = p.id === state.me.id;
  return `<div class="${classes.join(' ')}" ${opts.selectable && !opts.disabled ? `data-select="${p.id}"` : ''}>
    <div class="chip-top">
      <span class="dot ${p.connected ? 'on' : 'off'}" title="${p.connected ? 'ออนไลน์' : 'หลุด'}"></span>
      <span class="chip-name">${p.id === state.hostId ? '👑 ' : ''}${esc(p.name)}${isMe ? ' (คุณ)' : ''}</span>
      ${opts.showReady && p.alive ? `<span class="tick">${p.ready ? '✅' : '⏳'}</span>` : ''}
    </div>
    ${p.role ? `<div class="chip-role">${roleBadge(p.role)}</div>` : ''}
    ${!p.alive ? '<div class="chip-dead">💀 ตายแล้ว</div>' : ''}
    ${opts.extra || ''}
    ${opts.kick ? `<button class="mini danger" data-kick="${p.id}">เตะ</button>` : ''}
  </div>`;
}

function progressBar() {
  const { readyCount, readyNeeded } = state;
  const pct = readyNeeded ? Math.round((readyCount / readyNeeded) * 100) : 0;
  return `<div class="progress"><div class="bar" style="width:${pct}%"></div>
    <span>พร้อมแล้ว ${readyCount}/${readyNeeded} คน</span></div>`;
}

function readyButton(label, readyLabel = '✅ พร้อมแล้ว (กดอีกครั้งเพื่อยกเลิก)') {
  if (!state.me.alive) return '<p class="muted center">คุณตายแล้ว — รอคนที่ยังมีชีวิตกดพร้อม</p>';
  return `<button class="btn big ${state.me.ready ? 'ok' : 'primary'}" data-act="ready">${state.me.ready ? readyLabel : label}</button>`;
}

function hostBar() {
  if (!state.me.isHost || ['lobby', 'gameover'].includes(state.phase)) return '';
  return `<div class="hostbar">
    <span>👑 หัวห้อง</span>
    ${state.phase === 'day' ? '<button class="mini" data-act="addTime" data-sec="-30">-30 วิ</button><button class="mini" data-act="addTime" data-sec="30">+30 วิ</button><button class="mini" data-act="addTime" data-sec="60">+1 นาที</button>' : ''}
    <button class="mini danger" data-act="forceNext">⏭ บังคับไปต่อ</button>
  </div>`;
}

function myRoleCard(big = false) {
  const me = state.me;
  if (!me.role) return '';
  const r = role(me.role);
  if (roleHidden && !big) {
    return `<div class="rolecard hidden-role" data-act="toggleRole">🂠 แตะเพื่อดูบทบาทของคุณ</div>`;
  }
  const wolves = me.role === 'werewolf'
    ? state.players.filter(p => p.role === 'werewolf' && p.id !== me.id).map(p => esc(p.name))
    : [];
  return `<div class="rolecard team-${r.team} ${big ? 'big' : ''}" data-act="toggleRole">
    <div class="role-emoji">${r.emoji}</div>
    <div class="role-name">${esc(r.name)}</div>
    <div class="role-desc">${esc(r.desc)}</div>
    ${me.role === 'werewolf' ? `<div class="role-extra">เพื่อนหมาป่า: ${wolves.length ? wolves.join(', ') : 'ไม่มี (คุณเป็นหมาป่าตัวเดียว)'}</div>` : ''}
    ${!big ? '<div class="muted small">แตะเพื่อซ่อน</div>' : ''}
  </div>`;
}

function announcementBox() {
  if (!state.announcement?.length) return '';
  return `<div class="announce">${state.announcement.map(a => `<div>${esc(a)}</div>`).join('')}</div>`;
}

function targetPicker(candidates, { confirmLabel, disabledIds = [], extraFor } = {}) {
  return `<div class="grid">${candidates.map(p => playerChip(p, {
    selectable: true, disabled: disabledIds.includes(p.id), extra: extraFor ? extraFor(p) : '',
  })).join('')}</div>
  <button class="btn big primary" data-act="confirm" ${selected ? '' : 'disabled'}>${confirmLabel}${selected ? ': ' + esc(pById(selected)?.name) : ''}</button>`;
}

// ---------- phase views ----------
function viewLobby() {
  const s = state.settings;
  const host = state.me.isHost;
  const total = state.roleOrder.reduce((a, k) => a + s.roles[k], 0);
  const n = state.players.length;
  const link = `${location.origin}${location.pathname}?room=${state.code}`;
  const roleRows = state.roleOrder.map(k => {
    const r = role(k);
    return `<div class="role-row">
      <div class="role-row-name">${r.emoji} <b>${esc(r.name)}</b><div class="muted small">${esc(r.desc)}</div></div>
      <div class="stepper">
        ${host ? `<button class="mini" data-role="${k}" data-d="-1">−</button>` : ''}
        <span class="count">${s.roles[k]}</span>
        ${host ? `<button class="mini" data-role="${k}" data-d="1">+</button>` : ''}
      </div>
    </div>`;
  }).join('');
  const ok = total === n;
  return `
    <div class="card">
      <div class="room-code">ห้อง <b>${state.code}</b></div>
      <div class="row">
        <input readonly value="${esc(link)}" id="shareLink">
        <button class="btn" data-act="copy">📋 คัดลอกลิงก์</button>
      </div>
    </div>
    <div class="card">
      <h3>ผู้เล่น (${n})</h3>
      <div class="grid">${state.players.map(p => playerChip(p, { kick: host && p.id !== state.me.id })).join('')}</div>
    </div>
    <div class="card">
      <h3>🎭 เลือกบทบาท ${host ? '' : '<span class="muted small">(หัวห้องเป็นคนตั้ง)</span>'}</h3>
      ${roleRows}
      <div class="total ${ok ? 'good' : 'bad'}">รวม ${total} บทบาท / ผู้เล่น ${n} คน ${ok ? '✅' : '❌ ต้องเท่ากัน'}</div>
    </div>
    <div class="card">
      <h3>⏱ ตั้งเวลา</h3>
      <div class="setting">
        <label>เวลาประชุม (นาที)</label>
        <input type="number" min="0.5" max="60" step="0.5" id="discMin" value="${s.discussionSec / 60}" ${host ? '' : 'disabled'}>
      </div>
      <div class="presets">${host ? [1, 2, 3, 5, 10].map(m => `<button class="mini" data-disc="${m}">${m} นาที</button>`).join('') : ''}</div>
      <div class="setting">
        <label>เวลาโหวต (วินาที, 0 = ไม่จำกัด)</label>
        <input type="number" min="0" max="600" step="5" id="voteSec" value="${s.voteSec}" ${host ? '' : 'disabled'}>
      </div>
      <label class="check"><input type="checkbox" id="revealRole" ${s.revealRoleOnDeath ? 'checked' : ''} ${host ? '' : 'disabled'}> เปิดเผยบทบาทเมื่อมีคนตาย</label>
    </div>
    ${host
      ? `<button class="btn big primary" data-act="start" ${ok && n >= 3 ? '' : 'disabled'}>🚀 เริ่มเกม</button>`
      : '<p class="muted center">รอหัวห้องเริ่มเกม...</p>'}
    <button class="btn link" data-act="leave">ออกจากห้อง</button>`;
}

function viewRoleReveal() {
  roleHidden = false;
  return `
    <p class="center">ดูบทบาทของคุณ (อย่าให้คนอื่นเห็น!) แล้วกด “พร้อม” — <b>ทุกคนต้องกดครบ</b>จึงจะเข้าสู่กลางคืน</p>
    ${myRoleCard(true)}
    ${progressBar()}
    ${readyButton('🌙 พร้อมเข้าสู่กลางคืน')}
    <div class="grid">${state.players.map(p => playerChip(p, { showReady: true })).join('')}</div>`;
}

function viewNight() {
  const me = state.me;
  const n = state.night || {};
  let body = '';
  if (!me.alive) {
    body = '<p class="center muted">👻 คุณตายแล้ว — นั่งดูเงียบ ๆ นะ</p>';
  } else if (me.role === 'werewolf') {
    const targets = state.players.filter(p => p.alive && p.role !== 'werewolf');
    const votes = n.wolfVotes || [];
    if (!selected && n.myTarget) selected = n.myTarget;
    body = `<h3>🐺 เลือกเหยื่อคืนนี้</h3>
      <p class="muted small">หมาป่าทุกตัวเห็นการเลือกของกันและกัน เปลี่ยนใจได้จนกว่าทุกคนจะกดเสร็จ (เสียงข้างมากชนะ เสมอ = สุ่ม)</p>
      ${targetPicker(targets, {
        confirmLabel: n.myTarget ? '🔁 เปลี่ยนเป็น' : '🩸 กัด',
        extraFor: p => {
          const by = votes.filter(v => v.to === p.id).map(v => esc(pById(v.from)?.name));
          return by.length ? `<div class="votes">🐺 ${by.join(', ')}</div>` : '';
        },
      })}`;
  } else if (me.role === 'seer') {
    const results = (state.seerResults || []).filter(r => r.day === state.day);
    if (n.myTarget) {
      const r = results[results.length - 1];
      body = `<div class="reveal ${r?.isWolf ? 'wolf' : 'safe'}">🔮 ${esc(pById(n.myTarget)?.name)} ${r?.isWolf ? 'เป็น 🐺 หมาป่า!' : 'ไม่ใช่หมาป่า 😇'}</div>
        <p class="muted center">รอคนอื่น...</p>`;
    } else {
      body = `<h3>🔮 เลือกคนที่จะส่อง</h3>${targetPicker(state.players.filter(p => p.alive && p.id !== me.id), { confirmLabel: '🔮 ส่อง' })}`;
    }
  } else if (me.role === 'doctor') {
    if (n.myTarget) {
      body = `<div class="reveal safe">💉 คืนนี้คุณปกป้อง ${esc(pById(n.myTarget)?.name)}</div><p class="muted center">รอคนอื่น...</p>`;
    } else {
      body = `<h3>💉 เลือกคนที่จะปกป้อง</h3>
        ${n.lastDoctorTarget ? `<p class="muted small">คืนก่อนปกป้อง ${esc(pById(n.lastDoctorTarget)?.name)} — คืนนี้เลือกซ้ำไม่ได้</p>` : ''}
        ${targetPicker(state.players.filter(p => p.alive), { confirmLabel: '🛡 ปกป้อง', disabledIds: [n.lastDoctorTarget] })}`;
    }
  } else {
    body = n.done
      ? '<div class="reveal safe">😴 คุณหลับแล้ว... รอเช้า</div>'
      : `<p class="center">คุณไม่มีอะไรต้องทำตอนกลางคืน กดปุ่มเพื่อยืนยันว่าหลับแล้ว</p>
         <button class="btn big primary" data-act="sleep">😴 หลับตา</button>`;
  }
  return `
    <p class="center">🌙 ทุกคนต้องกดทำแอคชั่น/หลับตาให้ครบ จึงจะเปลี่ยนเป็นกลางวัน</p>
    ${myRoleCard()}
    ${body}
    ${progressBar()}`;
}

function viewDawn() {
  return `
    ${announcementBox()}
    <p class="center">ทุกคนกด “พร้อม” ให้ครบ เพื่อเริ่มประชุม (จับเวลา ${fmt(state.settings.discussionSec)})</p>
    ${progressBar()}
    ${readyButton('☀️ พร้อมเริ่มประชุม')}
    <div class="grid">${state.players.map(p => playerChip(p, { showReady: true })).join('')}</div>`;
}

function viewDay() {
  return `
    ${announcementBox()}
    <div class="bigtimer" id="timer"></div>
    <p class="center">🗣 คุยกันว่าใครคือหมาป่า! หมดเวลาแล้วจะเข้าสู่การโหวตอัตโนมัติ<br>
      <span class="muted small">ถ้าทุกคนกด “ขอโหวตเลย” ครบ จะข้ามไปโหวตทันที</span></p>
    ${myRoleCard()}
    ${progressBar()}
    ${readyButton('🗳 ขอโหวตเลย', '✅ ขอโหวตแล้ว (กดเพื่อยกเลิก)')}
    <div class="grid">${state.players.map(p => playerChip(p, { showReady: true })).join('')}</div>`;
}

function viewVote() {
  const me = state.me;
  let body;
  if (!me.alive) body = '<p class="center muted">👻 คนตายโหวตไม่ได้</p>';
  else {
    const voted = state.myVote;
    if (!selected && voted && voted !== 'abstain') selected = voted;
    body = `
      ${voted ? `<p class="center ok-text">คุณโหวต: <b>${voted === 'abstain' ? 'งดออกเสียง' : esc(pById(voted)?.name)}</b> (เปลี่ยนได้จนกว่าทุกคนโหวตครบ)</p>` : ''}
      ${targetPicker(state.players.filter(p => p.alive && p.id !== me.id), { confirmLabel: '🪢 โหวต' })}
      <button class="btn" data-act="abstain">🤐 งดออกเสียง</button>`;
  }
  return `
    <div class="bigtimer" id="timer"></div>
    <p class="center">🗳 เลือกคนที่คิดว่าเป็นหมาป่า — ทุกคนโหวตครบหรือหมดเวลาจะประกาศผล</p>
    ${myRoleCard()}
    ${body}
    ${progressBar()}`;
}

function tallyBox() {
  if (!state.voteTally) return '';
  const byTarget = {};
  for (const v of state.voteTally) (byTarget[v.to || 'abstain'] ||= []).push(v.from);
  const rows = Object.entries(byTarget).sort((a, b) => b[1].length - a[1].length).map(([to, froms]) =>
    `<div class="tally-row"><b>${to === 'abstain' ? '🤐 งดออกเสียง' : esc(pById(to)?.name)}</b>
      <span class="count">${froms.length}</span>
      <div class="muted small">${froms.map(f => esc(pById(f)?.name)).join(', ')}</div></div>`).join('');
  return `<div class="card"><h3>ผลโหวต</h3>${rows}</div>`;
}

function viewVoteResult() {
  return `
    ${announcementBox()}
    ${tallyBox()}
    <p class="center">ทุกคนกด “พร้อม” ให้ครบ เพื่อเข้าสู่กลางคืน</p>
    ${progressBar()}
    ${readyButton('🌙 พร้อมเข้าสู่กลางคืน')}
    <div class="grid">${state.players.map(p => playerChip(p, { showReady: true })).join('')}</div>`;
}

function viewHunter() {
  const mine = state.hunterId === state.me.id;
  return `
    ${announcementBox()}
    ${mine ? `<h3>🏹 คุณตายแล้ว! เลือกคนที่จะยิงตามไป</h3>
      ${targetPicker(state.players.filter(p => p.alive), { confirmLabel: '🏹 ยิง' })}
      <button class="btn" data-act="noShoot">ไม่ยิงใคร</button>`
    : `<p class="center">รอ ${esc(pById(state.hunterId)?.name)} (นายพราน) เลือกยิง...</p>`}`;
}

function viewGameover() {
  const win = state.winner === 'village';
  const seer = (state.seerResults || []).map(r =>
    `<div>คืน ${r.day}: ส่อง ${esc(pById(r.targetId)?.name)} → ${r.isWolf ? '🐺' : '😇'}</div>`).join('');
  return `
    <div class="winner ${win ? 'village' : 'wolf'}">${win ? '🎉 ฝ่ายชาวบ้านชนะ!' : '🐺 ฝ่ายหมาป่าชนะ!'}</div>
    ${announcementBox()}
    <div class="card"><h3>บทบาทของทุกคน</h3>
      <div class="grid">${state.players.map(p => playerChip(p)).join('')}</div></div>
    ${seer ? `<div class="card"><h3>🔮 ผลการส่องของหมอดู</h3>${seer}</div>` : ''}
    ${state.me.isHost ? '<button class="btn big primary" data-act="playAgain">🔄 เล่นอีกครั้ง</button>' : '<p class="muted center">รอหัวห้องเริ่มรอบใหม่...</p>'}
    <button class="btn link" data-act="leave">ออกจากห้อง</button>`;
}

const VIEWS = {
  lobby: viewLobby, roleReveal: viewRoleReveal, night: viewNight, dawn: viewDawn,
  day: viewDay, vote: viewVote, voteResult: viewVoteResult, hunter: viewHunter, gameover: viewGameover,
};

function render() {
  if (!state) return;
  $('#home').classList.add('hidden');
  const g = $('#game');
  g.classList.remove('hidden');
  const night = NIGHT_PHASES.includes(state.phase);
  document.body.className = night ? 'theme-night' : 'theme-day';
  const icon = { lobby: '🏠', roleReveal: '🎭', night: '🌙', dawn: '🌅', day: '☀️', vote: '🗳', voteResult: '🪢', hunter: '🏹', gameover: '🏁' }[state.phase];
  const showLog = state.phase !== 'lobby' && state.log.length;
  g.innerHTML = `
    <header class="topbar">
      <div class="phase">${icon} ${esc(state.phaseName)}${state.day ? ` <span class="muted small">· วันที่ ${state.day}</span>` : ''}</div>
      ${['day', 'vote'].includes(state.phase) ? '' : '<div class="timer" id="timer"></div>'}
      <div class="muted small">ห้อง ${state.code}</div>
    </header>
    <main>${VIEWS[state.phase]()}</main>
    ${hostBar()}
    ${showLog ? `<details class="log"><summary>📜 บันทึกเหตุการณ์</summary>${state.log.slice().reverse().map(l => `<div>${esc(l.text)}</div>`).join('')}</details>` : ''}`;
}

// ---------- events (delegated) ----------
document.addEventListener('click', async e => {
  if (!state) return;
  const sel = e.target.closest('[data-select]');
  if (sel) { selected = sel.dataset.select; render(); return; }

  const kick = e.target.closest('[data-kick]');
  if (kick) {
    const p = pById(kick.dataset.kick);
    if (confirm(`เตะ ${p?.name} ออกจากห้อง?`)) emit('kick', { playerId: kick.dataset.kick });
    return;
  }
  const roleBtn = e.target.closest('[data-role]');
  if (roleBtn) {
    const k = roleBtn.dataset.role;
    const v = Math.max(0, state.settings.roles[k] + Number(roleBtn.dataset.d));
    emit('updateSettings', { roles: { [k]: v } });
    return;
  }
  const disc = e.target.closest('[data-disc]');
  if (disc) { emit('updateSettings', { discussionSec: Number(disc.dataset.disc) * 60 }); return; }

  const actEl = e.target.closest('[data-act]');
  if (!actEl) return;
  const act = actEl.dataset.act;
  switch (act) {
    case 'copy': {
      const link = $('#shareLink').value;
      try { await navigator.clipboard.writeText(link); toast('คัดลอกลิงก์แล้ว ส่งให้เพื่อนได้เลย!'); }
      catch { $('#shareLink').select(); toast('กดค้างเพื่อคัดลอกลิงก์'); }
      break;
    }
    case 'start': emit('start'); break;
    case 'ready': emit('ready'); break;
    case 'sleep': emit('nightAction', {}); break;
    case 'toggleRole': if (state.phase !== 'roleReveal') { roleHidden = !roleHidden; render(); } break;
    case 'confirm': {
      if (!selected) return;
      if (state.phase === 'night') emit('nightAction', { targetId: selected });
      else if (state.phase === 'vote') emit('vote', { targetId: selected });
      else if (state.phase === 'hunter') emit('hunterShoot', { targetId: selected });
      break;
    }
    case 'abstain': selected = null; emit('vote', { targetId: null }); break;
    case 'noShoot': if (confirm('ไม่ยิงใครเลยใช่ไหม?')) emit('hunterShoot', { targetId: null }); break;
    case 'forceNext':
      if (confirm('บังคับไปขั้นต่อไปโดยไม่รอคนที่ยังไม่กด? (ใช้เมื่อมีคนหลุด/ไม่ตอบ)')) emit('forceNext');
      break;
    case 'addTime': emit('addTime', { sec: Number(actEl.dataset.sec) }); break;
    case 'playAgain': emit('playAgain'); break;
    case 'leave':
      if (!confirm('ออกจากห้อง?')) return;
      await emit('leave');
      localStorage.removeItem('ww_room');
      state = null;
      showHome();
      break;
  }
});

document.addEventListener('change', e => {
  if (!state || state.phase !== 'lobby') return;
  if (e.target.id === 'discMin') emit('updateSettings', { discussionSec: Math.round(Number(e.target.value) * 60) });
  if (e.target.id === 'voteSec') emit('updateSettings', { voteSec: Number(e.target.value) });
  if (e.target.id === 'revealRole') emit('updateSettings', { revealRoleOnDeath: e.target.checked });
});
