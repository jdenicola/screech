# Screech

Try the [free live preview with no registration](https://voice.masivo.com.ar).

A mobile-first group audio SPA built on LiveKit SFU and SQLite. Requires Node >=22.22.0. Redis is disabled by default and is not required for a single LiveKit instance.

## Local development without Docker

1. Use Node 22.22.0 (`nvm install && nvm use` if you have nvm).
2. Copy `.env.example` to `.env` and run `npm ci`.
3. Install the LiveKit 1.13.11 binary. For Linux x64:

   ```bash
   mkdir -p .local/bin
   curl -fL https://github.com/livekit/livekit/releases/download/v1.13.11/livekit_1.13.11_linux_amd64.tar.gz -o /tmp/screech-livekit.tar.gz
   tar -xzf /tmp/screech-livekit.tar.gz -C .local/bin livekit-server
   ```

   For another system, download the appropriate binary from the official releases and set `LIVEKIT_BINARY` to its path.
4. Run `npm run build && npm run local`.
5. Open http://localhost:3001. Press Ctrl+C to stop the API and LiveKit.

`npm run local` loads `.env`, starts LiveKit, and serves the SPA alongside the API. It automatically creates `data/screech.sqlite`; it does not install or start PostgreSQL or Redis. Set `SQLITE_PATH` to change the path. SQLite files and their WAL sidecars are excluded from Git and the Docker build context.

To edit the UI with hot reload, also run `npm run dev -- --config web/vite.config.ts` and open http://localhost:5173. `npm run server` starts only the API, if LiveKit is already running. Do not run `server` and `local` simultaneously on the same port.

The operator's name is stored in localStorage and reused in other channels. The channel view includes a button to keep the screen awake and show the actual Wake Lock status. The audio notice closes once playback is successfully enabled.

Devices start with the system default; output selection depends on the browser. When joining a channel, the app attempts to enable the microphone and requests browser permission when needed. The footer button lets you mute it or retry if permission was denied. To test from another device, set `LIVEKIT_PUBLIC_URL` to a URL accessible from that browser and serve the app over HTTPS.

## Remote access with ngrok over SSH

Install ngrok at `.local/bin/ngrok` (or set `NGROK_BINARY`) and get an authtoken from https://dashboard.ngrok.com/get-started/your-authtoken. Save it in `.env` as `NGROK_AUTHTOKEN=...`, without extra quotes unless needed. No OAuth login, browser, or localhost callback is used. Do not commit or share the token.

With ports 3001 and 7880 available, run `npm run build && npm run ngrok`. The command starts the tunnel, gets the HTTPS URL from ngrok's local inspector, and starts the app with `LIVEKIT_PUBLIC_URL=wss://<domain>/livekit`. The API exposes a GET-only HTTP/WebSocket proxy at `/livekit`, so the web app and signaling use a single domain. Set `NGROK_DOMAIN` to use a domain assigned to your account (without a scheme). The ngrok configuration is stored in `.local/ngrok.yml`, without the token; the agent receives the token through its environment. Press Ctrl+C to stop the processes that were started. The inspector listens only on 127.0.0.1:4040; it is communication between server processes, not a callback from the remote browser.

The HTTPS/WSS tunnel does not carry WebRTC media. The SFU needs public access on 7882/UDP or 7881/TCP, or a configured TURN server; behind NAT, forward ports or set up TURN. The launcher tries to advertise the external IP (`NGROK_USE_EXTERNAL_IP=true` by default), which does not open ports or bypass NAT. Do not consider audio validated just because the web app opens through ngrok. References: [ngrok WebSockets](https://ngrok.com/docs/using-ngrok-with/websockets) and [LiveKit ports](https://docs.livekit.io/transport/self-hosting/ports-firewall/).

### If you see `could not establish pc connection`

Signaling may work while the ICE/DTLS media connection fails. For this server on a LAN, forward 7881/TCP and 7882/UDP from the public router to 10.10.60.100, with matching firewall rules, or use an accessible external TURN server. If clients are also on the LAN, `LIVEKIT_ADVERTISE_INTERNAL_IP=true` keeps internal candidates alongside the public IP. Do not make router changes automatically from the app.

To advertise an external TURN server through LiveKit, set these values in `.env`:

```dotenv
TURN_HOST=turn.your-domain.com
TURN_PORT=443
TURN_PROTOCOL=tls
TURN_SHARED_SECRET=secret-shared-with-the-turn-server
```

As an alternative to a shared secret, `TURN_USERNAME` and `TURN_CREDENTIAL` are supported. The TURN server must already exist and be operational: these variables advertise it to clients; they do not install it. Restart the stack after configuring it. Prefer a shared secret to generate temporary credentials. TURN and Redis are independent.

The ngrok account used for this session rejected creation of a TCP endpoint with `ERR_NGROK_8013` (payment method verification is required). An additional TCP tunnel is not a direct replacement for HTTPS: it also requires coordinating the address and port advertised through ICE. The current launcher keeps the HTTPS tunnel and does not claim that media works through it.

## Optional Redis

LiveKit configuration is generated from the same variables locally and in Docker:

```dotenv
REDIS_ENABLED=false
REDIS_ADDRESS=
REDIS_PASSWORD=
```

To enable an existing instance, set `REDIS_ENABLED=true`, `REDIS_ADDRESS=host:6379` and, if applicable, `REDIS_PASSWORD`. Restart LiveKit after changing these variables. When disabled, the Redis section is omitted entirely. No Redis container is included, and Redis is not installed locally. The app stores channels and members in SQLite, independently of Redis.

## Kubernetes development

Deployment applied in `screech-dev` for `voice.masivo.com.ar`, following the cluster's Traefik/MetalLB and Longhorn setup. See [the manifests and steps](infra/k8s/README.md). The API and LiveKit are deployed; verify external HTTPS proxy access and media ports before considering public use validated.

## Docker production

Run `docker compose up -d --build` with `.env` configured for the environment. Compose runs the API and LiveKit; SQLite persists in the `database` volume at `/app/data/screech.sqlite`. Keep a single API instance with this local storage. There is no automatic migration from a previous PostgreSQL database.

Replace the example LiveKit credentials, set `NODE_ENV=production` in `.env`, configure HTTPS/WSS through a proxy with a trusted certificate, set `LIVEKIT_PUBLIC_URL=wss://...`, configure the SFU public IP (`LIVEKIT_USE_EXTERNAL_IP=true` as appropriate for the network), and configure TURN/TLS according to the official LiveKit documentation. Compose exposes ports 3001, 7880, 7881/TCP, and 7882/UDP; adapt the firewall and proxy. The webhook automatically uses `http://app:3001/api/webhooks/livekit` in Docker and `http://127.0.0.1:3001/api/webhooks/livekit` locally; `LIVEKIT_WEBHOOK_URL` can override it locally.

Microphone, AudioWorklet, and Wake Lock require HTTPS except on localhost. Make consistent SQLite backups (accounting for WAL or stopping the app); do not remove the volume during updates. Before publishing, adapt the included configuration's TLS/TURN settings to the production domain.

## Verification

To test signaling with the installed SDK against the real stack, run `node --import tsx scripts/check-signal.ts https://your-domain`. This check uses `/rtc/v1`, validates a successful join response, and closes the session; it does not test WebRTC media. Keep LiveKit 1.13.11 in local and Docker environments: the current client 2.23.0 requires modern signaling and did not work with the previous server version 1.8.4.

Run `npm test`, `npm run check`, and `npm run build`. The suite covers HTTP routes, sessions, tokens, moderation, origin validation, rejection of unsigned webhooks, SQLite persistence across restarts, expiration, and Redis configuration. Automated route tests use a simulated LiveKit instance.

Validate two browsers, permissions, microphone, devices, VAD, and PTT; then test 32 participants and rejection of the 33rd. Measure bitrate, CPU, and network usage with Safari on iOS and Chrome on Android, including Bluetooth and networks using TURN.

## Known limitations

Tokens issued before a participant is removed can be reused until they expire; the webhook removes those sessions after they connect. A load of 32 clients and audio on real devices still needs validation. Background audio continuity and immediate updates to the name of an installed PWA are not guaranteed. `node:sqlite` emits an experimental warning in Node 22; the built-in module is used without installing a database server.
