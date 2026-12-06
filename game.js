// ===== Werewolf game logic (server-side, authoritative) =====

const ROLES = {
  werewolf: {
    name: 'มนุษย์หมาป่า', emoji: '🐺', team: 'wolf',
    desc: 'ทุกคืนเลือกเหยื่อ 1 คนร่วมกับหมาป่าตัวอื่น ชนะเมื่อจำนวนหมาป่าเท่ากับหรือมากกว่าชาวบ้าน',
  },
  villager: {
    name: 'ชาวบ้าน', emoji: '🧑‍🌾', team: 'village',
    desc: 'ไม่มีพลังพิเศษ ใช้การพูดคุยและโหวตหาหมาป่าให้เจอ',
  },
  seer: {
    name: 'หมอดู', emoji: '🔮', team: 'village',
    desc: 'ทุกคืนเลือกส่อง 1 คน เพื่อรู้ว่าเป็นหมาป่าหรือไม่',
  },
  doctor: {
    name: 'หมอ', emoji: '💉', team: 'village',
    desc: 'ทุกคืนเลือกปกป้อง 1 คน (รวมตัวเองได้) แต่ห้ามปกป้องคนเดิมติดกัน 2 คืน',
  },
  hunter: {
    name: 'นายพราน', emoji: '🏹', team: 'village',
    desc: 'เมื่อตาย (ไม่ว่าจากหมาป่าหรือการโหวต) ยิงพาคนอื่นตายไปด้วยได้ 1 คน',
  },
};
const ROLE_ORDER = ['werewolf', 'seer', 'doctor', 'hunter', 'villager'];

const PHASE_NAMES = {
  lobby: 'ห้องรอ',
  roleReveal: 'ดูบทบาทของตัวเอง',
  night: 'กลางคืน',
  dawn: 'รุ่งเช้า',
  day: 'ประชุมหมู่บ้าน',
  vote: 'โหวตแขวนคอ',
  voteResult: 'ผลการโหวต',
  hunter: 'นายพรานยิง',
  gameover: 'จบเกม',
};

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function clampInt(v, min, max, def) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n)) return def;
  return Math.max(min, Math.min(max, n));
}

class Room {
  constructor(code, onChange) {
    this.code = code;
    this.onChange = onChange; // called whenever state should be re-broadcast
    this.players = new Map(); // id -> player
    this.order = []; // join order of ids
    this.hostId = null;
    this.settings = {
      roles: { werewolf: 1, seer: 1, doctor: 1, hunter: 0, villager: 1 },
      discussionSec: 180,
      voteSec: 60,
      revealRoleOnDeath: true,
    };
    this.resetGame();
    this.lastActivity = Date.now();
  }

  resetGame() {
    this.phase = 'lobby';
    this.day = 0;
    this.ready = new Set();
    this.night = null;
    this.votes = new Map();
    this.voteTally = null;
    this.deadline = null;
    this.timer = null;
    this.announcement = [];
    this.log = [];
    this.winner = null;
    this.hunter = null; // { hunterId, next }
    this.lastDoctorTarget = null;
    this.seerResults = []; // [{day, targetId, isWolf}]
    for (const p of this.players.values()) {
      p.role = null;
      p.alive = true;
    }
  }

  // ---------- players ----------
  addPlayer(id, name) {
    if (this.players.has(id)) {
      const p = this.players.get(id);
      p.name = name || p.name;
      p.connected = true;
      return { ok: true, player: p };
    }
    if (this.phase !== 'lobby') return { ok: false, error: 'เกมเริ่มไปแล้ว เข้าร่วมไม่ได้' };
    if (this.players.size >= 30) return { ok: false, error: 'ห้องเต็มแล้ว' };
    const clean = String(name || '').trim().slice(0, 20);
    if (!clean) return { ok: false, error: 'กรุณาใส่ชื่อ' };
    if ([...this.players.values()].some(p => p.name === clean)) {
      return { ok: false, error: 'ชื่อนี้มีคนใช้แล้วในห้อง' };
    }
    const p = { id, name: clean, connected: true, role: null, alive: true };
    this.players.set(id, p);
    this.order.push(id);
    if (!this.hostId) this.hostId = id;
    this.autoBalanceVillagers();
    return { ok: true, player: p };
  }

