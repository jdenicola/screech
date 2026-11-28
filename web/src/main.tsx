import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Room, RoomEvent, LocalAudioTrack, Track } from "livekit-client";
import "./style.css";
async function api(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
) {
  const r = await fetch("/api" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  if (!r.ok)
    throw Object.assign(Error(data.error ?? data.message), {
      status: r.status,
    });
  return data;
}
const initialChannel = /^\/c\/([a-z0-9]{6})\/?$/i
  .exec(location.pathname)?.[1]
  .toUpperCase();
function App() {
  const [name, setName] = useState(""),
    [error, setError] = useState(""),
    [audioBlocked, setAudioBlocked] = useState(false),
    [code, setCode] = useState(initialChannel ?? ""),
    [room, setRoom] = useState<Room>(),
    [people, setPeople] = useState<any[]>([]),
    [owner, setOwner] = useState(false),
    [muted, setMuted] = useState(true),
    [micBusy, setMicBusy] = useState(false),
    [deaf, setDeaf] = useState(false),
    [panel, setPanel] = useState(""),
    [copied, setCopied] = useState(false),
    [mode, setMode] = useState(localStorage.mode ?? "voice"),
    [threshold, setThreshold] = useState(Number(localStorage.threshold ?? -40)),
    [level, setLevel] = useState(-100),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [input, setInput] = useState("default"),
    [output, setOutput] = useState(""),
    [volume, setVolume] = useState(1),
    [wake, setWake] = useState(localStorage.wake !== "false"),
    [wakeStatus, setWakeStatus] = useState(""),
    [wakeActive, setWakeActive] = useState(false),
    [wakeRetry, setWakeRetry] = useState(0),
    [busy, setBusy] = useState(Boolean(initialChannel));
  const joining = useRef(false),
    micStarting = useRef(false);
  const playback = useRef({ deaf, volume, output });
  Object.assign(playback.current, { deaf, volume, output });
  const state = useRef({ muted, mode, threshold, pressed: false });
  Object.assign(state.current, { muted, mode, threshold });
  const capture = useRef<MediaStream>(),
    ctx = useRef<AudioContext>(),
    track = useRef<LocalAudioTrack>(),
    audio = useRef<HTMLAudioElement[]>([]),
    cfg = useRef<any>();
  const fail = (e: any) => setError(e.message ?? String(e));
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copyChannelLink() {
    try {
      await navigator.clipboard.writeText(
        new URL(`/c/${code}`, location.origin).href,
      );
      setCopied(true);
    } catch (e) {
      fail(e);
    }
  }
  async function enableAudio() {
    if (!room) return;
    try {
      await Promise.all([room.startAudio(), ctx.current?.resume()]);
      setAudioBlocked(false);
    } catch {
      setAudioBlocked(true);
    } finally {
      audio.current.forEach((a) => {
        a.muted = playback.current.deaf;
        a.volume = playback.current.volume;
      });
    }
  }
  async function saveAlias(value: string) {
    const alias = value.trim().slice(0, 32);
    try {
      await api(`/channels/${code}/me`, { alias }, "PATCH");
      localStorage.setItem("operatorName", alias);
    } catch (e) {
      fail(e);
    }
  }
  function enableScreen() {
    localStorage.wake = "true";
    setWake(true);
    setWakeRetry((v) => v + 1);
  }
  useEffect(() => {
    if (initialChannel) void join(initialChannel);
  }, []);
  useEffect(() => {
    api("/config")
      .then((c) => {
        setName(c.productName);
        document.title = c.productName;
      })
      .catch(fail);
    const update = () =>
      navigator.mediaDevices?.enumerateDevices().then(setDevices).catch(fail);
    update();
    navigator.mediaDevices?.addEventListener("devicechange", update);
    return () =>
      navigator.mediaDevices?.removeEventListener("devicechange", update);
  }, []);
  useEffect(() => {
    audio.current.forEach((a) => {
      a.muted = deaf;
      a.volume = volume;
    });
  }, [deaf, volume]);
  useEffect(() => {
    if (!room || !wake) return;
    let lock: WakeLockSentinel | undefined,
      disposed = false,
      pending = false;
    const acquire = async () => {
      if (
        disposed ||
        pending ||
        document.visibilityState !== "visible" ||
        (lock && !lock.released)
      )
        return;
      pending = true;
      try {
        if (!navigator.wakeLock) throw Error("Wake Lock no disponible");
        const acquired = await navigator.wakeLock.request("screen");
        if (disposed) {
          await acquired.release();
          return;
        }
        lock = acquired;
        setWakeActive(true);
        setWakeStatus("Pantalla siempre encendida");
        acquired.addEventListener("release", () => {
          if (!disposed && lock === acquired) {
            setWakeActive(false);
            setWakeStatus(
              "La pantalla puede apagarse. Pulsa el botón para reactivar.",
            );
          }
        });
      } catch {
        if (!disposed) {
          setWakeActive(false);
          setWakeStatus(
            "No se pudo mantener la pantalla encendida en este navegador",
          );
        }
      } finally {
        pending = false;
      }
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      disposed = true;
      void lock?.release().catch(() => {});
      document.removeEventListener("visibilitychange", acquire);
      setWakeActive(false);
      setWakeStatus("");
    };
  }, [wake, room, wakeRetry]);
  useEffect(() => {
    const stop = () => {
      state.current.pressed = false;
    };
    const down = (e: KeyboardEvent) => {
      if (
        e.code === "Space" &&
        !["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(
          (e.target as HTMLElement).tagName,
        )
      ) {
        e.preventDefault();
        state.current.pressed = true;
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", stop);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", stop);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, []);
  async function join(c: string) {
    if (joining.current) return;
    joining.current = true;
    setBusy(true);
    setError("");
    setAudioBlocked(false);
    let attempt: Room | undefined;
    try {
      await api(`/channels/${c}`);
      const data = await api(`/channels/${c}/join`, {
        alias: localStorage.getItem("operatorName") ?? undefined,
      });
      cfg.current = data.config;
      if (data.alias) localStorage.setItem("operatorName", data.alias);
      if (!localStorage.threshold) setThreshold(data.config.threshold);
      const r = new Room({
        publishDefaults: {
          audioPreset: { maxBitrate: data.config.audioBitrate },
          dtx: data.config.dtx,
          red: data.config.red,
        },
      });
      attempt = r;
      const refresh = () =>
        setPeople([r.localParticipant, ...r.remoteParticipants.values()]);
      [
        RoomEvent.ParticipantConnected,
        RoomEvent.ParticipantDisconnected,
        RoomEvent.ActiveSpeakersChanged,
        RoomEvent.TrackMuted,
        RoomEvent.TrackUnmuted,
        RoomEvent.ParticipantNameChanged,
      ].forEach((e) => r.on(e as any, refresh));
      r.on(RoomEvent.AudioPlaybackStatusChanged, () =>
        setAudioBlocked(!r.canPlaybackAudio),
      );
      r.on(RoomEvent.TrackSubscribed, (t) => {
        if (t.kind === "audio") {
          const a = t.attach() as HTMLAudioElement;
          document.body.append(a);
          audio.current.push(a);
          const prefs = playback.current;
          a.muted = prefs.deaf;
          a.volume = prefs.volume;
          if (prefs.output && (a as any).setSinkId)
            (a as any).setSinkId(prefs.output).catch(fail);
          a.play().catch(() => setAudioBlocked(true));
        }
      });
      r.on(RoomEvent.TrackUnsubscribed, (t) =>
        t.detach().forEach((a) => {
          audio.current = audio.current.filter((element) => element !== a);
          a.remove();
        }),
      );
      r.on(RoomEvent.Disconnected, () => {
        stopCapture();
        setRoom(undefined);
        setAudioBlocked(false);
        setError("Desconectado del canal");
      });
      await r.connect(data.url, data.token);
      setOwner(data.owner);
      setRoom(r);
      setCode(c);
      history.replaceState({}, "", `/c/${c}`);
      refresh();
      if (r.localParticipant.permissions?.canPublish)
        await microphone(input, r);
    } catch (e) {
      await attempt?.disconnect().catch(() => {});
      if ((e as any).status === 404) {
        history.replaceState({}, "", "/");
        setCode("");
      }
      fail(e);
    } finally {
      joining.current = false;
      setBusy(false);
    }
  }
  function stopCapture() {
    capture.current?.getTracks().forEach((t) => t.stop());
    ctx.current?.close();
    track.current = undefined;
    setMuted(true);
  }
  async function microphone(id = input, targetRoom = room) {
    if (!targetRoom || micStarting.current) return;
    micStarting.current = true;
    setMicBusy(true);
    try {
      if (track.current) {
        await targetRoom.localParticipant.unpublishTrack(track.current);
        stopCapture();
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: id === "default" ? undefined : { exact: id },
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      if (targetRoom.state !== "connected") {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      capture.current = stream;
      const context = new AudioContext();
      ctx.current = context;
      if (context.state === "suspended") {
        setAudioBlocked(true);
        void context.resume().catch(() => setAudioBlocked(true));
      }
      await context.audioWorklet.addModule("/gate.js");
      const node = new AudioWorkletNode(context, "gate");
      node.port.onmessage = (e) => {
        setLevel(e.data);
        node.port.postMessage({
          ...state.current,
          visible: document.visibilityState === "visible",
        });
      };
      const dest = context.createMediaStreamDestination();
      context.createMediaStreamSource(stream).connect(node).connect(dest);
      const t = new LocalAudioTrack(dest.stream.getAudioTracks()[0]);
      track.current = t;
      await targetRoom.localParticipant.publishTrack(t, {
        source: Track.Source.Microphone,
      });
      setMuted(false);
      setDevices(await navigator.mediaDevices.enumerateDevices());
    } catch (e) {
      stopCapture();
      fail(e);
    } finally {
      micStarting.current = false;
      setMicBusy(false);
    }
  }
  async function toggleMic() {
    if (muted) await microphone();
    else {
      if (track.current)
        await room?.localParticipant.unpublishTrack(track.current);
      stopCapture();
    }
  }
  async function changeInput(id: string) {
    setInput(id);
    if (!muted) await microphone(id);
  }
  async function changeOutput(id: string) {
    try {
      if (id === "choose") {
        const d = await (navigator.mediaDevices as any).selectAudioOutput();
        id = d.deviceId;
        setDevices(await navigator.mediaDevices.enumerateDevices());
      }
      await Promise.all(audio.current.map((a) => (a as any).setSinkId(id)));
      setOutput(id);
    } catch (e) {
      fail(e);
    }
  }
  const label = (kind: string) =>
    devices
      .find((d) => d.kind === kind && d.deviceId === "default")
      ?.label?.replace(/^Default - /, "") ?? "dispositivo del sistema";
  return (
    <main>
      <header>
        <span className="brand">{name || "Cargando…"}</span>
        <span className="tag">COMUNICACIONES // VOZ</span>
      </header>
      {error && (
        <aside role="alert">
          {error}
          <button onClick={() => setError("")}>×</button>
        </aside>
      )}
      {room && audioBlocked && (
        <aside role="alert">
          Pulsa Activar audio para escuchar
          <button onClick={enableAudio}>Activar audio</button>
        </aside>
      )}
      {!room ? (
        busy ? (
          <section className="home" role="status">
            <h1>Conectando al canal…</h1>
            <p>Verificando disponibilidad y conexión.</p>
          </section>
        ) : (
          <section className="home">
            <div className="eyebrow">SIN CUENTAS. SOLO VOZ.</div>
            <h1>
              Abre un canal.
              <br />
              Hazte escuchar.
            </h1>
            <p>Una frecuencia compartida para tu grupo.</p>
            <button
              disabled={busy || !name}
              className="primary"
              onClick={async () => {
                setBusy(true);
                try {
                  const c = await api("/channels", {});
                  await join(c.code);
                } catch (e) {
                  fail(e);
                  setBusy(false);
                }
              }}
            >
              ＋ Crear canal
            </button>
            <div className="join">
              <label>
                CÓDIGO DE CANAL
                <input
                  maxLength={6}
                  placeholder="ABC123"
                  value={code}
                  onChange={(e) =>
                    setCode(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""),
                    )
                  }
                />
              </label>
              <button
                disabled={busy || code.length !== 6}
                onClick={() => join(code)}
              >
                Entrar →
              </button>
            </div>
          </section>
        )
      ) : (
        <>
          <section>
            <div className="eyebrow">CANAL EN LÍNEA</div>
            <div className="channel">
              <div className="channel-id">
                <h1>{code}</h1>
                <button
                  className="copy-link"
                  aria-label="Copiar enlace del canal"
                  onClick={copyChannelLink}
                >
                  <span aria-live="polite">
                    {copied ? "Copiado ✓" : "Copiar enlace"}
                  </span>
                </button>
              </div>
              <button
                onClick={async () => {
                  try {
                    const text = `${name} · Canal ${code}`,
                      url = location.href;
                    if (navigator.share)
                      await navigator.share({ title: name, text, url });
                    else await navigator.clipboard.writeText(`${text} ${url}`);
                  } catch (e) {
                    fail(e);
                  }
                }}
              >
                Compartir ↗
              </button>
            </div>
            <p>
              {people.length} / {cfg.current?.maxClients} operadores conectados
            </p>
            <div className="people">
              {people.map((p) => (
                <article
                  className={p.isSpeaking ? "speaking" : ""}
                  key={p.identity}
                >
                  <span className="avatar">{(p.name ?? "?").slice(0, 2)}</span>
                  <div>
                    <strong>{p.name}</strong>
                    <small>
                      {p.isSpeaking
                        ? "● Hablando"
                        : p.isMicrophoneEnabled
                          ? "En espera"
                          : "Micrófono apagado"}
                    </small>
                  </div>
                  {owner && p !== room.localParticipant && (
                    <select
                      aria-label="Moderar participante"
                      value=""
                      onChange={(e) =>
                        api(
                          `/channels/${code}/participants/${p.identity}/moderation`,
                          { action: e.target.value },
                        ).catch(fail)
                      }
                    >
                      <option value="">Moderar</option>
                      <option value="block">Bloquear voz</option>
                      <option value="allow">Habilitar voz</option>
                      <option value="kick">Expulsar</option>
                    </select>
                  )}
                </article>
              ))}
            </div>
            <div className="channel-actions">
              <button
                aria-pressed={wakeActive}
                disabled={wakeActive}
                onClick={enableScreen}
              >
                {wakeActive
                  ? "Pantalla siempre encendida ✓"
                  : "Mantener pantalla encendida"}
              </button>
              <span className="wake-status" role="status">
                {wakeStatus}
              </span>
            </div>
            <button
              onClick={() => setPanel(panel === "settings" ? "" : "settings")}
            >
              Ajustes
            </button>
            <button
              onClick={() => {
                room.disconnect();
                history.replaceState({}, "", "/");
              }}
            >
              Salir del canal
            </button>
          </section>
          {panel && (
            <section className="panel">
              <button className="close" onClick={() => setPanel("")}>
                Cerrar ×
              </button>
              <h2>
                {panel === "input"
                  ? "Entrada"
                  : panel === "output"
                    ? "Salida"
                    : "Ajustes"}
              </h2>
              {panel === "input" ? (
                <>
                  <label>
                    Micrófono
                    <select
                      value={input}
                      onChange={(e) => changeInput(e.target.value)}
                    >
                      <option value="default">
                        Predeterminado ({label("audioinput")})
                      </option>
                      {devices
                        .filter(
                          (d) =>
                            d.kind === "audioinput" && d.deviceId !== "default",
                        )
                        .map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>
                            {d.label || "Micrófono"}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Transmisión
                    <select
                      value={mode}
                      onChange={(e) => {
                        state.current.pressed = false;
                        setMode(e.target.value);
                        localStorage.mode = e.target.value;
                      }}
                    >
                      <option value="voice">Activación por voz</option>
                      <option value="ptt">Push to talk</option>
                    </select>
                  </label>
                  <label>
                    Umbral: {threshold} dBFS
                    <input
                      type="range"
                      min="-60"
                      max="-10"
                      value={threshold}
                      onChange={(e) => {
                        setThreshold(+e.target.value);
                        localStorage.threshold = e.target.value;
                      }}
                    />
                  </label>
                  <meter min="-100" max="0" value={level} />
                  <small>Un umbral más bajo aumenta la sensibilidad.</small>
                </>
              ) : panel === "output" ? (
                <>
                  <label>
                    Dispositivo
                    <select
                      disabled={!("setSinkId" in HTMLMediaElement.prototype)}
                      value={output}
                      onChange={(e) => changeOutput(e.target.value)}
                    >
                      <option value="">
                        Predeterminado ({label("audiooutput")})
                      </option>
                      {devices
                        .filter(
                          (d) =>
                            d.kind === "audiooutput" &&
                            d.deviceId !== "default",
                        )
                        .map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>
                            {d.label || "Salida"}
                          </option>
                        ))}
                      {(navigator.mediaDevices as any).selectAudioOutput && (
                        <option value="choose">Elegir dispositivo…</option>
                      )}
                    </select>
                  </label>
                  {!("setSinkId" in HTMLMediaElement.prototype) && (
                    <p>Salida administrada por el sistema</p>
                  )}
                  <label>
                    Volumen
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.01"
                      value={volume}
                      onChange={(e) => setVolume(+e.target.value)}
                    />
                  </label>
                </>
              ) : (
                <>
                  <label>
                    Alias
                    <input
                      defaultValue={room.localParticipant.name}
                      maxLength={32}
                      onBlur={(e) => void saveAlias(e.target.value)}
                    />
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={wake}
                      onChange={(e) => {
                        setWake(e.target.checked);
                        localStorage.wake = String(e.target.checked);
                      }}
                    />
                    Mantener pantalla activa
                  </label>
                  <small>{wakeStatus}</small>
                </>
              )}
            </section>
          )}
          <footer>
            {mode === "ptt" && (
              <button
                disabled={muted}
                className="ptt"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  state.current.pressed = true;
                }}
                onPointerUp={() => (state.current.pressed = false)}
                onPointerCancel={() => (state.current.pressed = false)}
              >
                Mantener para hablar
              </button>
            )}
            <nav>
              <button
                disabled={micBusy}
                aria-busy={micBusy}
                aria-label={
                  muted ? "Habilitar micrófono" : "Silenciar micrófono"
                }
                onClick={toggleMic}
              >
                {muted ? "🎙 OFF" : "🎙 ON"}
              </button>
              <button
                aria-label="Opciones de entrada"
                onClick={() => setPanel(panel === "input" ? "" : "input")}
              >
                ·
              </button>
              <i />
              <button
                aria-label="Silenciar o restaurar salida"
                onClick={() => setDeaf(!deaf)}
              >
                {deaf ? "🎧 OFF" : "🎧 ON"}
              </button>
              <button
                aria-label="Opciones de salida"
                onClick={() => setPanel(panel === "output" ? "" : "output")}
              >
                ·
              </button>
            </nav>
          </footer>
        </>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
if ("serviceWorker" in navigator && !location.port.startsWith("517"))
  navigator.serviceWorker.register("/sw.js").catch(() => {});
