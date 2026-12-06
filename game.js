// ===== Werewolf game logic (server-side, authoritative) =====
//
// night: how the role acts at night
//   wolf    – votes with the pack for a victim
//   check   – seer / sorcerer: inspect one living player
//   protect – doctor / bodyguard
//   witch   – one heal + one poison potion per game
//   cupid   – first night only: link two lovers
//   medium  – learn the role of one dead player
//   kill    – serial killer
//   null    – just press "หลับตา"
// killer: counts as a wolf for the pack and for win conditions
// looksWolf: what the seer sees

const ROLES = {
  // ---------- ฝ่ายหมาป่า ----------
  werewolf: {
    name: 'มนุษย์หมาป่า', emoji: '🐺', team: 'wolf', night: 'wolf', killer: true, looksWolf: true,
    desc: 'ทุกคืนเลือกเหยื่อร่วมกับฝูง ชนะเมื่อหมาป่ามีจำนวนเท่ากับหรือมากกว่าคนที่เหลือ',
  },
  wolfKing: {
    name: 'ราชาหมาป่า', emoji: '👑', team: 'wolf', night: 'wolf', killer: true, looksWolf: true, revenge: true,
    desc: 'หมาป่าที่เมื่อตาย (ทั้งโดนโหวตหรือโดนฆ่า) จะลากใครไปตายด้วยได้ 1 คน',
  },
  shadowWolf: {
    name: 'หมาป่าจำแลง', emoji: '🌫️', team: 'wolf', night: 'wolf', killer: true, looksWolf: false,
    desc: 'หมาป่าที่ปลอมตัวเก่ง หมอดูส่องแล้วจะเห็นว่า “ไม่ใช่หมาป่า”',
  },
  minion: {
    name: 'สมุนหมาป่า', emoji: '🦹', team: 'wolf', night: null, looksWolf: false,
    desc: 'มนุษย์ที่รับใช้หมาป่า รู้ว่าใครเป็นหมาป่า แต่หมาป่าไม่รู้ว่าคุณคือใคร ชนะพร้อมฝ่ายหมาป่า',
  },
  sorcerer: {
    name: 'แม่มดดำ', emoji: '🧿', team: 'wolf', night: 'check', looksWolf: false,
    desc: 'อยู่ฝ่ายหมาป่า ทุกคืนส่อง 1 คนเพื่อตามหาว่าใครคือ “หมอดู” (ไม่รู้ว่าใครเป็นหมาป่า)',
  },

  // ---------- ฝ่ายชาวบ้าน ----------
  villager: {
    name: 'ชาวบ้าน', emoji: '🧑‍🌾', team: 'village', night: null,
    desc: 'ไม่มีพลังพิเศษ ใช้การพูดคุยและโหวตหาหมาป่าให้เจอ',
  },
  seer: {
    name: 'หมอดู', emoji: '🔮', team: 'village', night: 'check',
    desc: 'ทุกคืนเลือกส่อง 1 คน เพื่อรู้ว่าเป็นหมาป่าหรือไม่',
  },
  doctor: {
    name: 'หมอ', emoji: '💉', team: 'village', night: 'protect',
    desc: 'ทุกคืนปกป้อง 1 คน (รวมตัวเองได้) จากการถูกฆ่า ห้ามปกป้องคนเดิมติดกัน 2 คืน',
  },
  hunter: {
    name: 'นายพราน', emoji: '🏹', team: 'village', night: null, revenge: true,
    desc: 'เมื่อตาย (ไม่ว่าจากอะไร) ยิงพาคนอื่นตายไปด้วยได้ 1 คน',
  },
  bodyguard: {
    name: 'บอดี้การ์ด', emoji: '🛡️', team: 'village', night: 'protect',
    desc: 'ทุกคืนเฝ้า 1 คน (ห้ามเฝ้าตัวเอง) ถ้าคนนั้นถูกฆ่า คุณจะตายแทน',
  },
  witch: {
    name: 'แม่มด', emoji: '🧙', team: 'village', night: 'witch',
    desc: 'มียารักษา 1 ขวด (ปกป้อง 1 คนจากการถูกฆ่าคืนนั้น) และยาพิษ 1 ขวด (ฆ่า 1 คน) ใช้ได้อย่างละครั้งต่อเกม',
  },
  mayor: {
    name: 'ผู้ใหญ่บ้าน', emoji: '🎖️', team: 'village', night: null,
    desc: 'ตอนโหวต เสียงของคุณนับเป็น 2 เสียง',
  },
  elder: {
    name: 'ผู้เฒ่า', emoji: '👴', team: 'village', night: null,
    desc: 'หนังเหนียว รอดจากการถูกหมาป่ากัดได้ 1 ครั้ง (ไม่มีใครรู้ว่าคุณถูกกัด)',
  },
  knight: {
    name: 'อัศวินดาบสนิม', emoji: '⚔️', team: 'village', night: null,
    desc: 'ถ้าถูกหมาป่ากัดตาย หมาป่าตัวหนึ่งจะติดบาดทะยักจากดาบสนิมและตายในคืนถัดไป',
  },
  mason: {
    name: 'ฝาแฝด', emoji: '👯', team: 'village', night: null,
    desc: 'ฝาแฝดรู้ว่าใครเป็นฝาแฝดด้วยกัน จึงไว้ใจกันได้แน่นอน (ควรมี 2 คนขึ้นไป)',
  },
  medium: {
    name: 'ร่างทรง', emoji: '🕯️', team: 'village', night: 'medium',
    desc: 'ทุกคืนเลือกคุยกับวิญญาณคนตาย 1 คน เพื่อรู้บทบาทที่แท้จริงของเขา',
  },
  cupid: {
    name: 'กามเทพ', emoji: '💘', team: 'village', night: 'cupid',
    desc: 'คืนแรกเลือก 2 คนให้เป็นคู่รัก (เลือกตัวเองได้) ถ้าคนหนึ่งตาย อีกคนจะตรอมใจตายตาม',
  },
  idiot: {
    name: 'คนเพี้ยน', emoji: '🤪', team: 'village', night: null,
    desc: 'ถ้าถูกโหวตแขวนคอ จะเปิดเผยตัวและรอดชีวิต แต่จะเสียสิทธิ์โหวตไปตลอดเกม',
  },

  // ---------- ฝ่ายอิสระ ----------
  jester: {
    name: 'ตัวตลก', emoji: '🃏', team: 'neutral', night: null,
    desc: 'ชนะคนเดียวทันทีถ้าถูกหมู่บ้านโหวตแขวนคอ! ทำตัวให้น่าสงสัยเข้าไว้',
  },
  serialKiller: {
    name: 'ฆาตกรโรคจิต', emoji: '🔪', team: 'neutral', night: 'kill',
    desc: 'ทุกคืนฆ่า 1 คน ชนะเมื่อเหลือรอดเป็นหนึ่งในสองคนสุดท้าย หมอดูส่องจะเห็นว่าไม่ใช่หมาป่า',
  },
};
const ROLE_ORDER = [
  'werewolf', 'wolfKing', 'shadowWolf', 'minion', 'sorcerer',
  'villager', 'seer', 'doctor', 'hunter', 'bodyguard', 'witch', 'mayor', 'elder', 'knight', 'mason', 'medium', 'cupid', 'idiot',
  'jester', 'serialKiller',
];