  removePlayer(id) {
    if (!this.players.has(id)) return;
    this.players.delete(id);
    this.order = this.order.filter(x => x !== id);
    if (this.hostId === id) this.hostId = this.order[0] || null;
    this.autoBalanceVillagers();
  }

  setConnected(id, connected) {
    const p = this.players.get(id);
    if (!p) return;
    p.connected = connected;
    if (!connected && this.hostId === id) {
      // pass host to a connected player so the game can't get stuck
      const next = this.order.find(x => this.players.get(x).connected);
      if (next) this.hostId = next;
    }
  }

  // keep villager count so total roles == player count (in lobby)
  autoBalanceVillagers() {
    if (this.phase !== 'lobby') return;
    const r = this.settings.roles;
    const special = ROLE_ORDER.filter(k => k !== 'villager').reduce((s, k) => s + r[k], 0);
    r.villager = Math.max(0, this.players.size - special);
  }

  updateSettings(by, s) {
    if (by !== this.hostId || this.phase !== 'lobby') return 'เฉพาะหัวห้องที่ตั้งค่าได้';
    if (s.roles) {
      for (const k of ROLE_ORDER) {
        if (s.roles[k] !== undefined) this.settings.roles[k] = clampInt(s.roles[k], 0, 30, 0);
      }
      // เปลี่ยนบทบาทพิเศษ -> ปรับจำนวนชาวบ้านให้พอดีกับคนอัตโนมัติ
      if (s.roles.villager === undefined) this.autoBalanceVillagers();
    }
    if (s.discussionSec !== undefined) this.settings.discussionSec = clampInt(s.discussionSec, 10, 3600, 180);
    if (s.voteSec !== undefined) this.settings.voteSec = clampInt(s.voteSec, 0, 600, 60);
    if (s.revealRoleOnDeath !== undefined) this.settings.revealRoleOnDeath = !!s.revealRoleOnDeath;
    return null;
  }

