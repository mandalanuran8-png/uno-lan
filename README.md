# UNO LAN

A lightweight local-network multiplayer UNO web app. One device runs the Node.js server; everyone else joins from a browser on the same Wi-Fi or mobile hotspot. The server is authoritative, so players only receive their own hand and public table state.

## Features

- Classic UNO, UNO Flip, and UNO No Mercy modes
- Host lobby with QR joining and mode selection
- Optional Wi-Fi QR for sharing a configured hotspot network
- Server-side card validation and private player hands
- Reconnectable player tokens stored in the browser
- UNO calls, catches, draw penalties, and deck reshuffling
- Responsive mobile layout with CSS-drawn cards
- Synthesized audio cues, vibration where supported, and safe screen wake lock
- No frontend build step or external assets

## Requirements

- Node.js 18 or newer
- npm
- Devices connected to the same local Wi-Fi network or hotspot

## Quick start

```sh
npm install
node server.js
```

The server prints the detected LAN URL, usually `http://<local-ip>:3000`. Open it on the host and on each client device. Keep the server running for the whole game.

If clients cannot connect, check that they are on the same network, that the host firewall allows inbound TCP port `3000`, and that the network does not isolate connected devices from one another.

## Mobile hotspot and Wi-Fi QR

Start the hotspot on the device that will host the game, connect the server device to that hotspot, and start the app. The app can show a QR code that offers to join the hotspot, followed by a second QR code that opens the game URL.

Set the hotspot details before starting the server:

### PowerShell

```powershell
$env:WIFI_SSID="Your hotspot name"
$env:WIFI_PASSWORD="Your hotspot password"
node server.js
```

### macOS / Linux / Termux

```sh
WIFI_SSID="Your hotspot name" WIFI_PASSWORD="Your hotspot password" node server.js
```

`WIFI_SSID` is required to show the Wi-Fi QR. For an open hotspot, set `WIFI_SSID` and `WIFI_SECURITY=nopass`. For a protected network, `WIFI_SECURITY` defaults to `WPA`. Phones may ask clients to confirm joining the network; after connecting, they scan the game QR to open the app.

## How to play

1. Open the game URL on each device and enter a player name.
2. The first player is the host. Select a mode and any available house rule in the lobby.
3. Start once at least two players have joined.
4. On your turn, play a legal highlighted card or draw. Wild cards open a color picker.
5. Call **UNO!** when you have two cards, before playing one. Other players can catch an uncalled last card during the catch window.

Player names and reconnect tokens are stored in `localStorage` so a refresh or temporary disconnect can restore a player's seat and hand. Use **Log out** in the lobby to release the seat and clear that browser's saved player identity.

## Game modes

### Classic UNO

Uses the standard 108-card deck. The host can toggle +2 stacking in the lobby.

### UNO Flip

Cards have Light and Dark faces. A Flip card changes the active side for every player and the discard pile. The color picker changes to match the active side.

### UNO No Mercy

Includes additional high-penalty cards, allows draw penalties to stack, and eliminates a player who reaches 25 cards. Stacking is enabled automatically in this mode.

## Project structure

```text
.
├── package.json
├── package-lock.json
├── server.js
└── public/
    ├── index.html
    ├── style.css
    ├── logout.css
    └── client.js
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP and WebSocket port |
| `WIFI_SSID` | unset | Enables the optional Wi-Fi QR code |
| `WIFI_PASSWORD` | unset | Password embedded in the Wi-Fi QR |
| `WIFI_SECURITY` | `WPA` when a password is set, otherwise `nopass` | Wi-Fi QR security type |

## Dependencies

- [Express](https://expressjs.com/) serves the static app.
- [ws](https://github.com/websockets/ws) provides raw WebSockets.
- [qrcode](https://github.com/soldair/node-qrcode) generates join QR codes.

The game state stays in memory on the server and resets when the server process stops. This app is intended for a trusted local network; anyone with access to the game URL can join.

## License

No license has been specified yet. Add a `LICENSE` file before distributing this project under an open-source license.