const PHASE_NAMES = {
  lobby: 'ห้องรอ',
  roleReveal: 'ดูบทบาทของตัวเอง',
  night: 'กลางคืน',
  dawn: 'รุ่งเช้า',
  day: 'ประชุมหมู่บ้าน',
  vote: 'โหวตแขวนคอ',
  voteResult: 'ผลการโหวต',
  revenge: 'ล้างแค้นก่อนตาย',
  gameover: 'จบเกม',
};

const WINNER_TEXT = {
  village: '🎉 ฝ่ายชาวบ้านชนะ!',
  wolf: '🐺 ฝ่ายหมาป่าชนะ!',
  jester: '🃏 ตัวตลกชนะ! หมู่บ้านโดนหลอกแขวนคอตัวตลก',
  serialKiller: '🔪 ฆาตกรโรคจิตชนะ!',
  nobody: '🪦 ทุกคนตายหมด ไม่มีใครชนะ',
};

const isKiller = role => !!ROLES[role]?.killer;

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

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
    const roles = Object.fromEntries(ROLE_ORDER.map(k => [k, 0]));
    Object.assign(roles, { werewolf: 1, seer: 1, doctor: 1 });
    this.settings = {
      roles,
      discussionSec: 180,
      voteSec: 60,
      revealRoleOnDeath: true,
    };
    this.resetGame();
    this.lastActivity = Date.now();
  }

  resetGame() {
    this.clearTimer?.();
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
    this.revenge = null; // { shooterId, next }
    this.revengeQueue = [];
    this.notes = new Map(); // playerId -> [{day, text}] private info
    this.doctorLast = new Map(); // doctorId -> last protected id
    this.witchUsed = new Map(); // witchId -> {heal, poison}
    this.cupidDone = new Set();
    this.lovers = []; // [[a, b], ...]
    this.elderUsed = new Set();
    this.rustyWolf = null; // wolf who dies next night (knight)
    this.publicRoles = new Set(); // roles revealed to everyone (e.g. idiot)
    this.idiotRevealed = new Set();
    for (const p of this.players.values()) {
      p.role = null;
      p.alive = true;
    }
  }

  // ---------- players ----------
  addPlayer(id, name) {
    if (this.players.has(id)) {
      const p = this.players.get(id);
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
  roleOf(id) { return this.players.get(id)?.role; }
  isAlive(id) { return !!this.players.get(id)?.alive; }
  note(id, text) {
    if (!this.notes.has(id)) this.notes.set(id, []);
    this.notes.get(id).push({ day: this.day, text });
  }

  // who has to press something before the current phase can move on
  requiredIds() {
    const alive = this.aliveIds();
    if (this.phase === 'vote') return alive.filter(id => !this.idiotRevealed.has(id));
    return alive;
  }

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
  announce(text) { this.announcement.push(text); this.addLog(text); }

  roleSuffix(id) {
    if (!this.settings.revealRoleOnDeath) return '';
    const r = ROLES[this.roleOf(id)];
    return ` (${r.emoji} ${r.name})`;
  }

  // ---------- start ----------
  start(by) {
    if (by !== this.hostId) return 'เฉพาะหัวห้องที่เริ่มเกมได้';
    if (this.phase !== 'lobby') return 'เกมเริ่มไปแล้ว';
    const r = this.settings.roles;
    const total = ROLE_ORDER.reduce((s, k) => s + r[k], 0);
    const n = this.players.size;
    const wolves = ROLE_ORDER.filter(isKiller).reduce((s, k) => s + r[k], 0);
    if (n < 3) return 'ต้องมีผู้เล่นอย่างน้อย 3 คน';
    if (total !== n) return `จำนวนบทบาท (${total}) ต้องเท่ากับจำนวนผู้เล่น (${n})`;
    if (wolves < 1) return 'ต้องมีหมาป่า (ที่กัดคนได้) อย่างน้อย 1 ตัว';
    if (wolves >= n - wolves) return 'หมาป่าต้องน้อยกว่าคนที่เหลือ';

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
    if (this.requiredIds().every(x => this.ready.has(x))) this.advanceFromReady();
    return null;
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
      case 'revenge': this.revengeShoot(this.revenge.shooterId, null); break;
      default: return 'ข้ามไม่ได้';
    }
    return null;
  }

  addTime(by, sec) {
    if (by !== this.hostId) return 'เฉพาะหัวห้อง';
    if (this.phase !== 'day' || !this.deadline) return 'เพิ่มเวลาได้เฉพาะตอนประชุม';
    const remain = Math.max(0, (this.deadline - Date.now()) / 1000);
    this.setTimer(Math.max(1, remain + clampInt(sec, -600, 600, 30)), () => this.startVote());
    return null;
  }

  // ---------- night ----------
  startNight() {
    this.day += 1;
    this.setPhase('night');
    this.night = { actions: new Map(), done: new Set() };
    this.announcement = [];
    this.addLog(`🌙 คืนที่ ${this.day} เริ่มต้น`);
  }

  // what this player still can do tonight (used by validation and the client)
  cupidAvailable(id) { return this.day === 1 && !this.cupidDone.has(id); }
  mediumAvailable() { return this.order.some(id => !this.isAlive(id)); }

  nightAction(id, payload = {}) {
    if (this.phase !== 'night') return 'ไม่ใช่ช่วงกลางคืน';
    const p = this.players.get(id);
    if (!p || !p.alive) return 'คุณตายแล้ว';
    const n = this.night;
    const { targetId, targetId2, mode } = payload;
    const target = targetId ? this.players.get(targetId) : null;
    let kind = ROLES[p.role].night;
    if (kind === 'cupid' && !this.cupidAvailable(id)) kind = null;
    if (kind === 'medium' && !this.mediumAvailable()) kind = null;
    if (kind !== 'wolf' && n.done.has(id)) return 'คืนนี้คุณทำไปแล้ว';

    switch (kind) {
      case 'wolf':
        if (!target || !target.alive) return 'เลือกเป้าหมายที่ยังมีชีวิต';
        if (isKiller(target.role)) return 'กัดหมาป่าด้วยกันไม่ได้';
        n.actions.set(id, { targetId }); // เปลี่ยนใจได้จนกว่าทั้งฝูงจะเลือกตรงกัน
        this.updateWolfConsensus();
        if (this.requiredIds().every(x => n.done.has(x))) this.resolveNight();
        return null;
      case 'check': {
        if (!target || !target.alive || target.id === id) return 'เลือกคนอื่นที่ยังมีชีวิต';
        n.actions.set(id, { targetId });
        if (p.role === 'sorcerer') {
          this.note(id, `🧿 คืนที่ ${this.day}: ${target.name} ${target.role === 'seer' ? 'คือ 🔮 หมอดู!' : 'ไม่ใช่หมอดู'}`);
        } else {
          this.note(id, `🔮 คืนที่ ${this.day}: ${target.name} ${ROLES[target.role].looksWolf ? 'เป็น 🐺 หมาป่า!' : 'ไม่ใช่หมาป่า 😇'}`);
        }
        break;
      }
      case 'protect':
        if (!target || !target.alive) return 'เลือกคนที่ยังมีชีวิต';
        if (p.role === 'doctor' && targetId === this.doctorLast.get(id)) return 'ห้ามปกป้องคนเดิมติดกัน 2 คืน';
        if (p.role === 'bodyguard' && targetId === id) return 'บอดี้การ์ดเฝ้าตัวเองไม่ได้';
        n.actions.set(id, { targetId });
        break;
      case 'witch': {
        const used = this.witchUsed.get(id) || { heal: false, poison: false };
        if (mode === 'heal' || mode === 'poison') {
          if (used[mode]) return mode === 'heal' ? 'ใช้ยารักษาไปแล้ว' : 'ใช้ยาพิษไปแล้ว';
          if (!target || !target.alive) return 'เลือกคนที่ยังมีชีวิต';
          if (mode === 'poison' && targetId === id) return 'วางยาตัวเองไม่ได้';
          used[mode] = true;
          this.witchUsed.set(id, used);
          n.actions.set(id, { mode, targetId });
        } else {
          n.actions.set(id, { mode: 'none' });
        }
        break;
      }
      case 'cupid': {
        const t2 = targetId2 ? this.players.get(targetId2) : null;
        if (!target || !t2 || target.id === t2.id || !target.alive || !t2.alive) return 'เลือก 2 คนที่ต่างกัน';
        this.cupidDone.add(id);
        this.lovers.push([target.id, t2.id]);
        n.actions.set(id, { targetId, targetId2 });
        this.note(id, `💘 คุณแผลงศรให้ ${target.name} ❤️ ${t2.name}`);
        this.note(target.id, `💘 คุณตกหลุมรัก ${t2.name} — ถ้าคนหนึ่งตาย อีกคนจะตายตาม`);
        this.note(t2.id, `💘 คุณตกหลุมรัก ${target.name} — ถ้าคนหนึ่งตาย อีกคนจะตายตาม`);
        break;
      }
      case 'medium':
        if (!target || target.alive) return 'เลือกคนที่ตายไปแล้ว';
        n.actions.set(id, { targetId });
        this.note(id, `🕯️ คืนที่ ${this.day}: วิญญาณของ ${target.name} บอกว่าเขาคือ ${ROLES[target.role].emoji} ${ROLES[target.role].name}`);
        break;
      case 'kill':
        if (!target || !target.alive || target.id === id) return 'เลือกคนอื่นที่ยังมีชีวิต';
        n.actions.set(id, { targetId });
        break;
      default:
        // ไม่มีแอคชั่น: แค่กด "หลับตา" เพื่อยืนยันว่าพร้อม
        break;
    }
    n.done.add(id);
    if (this.requiredIds().every(x => n.done.has(x))) this.resolveNight();
    return null;
  }

  // the pack must agree on ONE victim: wolves only count as "done" once every
  // living wolf has picked the same target
  wolfConsensus() {
    const wolves = this.alivePlayers().filter(p => isKiller(p.role)).map(p => p.id);
    const targets = wolves.map(id => this.night.actions.get(id)?.targetId);
    const agreed = targets.length && targets.every(t => t && t === targets[0]) ? targets[0] : null;
    return { wolves, agreed };
  }

  updateWolfConsensus() {
    const { wolves, agreed } = this.wolfConsensus();
    for (const id of wolves) {
      if (agreed) this.night.done.add(id);
      else this.night.done.delete(id);
    }
  }

  resolveNight() {
    const n = this.night;
    const actionsOf = role => [...n.actions.entries()].filter(([id]) => this.roleOf(id) === role && this.isAlive(id));

    // 1) wolf pack victim: the agreed target (if the host forced the night to end
    //    without agreement: majority of wolf votes, ties broken randomly)
    const tally = new Map();
    for (const [id, a] of n.actions) {
      if (isKiller(this.roleOf(id)) && this.isAlive(id)) tally.set(a.targetId, (tally.get(a.targetId) || 0) + 1);
    }
    const attacks = []; // {target, by}
    if (tally.size) {
      const max = Math.max(...tally.values());
      attacks.push({ target: pick([...tally.entries()].filter(([, c]) => c === max).map(([t]) => t)), by: 'wolf' });
    }
    for (const [, a] of actionsOf('serialKiller')) attacks.push({ target: a.targetId, by: 'sk' });
    for (const [, a] of actionsOf('witch')) if (a.mode === 'poison') attacks.push({ target: a.targetId, by: 'poison' });

    // 2) protections
    const protectedIds = new Set();
    for (const [id, a] of actionsOf('doctor')) protectedIds.add(a.targetId);
    for (const [, a] of actionsOf('witch')) if (a.mode === 'heal') protectedIds.add(a.targetId);
    const guards = actionsOf('bodyguard').map(([id, a]) => ({ id, target: a.targetId }));
    // doctors who did not act tonight lose their "last target" restriction
    for (const p of this.alivePlayers()) if (p.role === 'doctor') this.doctorLast.set(p.id, n.actions.get(p.id)?.targetId || null);

    // 3) resolve
    this.announcement = [];
    const deaths = [];
    const rusty = this.rustyWolf;
    this.rustyWolf = null;
    if (rusty && this.isAlive(rusty)) {
      deaths.push(rusty);
      this.announce(`🗡️ ${this.name(rusty)} ตายจากบาดทะยักดาบสนิมของอัศวิน${this.roleSuffix(rusty)}`);
    }
    for (const a of attacks) {
      const t = a.target;
      if (!this.isAlive(t) || deaths.includes(t)) continue;
      if (a.by !== 'poison') {
        if (protectedIds.has(t)) continue;
        const guard = guards.find(g => g.target === t && this.isAlive(g.id) && !deaths.includes(g.id));
        if (guard) { deaths.push(guard.id); continue; } // บอดี้การ์ดตายแทน
        if (a.by === 'wolf' && this.roleOf(t) === 'elder' && !this.elderUsed.has(t)) { this.elderUsed.add(t); continue; }
        if (a.by === 'wolf' && this.roleOf(t) === 'knight') {
          const wolves = this.alivePlayers().filter(p => isKiller(p.role));
          if (wolves.length) this.rustyWolf = pick(wolves).id;
        }
      }
      deaths.push(t);
    }
    for (const id of deaths) {
      if (id !== rusty) this.announce(`☠️ เมื่อคืน ${this.name(id)} เสียชีวิต${this.roleSuffix(id)}`);
    }
    if (!deaths.length) this.announce('✨ เมื่อคืนไม่มีใครตาย');
    this.setPhase('dawn');
    this.kill(deaths, 'dawn');
  }

  // kill players (with lovers + revenge chains), then win check. next = phase to continue in
  kill(ids, next) {
    const queue = [...ids];
    while (queue.length) {
      const id = queue.shift();
      const p = this.players.get(id);
      if (!p || !p.alive) continue;
      p.alive = false;
      for (const pair of this.lovers) {
        if (!pair.includes(id)) continue;
        const other = pair.find(x => x !== id);
        if (this.isAlive(other) && !queue.includes(other)) {
          queue.push(other);
          this.announce(`💔 ${this.name(other)} ตรอมใจตายตามคนรัก${this.roleSuffix(other)}`);
        }
      }
      if (ROLES[p.role].revenge) this.revengeQueue.push(id);
    }
    this.continueAfterDeaths(next);
  }

  continueAfterDeaths(next) {
    if (this.revengeQueue.length) {
      const shooterId = this.revengeQueue.shift();
      const r = ROLES[this.roleOf(shooterId)];
      this.revenge = { shooterId, next };
      this.setPhase('revenge');
      this.announce(`${r.emoji} ${this.name(shooterId)} คือ${r.name}! กำลังเลือกคนที่จะพาไปตายด้วย...`);
      this.publicRoles.add(shooterId);
      return;
    }
    if (this.checkWin()) return;
    if (this.phase !== next) this.setPhase(next);
  }

  revengeShoot(id, targetId) {
    if (this.phase !== 'revenge' || !this.revenge || id !== this.revenge.shooterId) return 'ไม่ใช่ตาคุณ';
    const t = targetId ? this.players.get(targetId) : null;
    if (targetId && (!t || !t.alive)) return 'เป้าหมายไม่ถูกต้อง';
    const next = this.revenge.next;
    const r = ROLES[this.roleOf(id)];
    this.revenge = null;
    this.setPhase(next);
    if (t) {
      this.announce(`${r.emoji} ${this.name(id)} พา ${t.name} ตายตามไป${this.roleSuffix(t.id)}`);
      this.kill([t.id], next);
    } else {
      this.announce(`${r.emoji} ${this.name(id)} ไม่พาใครไปด้วย`);
      this.continueAfterDeaths(next);
    }
    return null;
  }

  checkWin() {
    const alive = this.alivePlayers();
    const wolves = alive.filter(p => isKiller(p.role)).length;
    const sk = alive.filter(p => p.role === 'serialKiller').length;
    const others = alive.length - wolves;
    let winner = null;
    if (alive.length === 0) winner = 'nobody';
    else if (sk && alive.length <= 2) winner = 'serialKiller';
    else if (sk) winner = null; // ยังมีฆาตกรอยู่ เกมยังไม่จบ
    else if (wolves === 0) winner = 'village';
    else if (wolves >= others) winner = 'wolf';
    if (!winner) return false;
    this.endGame(winner);
    return true;
  }

  endGame(winner) {
    this.winner = winner;
    this.revengeQueue = [];
    this.setPhase('gameover');
    this.addLog(WINNER_TEXT[winner]);
  }

  isWinner(id) {
    const role = this.roleOf(id);
    const team = ROLES[role].team;
    switch (this.winner) {
      case 'village': return team === 'village';
      case 'wolf': return team === 'wolf';
      case 'jester': return role === 'jester';
      case 'serialKiller': return role === 'serialKiller';
      default: return false;
    }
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
    if (this.idiotRevealed.has(id)) return 'คนเพี้ยนที่ถูกเปิดเผยแล้วโหวตไม่ได้';
    if (targetId) {
      const t = this.players.get(targetId);
      if (!t || !t.alive) return 'เลือกคนที่ยังมีชีวิต';
    }
    this.votes.set(id, targetId || null); // null = งดออกเสียง
    if (this.requiredIds().every(x => this.votes.has(x))) this.resolveVote();
    return null;
  }

  resolveVote() {
    const weight = id => (this.roleOf(id) === 'mayor' ? 2 : 1);
    const tally = new Map();
    this.voteTally = [];
    for (const id of this.requiredIds()) {
      const to = this.votes.has(id) ? this.votes.get(id) : null; // ไม่โหวตทันเวลา = งดออกเสียง
      this.voteTally.push({ from: id, to, weight: weight(id) });
      if (to) tally.set(to, (tally.get(to) || 0) + weight(id));
    }

    this.announcement = [];
    let eliminated = null;
    if (tally.size) {
      const max = Math.max(...tally.values());
      const top = [...tally.entries()].filter(([, c]) => c === max);
      if (top.length === 1) eliminated = top[0][0];
      else this.announce('⚖️ คะแนนเสมอ — ไม่มีใครถูกแขวนคอ');
    } else {
      this.announce('🤐 ไม่มีใครโหวต — ไม่มีใครถูกแขวนคอ');
    }
    this.setPhase('voteResult');
    if (!eliminated) return this.continueAfterDeaths('voteResult');

    const role = this.roleOf(eliminated);
    if (role === 'idiot' && !this.idiotRevealed.has(eliminated)) {
      this.idiotRevealed.add(eliminated);
      this.publicRoles.add(eliminated);
      this.announce(`🤪 ${this.name(eliminated)} ถูกลากขึ้นตะแลงแกง แต่เปิดเผยว่าเป็นคนเพี้ยน! รอดตาย แต่หมดสิทธิ์โหวต`);
      return this.continueAfterDeaths('voteResult');
    }
    this.announce(`🪢 หมู่บ้านลงมติแขวนคอ ${this.name(eliminated)}${this.roleSuffix(eliminated)}`);
    if (role === 'jester') {
      this.players.get(eliminated).alive = false;
      this.endGame('jester');
      return;
    }
    this.kill([eliminated], 'voteResult');
  }

  // ---------- per-player view (hide secrets!) ----------
  viewFor(pid) {
    const me = this.players.get(pid);
    const over = this.phase === 'gameover';
    const reveal = id => {
      const p = this.players.get(id);
      if (!p.role) return null;
      if (over || id === pid || this.publicRoles.has(id)) return p.role;
      if (!p.alive && this.settings.revealRoleOnDeath) return p.role;
      if (isKiller(me?.role) && isKiller(p.role)) return p.role; // หมาป่ารู้จักกัน
      if (me?.role === 'minion' && isKiller(p.role)) return p.role; // สมุนรู้ว่าใครเป็นหมาป่า
      if (me?.role === 'mason' && p.role === 'mason') return p.role; // ฝาแฝดรู้จักกัน
      return null;
    };

    let readyIds = [];
    if (this.phase === 'night') readyIds = [...this.night.done];
    else if (this.phase === 'vote') readyIds = [...this.votes.keys()];
    else readyIds = [...this.ready];
    const required = this.requiredIds();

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
      winnerText: this.winner ? WINNER_TEXT[this.winner] : null,
      readyCount: readyIds.filter(id => required.includes(id)).length,
      readyNeeded: required.length,
      me: me ? {
        id: me.id, name: me.name, role: me.role, alive: me.alive,
        isHost: me.id === this.hostId,
        ready: readyIds.includes(me.id),
        canVote: me.alive && !this.idiotRevealed.has(me.id),
      } : null,
      notes: this.notes.get(pid) || [],
      players: this.order.map(id => {
        const p = this.players.get(id);
        return {
          id, name: p.name, alive: p.alive, connected: p.connected,
          role: reveal(id),
          ready: readyIds.includes(id),
          winner: over && this.winner ? this.isWinner(id) : false,
          lover: over && this.lovers.some(pair => pair.includes(id)),
        };
      }),
      roles: ROLES,
      roleOrder: ROLE_ORDER,
    };

    if (this.phase === 'night' && me?.alive) {
      const n = this.night;
      let kind = ROLES[me.role].night;
      if (kind === 'cupid' && !this.cupidAvailable(pid) && !n.done.has(pid)) kind = null;
      if (kind === 'medium' && !this.mediumAvailable()) kind = null;
      view.night = { kind, done: n.done.has(pid), myAction: n.actions.get(pid) || null };
      if (kind === 'wolf') {
        view.night.wolfVotes = [...n.actions.entries()]
          .filter(([id]) => isKiller(this.roleOf(id)))
          .map(([from, a]) => ({ from, to: a.targetId }));
        const { wolves, agreed } = this.wolfConsensus();
        view.night.packSize = wolves.length;
        view.night.agreed = agreed;
      }
      if (me.role === 'doctor') view.night.lastTarget = this.doctorLast.get(pid) || null;
      if (me.role === 'witch') view.night.witchUsed = this.witchUsed.get(pid) || { heal: false, poison: false };
    }
    if (this.phase === 'vote') {
      view.myVote = this.votes.has(pid) ? (this.votes.get(pid) ?? 'abstain') : undefined;
    }
    if (this.phase === 'voteResult' || (this.phase === 'revenge' && this.revenge?.next === 'voteResult') || over) {
      view.voteTally = this.voteTally;
    }
    if (this.phase === 'revenge') view.shooterId = this.revenge.shooterId;
    return view;
  }
}

module.exports = { Room, ROLES, ROLE_ORDER };
