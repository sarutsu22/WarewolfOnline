// Simulates a full game with bots over real sockets: node test/sim.js
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const PORT = 3999;
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT }, stdio: 'inherit' });
const wait = ms => new Promise(r => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); srv.kill(); process.exit(1); } };

setTimeout(() => { console.error('TIMEOUT'); srv.kill(); process.exit(1); }, 30000);
(async () => {
  await wait(600);
  const N = 6, bots = [];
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
  await call(host, 'updateSettings', { roles: { werewolf: 2, seer: 1, doctor: 1, hunter: 1 }, discussionSec: 10, voteSec: 0 });
  await wait(100);
  assert(host.state.settings.roles.villager === 1, 'villager autobalance');
  assert((await call(bots[1], 'start')).error, 'non-host cannot start');
  assert((await call(host, 'start')).ok, 'start');
  await wait(100);
  // secrecy: a non-wolf must not see other roles
  const nonWolf = bots.find(b => b.state.me.role !== 'werewolf');
  assert(nonWolf.state.players.filter(p => p.role).length === 1, 'non-wolf sees only own role');
  const wolf = bots.find(b => b.state.me.role === 'werewolf');
  assert(wolf.state.players.filter(p => p.role === 'werewolf').length === 2, 'wolf sees partner');

  // ready gating: phase must not change until everyone is ready
  for (let i = 0; i < N - 1; i++) await call(bots[i], 'ready');
  await wait(50);
  assert(host.state.phase === 'roleReveal', 'still waiting for last player');
  await call(bots[N - 1], 'ready');
  await wait(50);
  assert(host.state.phase === 'night', 'night after all ready');

  let loops = 0;
  while (host.state.phase !== 'gameover' && loops++ < 50) {
    const st = host.state;
    const alive = bots.filter(b => b.state.me.alive);
    const aliveP = st.players.filter(p => p.alive);
    if (st.phase === 'night') {
      for (const b of alive) {
        const r = b.state.me.role;
        const cand = aliveP.filter(p => p.id !== b.id && (r !== 'werewolf' || !b.state.players.find(x => x.id === p.id).role));
        const last = b.state.night?.lastDoctorTarget;
        const t = (cand.find(p => p.id !== last) || cand[0])?.id;
        await call(b, 'nightAction', ['werewolf', 'seer', 'doctor'].includes(r) ? { targetId: t } : {});
      }
    } else if (st.phase === 'vote') {
      const target = aliveP[0].id;
      for (const b of alive) await call(b, 'vote', { targetId: b.id === target ? aliveP[1].id : target });
    } else if (st.phase === 'hunter') {
      const h = bots.find(b => b.id === st.hunterId);
      await call(h, 'hunterShoot', { targetId: aliveP[0].id });
    } else {
      for (const b of alive) await call(b, 'ready');
    }
    await wait(60);
    console.log(`  day ${host.state.day} ${st.phase} -> ${host.state.phase}`, host.state.announcement.join(' | '));
  }
  assert(host.state.phase === 'gameover', 'game reached the end');
  console.log('WINNER:', host.state.winner);

  // discussion timer auto-advances to vote
  await call(host, 'playAgain');
  await call(host, 'updateSettings', { discussionSec: 10 });
  await call(host, 'start');
  for (const b of bots) await call(b, 'ready');
  await call(host, 'forceNext'); await wait(50); // skip night
  if (host.state.phase === 'dawn') {
    for (const b of bots.filter(b => b.state.me.alive)) await call(b, 'ready');
    await wait(50);
    assert(host.state.phase === 'day' && host.state.deadline, 'day with timer');
    await call(host, 'addTime', { sec: -9 });
    await wait(1500);
    assert(host.state.phase === 'vote', 'timer expired -> vote');
  }
  console.log('ALL TESTS PASSED');
  srv.kill(); process.exit(0);
})();
