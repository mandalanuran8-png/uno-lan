'use strict';

const express = require('express');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const COLORS = ['red', 'yellow', 'green', 'blue'];
const WILD = 'wild';
const MODES = ['classic', 'flip', 'no-mercy'];
const FLIP_COLORS = {
  light: ['red', 'yellow', 'green', 'blue'],
  dark: ['pink', 'teal', 'purple', 'orange']
};
const WIFI_SSID = process.env.WIFI_SSID || '';
const WIFI_PASSWORD = process.env.WIFI_PASSWORD || '';
const WIFI_SECURITY = process.env.WIFI_SECURITY || (WIFI_PASSWORD ? 'WPA' : 'nopass');

const app = express();
app.use(express.static('public', { extensions: ['html'], maxAge: 0 }));
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const game = {
  phase: 'lobby', deck: [], discardPile: [], currentColor: null,
  turnIndex: 0, direction: 1, players: [], allowStacking: false,
  pendingDraw: 0, winner: null, catchableToken: null, mode: 'classic', flipSide: 'light'
};

function localIp() {
  const entries = Object.values(os.networkInterfaces()).flat();
  const match = entries.find(i => i && i.family === 'IPv4' && !i.internal);
  return match ? match.address : 'localhost';
}
const joinUrl = `http://${localIp()}:${PORT}`;
function wifiEscape(value) { return String(value).replace(/([\\;,:"'])/g, '\\$1'); }
function wifiQrText() {
  if (!WIFI_SSID) return null;
  return `WIFI:T:${WIFI_SECURITY};S:${wifiEscape(WIFI_SSID)};${WIFI_SECURITY === 'nopass' ? '' : `P:${wifiEscape(WIFI_PASSWORD)};`};;`;
}

function id() { return crypto.randomBytes(18).toString('base64url'); }
function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1); [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}
function card(color, value) { return { id: id(), faces: { light: { color, value } } }; }
function flipCard(lightColor, lightValue, darkColor, darkValue) {
  return { id: id(), faces: { light: { color: lightColor, value: lightValue }, dark: { color: darkColor, value: darkValue } } };
}
function buildClassicDeck() {
  const deck = [];
  for (const color of COLORS) {
    deck.push(card(color, '0'));
    for (const value of ['1','2','3','4','5','6','7','8','9','skip','reverse','draw2']) {
      deck.push(card(color, value)); deck.push(card(color, value));
    }
  }
  for (let n = 0; n < 4; n++) {
    deck.push(card(WILD, 'wild')); deck.push(card(WILD, 'wild4'));
  }
  return shuffle(deck);
}
function buildFlipDeck() {
  const deck = [];
  const lightValues = ['0', '1','1','2','2','3','3','4','4','5','5','6','6','7','7','8','8','9','9','skip','skip','reverse','reverse','draw1','draw1','flip'];
  const darkValues = ['1','1','2','2','3','3','4','4','5','5','6','6','7','7','8','8','9','9','skip','skip','reverse','reverse','draw5','draw5','flip','0'];
  FLIP_COLORS.light.forEach((lightColor, i) => lightValues.forEach((value, n) => deck.push(flipCard(lightColor, value, FLIP_COLORS.dark[i], darkValues[n]))));
  for (let n = 0; n < 4; n++) {
    deck.push(flipCard(WILD, 'wild', WILD, 'wild'));
    deck.push(flipCard(WILD, 'wild2', WILD, 'wildColor'));
  }
  return shuffle(deck);
}
function buildDeck() {
  const deck = game.mode === 'flip' ? buildFlipDeck() : buildClassicDeck();
  if (game.mode === 'no-mercy') for (let n = 0; n < 4; n++) { deck.push(card(WILD, 'wild6')); deck.push(card(WILD, 'wild10')); }
  return shuffle(deck);
}
function activePlayers() { return game.players.filter(p => p.seat !== null && !p.eliminated); }
function currentPlayer() { return activePlayers()[game.turnIndex]; }
function playerIndex(player) { return activePlayers().indexOf(player); }
function advance(steps = 1) {
  const players = activePlayers();
  if (!players.length) return;
  game.turnIndex = (game.turnIndex + game.direction * steps % players.length + players.length) % players.length;
}
function reshuffle() {
  if (game.deck.length || game.discardPile.length < 2) return;
  const top = game.discardPile.pop();
  game.deck = shuffle(game.discardPile); game.discardPile = [top];
}
function drawCard(player, count = 1) {
  for (let n = 0; n < count; n++) { reshuffle(); if (game.deck.length) player.hand.push(game.deck.pop()); }
}
function topCard() { return game.discardPile[game.discardPile.length - 1] || null; }
function face(card) { return card ? card.faces[game.flipSide] || card.faces.light : null; }
function cardPublic(card) { const activeFace = face(card); return activeFace ? { id: card.id, color: activeFace.color, value: activeFace.value } : null; }
function isPenalty(card) { return /^(?:wild(?:2|4|6|10)|draw(?:1|2|5))$/.test(face(card).value); }
function penaltyAmount(card) { const value = face(card).value; return Number((value.match(/\d+/) || ['0'])[0]); }
function isPlayable(card, player) {
  const activeFace = face(card);
  if (game.pendingDraw && game.mode === 'no-mercy') return isPenalty(card);
  if (activeFace.color === WILD) {
    if (activeFace.value === 'wild4') return !player.hand.some(c => face(c).color === game.currentColor);
    return true;
  }
  const top = face(topCard());
  return activeFace.color === game.currentColor || (top && activeFace.value === top.value);
}
function icon(value) { return value; }
function send(ws, body) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(body)); }
function playerPayload(player) {
  const players = activePlayers();
  return {
    type: 'state', phase: game.phase, host: game.players[0] === player,
    joinUrl, qrCode: undefined, allowStacking: game.allowStacking, mode: game.mode, flipSide: game.flipSide,
    topCard: cardPublic(topCard()), currentColor: game.currentColor,
    isMyTurn: game.phase === 'playing' && currentPlayer() === player,
    myHand: player.hand.map(cardPublic), pendingDraw: game.pendingDraw, direction: game.direction,
    winner: game.winner ? game.winner.name : null,
    players: players.map(p => ({ name: p.name, connected: p.connected, isHost: game.players[0] === p })),
    opponents: players.filter(p => p !== player).map(p => ({ name: p.name, cardCount: p.hand.length, isTurn: currentPlayer() === p, connected: p.connected, calledUno: p.calledUno, catchable: game.catchableToken === p.token }))
  };
}
function broadcast(event) {
  for (const player of game.players) {
    if (player.ws && player.connected) send(player.ws, { ...playerPayload(player), event: event || null });
  }
}
async function sendWelcome(player) {
  let qrCode = null, wifiQrCode = null;
  try { qrCode = await QRCode.toDataURL(joinUrl, { margin: 1, width: 220, color: { dark: '#101820', light: '#ffffff' } }); } catch (_) {}
  try { if (wifiQrText()) wifiQrCode = await QRCode.toDataURL(wifiQrText(), { margin: 1, width: 220, color: { dark: '#101820', light: '#ffffff' } }); } catch (_) {}
  send(player.ws, { type: 'welcome', token: player.token, joinUrl, qrCode, wifiQrCode, wifiSsid: WIFI_SSID });
  send(player.ws, playerPayload(player));
}
function error(player, message) { send(player.ws, { type: 'error', message }); }
function resetGame() {
  game.phase = 'lobby'; game.deck = []; game.discardPile = []; game.currentColor = null;
  game.turnIndex = 0; game.direction = 1; game.pendingDraw = 0; game.winner = null; game.catchableToken = null; game.flipSide = 'light';
  game.players.forEach(p => { p.hand = []; p.calledUno = false; p.eliminated = false; });
}
function startGame(player) {
  if (game.players[0] !== player) return error(player, 'Only the host can start the game.');
  const players = activePlayers();
  if (players.length < 2) return error(player, 'At least two players are needed.');
  game.deck = buildDeck(); game.discardPile = []; game.currentColor = null; game.turnIndex = 0; game.direction = 1; game.pendingDraw = 0; game.winner = null; game.catchableToken = null; game.flipSide = 'light';
  players.forEach(p => { p.hand = []; p.calledUno = false; p.eliminated = false; drawCard(p, 7); });
  let first = game.deck.pop();
  while (face(first).value === 'wild4') { game.deck.unshift(first); shuffle(game.deck); first = game.deck.pop(); }
  game.discardPile.push(first);
  game.currentColor = face(first).color === WILD ? COLORS[crypto.randomInt(COLORS.length)] : face(first).color;
  game.phase = 'playing';
  if (face(first).value === 'skip') advance();
  if (face(first).value === 'reverse') { game.direction = -1; if (players.length === 2) advance(); }
  if (isPenalty(first)) { drawCard(currentPlayer(), penaltyAmount(first)); advance(); }
  broadcast({ type: 'start' });
}
function playCard(player, cardId, color) {
  if (game.phase !== 'playing' || currentPlayer() !== player) return error(player, 'It is not your turn.');
  const index = player.hand.findIndex(c => c.id === cardId);
  if (index < 0) return error(player, 'That card is not in your hand.');
  const card = player.hand[index];
  const activeFace = face(card);
  if (!isPlayable(card, player)) return error(player, 'That card does not match the current color or card.');
  if (activeFace.color === WILD && !FLIP_COLORS[game.flipSide].includes(color)) return error(player, 'Choose a color for the Wild card.');
  game.catchableToken = null;
  player.hand.splice(index, 1); game.discardPile.push(card); game.currentColor = activeFace.color === WILD ? color : activeFace.color;
  const wasUno = player.calledUno;
  player.calledUno = false;
  if (player.hand.length === 1 && wasUno) player.calledUno = true;
  if (player.hand.length === 1 && !wasUno) game.catchableToken = player.token;
  if (player.hand.length === 0) { game.phase = 'finished'; game.winner = player; broadcast({ type: 'win', name: player.name }); return; }
  if (activeFace.value === 'flip') {
    game.flipSide = game.flipSide === 'light' ? 'dark' : 'light';
    const flippedTop = face(topCard());
    game.currentColor = flippedTop.color === WILD ? game.currentColor : flippedTop.color;
  }
  if (activeFace.value === 'reverse') { game.direction *= -1; if (activePlayers().length === 2) advance(); }
  if (activeFace.value === 'skip') advance();
  if (isPenalty(card)) {
    const amount = penaltyAmount(card);
    if (game.mode === 'no-mercy') game.pendingDraw += amount;
    else { advance(); drawCard(currentPlayer(), amount); game.pendingDraw = 0; }
  }
  if (activeFace.value === 'wildColor') {
    advance();
    const target = currentPlayer();
    let drawn;
    do { reshuffle(); drawn = game.deck.pop(); if (drawn) target.hand.push(drawn); } while (drawn && face(drawn).color !== color && game.deck.length);
  }
  advance(); broadcast({ type: 'play', by: player.name, card: cardPublic(card) });
}
function draw(player) {
  if (game.phase !== 'playing' || currentPlayer() !== player) return error(player, 'It is not your turn.');
  game.catchableToken = null;
  if (game.pendingDraw) { drawCard(player, game.pendingDraw); game.pendingDraw = 0; }
  else drawCard(player, 1);
  if (game.mode === 'no-mercy' && player.hand.length >= 25) {
    const eliminatedIndex = game.turnIndex;
    player.eliminated = true;
    const remaining = activePlayers();
    if (remaining.length === 1) { game.phase = 'finished'; game.winner = remaining[0]; broadcast({ type: 'win', name: game.winner.name }); return; }
    game.turnIndex = game.direction === 1 ? eliminatedIndex % remaining.length : (eliminatedIndex - 1 + remaining.length) % remaining.length;
    broadcast({ type: 'eliminated', name: player.name }); return;
  }
  advance(); broadcast({ type: 'draw', by: player.name });
}
function callUno(player) {
  if (game.phase !== 'playing') return;
  if (player.hand.length === 2) { player.calledUno = true; broadcast({ type: 'uno', by: player.name }); }
  else error(player, 'Press UNO before playing your second-to-last card.');
}
function catchUno(player, targetName) {
  if (game.phase !== 'playing') return;
  const target = activePlayers().find(p => p.name === targetName);
  if (!target || target === player || target.token !== game.catchableToken || target.hand.length !== 1 || target.calledUno) return error(player, 'That player cannot be caught.');
  drawCard(target, 2); target.calledUno = false; game.catchableToken = null; broadcast({ type: 'caught', by: player.name, target: target.name });
}
function removePlayer(player) {
  const idx = playerIndex(player);
  const allIndex = game.players.indexOf(player);
  if (allIndex < 0) return false;
  game.players.splice(allIndex, 1);
  if (game.phase === 'playing' && idx >= 0) {
    const remaining = activePlayers();
    if (remaining.length < 2) { resetGame(); }
    else { if (idx < game.turnIndex) game.turnIndex--; if (game.turnIndex >= remaining.length) game.turnIndex = 0; }
  }
  return true;
}
wss.on('connection', ws => {
  let player = null;
  const timer = setTimeout(() => { if (!player) ws.close(1008, 'Join first'); }, 10000);
  ws.on('message', raw => {
    let msg; try { msg = JSON.parse(raw.toString()); } catch (_) { return; }
    if (msg.type === 'join') {
      clearTimeout(timer); const name = String(msg.name || '').trim().slice(0, 18);
      if (!name) return send(ws, { type: 'error', message: 'Choose a name first.' });
      player = game.players.find(p => p.token === msg.token);
      if (player) { if (player.ws && player.ws !== ws) player.ws.close(); player.ws = ws; player.connected = true; player.name = name; }
      else { player = { token: id(), name, hand: [], calledUno: false, eliminated: false, connected: true, ws, seat: game.players.length }; game.players.push(player); }
      sendWelcome(player); broadcast({ type: 'join', by: player.name }); return;
    }
    if (!player) return;
    if (msg.type === 'start') startGame(player);
    if (msg.type === 'rules' && game.players[0] === player && game.phase === 'lobby') {
      if (typeof msg.mode === 'string' && MODES.includes(msg.mode)) {
        game.mode = msg.mode;
        if (game.mode === 'no-mercy') game.allowStacking = true;
      }
      if (typeof msg.allowStacking === 'boolean' && game.mode !== 'no-mercy') game.allowStacking = msg.allowStacking;
      broadcast({ type: 'rules' });
    }
    if (msg.type === 'play') playCard(player, msg.cardId, msg.color);
    if (msg.type === 'draw') draw(player);
    if (msg.type === 'uno') callUno(player);
    if (msg.type === 'catch') catchUno(player, String(msg.target || ''));
    if (msg.type === 'newGame' && game.players[0] === player) { resetGame(); broadcast({ type: 'reset' }); }
    if (msg.type === 'logout') {
      const loggedOutName = player.name;
      removePlayer(player);
      player.ws = null; player.connected = false;
      send(ws, { type: 'loggedOut' });
      broadcast({ type: 'logout', by: loggedOutName });
      player = null;
    }
  });
  ws.on('close', () => { if (player) { player.connected = false; player.ws = null; broadcast({ type: 'disconnect', by: player.name }); } });
});

server.listen(PORT, '0.0.0.0', () => console.log(`UNO LAN is ready at ${joinUrl}`));
