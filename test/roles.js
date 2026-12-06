// Unit checks for individual role mechanics: node test/roles.js
const { Room, ROLES } = require('../game');
let failed = 0;
const check = (c, m) => { console.log((c ? '  ✅ ' : '  ❌ ') + m); if (!c) failed++; };

// build a game with fixed roles: setup = ['werewolf', 'elder', ...] -> players p0..pn
function game(roles) {
  const r = new Room('TEST', () => {});
  roles.forEach((_, i) => r.addPlayer('p' + i, 'P' + i));
  r.phase = 'roleReveal';
  roles.forEach((role, i) => { r.players.get('p' + i).role = role; });
  r.startNight();
  return r;
}
// everybody sleeps except given actions {pid: payload}
function night(r, actions) {
  for (const [id, a] of Object.entries(actions)) {
    const e = r.nightAction(id, a); if (e) throw new Error(id + ': ' + e);
  }
  const prey = r.alivePlayers().filter(p => !ROLES[p.role].killer).pop()?.id;
  for (const id of r.aliveIds()) if (!r.night.done.has(id)) {
    const e = r.nightAction(id, ROLES[r.roleOf(id)].killer ? { targetId: prey } : { mode: 'none' }); if (e) throw new Error(id + ' sleep: ' + e);
  }
}
const alive = (r, id) => r.players.get(id).alive;

console.log('ผู้เฒ่า');
let r = game(['werewolf', 'elder', 'villager', 'villager', 'villager']);
night(r, { p0: { targetId: 'p1' } });
check(alive(r, 'p1'), 'รอดจากการกัดครั้งแรก');

console.log('บอดี้การ์ด');
r = game(['werewolf', 'bodyguard', 'villager', 'villager', 'villager']);
night(r, { p0: { targetId: 'p2' }, p1: { targetId: 'p2' } });
check(alive(r, 'p2') && !alive(r, 'p1'), 'บอดี้การ์ดตายแทน');

console.log('หมอ');
r = game(['werewolf', 'doctor', 'villager', 'villager', 'villager']);
night(r, { p0: { targetId: 'p2' }, p1: { targetId: 'p2' } });
check(alive(r, 'p2'), 'ปกป้องสำเร็จ');

console.log('กามเทพ');
r = game(['werewolf', 'cupid', 'villager', 'villager', 'villager', 'villager']);
night(r, { p0: { targetId: 'p2' }, p1: { targetId: 'p2', targetId2: 'p3' } });
check(!alive(r, 'p2') && !alive(r, 'p3'), 'คู่รักตายตามกัน');

console.log('แม่มด');
r = game(['werewolf', 'witch', 'villager', 'villager', 'villager', 'villager']);
night(r, { p0: { targetId: 'p2' }, p1: { mode: 'heal', targetId: 'p2' } });
check(alive(r, 'p2'), 'ยารักษาได้ผล');
r.phase = 'voteResult'; r.startNight();
check(!!r.nightAction('p1', { mode: 'heal', targetId: 'p3' }), 'ใช้ยารักษาซ้ำไม่ได้');
night(r, { p0: { targetId: 'p3' }, p1: { mode: 'poison', targetId: 'p4' } });
check(!alive(r, 'p3') && !alive(r, 'p4'), 'ยาพิษได้ผล');

console.log('อัศวินดาบสนิม');
r = game(['werewolf', 'knight', 'villager', 'villager', 'villager', 'werewolf', 'villager']);
night(r, { p0: { targetId: 'p1' }, p5: { targetId: 'p1' } });
check(!alive(r, 'p1') && r.rustyWolf, 'อัศวินตาย หมาป่าติดบาดทะยัก');
const rusty = r.rustyWolf;
r.phase = 'voteResult'; r.startNight();
night(r, { [rusty === 'p0' ? 'p5' : 'p0']: { targetId: 'p2' } });
check(!alive(r, rusty), 'หมาป่าตายคืนถัดไป');

console.log('หมอดู / หมาป่าจำแลง / แม่มดดำ');
r = game(['werewolf', 'seer', 'shadowWolf', 'sorcerer', 'villager', 'villager', 'villager']);
r.nightAction('p1', { targetId: 'p2' });
check(/ไม่ใช่หมาป่า/.test(r.notes.get('p1')[0].text), 'หมอดูส่องหมาป่าจำแลงเห็นว่าไม่ใช่หมาป่า');
r.nightAction('p3', { targetId: 'p1' });
check(/คือ 🔮 หมอดู/.test(r.notes.get('p3')[0].text), 'แม่มดดำเจอหมอดู');
check(r.viewFor('p0').players.find(p => p.id === 'p2').role === 'shadowWolf', 'หมาป่ารู้จักหมาป่าจำแลง');
check(r.viewFor('p0').players.find(p => p.id === 'p3').role === null, 'หมาป่าไม่รู้ว่าใครเป็นแม่มดดำ');

