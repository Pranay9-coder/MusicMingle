import { useEffect, useMemo, useRef, useState } from "react";
import socket from "./lib/socket";
import { extractVideoId } from "./lib/youtube";

const PLAYER_STATE = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5
};

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) {
    return "0:00";
  }
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${mins}:${secs}`;
}

export default function App() {
  const [roomId, setRoomId] = useState("");
  const [roomInput, setRoomInput] = useState("");
  const [songUrl, setSongUrl] = useState("");
  const [videoId, setVideoId] = useState(null);
  const [userCount, setUserCount] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [status, setStatus] = useState("Disconnected");
  const [needsUserStart, setNeedsUserStart] = useState(false);

  const playerRef = useRef(null);
  const playerHostRef = useRef(null);
  const pendingStateRef = useRef(null);
  const suppressEventsRef = useRef(false);
  const readyRef = useRef(false);
  const tickRef = useRef(null);
  const autoJoinRef = useRef(false);

  const shareLink = useMemo(() => {
    if (!roomId) {
      return "";
    }
    const url = new URL(window.location.href);
    url.searchParams.set("room", roomId);
    return url.toString();
  }, [roomId]);

  useEffect(() => {
    socket.connect();

    socket.on("connect", () => setStatus("Connected"));
    socket.on("disconnect", () => setStatus("Disconnected"));

    socket.on("room:state", (state) => {
      setRoomId(state.roomId);
      setUserCount(state.userCount);
      setIsPlaying(state.isPlaying);
      setCurrentTime(state.currentTime);
      setVideoId(state.videoId || null);

      pendingStateRef.current = state;
      applyPendingState();
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const roomFromUrl = params.get("room");
    if (roomFromUrl) {
      setRoomInput(roomFromUrl);
    }
  }, []);

  useEffect(() => {
    if (autoJoinRef.current || !roomInput || roomId || status !== "Connected") {
      return;
    }

    autoJoinRef.current = true;
    handleJoinRoom();
  }, [roomInput, roomId, status]);

  useEffect(() => {
    if (tickRef.current) {
      clearInterval(tickRef.current);
    }

    if (!readyRef.current || !playerRef.current) {
      return;
    }

    tickRef.current = setInterval(() => {
      const player = playerRef.current;
      if (!player || !readyRef.current) {
        return;
      }
      const nextTime = player.getCurrentTime?.() ?? 0;
      const nextDuration = player.getDuration?.() ?? 0;
      setCurrentTime(nextTime);
      setDuration(nextDuration);
    }, 500);

    return () => {
      if (tickRef.current) {
        clearInterval(tickRef.current);
      }
    };
  }, [videoId]);

  useEffect(() => {
    let isMounted = true;

    function loadYouTubeApi() {
      return new Promise((resolve) => {
        if (window.YT && window.YT.Player) {
          resolve(window.YT);
          return;
        }

        const existing = document.getElementById("youtube-iframe-api");
        if (existing) {
          window.onYouTubeIframeAPIReady = () => resolve(window.YT);
          return;
        }

        const tag = document.createElement("script");
        tag.id = "youtube-iframe-api";
        tag.src = "https://www.youtube.com/iframe_api";
        window.onYouTubeIframeAPIReady = () => resolve(window.YT);
        document.body.appendChild(tag);
      });
    }

    loadYouTubeApi().then((YT) => {
      if (!isMounted || !playerHostRef.current) {
        return;
      }

      playerRef.current = new YT.Player(playerHostRef.current, {
        height: "390",
        width: "640",
        videoId: videoId || "",
        playerVars: {
          autoplay: 0,
          controls: 0,
          rel: 0,
          modestbranding: 1,
          disablekb: 1
        },
        events: {
          onReady: () => {
            readyRef.current = true;
            applyPendingState();
          },
          onStateChange: (event) => {
            if (suppressEventsRef.current || !roomId) {
              return;
            }

            if (event.data === PLAYER_STATE.PLAYING) {
              setNeedsUserStart(false);
            }

            if (event.data === PLAYER_STATE.PLAYING) {
              const time = playerRef.current.getCurrentTime?.() ?? 0;
              socket.emit("room:play", { roomId, currentTime: time });
            }

            if (event.data === PLAYER_STATE.PAUSED) {
              const time = playerRef.current.getCurrentTime?.() ?? 0;
              socket.emit("room:pause", { roomId, currentTime: time });
            }
          }
        }
      });
    });

    return () => {
      isMounted = false;
      if (playerRef.current?.destroy) {
        playerRef.current.destroy();
      }
      readyRef.current = false;
    };
  }, [roomId]);

  function applyPendingState() {
    if (!readyRef.current || !playerRef.current || !pendingStateRef.current) {
      return;
    }

    const state = pendingStateRef.current;
    pendingStateRef.current = null;

    suppressEventsRef.current = true;
    const player = playerRef.current;

    if (state.videoId) {
      if (videoId !== state.videoId) {
        player.loadVideoById({
          videoId: state.videoId,
          startSeconds: state.currentTime
        });
      } else {
        player.seekTo(state.currentTime, true);
      }
    }

    if (!state.isPlaying) {
      player.pauseVideo();
    } else {
      player.playVideo();
      setTimeout(() => {
        const playerState = player.getPlayerState?.();
        if (playerState !== PLAYER_STATE.PLAYING) {
          setNeedsUserStart(true);
        }
      }, 500);
    }

    setTimeout(() => {
      suppressEventsRef.current = false;
    }, 400);
  }

  function handleCreateRoom() {
    socket.emit("room:create", (response) => {
      if (!response?.ok) {
        setStatus("Failed to create room");
        return;
      }
      setRoomId(response.roomId);
      setRoomInput(response.roomId);
      setStatus("Room created");

      const url = new URL(window.location.href);
      url.searchParams.set("room", response.roomId);
      window.history.replaceState({}, "", url.toString());
    });
  }

  function handleJoinRoom() {
    const targetRoom = roomInput.trim();
    if (!targetRoom) {
      return;
    }

    socket.emit("room:join", { roomId: targetRoom }, (response) => {
      if (!response?.ok) {
        setStatus(response?.error || "Failed to join room");
        return;
      }
      setRoomId(response.roomId);
      setStatus("Joined room");

      const url = new URL(window.location.href);
      url.searchParams.set("room", response.roomId);
      window.history.replaceState({}, "", url.toString());
    });
  }

  function handleSongSubmit() {
    const id = extractVideoId(songUrl);
    if (!id || !roomId) {
      return;
    }

    socket.emit("room:setSong", { roomId, videoId: id });
    setSongUrl("");
  }

  function handlePlay() {
    if (!playerRef.current || !roomId) {
      return;
    }
    suppressEventsRef.current = true;
    playerRef.current.playVideo();
    const time = playerRef.current.getCurrentTime?.() ?? 0;
    socket.emit("room:play", { roomId, currentTime: time });
    setNeedsUserStart(false);
    setTimeout(() => {
      suppressEventsRef.current = false;
    }, 200);
  }

  function handlePause() {
    if (!playerRef.current || !roomId) {
      return;
    }
    suppressEventsRef.current = true;
    playerRef.current.pauseVideo();
    const time = playerRef.current.getCurrentTime?.() ?? 0;
    socket.emit("room:pause", { roomId, currentTime: time });
    setTimeout(() => {
      suppressEventsRef.current = false;
    }, 200);
  }

  function handleSeek(nextTime) {
    if (!playerRef.current || !roomId) {
      return;
    }
    suppressEventsRef.current = true;
    playerRef.current.seekTo(nextTime, true);
    socket.emit("room:seek", { roomId, currentTime: nextTime });
    setTimeout(() => {
      suppressEventsRef.current = false;
    }, 200);
  }

  function handleEnableAudio() {
    if (!playerRef.current) {
      return;
    }
    suppressEventsRef.current = true;
    playerRef.current.playVideo();
    setNeedsUserStart(false);
    setTimeout(() => {
      suppressEventsRef.current = false;
    }, 200);
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-slate-100">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-6 py-10">
        <header className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm uppercase tracking-[0.3em] text-slate-400">MusicMingle</p>
              <h1 className="text-3xl font-semibold text-white">
                Real-time shared listening
              </h1>
            </div>
            <div className="rounded-full border border-slate-700 px-4 py-1 text-xs text-slate-300">
              {status}
            </div>
          </div>
          <p className="max-w-2xl text-sm text-slate-400">
            Create a room, paste a YouTube link, and keep everyone perfectly in sync.
          </p>
        </header>

        <section className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
          <div className="rounded-3xl border border-slate-800 bg-slate-950/60 p-6 shadow-glow">
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <label className="text-xs uppercase tracking-[0.2em] text-slate-500">
                  Room Controls
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleCreateRoom}
                    className="rounded-full bg-sky-400 px-5 py-2 text-sm font-semibold text-slate-900 transition hover:bg-sky-300"
                  >
                    Create Room
                  </button>
                  <div className="flex flex-1 items-center gap-2">
                    <input
                      value={roomInput}
                      onChange={(event) => setRoomInput(event.target.value)}
                      placeholder="Enter room ID"
                      className="w-full rounded-full border border-slate-700 bg-slate-900/60 px-4 py-2 text-sm text-slate-100 placeholder:text-slate-500"
                    />
                    <button
                      type="button"
                      onClick={handleJoinRoom}
                      className="rounded-full border border-slate-600 px-4 py-2 text-sm text-slate-200 transition hover:border-slate-500"
                    >
                      Join
                    </button>
                  </div>
                </div>
                {roomId && (
                  <div className="flex flex-wrap items-center gap-3 text-sm text-slate-300">
                    <span className="rounded-full border border-slate-700 px-3 py-1">
                      Room ID: {roomId}
                    </span>
                    <span className="text-slate-500">Users: {userCount}</span>
                    {shareLink && (
                      <button
                        type="button"
                        onClick={() => navigator.clipboard.writeText(shareLink)}
                        className="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-300 transition hover:border-slate-500"
                      >
                        Copy Invite Link
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="border-t border-slate-800 pt-4">
                <label className="text-xs uppercase tracking-[0.2em] text-slate-500">
                  Paste YouTube Link
                </label>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <input
                    value={songUrl}
                    onChange={(event) => setSongUrl(event.target.value)}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="flex-1 rounded-full border border-slate-700 bg-slate-900/60 px-4 py-2 text-sm text-slate-100 placeholder:text-slate-500"
                  />
                  <button
                    type="button"
                    onClick={handleSongSubmit}
                    className="rounded-full bg-emerald-400 px-5 py-2 text-sm font-semibold text-slate-900 transition hover:bg-emerald-300"
                  >
                    Set Song
                  </button>
                </div>
              </div>

              <div className="border-t border-slate-800 pt-4">
                <label className="text-xs uppercase tracking-[0.2em] text-slate-500">
                  Playback Controls
                </label>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handlePlay}
                    className="rounded-full border border-slate-600 px-4 py-2 text-sm text-slate-200 transition hover:border-slate-500"
                  >
                    Play
                  </button>
                  <button
                    type="button"
                    onClick={handlePause}
                    className="rounded-full border border-slate-600 px-4 py-2 text-sm text-slate-200 transition hover:border-slate-500"
                  >
                    Pause
                  </button>
                  <div className="flex flex-1 items-center gap-3 text-xs text-slate-400">
                    <span>{formatTime(currentTime)}</span>
                    <input
                      type="range"
                      min="0"
                      max={duration || 0}
                      step="1"
                      value={Math.min(currentTime, duration || 0)}
                      onChange={(event) => handleSeek(Number(event.target.value))}
                      className="w-full"
                    />
                    <span>{formatTime(duration)}</span>
                  </div>
                  <span className="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-300">
                    {isPlaying ? "Playing" : "Paused"}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <div className="rounded-3xl border border-slate-800 bg-slate-950/60 p-4 shadow-glow">
              <div className="relative">
                <div
                  ref={playerHostRef}
                  className="aspect-video w-full overflow-hidden rounded-2xl bg-slate-900"
                />
                {needsUserStart && (
                  <div className="absolute inset-0 flex items-center justify-center rounded-2xl bg-slate-950/80 text-center">
                    <div className="flex flex-col items-center gap-3 px-6">
                      <p className="text-sm text-slate-200">
                        Click to enable audio and sync playback.
                      </p>
                      <button
                        type="button"
                        onClick={handleEnableAudio}
                        className="rounded-full bg-emerald-400 px-5 py-2 text-sm font-semibold text-slate-900 transition hover:bg-emerald-300"
                      >
                        Enable Audio
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div className="rounded-3xl border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-400">
              <p className="text-slate-200">Live Sync Tips</p>
              <p className="mt-2">
                Every action updates the room state on the server, then broadcasts to everyone.
                Late joiners jump in at the correct timestamp automatically.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
