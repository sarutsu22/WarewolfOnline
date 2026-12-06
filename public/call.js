/* global socket, state, toast, esc */
// ===== Video call (WebRTC mesh) =====
// - everybody in the room can join with camera + mic
// - the person currently talking gets a green frame and a bigger tile
// - game rules: at night (and while looking at roles) mic + camera are turned off
//   automatically, and dead players can't talk during the game
const Call = (() => {
  const panel = document.getElementById('call');
  let joined = false;
  let local = null; // MediaStream
  let audioCtx = null;
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  let wantMic = true;
  let wantCam = true;
  let collapsed = false;
  let lastStatus = '';
  const peers = new Map(); // playerId -> { pc, pending: [], stream, status }
  const meters = new Map(); // playerId -> { analyser, buf, until }

  fetch('/ice').then(r => r.json()).then(c => { if (c.iceServers?.length) iceServers = c.iceServers; }).catch(() => {});

  // ---------- rules ----------
  function rules() {
    if (!state) return { show: false, talk: false, cam: false };
    const p = state.phase;
    const dark = p === 'roleReveal' || p === 'night';
    const inGame = p !== 'lobby' && p !== 'gameover';
    return {
      show: !dark,
      talk: !dark && (!inGame || state.me.alive),
      cam: !dark,
      reason: dark ? '🌙 กลางคืน — ปิดไมค์และกล้องอัตโนมัติ' : (!state.me.alive && inGame ? '👻 คุณตายแล้ว — ฟังได้แต่พูดไม่ได้' : ''),
    };
  }

  function applyRules() {
    const r = rules();
    panel.classList.toggle('hidden', !state || !r.show);
    if (!local) { renderBar(); return; }
    local.getAudioTracks().forEach(t => { t.enabled = wantMic && r.talk; });
    local.getVideoTracks().forEach(t => { t.enabled = wantCam && r.cam; });
    // nobody should hear anything at night
    panel.querySelectorAll('video[data-remote]').forEach(v => { v.muted = !r.show; });
    const status = { mic: wantMic && r.talk && local.getAudioTracks().length > 0, cam: wantCam && r.cam && local.getVideoTracks().length > 0 };
    const key = JSON.stringify(status);
    if (key !== lastStatus) { lastStatus = key; socket.emit('rtc:status', status); }
    setTileStatus(state.me.id, status);
    renderBar();
  }

  // ---------- UI ----------
  function nameOf(id) { return state?.players.find(p => p.id === id)?.name ?? '...'; }
  function aliveOf(id) { return state?.players.find(p => p.id === id)?.alive ?? true; }

  function renderBar() {
    const bar = panel.querySelector('.call-bar');
    const r = rules();
    if (!joined) {
      bar.innerHTML = `<span class="call-title">📹 วิดีโอคอล</span>
        <button class="mini primary-mini" data-call="join">เข้าร่วมคอล</button>`;
      return;
    }
    bar.innerHTML = `<span class="call-title">📹 ${peers.size + 1} คนในคอล</span>
      <button class="mini ${wantMic && r.talk ? '' : 'off'}" data-call="mic" ${r.talk ? '' : 'disabled'}>${wantMic && r.talk ? '🎤' : '🔇'}</button>
      <button class="mini ${wantCam ? '' : 'off'}" data-call="cam">${wantCam ? '📷' : '🚫'}</button>
      <button class="mini" data-call="collapse">${collapsed ? '🔽 ขยาย' : '🔼 ย่อ'}</button>
      <button class="mini danger" data-call="leave">ออก</button>
      ${r.reason ? `<div class="call-reason">${r.reason}</div>` : ''}`;
    panel.querySelector('.tiles').classList.toggle('hidden', collapsed);
  }

  function tile(id) {
    let t = panel.querySelector(`.tile[data-id="${CSS.escape(id)}"]`);
    if (!t) {
      t = document.createElement('div');
      t.className = 'tile';
      t.dataset.id = id;
      const isMe = id === state.me.id;
      t.innerHTML = `<video autoplay playsinline ${isMe ? 'muted class="mirror"' : 'data-remote'}></video>
        <div class="avatar"></div><div class="tile-label"></div>`;
      panel.querySelector('.tiles').appendChild(t);
    }
    return t;
  }

  function updateLabels() {
    panel.querySelectorAll('.tile').forEach(t => {
      const id = t.dataset.id;
      const st = id === state.me.id ? JSON.parse(lastStatus || '{}') : (peers.get(id)?.status || {});
      const dead = !aliveOf(id) && state.phase !== 'lobby';
      t.classList.toggle('dead', dead);
      t.querySelector('.tile-label').textContent = `${dead ? '💀 ' : ''}${st.mic === false ? '🔇 ' : ''}${nameOf(id)}${id === state.me.id ? ' (คุณ)' : ''}`;
      t.querySelector('.avatar').textContent = nameOf(id).slice(0, 1);
    });
  }

  function setTileStatus(id, status) {
    const t = panel.querySelector(`.tile[data-id="${CSS.escape(id)}"]`);
    if (t) t.classList.toggle('cam-off', !status.cam);
    updateLabels();
  }

  function attach(id, stream) {
    const t = tile(id);
    const v = t.querySelector('video');
    if (v.srcObject !== stream) {
      v.srcObject = stream;
      v.play().catch(() => {});
    }
    if (id !== state.me.id) v.muted = !rules().show;
    meter(id, stream);
    updateLabels();
  }

  function removeTile(id) {
    panel.querySelector(`.tile[data-id="${CSS.escape(id)}"]`)?.remove();
    meters.delete(id);
  }

  // ---------- who is talking ----------
  function meter(id, stream) {
    if (!audioCtx || !stream.getAudioTracks().length) return;
    try {
      const src = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      meters.set(id, { analyser, buf: new Uint8Array(analyser.fftSize), until: 0, level: 0 });
    } catch (e) { /* ignore */ }
  }

  setInterval(() => {
    if (!joined) return;
    const now = performance.now();
    let loudest = null;
    for (const [id, m] of meters) {
      m.analyser.getByteTimeDomainData(m.buf);
      let sum = 0;
      for (const x of m.buf) { const d = (x - 128) / 128; sum += d * d; }
      const rms = Math.sqrt(sum / m.buf.length);
      if (rms > 0.035) { m.until = now + 700; m.level = rms; }
      const speaking = m.until > now;
      if (speaking && (!loudest || m.level > loudest.level)) loudest = { id, level: m.level };
      panel.querySelector(`.tile[data-id="${CSS.escape(id)}"]`)?.classList.toggle('speaking', speaking);
    }
    panel.querySelectorAll('.tile').forEach(t => t.classList.toggle('spotlight', !!loudest && t.dataset.id === loudest.id));
  }, 120);

  // ---------- WebRTC ----------
  function closePeer(id) {
    const p = peers.get(id);
    if (p) { try { p.pc.close(); } catch (e) { /* ignore */ } }
    peers.delete(id);
  }

  function makePeer(id) {
    closePeer(id);
    const pc = new RTCPeerConnection({ iceServers });
    const peer = { pc, pending: [], stream: null, status: {} };
    peers.set(id, peer);
    local.getTracks().forEach(t => pc.addTrack(t, local));
    pc.onicecandidate = e => { if (e.candidate) socket.emit('rtc:signal', { to: id, data: { candidate: e.candidate } }); };
    pc.ontrack = e => {
      peer.stream = e.streams[0] || peer.stream || new MediaStream();
      if (!e.streams[0]) peer.stream.addTrack(e.track);
      attach(id, peer.stream);
    };
    pc.onconnectionstatechange = () => {
      const t = panel.querySelector(`.tile[data-id="${CSS.escape(id)}"]`);
      if (t) t.classList.toggle('failed', pc.connectionState === 'failed');
    };
    tile(id);
    updateLabels();
    renderBar();
    return peer;
  }

  async function callPeer(id) {
    const { pc } = makePeer(id);
    // still receive audio/video even if we have no camera or mic
    if (!local.getAudioTracks().length) pc.addTransceiver('audio', { direction: 'recvonly' });
    if (!local.getVideoTracks().length) pc.addTransceiver('video', { direction: 'recvonly' });
    await pc.setLocalDescription(await pc.createOffer());
    socket.emit('rtc:signal', { to: id, data: { description: pc.localDescription } });
  }

  async function flush(peer) {
    for (const c of peer.pending.splice(0)) await peer.pc.addIceCandidate(c).catch(() => {});
  }

  socket.on('rtc:peers', ids => { ids.forEach(id => callPeer(id).catch(console.error)); });

  socket.on('rtc:signal', async ({ from, data }) => {
    if (!joined) return;
    try {
      if (data.description?.type === 'offer') {
        const peer = makePeer(from); // (re)joined peer -> fresh connection
        await peer.pc.setRemoteDescription(data.description);
        await flush(peer);
        await peer.pc.setLocalDescription(await peer.pc.createAnswer());
        socket.emit('rtc:signal', { to: from, data: { description: peer.pc.localDescription } });
        socket.emit('rtc:status', JSON.parse(lastStatus || '{}'));
      } else if (data.description?.type === 'answer') {
        const peer = peers.get(from);
        if (!peer) return;
        await peer.pc.setRemoteDescription(data.description);
        await flush(peer);
      } else if (data.candidate) {
        const peer = peers.get(from);
        if (!peer) return;
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate).catch(() => {});
        else peer.pending.push(data.candidate);
      }
    } catch (e) { console.error('rtc', e); }
  });

  socket.on('rtc:status', ({ id, mic, cam }) => {
    const peer = peers.get(id);
    if (peer) peer.status = { mic, cam };
    setTileStatus(id, { mic, cam });
  });

  socket.on('rtc:peer-left', ({ id }) => {
    closePeer(id);
    removeTile(id);
    renderBar();
  });

  // after a reconnect the server forgot we were in the call
  socket.on('connect', () => { if (joined) setTimeout(() => socket.emit('rtc:join'), 800); });

  // ---------- join / leave ----------
  async function join() {
    if (!navigator.mediaDevices?.getUserMedia) {
      toast('เบราว์เซอร์นี้ใช้วิดีโอคอลไม่ได้ (ต้องเปิดผ่าน https)');
      return;
    }
    const video = { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15 }, facingMode: 'user' };
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    try {
      local = await navigator.mediaDevices.getUserMedia({ audio, video });
    } catch (e) {
      try {
        local = await navigator.mediaDevices.getUserMedia({ audio });
        toast('เปิดกล้องไม่ได้ — เข้าคอลแบบเสียงอย่างเดียว');
      } catch (e2) {
        local = new MediaStream();
        toast('ไม่ได้รับอนุญาตใช้ไมค์/กล้อง — เข้าคอลแบบดูอย่างเดียว');
      }
    }
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    audioCtx.resume?.();
    joined = true;
    lastStatus = '';
    socket.emit('rtc:join'); // first, so the server relays our status below
    attach(state.me.id, local);
    applyRules();
  }

  function leave() {
    if (!joined) return;
    socket.emit('rtc:leave');
    for (const id of [...peers.keys()]) closePeer(id);
    local?.getTracks().forEach(t => t.stop());
    local = null;
    joined = false;
    meters.clear();
    panel.querySelector('.tiles').innerHTML = '';
    renderBar();
  }

  panel.addEventListener('click', e => {
    const b = e.target.closest('[data-call]');
    if (!b) return;
    switch (b.dataset.call) {
      case 'join': join(); break;
      case 'leave': leave(); break;
      case 'mic': wantMic = !wantMic; applyRules(); break;
      case 'cam': wantCam = !wantCam; applyRules(); break;
      case 'collapse': collapsed = !collapsed; renderBar(); break;
    }
  });

  return {
    onState() { applyRules(); updateLabels(); },
    leave,
    hide() { panel.classList.add('hidden'); },
  };
})();