console.log('สมุน / ฝาแฝด');
r = game(['werewolf', 'minion', 'mason', 'mason', 'villager', 'villager']);
check(r.viewFor('p1').players.find(p => p.id === 'p0').role === 'werewolf', 'สมุนเห็นหมาป่า');
check(r.viewFor('p0').players.find(p => p.id === 'p1').role === null, 'หมาป่าไม่เห็นสมุน');
check(r.viewFor('p2').players.find(p => p.id === 'p3').role === 'mason', 'ฝาแฝดเห็นกัน');

function toVote(r) { r.phase = 'day'; r.startVote(); }
console.log('ผู้ใหญ่บ้าน');
r = game(['werewolf', 'mayor', 'villager', 'villager', 'villager', 'villager']);
night(r, {});
toVote(r);
r.castVote('p1', 'p0'); r.castVote('p2', 'p3'); r.castVote('p4', null); r.castVote('p3', null); r.castVote('p0', null);
check(!alive(r, 'p0'), 'เสียงผู้ใหญ่บ้าน (x2) ชนะ 1 เสียง ไม่เสมอ');

console.log('คนเพี้ยน');
r = game(['werewolf', 'idiot', 'villager', 'villager', 'villager', 'villager']);
night(r, {});
toVote(r);
for (const id of r.aliveIds()) r.castVote(id, id === 'p1' ? 'p2' : 'p1');
check(alive(r, 'p1') && r.idiotRevealed.has('p1'), 'รอดและถูกเปิดเผย');
toVote(r);
check(!!r.castVote('p1', 'p0'), 'โหวตไม่ได้แล้ว');
check(r.requiredIds().length === r.aliveIds().length - 1, 'ไม่ต้องรอคนเพี้ยนโหวต');

console.log('ตัวตลก');
r = game(['werewolf', 'jester', 'villager', 'villager', 'villager']);
night(r, {});
toVote(r);
for (const id of r.aliveIds()) r.castVote(id, id === 'p1' ? 'p2' : 'p1');
check(r.winner === 'jester', 'ตัวตลกชนะเมื่อโดนแขวน');

console.log('ราชาหมาป่า');
r = game(['wolfKing', 'werewolf', 'villager', 'villager', 'villager', 'villager', 'villager']);
night(r, { p0: { targetId: 'p2' }, p1: { targetId: 'p2' } });
toVote(r);
for (const id of r.aliveIds()) r.castVote(id, id === 'p0' ? 'p3' : 'p0');
check(r.phase === 'revenge' && r.revenge.shooterId === 'p0', 'โดนแขวนแล้วได้ลากคนไปด้วย');
r.revengeShoot('p0', 'p3');
check(!alive(r, 'p3') && r.phase === 'voteResult', 'ลากไปตายแล้วเกมเดินต่อ');

console.log('ฆาตกรโรคจิต');
r = game(['werewolf', 'serialKiller', 'villager', 'villager']);
night(r, { p0: { targetId: 'p2' }, p1: { targetId: 'p3' } });
check(r.winner === 'serialKiller', 'เหลือ 2 คนสุดท้าย ฆาตกรชนะ');

console.log('ร่างทรง');
r = game(['werewolf', 'medium', 'villager', 'villager', 'seer', 'villager']);
night(r, { p0: { targetId: 'p4' }, p4: { targetId: 'p0' } });
r.phase = 'voteResult'; r.startNight();
r.nightAction('p1', { targetId: 'p4' });
check(/หมอดู/.test(r.notes.get('p1')[0].text), 'รู้บทบาทคนตาย');

console.log('ฝูงหมาป่าต้องเลือกคนเดียวกัน');
r = game(['werewolf', 'werewolf', 'villager', 'villager', 'villager', 'villager', 'villager']);
for (const id of ['p2', 'p3', 'p4', 'p5', 'p6']) r.nightAction(id, {});
r.nightAction('p0', { targetId: 'p2' });
r.nightAction('p1', { targetId: 'p3' });
check(r.phase === 'night' && !r.night.done.has('p0'), 'เลือกไม่ตรงกัน กลางคืนยังไม่จบ');
r.nightAction('p1', { targetId: 'p2' });
check(r.phase === 'dawn' && !alive(r, 'p2') && alive(r, 'p3'), 'เลือกตรงกัน -> ตาย 1 คน แล้วเข้าสู่เช้า');

console.log(failed ? `\n${failed} FAILED` : '\nALL ROLE CHECKS PASSED');
process.exit(failed ? 1 : 0);
