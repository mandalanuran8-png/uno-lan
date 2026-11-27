(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const views = { join: $('join-view'), lobby: $('lobby-view'), game: $('game-view') };
  const state = { ws: null, data: null, name: localStorage.getItem('unoName') || '', token: localStorage.getItem('unoToken') || '', pendingCard: null, reconnectDelay: 500, audio: null, wakeLock: null, intentionalLogout: false, logoutPending: false };
  $('name').value = state.name;

  function show(view) { Object.entries(views).forEach(([key, node]) => node.classList.toggle('hidden', key !== view)); }
  function say(message) { const toast = $('toast'); toast.textContent = message; toast.classList.remove('hidden'); clearTimeout(say.timer); say.timer = setTimeout(() => toast.classList.add('hidden'), 2800); }
  function send(body) { if (state.ws && state.ws.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify(body)); else say('Reconnecting…'); }
  function symbol(value) { return ({ skip: '⊘', reverse: '↻', draw1: '+1', draw2: '+2', draw5: '+5', wild: '★', wild2: '+2', wild4: '+4', wild6: '+6', wild10: '+10', wildColor: '?', flip: '⇄' })[value] || value; }
  function cardLabel(card) { return card.color === 'wild' ? (card.value === 'wild4' ? 'Wild Draw Four' : 'Wild') : `${card.color} ${card.value}`; }
  function createCard(card, playable = false) {
    const button = document.createElement('button'); button.type = 'button';
    button.className = `uno-card ${card.color}${playable ? ' playable' : ''}`;
    button.setAttribute('aria-label', cardLabel(card));
    const val = symbol(card.value);
    for (const pos of ['tl', 'br']) { const c = document.createElement('span'); c.className = `corner ${pos}`; c.textContent = val; button.append(c); }
    const oval = document.createElement('span'); oval.className = 'oval'; oval.textContent = val; button.append(oval);
    return button;
  }
  function clear(node) { node.replaceChildren(); }
  function renderLobby(data) {
    show('lobby'); $('connection-lobby').textContent = 'Connected'; $('join-url').textContent = data.joinUrl || '';
    if (data.qrCode) $('qr').src = data.qrCode;
    const list = $('lobby-players'); clear(list);
    data.players.forEach(p => { const row = document.createElement('div'); row.className = 'player-row'; const name = document.createElement('span'); name.textContent = p.name; const badge = document.createElement('small'); badge.textContent = p.isHost ? 'Host' : p.connected ? 'Ready' : 'Offline'; row.append(name, badge); list.append(row); });
    $('host-controls').classList.toggle('hidden', !data.host);
    $('stacking').checked = !!data.allowStacking;
    document.querySelectorAll('input[name="game-mode"]').forEach(control => { control.checked = control.value === (data.mode || 'classic'); });
    $('stacking-rule').classList.toggle('hidden', data.mode === 'no-mercy');
    const modeHelp = { classic: 'The familiar 108-card UNO game.', flip: 'Every card has a Light and Dark side. Play Flip to turn the whole game over.', 'no-mercy': 'Stack draw penalties. A player with 25 cards is eliminated.' };
    $('mode-help').textContent = modeHelp[data.mode] || modeHelp.classic;
    $('mode-help').className = `mode-help mode-${data.mode || 'classic'}`;
    $('lobby-note').textContent = data.players.length < 2 ? 'One more player is needed to start.' : `${data.players.length} players ready.`;
  }
  function renderOpponents(data) {
    const area = $('opponents'); clear(area);
    data.opponents.forEach(p => {
      const card = document.createElement('div'); card.className = `opponent${p.isTurn ? ' turn' : ''}${p.connected ? '' : ' offline'}`;
      const line = document.createElement('div'); line.textContent = `${p.name} · ${p.cardCount} card${p.cardCount === 1 ? '' : 's'}`; card.append(line);
      if (p.calledUno) { const uno = document.createElement('small'); uno.textContent = 'called UNO'; card.append(uno); }
      if (p.catchable) { const catchBtn = document.createElement('button'); catchBtn.className = 'catch'; catchBtn.textContent = 'Catch!'; catchBtn.onclick = () => send({ type: 'catch', target: p.name }); card.append(catchBtn); }
      area.append(card);
    });
  }
  function renderGame(data) {
    show('game'); document.body.classList.toggle('flip-dark', data.mode === 'flip' && data.flipSide === 'dark'); renderOpponents(data);
    const status = data.winner ? `${data.winner} won!` : data.isMyTurn ? 'Your turn' : 'Waiting for another player…'; $('turn-status').textContent = status;
    $('current-color').textContent = data.currentColor || '—'; $('current-color').className = data.currentColor || '';
    const top = $('top-card'); clear(top); if (data.topCard) top.append(createCard(data.topCard));
    $('draw-pile').disabled = !data.isMyTurn || !!data.winner;
    $('uno-button').disabled = !data.isMyTurn || data.myHand.length !== 2 || !!data.winner;
    $('hand-count').textContent = `(${data.myHand.length})`;
    $('game-message').textContent = data.pendingDraw ? `A ${data.pendingDraw}-card draw is pending — stack a draw card or take it.` : data.mode === 'flip' ? `${data.flipSide === 'dark' ? 'Dark' : 'Light'} side is active.` : data.mode === 'no-mercy' ? 'Reach 25 cards and you are eliminated.' : '';
    const hand = $('hand'); clear(hand);
    data.myHand.forEach(card => { const playable = data.isMyTurn && canPlay(card, data); const node = createCard(card, playable); node.disabled = !playable || !!data.winner; node.onclick = () => chooseCard(card); hand.append(node); });
    if (data.winner) { $('winner-text').textContent = data.winner === state.name ? 'You win! 🎉' : `${data.winner} wins!`; $('winner').classList.remove('hidden'); } else $('winner').classList.add('hidden');
  }
  function canPlay(card, data) {
    if (data.pendingDraw && data.mode === 'no-mercy') return /^(?:wild(?:2|4|6|10)|draw(?:1|2|5))$/.test(card.value);
    if (card.color === 'wild') {
      if (card.value === 'wild4') return !data.myHand.some(c => c.color === data.currentColor);
      return true;
    }
    return card.color === data.currentColor || (data.topCard && card.value === data.topCard.value);
  }
  function render(data) { state.data = data; if (data.phase === 'lobby') { document.body.classList.remove('flip-dark'); renderLobby(data); } else renderGame(data); }
  function chooseCard(card) {
    if (!state.data || !canPlay(card, state.data)) return;
    if (card.color === 'wild') { state.pendingCard = card; const side = state.data.flipSide || 'light'; document.querySelectorAll('[data-side]').forEach(btn => btn.classList.toggle('hidden', btn.dataset.side !== side)); $('color-modal').classList.remove('hidden'); return; }
    send({ type: 'play', cardId: card.id });
  }
  function playTone(kind) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return;
      state.audio ||= new Ctx(); const ctx = state.audio; if (ctx.state === 'suspended') ctx.resume();
      const osc = ctx.createOscillator(), gain = ctx.createGain(), now = ctx.currentTime;
      const freq = kind === 'uno' ? 700 : kind === 'turn' ? 520 : kind === 'draw' ? 180 : 360;
      osc.frequency.setValueAtTime(freq, now); osc.frequency.exponentialRampToValueAtTime(freq * (kind === 'draw' ? .65 : 1.25), now + .12);
      gain.gain.setValueAtTime(.055, now); gain.gain.exponentialRampToValueAtTime(.001, now + .16); osc.connect(gain).connect(ctx.destination); osc.start(now); osc.stop(now + .17);
    } catch (_) {}
  }
  async function keepAwake() { try { if ('wakeLock' in navigator && !state.wakeLock) state.wakeLock = await navigator.wakeLock.request('screen'); } catch (_) {} }
  function react(event, data) {
    if (!event) return;
    if (event.type === 'play') { playTone('play'); if (navigator.vibrate) navigator.vibrate(18); }
    if (event.type === 'draw') playTone('draw');
    if (event.type === 'uno') { playTone('uno'); say(`${event.by} called UNO!`); }
    if (event.type === 'caught') { playTone('draw'); say(`${event.target} was caught by ${event.by}!`); }
    if (event.type === 'start') { say('Game started!'); keepAwake(); }
    if (event.type === 'win') { playTone('uno'); say(`${event.name} wins!`); }
    if (data.isMyTurn && event.type !== 'start') playTone('turn');
  }
  function connect() {
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws'; state.ws = new WebSocket(`${protocol}://${location.host}`);
    $('connection').textContent = 'Connecting…';
    state.ws.onopen = () => { state.reconnectDelay = 500; $('connection').textContent = 'Connected'; if (state.name) send({ type: 'join', name: state.name, token: state.token }); };
    state.ws.onmessage = evt => { let msg; try { msg = JSON.parse(evt.data); } catch (_) { return; }
      if (msg.type === 'welcome') { state.token = msg.token; localStorage.setItem('unoToken', msg.token); if (msg.joinUrl) { $('join-url').textContent = msg.joinUrl; if (msg.qrCode) $('qr').src = msg.qrCode; } if (msg.wifiQrCode) { $('wifi-qr').src = msg.wifiQrCode; $('wifi-ssid').textContent = msg.wifiSsid; $('wifi-join').classList.remove('hidden'); $('game-qr-title').textContent = '2. Join game'; $('game-qr-help').textContent = 'After joining Wi-Fi, scan to open the game.'; } }
      else if (msg.type === 'loggedOut') { finishLogout(); }
      else if (msg.type === 'state') { render(msg); react(msg.event, msg); }
      else if (msg.type === 'error') say(msg.message || 'Something went wrong.');
    };
    state.ws.onclose = () => { if (state.intentionalLogout) { state.intentionalLogout = false; show('join'); $('connection').textContent = 'Logged out'; return; } $('connection').textContent = 'Disconnected — retrying…'; $('connection-lobby').textContent = 'Reconnecting…'; setTimeout(connect, state.reconnectDelay); state.reconnectDelay = Math.min(state.reconnectDelay * 1.7, 8000); };
  }
  $('join-form').addEventListener('submit', e => { e.preventDefault(); state.name = $('name').value.trim().slice(0, 18); if (!state.name) return; localStorage.setItem('unoName', state.name); send({ type: 'join', name: state.name, token: state.token }); });
  $('start-game').onclick = () => send({ type: 'start' });
  $('stacking').onchange = e => send({ type: 'rules', allowStacking: e.target.checked });
  document.querySelectorAll('input[name="game-mode"]').forEach(control => { control.onchange = e => send({ type: 'rules', mode: e.target.value }); });
  $('draw-pile').onclick = () => send({ type: 'draw' });
  $('uno-button').onclick = () => { send({ type: 'uno' }); playTone('uno'); };
  function openLogout() { $('logout-modal').classList.remove('hidden'); $('cancel-logout').focus(); }
  function closeLogout() { if (!state.logoutPending) $('logout-modal').classList.add('hidden'); }
  function finishLogout() { localStorage.removeItem('unoToken'); localStorage.removeItem('unoName'); state.token = ''; state.name = ''; state.data = null; state.logoutPending = false; $('logout-modal').classList.add('hidden'); $('confirm-logout').disabled = false; $('confirm-logout').textContent = 'Log out'; show('join'); $('name').value = ''; $('connection').textContent = 'Logged out. Choose a name to join again.'; $('name').focus(); }
  function confirmLogout() { if (state.logoutPending) return; state.logoutPending = true; $('confirm-logout').disabled = true; $('confirm-logout').textContent = 'Leaving…'; if (!state.ws || state.ws.readyState !== WebSocket.OPEN) { finishLogout(); return; } send({ type: 'logout' }); }
  $('new-game').onclick = () => send({ type: 'newGame' });
  $('logout').onclick = openLogout;
  $('cancel-logout').onclick = closeLogout;
  $('confirm-logout').onclick = confirmLogout;
  $('logout-modal').onclick = event => { if (event.target === $('logout-modal')) closeLogout(); };
  document.querySelectorAll('[data-color]').forEach(btn => btn.onclick = () => { if (state.pendingCard) send({ type: 'play', cardId: state.pendingCard.id, color: btn.dataset.color }); state.pendingCard = null; $('color-modal').classList.add('hidden'); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.data && state.data.phase === 'playing') keepAwake(); });
  connect();
})();