  // ---------- helpers ----------
  alivePlayers() { return this.order.map(id => this.players.get(id)).filter(p => p && p.alive); }
  aliveIds() { return this.alivePlayers().map(p => p.id); }
  name(id) { return this.players.get(id)?.name ?? '?'; }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.deadline = null;
  }

  setTimer(sec, fn) {
    this.clearTimer();
    this.deadline = Date.now() + sec * 1000;
    const phaseAtSet = this.phase;
    const dayAtSet = this.day;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.phase === phaseAtSet && this.day === dayAtSet) {
        fn();
        this.onChange();
      }
    }, sec * 1000);
  }

  setPhase(phase) {
    this.clearTimer();
    this.phase = phase;
    this.ready = new Set();
  }

  addLog(text) { this.log.push({ day: this.day, phase: this.phase, text }); }

  // ---------- start ----------
  start(by) {
    if (by !== this.hostId) return 'เฉพาะหัวห้องที่เริ่มเกมได้';
    if (this.phase !== 'lobby') return 'เกมเริ่มไปแล้ว';
    const r = this.settings.roles;
    const total = ROLE_ORDER.reduce((s, k) => s + r[k], 0);
    const n = this.players.size;
    if (n < 3) return 'ต้องมีผู้เล่นอย่างน้อย 3 คน';
    if (total !== n) return `จำนวนบทบาท (${total}) ต้องเท่ากับจำนวนผู้เล่น (${n})`;
    if (r.werewolf < 1) return 'ต้องมีหมาป่าอย่างน้อย 1 ตัว';
    if (r.werewolf >= n - r.werewolf) return 'หมาป่าต้องน้อยกว่าฝ่ายชาวบ้าน';

    const deck = [];
    for (const k of ROLE_ORDER) for (let i = 0; i < r[k]; i++) deck.push(k);
    const shuffled = shuffle(deck);
    this.resetGame();
    this.order.forEach((id, i) => {
      const p = this.players.get(id);
      p.role = shuffled[i];
      p.alive = true;
    });
    this.setPhase('roleReveal');
    this.addLog('เกมเริ่มแล้ว! ทุกคนดูบทบาทของตัวเอง');
    return null;
  }

  // ---------- ready gating (every phase change needs everyone alive to press) ----------
  markReady(id) {
    const p = this.players.get(id);
    if (!p || !p.alive) return 'คนที่ตายแล้วไม่ต้องกดพร้อม';
    if (!['roleReveal', 'dawn', 'day', 'voteResult'].includes(this.phase)) return 'ตอนนี้ยังกดพร้อมไม่ได้';
    if (this.ready.has(id)) this.ready.delete(id); // toggle (กดยกเลิกได้)
    else this.ready.add(id);
    this.checkReadyAll();
    return null;
  }

  checkReadyAll() {
    const alive = this.aliveIds();
    if (!alive.every(id => this.ready.has(id))) return;
    this.advanceFromReady();
  }

  advanceFromReady() {
    switch (this.phase) {
      case 'roleReveal':
      case 'voteResult':
        this.startNight();
        break;
      case 'dawn':
        this.startDay();
        break;
      case 'day':
        this.startVote(); // ทุกคนกดขอโหวตก่อนหมดเวลา
        break;
    }
  }

  // host can push the game forward when somebody is AFK / disconnected
  forceNext(by) {
    if (by !== this.hostId) return 'เฉพาะหัวห้อง';
    switch (this.phase) {
      case 'roleReveal': case 'voteResult': case 'dawn': case 'day':
        this.advanceFromReady(); break;
      case 'night': this.resolveNight(); break;
      case 'vote': this.resolveVote(); break;
      case 'hunter': this.hunterShoot(this.hunter.hunterId, null); break;
      default: return 'ข้ามไม่ได้';
    }
    return null;
  }

  addTime(by, sec) {
    if (by !== this.hostId) return 'เฉพาะหัวห้อง';
    if (this.phase !== 'day' || !this.deadline) return 'เพิ่มเวลาได้เฉพาะตอนประชุม';
    const remain = Math.max(0, (this.deadline - Date.now()) / 1000);
    this.setTimer(remain + clampInt(sec, -600, 600, 30), () => this.startVote());
    return null;
  }

  // ---------- night ----------
  startNight() {
    this.day += 1;
    this.setPhase('night');
    this.night = { wolfVotes: new Map(), seerTarget: null, doctorTarget: null, done: new Set() };
    this.announcement = [];
    this.addLog(`🌙 คืนที่ ${this.day} เริ่มต้น`);
  }

  nightAction(id, targetId) {
    if (this.phase !== 'night') return 'ไม่ใช่ช่วงกลางคืน';
    const p = this.players.get(id);
    if (!p || !p.alive) return 'คุณตายแล้ว';
    const n = this.night;
    const target = targetId ? this.players.get(targetId) : null;

    switch (p.role) {
      case 'werewolf':
        if (!target || !target.alive) return 'เลือกเป้าหมายที่ยังมีชีวิต';
        if (target.role === 'werewolf') return 'กัดหมาป่าด้วยกันไม่ได้';
        n.wolfVotes.set(id, targetId); // เปลี่ยนใจได้จนกว่าทุกคนจะเสร็จ
        n.done.add(id);
        break;
      case 'seer':
        if (n.seerTarget) return 'คืนนี้ส่องไปแล้ว';
        if (!target || !target.alive || target.id === id) return 'เลือกคนอื่นที่ยังมีชีวิต';
        n.seerTarget = targetId;
        this.seerResults.push({ day: this.day, targetId, isWolf: target.role === 'werewolf' });
        n.done.add(id);
        break;
      case 'doctor':
        if (n.doctorTarget) return 'คืนนี้เลือกไปแล้ว';
        if (!target || !target.alive) return 'เลือกคนที่ยังมีชีวิต';
        if (targetId === this.lastDoctorTarget) return 'ห้ามปกป้องคนเดิมติดกัน 2 คืน';
        n.doctorTarget = targetId;
        n.done.add(id);
        break;
      default:
        // ชาวบ้าน / นายพราน: แค่กด "หลับตา" เพื่อยืนยันว่าพร้อม
        n.done.add(id);
    }
    if (this.aliveIds().every(x => n.done.has(x))) this.resolveNight();
    return null;
  }

  resolveNight() {
    const n = this.night;
    // majority of wolf votes, ties broken randomly
    const tally = new Map();
    for (const t of n.wolfVotes.values()) tally.set(t, (tally.get(t) || 0) + 1);
    let victim = null;
    if (tally.size) {
      const max = Math.max(...tally.values());
      const top = [...tally.entries()].filter(([, c]) => c === max).map(([t]) => t);
      victim = shuffle(top)[0];
    }
    this.lastDoctorTarget = n.doctorTarget;

    this.announcement = [];
    const deaths = [];
    if (victim && victim !== n.doctorTarget && this.players.get(victim)?.alive) {
      deaths.push(victim);
      this.announcement.push(`☠️ เมื่อคืน ${this.name(victim)} ถูกหมาป่าฆ่าตาย${this.roleSuffix(victim)}`);
    } else {
      this.announcement.push('✨ เมื่อคืนไม่มีใครตาย');
    }
    this.announcement.forEach(t => this.addLog(t));
    this.setPhase('dawn');
    this.kill(deaths, 'dawn');
  }

  roleSuffix(id) {
    if (!this.settings.revealRoleOnDeath) return '';
    const r = ROLES[this.players.get(id).role];
    return ` (${r.emoji} ${r.name})`;
  }

  // kill players; handles hunter + win check. next = phase to continue in
  kill(ids, next) {
    let hunterDied = null;
    for (const id of ids) {
      const p = this.players.get(id);
      if (!p || !p.alive) continue;
      p.alive = false;
      if (p.role === 'hunter') hunterDied = id;
    }
    if (hunterDied) {
      this.hunter = { hunterId: hunterDied, next };
      this.setPhase('hunter');
      this.announcement.push(`🏹 ${this.name(hunterDied)} คือนายพราน! กำลังเลือกยิงคนตายตาม...`);
      return;
    }
    if (this.checkWin()) return;
    if (this.phase !== next) this.setPhase(next);
  }

  hunterShoot(id, targetId) {
    if (this.phase !== 'hunter' || !this.hunter || id !== this.hunter.hunterId) return 'ไม่ใช่ตาคุณ';
    const t = targetId ? this.players.get(targetId) : null;
    if (targetId && (!t || !t.alive)) return 'เป้าหมายไม่ถูกต้อง';
    const next = this.hunter.next;
    this.hunter = null;
    this.setPhase(next);
    if (t) {
      const msg = `🏹 นายพรานยิง ${t.name} ตายตามไป${this.roleSuffix(targetId)}`;
      this.announcement.push(msg);
      this.addLog(msg);
      this.kill([targetId], next);
    } else {
      this.announcement.push('🏹 นายพรานไม่ยิงใคร');
      this.checkWin();
    }
    return null;
  }

  checkWin() {
    const alive = this.alivePlayers();
    const wolves = alive.filter(p => p.role === 'werewolf').length;
    const others = alive.length - wolves;
    let winner = null;
    if (wolves === 0) winner = 'village';
    else if (wolves >= others) winner = 'wolf';
    if (!winner) return false;
    this.winner = winner;
    this.setPhase('gameover');
    this.addLog(winner === 'village' ? '🎉 ฝ่ายชาวบ้านชนะ!' : '🐺 ฝ่ายหมาป่าชนะ!');
    return true;
  }

  // ---------- day ----------
  startDay() {
    this.setPhase('day');
    this.setTimer(this.settings.discussionSec, () => this.startVote());
    this.addLog(`☀️ วันที่ ${this.day}: เริ่มประชุม`);
  }

  startVote() {
    this.setPhase('vote');
    this.votes = new Map();
    this.voteTally = null;
    if (this.settings.voteSec > 0) this.setTimer(this.settings.voteSec, () => this.resolveVote());
  }

  castVote(id, targetId) {
    if (this.phase !== 'vote') return 'ไม่ใช่ช่วงโหวต';
    const p = this.players.get(id);
    if (!p || !p.alive) return 'คุณตายแล้ว';
    if (targetId) {
      const t = this.players.get(targetId);
      if (!t || !t.alive) return 'เลือกคนที่ยังมีชีวิต';
    }
    this.votes.set(id, targetId || null); // null = งดออกเสียง
    if (this.aliveIds().every(x => this.votes.has(x))) this.resolveVote();
    return null;
  }

  resolveVote() {
    const tally = new Map();
    for (const t of this.votes.values()) if (t) tally.set(t, (tally.get(t) || 0) + 1);
    this.voteTally = [...this.votes.entries()].map(([from, to]) => ({ from, to }));
    // คนที่ไม่ได้โหวตทันเวลา = งดออกเสียง
    for (const id of this.aliveIds()) if (!this.votes.has(id)) this.voteTally.push({ from: id, to: null });

    this.announcement = [];
    let eliminated = null;
    if (tally.size) {
      const max = Math.max(...tally.values());
      const top = [...tally.entries()].filter(([, c]) => c === max);
      if (top.length === 1) eliminated = top[0][0];
      else this.announcement.push('⚖️ คะแนนเสมอ — ไม่มีใครถูกแขวนคอ');
    } else {
      this.announcement.push('🤐 ไม่มีใครโหวต — ไม่มีใครถูกแขวนคอ');
    }
    if (eliminated) {
      this.announcement.push(`🪢 หมู่บ้านลงมติแขวนคอ ${this.name(eliminated)}${this.roleSuffix(eliminated)}`);
    }
    this.announcement.forEach(t => this.addLog(t));
    this.setPhase('voteResult');
    this.kill(eliminated ? [eliminated] : [], 'voteResult');
  }

  // ---------- per-player view (hide secrets!) ----------
  viewFor(pid) {
    const me = this.players.get(pid);
    const over = this.phase === 'gameover';
    const reveal = id => {
      const p = this.players.get(id);
      if (over || id === pid) return p.role;
      if (!p.alive && this.settings.revealRoleOnDeath) return p.role;
      if (me?.role === 'werewolf' && p.role === 'werewolf') return p.role;
      return null;
    };

    let readyIds = [];
    if (this.phase === 'night') readyIds = [...this.night.done];
    else if (this.phase === 'vote') readyIds = [...this.votes.keys()];
    else readyIds = [...this.ready];

    const view = {
      code: this.code,
      hostId: this.hostId,
      phase: this.phase,
      phaseName: PHASE_NAMES[this.phase],
      day: this.day,
      settings: this.settings,
      serverNow: Date.now(),
      deadline: this.deadline,
      announcement: this.announcement,
      log: this.log.slice(-40),
      winner: this.winner,
      readyCount: readyIds.filter(id => this.players.get(id)?.alive).length,
      readyNeeded: this.aliveIds().length,
      me: me ? {
        id: me.id, name: me.name, role: me.role, alive: me.alive,
        isHost: me.id === this.hostId,
        ready: readyIds.includes(me.id),
      } : null,
      players: this.order.map(id => {
        const p = this.players.get(id);
        return {
          id, name: p.name, alive: p.alive, connected: p.connected,
          role: reveal(id),
          ready: readyIds.includes(id),
        };
      }),
    };

    if (this.phase === 'night' && me?.alive) {
      const n = this.night;
      view.night = { done: n.done.has(pid) };
      if (me.role === 'werewolf') {
        view.night.wolfVotes = [...n.wolfVotes.entries()].map(([from, to]) => ({ from, to }));
        view.night.myTarget = n.wolfVotes.get(pid) || null;
      }
      if (me.role === 'seer') view.night.myTarget = n.seerTarget;
      if (me.role === 'doctor') {
        view.night.myTarget = n.doctorTarget;
        view.night.lastDoctorTarget = this.lastDoctorTarget;
      }
    }
    if (me?.role === 'seer' || over) view.seerResults = this.seerResults;
    if (this.phase === 'vote') {
      view.myVote = this.votes.has(pid) ? (this.votes.get(pid) ?? 'abstain') : undefined;
    }
    if (this.phase === 'voteResult' || (this.phase === 'hunter' && this.hunter?.next === 'voteResult') || over) {
      view.voteTally = this.voteTally;
    }
    if (this.phase === 'hunter') view.hunterId = this.hunter.hunterId;
    view.roles = ROLES;
    view.roleOrder = ROLE_ORDER;
    return view;
  }
}

module.exports = { Room, ROLES, ROLE_ORDER };
