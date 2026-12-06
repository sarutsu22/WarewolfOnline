// Simulates many full games with random bots over real sockets: node test/sim.js
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const { ROLES } = require('../game');
const PORT = 3999;
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT }, stdio: 'inherit' });
const wait = ms => new Promise(r => setTimeout(r, ms));
const fail = m => { console.error('FAIL:', m); srv.kill(); process.exit(1); };
const assert = (c, m) => { if (!c) fail(m); };
const rnd = a => a[Math.floor(Math.random() * a.length)];
setTimeout(() => fail('TIMEOUT'), 120000);

const SETUPS = [
  { werewolf: 2, seer: 1, doctor: 1, hunter: 1 },
  { werewolf: 1, wolfKing: 1, shadowWolf: 1, minion: 1, sorcerer: 1, seer: 1, witch: 1, bodyguard: 1, cupid: 1, jester: 1, serialKiller: 1 },
  { werewolf: 2, mayor: 1, elder: 1, knight: 1, mason: 2, medium: 1, idiot: 1, doctor: 1, hunter: 1 },
  { wolfKing: 1, shadowWolf: 1, cupid: 1, witch: 1, idiot: 1, jester: 1, serialKiller: 1, bodyguard: 1, mayor: 1, knight: 1, elder: 1 },
];

(async () => {
  await wait(600);
  const N = 12, bots = [];
  for (let i = 0; i < N; i++) {
    const s = io(`http://localhost:${PORT}`, { forceNew: true });
    const b = { s, id: 'p' + i, state: null };
    s.on('state', st => (b.state = st));
    await new Promise(r => s.on('connect', r));
    bots.push(b);
  }
  const call = (b, ev, p = {}) => new Promise(r => b.s.emit(ev, p, r));
  const host = bots[0];
  const res = await call(host, 'join', { name: 'Bot0', playerId: 'p0' });
  for (let i = 1; i < N; i++) await call(bots[i], 'join', { roomCode: res.code, name: 'Bot' + i, playerId: 'p' + i });

  // ready gating check
  await call(host, 'updateSettings', { roles: Object.fromEntries(Object.keys(ROLES).filter(k => k !== 'villager').map(k => [k, SETUPS[0][k] || 0])), discussionSec: 10, voteSec: 0 });
  await wait(50);
  assert(host.state.settings.roles.villager === N - 5, 'villager autobalance');
  assert((await call(bots[1], 'start')).error, 'non-host cannot start');
  assert((await call(host, 'start')).ok, 'start');
  await wait(50);
  const nonWolf = bots.find(b => !ROLES[b.state.me.role].killer);
  assert(nonWolf.state.players.filter(p => p.role).length === 1, 'non-wolf sees only own role');
  for (let i = 0; i < N - 1; i++) await call(bots[i], 'ready');
  await wait(50);
  assert(host.state.phase === 'roleReveal', 'still waiting for last player');
  await call(bots[N - 1], 'ready');
  await wait(50);
  assert(host.state.phase === 'night', 'night after all ready');
  await call(host, 'forceNext'); await wait(30);
  await call(host, 'forceNext'); await wait(30);
  assert(host.state.phase === 'day' || host.state.phase === 'gameover' || host.state.phase === 'revenge', 'day via forceNext');
  if (host.state.phase === 'day') {
    assert(host.state.deadline, 'day has timer');
    await call(host, 'addTime', { sec: -9 });
    await wait(1500);
    assert(host.state.phase === 'vote', 'timer expired -> vote');
  }

  const winners = {};
  for (let g = 0; g < 40; g++) {
    await call(host, 'playAgain');
    const setup = SETUPS[g % SETUPS.length];
    await call(host, 'updateSettings', { roles: Object.fromEntries(Object.keys(ROLES).filter(k => k !== 'villager').map(k => [k, setup[k] || 0])) });
    const r = await call(host, 'start');
    assert(r.ok, 'start game ' + g + ' ' + r.error);
    await wait(30);
    let loops = 0;
    while (host.state.phase !== 'gameover') {
      if (loops++ > 200) fail('game stuck in ' + host.state.phase);
      const st = host.state;
      const alive = bots.filter(b => b.state.me.alive);
      const aliveP = st.players.filter(p => p.alive);
      if (st.phase === 'night') {
        let packTarget = null;
        for (const b of alive) {
          if (host.state.phase !== 'night') break;
          const n = b.state.night;
          if (n.done && n.kind !== 'wolf') continue;
          const others = aliveP.filter(p => p.id !== b.id);
          let payload = { mode: 'none' };
          switch (n.kind) {
            case 'wolf':
              // the pack must agree: everybody follows the first wolf's pick
              packTarget ||= rnd(b.state.players.filter(p => p.alive && !(p.role && ROLES[p.role].killer))).id;
              if (n.myAction?.targetId === packTarget) continue;
              payload = { targetId: packTarget };
              break;
            case 'check': case 'kill': payload = { targetId: rnd(others).id }; break;
            case 'protect': payload = { targetId: rnd(others.filter(p => p.id !== n.lastTarget)).id }; break;
            case 'medium': payload = { targetId: rnd(st.players.filter(p => !p.alive)).id }; break;
            case 'cupid': { const [a, c] = others.sort(() => Math.random() - .5); payload = { targetId: a.id, targetId2: c.id }; break; }
            case 'witch': {
              const m = rnd(['none', 'heal', 'poison']);
              if (m !== 'none' && !n.witchUsed[m]) payload = { mode: m, targetId: rnd(others).id };
              break;
            }
          }
          const rr = await call(b, 'nightAction', payload);
          if (rr.error) fail(`night action ${b.state.me.role} ${JSON.stringify(payload)}: ${rr.error}`);
        }
      } else if (st.phase === 'vote') {
        const target = rnd(aliveP).id;
        for (const b of alive) {
          if (!b.state.me.canVote) continue;
          await call(b, 'vote', { targetId: Math.random() < .8 && b.id !== target ? target : null });
        }
      } else if (st.phase === 'revenge') {
        const sh = bots.find(b => b.id === st.shooterId);
        await call(sh, 'revengeShoot', { targetId: Math.random() < .8 ? rnd(aliveP).id : null });
      } else {
        for (const b of alive) await call(b, 'ready');
      }
      await wait(15);
    }
    winners[host.state.winner] = (winners[host.state.winner] || 0) + 1;
    // every player must see all roles at the end
    assert(host.state.players.every(p => p.role), 'roles revealed at gameover');
  }
  console.log('winners over 40 games:', winners);
  console.log('ALL TESTS PASSED');
  srv.kill(); process.exit(0);
})();
