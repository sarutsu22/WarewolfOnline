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
let selectedMulti = []; // cupid: two lovers
let witchMode = null; // 'heal' | 'poison'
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
    selectedMulti = [];
    witchMode = null;
    if (lastPhaseKey && navigator.vibrate) navigator.vibrate(150);
    roleHidden = true; // hide role card on every phase change (privacy)
    lastPhaseKey = key;
  }
  state = s;
  render();
  if (typeof Call !== 'undefined') Call.onState();
}

function showHome() {
  if (typeof Call !== 'undefined') { Call.leave(); Call.hide(); }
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
const NIGHT_PHASES = ['lobby', 'roleReveal', 'night', 'revenge'];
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
  if (opts.selectable && (selected === p.id || selectedMulti.includes(p.id))) classes.push('selected');
  if (p.winner) classes.push('winner-chip');
  if (opts.disabled) classes.push('disabled');
  const isMe = p.id === state.me.id;
  return `<div class="${classes.join(' ')}" ${opts.selectable && !opts.disabled ? `data-select="${p.id}"` : ''}>
    <div class="chip-top">
      <span class="dot ${p.connected ? 'on' : 'off'}" title="${p.connected ? 'ออนไลน์' : 'หลุด'}"></span>
      <span class="chip-name">${p.winner ? '🏆 ' : ''}${p.id === state.hostId ? '👑 ' : ''}${esc(p.name)}${isMe ? ' (คุณ)' : ''}${p.lover ? ' 💞' : ''}</span>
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
  const others = state.players.filter(p => p.id !== me.id && p.role);
  const killers = others.filter(p => role(p.role).killer).map(p => `${esc(p.name)} ${role(p.role).emoji}`);
  let extra = '';
  if (r.killer) extra = `ฝูงหมาป่า: ${killers.length ? killers.join(', ') : 'ไม่มี (คุณเป็นหมาป่าตัวเดียว)'}`;
  if (me.role === 'minion') extra = `หมาป่าที่คุณรับใช้: ${killers.join(', ') || '-'}`;
  if (me.role === 'mason') {
    const m = others.filter(p => p.role === 'mason').map(p => esc(p.name));
    extra = `ฝาแฝดของคุณ: ${m.join(', ') || 'ไม่มี (คุณเป็นฝาแฝดคนเดียว)'}`;
  }
  return `<div class="rolecard team-${r.team} ${big ? 'big' : ''}" data-act="toggleRole">
    <div class="role-emoji">${r.emoji}</div>
    <div class="role-name">${esc(r.name)}</div>
    <div class="role-desc">${esc(r.desc)}</div>
    <div class="muted small">${TEAM_NAMES[r.team]}</div>
    ${extra ? `<div class="role-extra">${extra}</div>` : ''}
    ${!big ? '<div class="muted small">แตะเพื่อซ่อน</div>' : ''}
  </div>`;
}

const TEAM_NAMES = { village: 'ฝ่ายชาวบ้าน', wolf: 'ฝ่ายหมาป่า', neutral: 'ฝ่ายอิสระ (เล่นเพื่อตัวเอง)' };

function notesBox() {
  if (!state.notes?.length) return '';
  return `<details class="card notes" ${state.phase === 'night' ? 'open' : ''}><summary>📒 สมุดลับของคุณ (${state.notes.length})</summary>
    ${state.notes.slice().reverse().map(n => `<div>${esc(n.text)}</div>`).join('')}</details>`;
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
  let lastTeam = null;
  const roleRows = state.roleOrder.map(k => {
    const r = role(k);
    const head = r.team !== lastTeam ? `<div class="team-head team-${r.team}">${TEAM_NAMES[r.team]}</div>` : '';
    lastTeam = r.team;
    return `${head}<div class="role-row ${s.roles[k] ? 'active' : ''}">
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

function waitingBox(text) {
  const tonight = (state.notes || []).filter(x => x.day === state.day);
  return `${tonight.map(x => `<div class="reveal ${/หมาป่า!|หมอดู!/.test(x.text) ? 'wolf' : 'safe'}">${esc(x.text)}</div>`).join('')}
    <div class="reveal safe">${text}</div><p class="muted center">รอคนอื่น...</p>`;
}

function viewNight() {
  const me = state.me;
  const n = state.night || {};
  const a = n.myAction || {};
  const alive = state.players.filter(p => p.alive);
  const aliveOthers = alive.filter(p => p.id !== me.id);
  let body = '';
  if (!me.alive) {
    body = '<p class="center muted">👻 คุณตายแล้ว — นั่งดูเงียบ ๆ นะ</p>';
  } else if (n.kind === 'wolf') {
    const targets = alive.filter(p => !(p.role && role(p.role).killer));
    const votes = n.wolfVotes || [];
    if (!selected && a.targetId) selected = a.targetId;
    const status = n.agreed
      ? `<div class="reveal wolf">🩸 ทั้งฝูงตกลงกัด: ${esc(pById(n.agreed)?.name)}</div>`
      : n.packSize > 1
        ? `<div class="reveal safe">⚠️ ฝูงยังเลือกไม่ตรงกัน (${votes.length}/${n.packSize} ตัวเลือกแล้ว) — ต้องเลือกคนเดียวกันทั้งฝูง</div>`
        : '';
    body = `<h3>🐺 เลือกเหยื่อคืนนี้ (1 คนต่อคืน)</h3>
      <p class="muted small">หมาป่าทั้งฝูงต้องเลือก<b>คนเดียวกัน</b> กลางคืนจึงจะจบ — เห็นการเลือกของเพื่อนหมาป่า และเปลี่ยนใจได้จนกว่าจะตรงกัน</p>
      ${status}
      ${targetPicker(targets, {
        confirmLabel: a.targetId ? '🔁 เปลี่ยนเป็น' : '🩸 กัด',
        extraFor: p => {
          const by = votes.filter(v => v.to === p.id).map(v => esc(pById(v.from)?.name));
          return by.length ? `<div class="votes">🐺 ${by.join(', ')}</div>` : '';
        },
      })}`;
  } else if (n.done) {
    const t = a.targetId ? esc(pById(a.targetId)?.name) : '';
    const msg = {
      protect: me.role === 'bodyguard' ? `🛡️ คืนนี้คุณเฝ้า ${t}` : `💉 คืนนี้คุณปกป้อง ${t}`,
      kill: `🔪 คืนนี้คุณเลือกฆ่า ${t}`,
      witch: a.mode === 'heal' ? `🧪 คุณใช้ยารักษากับ ${t}` : a.mode === 'poison' ? `☠️ คุณวางยาพิษ ${t}` : '🧙 คืนนี้คุณไม่ใช้ยา',
      cupid: '💘 แผลงศรเรียบร้อย',
    }[n.kind] || '😴 คุณหลับแล้ว... รอเช้า';
    body = waitingBox(msg);
  } else if (n.kind === 'check') {
    const seer = me.role === 'seer';
    body = `<h3>${seer ? '🔮 เลือกคนที่จะส่อง (เป็นหมาป่าไหม?)' : '🧿 เลือกคนที่จะส่อง (เป็นหมอดูไหม?)'}</h3>
      ${targetPicker(aliveOthers, { confirmLabel: '🔍 ส่อง' })}`;
  } else if (n.kind === 'protect') {
    const doctor = me.role === 'doctor';
    body = `<h3>${doctor ? '💉 เลือกคนที่จะปกป้อง' : '🛡️ เลือกคนที่จะเฝ้า (ถ้าเขาถูกฆ่า คุณตายแทน)'}</h3>
      ${doctor && n.lastTarget ? `<p class="muted small">คืนก่อนปกป้อง ${esc(pById(n.lastTarget)?.name)} — คืนนี้เลือกซ้ำไม่ได้</p>` : ''}
      ${targetPicker(doctor ? alive : aliveOthers, { confirmLabel: doctor ? '💉 ปกป้อง' : '🛡️ เฝ้า', disabledIds: [n.lastTarget] })}`;
  } else if (n.kind === 'kill') {
    body = `<h3>🔪 เลือกเหยื่อของคุณคืนนี้</h3>${targetPicker(aliveOthers, { confirmLabel: '🔪 ฆ่า' })}`;
  } else if (n.kind === 'medium') {
    body = `<h3>🕯️ เลือกวิญญาณที่จะคุยด้วย</h3>${targetPicker(state.players.filter(p => !p.alive), { confirmLabel: '🕯️ เรียกวิญญาณ' })}`;
  } else if (n.kind === 'cupid') {
    const names = selectedMulti.map(id => esc(pById(id)?.name)).join(' ❤️ ');
    body = `<h3>💘 เลือก 2 คนให้เป็นคู่รัก</h3>
      <div class="grid">${alive.map(p => playerChip(p, { selectable: true })).join('')}</div>
      <button class="btn big primary" data-act="cupid" ${selectedMulti.length === 2 ? '' : 'disabled'}>💘 แผลงศร ${names}</button>`;
  } else if (n.kind === 'witch') {
    const used = n.witchUsed || {};
    const modeBtn = (m, label, isUsed) => `<button class="btn ${witchMode === m ? 'primary' : ''}" data-act="witchMode" data-mode="${m}" ${isUsed ? 'disabled' : ''}>${label}${isUsed ? ' (ใช้แล้ว)' : ''}</button>`;
    body = `<h3>🧙 คืนนี้จะใช้ยาไหม?</h3>
      <div class="row">${modeBtn('heal', '🧪 ยารักษา', used.heal)}${modeBtn('poison', '☠️ ยาพิษ', used.poison)}</div>
      ${witchMode ? targetPicker(witchMode === 'poison' ? aliveOthers : alive, { confirmLabel: witchMode === 'heal' ? '🧪 ให้ยารักษา' : '☠️ วางยาพิษ' }) : ''}
      <button class="btn" data-act="sleep">😴 ไม่ใช้ยา หลับเลย</button>`;
  } else {
    body = `<p class="center">คุณไม่มีอะไรต้องทำตอนกลางคืน กดปุ่มเพื่อยืนยันว่าหลับแล้ว</p>
         <button class="btn big primary" data-act="sleep">😴 หลับตา</button>`;
  }
  return `
    <p class="center">🌙 ทุกคนต้องกดทำแอคชั่น/หลับตาให้ครบ จึงจะเปลี่ยนเป็นกลางวัน</p>
    ${myRoleCard()}
    ${body}
    ${notesBox()}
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
    ${notesBox()}
    ${progressBar()}
    ${readyButton('🗳 ขอโหวตเลย', '✅ ขอโหวตแล้ว (กดเพื่อยกเลิก)')}
    <div class="grid">${state.players.map(p => playerChip(p, { showReady: true })).join('')}</div>`;
}

function viewVote() {
  const me = state.me;
  let body;
  if (!me.alive) body = '<p class="center muted">👻 คนตายโหวตไม่ได้</p>';
  else if (!me.canVote) body = '<p class="center muted">🤪 คุณเสียสิทธิ์โหวตแล้ว</p>';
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
  for (const v of state.voteTally) (byTarget[v.to || 'abstain'] ||= []).push(v);
  const sum = vs => vs.reduce((a, v) => a + (v.weight || 1), 0);
  const rows = Object.entries(byTarget).sort((a, b) => sum(b[1]) - sum(a[1])).map(([to, vs]) =>
    `<div class="tally-row"><b>${to === 'abstain' ? '🤐 งดออกเสียง' : esc(pById(to)?.name)}</b>
      <span class="count">${sum(vs)}</span>
      <div class="muted small">${vs.map(v => esc(pById(v.from)?.name) + (v.weight > 1 ? ` (x${v.weight})` : '')).join(', ')}</div></div>`).join('');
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

function viewRevenge() {
  const mine = state.shooterId === state.me.id;
  const shooter = pById(state.shooterId);
  const r = shooter?.role ? role(shooter.role) : { emoji: '🏹', name: '' };
  return `
    ${announcementBox()}
    ${mine ? `<h3>${r.emoji} คุณตายแล้ว! เลือกคนที่จะพาไปตายด้วย</h3>
      ${targetPicker(state.players.filter(p => p.alive), { confirmLabel: `${r.emoji} เอาไปด้วย` })}
      <button class="btn" data-act="noShoot">ไม่เอาใครไป</button>`
    : `<p class="center">รอ ${esc(shooter?.name)} (${r.emoji} ${esc(r.name)}) ตัดสินใจ...</p>`}`;
}

function viewGameover() {
  return `
    <div class="winner ${esc(state.winner)}">${esc(state.winnerText)}</div>
    <p class="center">${state.players.find(p => p.id === state.me.id)?.winner ? '🏆 คุณชนะ!' : '😢 คุณแพ้'}</p>
    ${announcementBox()}
    <div class="card"><h3>บทบาทของทุกคน</h3>
      <div class="grid">${state.players.map(p => playerChip(p)).join('')}</div></div>
    ${tallyBox()}
    ${notesBox()}
    ${state.me.isHost ? '<button class="btn big primary" data-act="playAgain">🔄 เล่นอีกครั้ง</button>' : '<p class="muted center">รอหัวห้องเริ่มรอบใหม่...</p>'}
    <button class="btn link" data-act="leave">ออกจากห้อง</button>`;
}

const VIEWS = {
  lobby: viewLobby, roleReveal: viewRoleReveal, night: viewNight, dawn: viewDawn,
  day: viewDay, vote: viewVote, voteResult: viewVoteResult, revenge: viewRevenge, gameover: viewGameover,
};

function render() {
  if (!state) return;
  $('#home').classList.add('hidden');
  const g = $('#game');
  g.classList.remove('hidden');
  const night = NIGHT_PHASES.includes(state.phase);
  document.body.className = night ? 'theme-night' : 'theme-day';
  const icon = { lobby: '🏠', roleReveal: '🎭', night: '🌙', dawn: '🌅', day: '☀️', vote: '🗳', voteResult: '🪢', revenge: '💀', gameover: '🏁' }[state.phase];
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
  if (sel) {
    const id = sel.dataset.select;
    if (state.phase === 'night' && state.night?.kind === 'cupid') {
      selectedMulti = selectedMulti.includes(id) ? selectedMulti.filter(x => x !== id) : [...selectedMulti, id].slice(-2);
    } else selected = id;
    render();
    return;
  }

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
    case 'sleep': emit('nightAction', { mode: 'none' }); break;
    case 'toggleRole': if (state.phase !== 'roleReveal') { roleHidden = !roleHidden; render(); } break;
    case 'confirm': {
      if (!selected) return;
      if (state.phase === 'night') emit('nightAction', { targetId: selected, mode: witchMode || undefined });
      else if (state.phase === 'vote') emit('vote', { targetId: selected });
      else if (state.phase === 'revenge') emit('revengeShoot', { targetId: selected });
      break;
    }
    case 'abstain': selected = null; emit('vote', { targetId: null }); break;
    case 'noShoot': if (confirm('ไม่เอาใครไปด้วยใช่ไหม?')) emit('revengeShoot', { targetId: null }); break;
    case 'cupid': if (selectedMulti.length === 2) emit('nightAction', { targetId: selectedMulti[0], targetId2: selectedMulti[1] }); break;
    case 'witchMode': witchMode = actEl.dataset.mode; selected = null; render(); break;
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
