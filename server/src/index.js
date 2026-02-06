const crypto = require("crypto");
const http = require("http");
const express = require("express");
const cors = require("cors");
const { Server } = require("socket.io");

const PORT = process.env.PORT || 3001;

const app = express();
app.use(cors());

app.get("/health", (req, res) => {
  res.json({ ok: true });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

const rooms = new Map();
const roomUsers = new Map();

function createRoomId() {
  return crypto.randomUUID().split("-")[0];
}

function getRoomUsers(roomId) {
  if (!roomUsers.has(roomId)) {
    roomUsers.set(roomId, new Set());
  }
  return roomUsers.get(roomId);
}

function getEffectiveTime(state) {
  if (!state) {
    return 0;
  }
  if (!state.isPlaying) {
    return state.currentTime;
  }
  const elapsedSeconds = (Date.now() - state.lastUpdated) / 1000;
  return Math.max(0, state.currentTime + elapsedSeconds);
}

function broadcastState(roomId) {
  const state = rooms.get(roomId);
  if (!state) {
    return;
  }
  const users = getRoomUsers(roomId).size;
  const effectiveTime = getEffectiveTime(state);

  io.to(roomId).emit("room:state", {
    roomId,
    videoId: state.videoId,
    isPlaying: state.isPlaying,
    currentTime: effectiveTime,
    userCount: users,
    serverTime: Date.now()
  });
}

function joinRoom(socket, roomId) {
  socket.join(roomId);
  socket.data.roomId = roomId;
  getRoomUsers(roomId).add(socket.id);
}

function updateState(roomId, updates) {
  const state = rooms.get(roomId);
  if (!state) {
    return;
  }
  Object.assign(state, updates);
  rooms.set(roomId, state);
  broadcastState(roomId);
}

io.on("connection", (socket) => {
  socket.on("room:create", (callback) => {
    const roomId = createRoomId();
    rooms.set(roomId, {
      videoId: null,
      isPlaying: false,
      currentTime: 0,
      lastUpdated: Date.now()
    });

    joinRoom(socket, roomId);

    if (typeof callback === "function") {
      callback({ ok: true, roomId });
    }
    broadcastState(roomId);
  });

  socket.on("room:join", ({ roomId }, callback) => {
    if (!rooms.has(roomId)) {
      if (typeof callback === "function") {
        callback({ ok: false, error: "Room not found" });
      }
      return;
    }

    joinRoom(socket, roomId);

    if (typeof callback === "function") {
      callback({ ok: true, roomId });
    }
    broadcastState(roomId);
  });

  socket.on("room:setSong", ({ roomId, videoId }, callback) => {
    if (!rooms.has(roomId)) {
      return;
    }
    updateState(roomId, {
      videoId,
      currentTime: 0,
      isPlaying: false,
      lastUpdated: Date.now()
    });

    if (typeof callback === "function") {
      callback({ ok: true });
    }
  });

  socket.on("room:play", ({ roomId, currentTime }, callback) => {
    if (!rooms.has(roomId)) {
      return;
    }
    updateState(roomId, {
      isPlaying: true,
      currentTime: Number(currentTime) || 0,
      lastUpdated: Date.now()
    });

    if (typeof callback === "function") {
      callback({ ok: true });
    }
  });

  socket.on("room:pause", ({ roomId, currentTime }, callback) => {
    if (!rooms.has(roomId)) {
      return;
    }
    updateState(roomId, {
      isPlaying: false,
      currentTime: Number(currentTime) || 0,
      lastUpdated: Date.now()
    });

    if (typeof callback === "function") {
      callback({ ok: true });
    }
  });

  socket.on("room:seek", ({ roomId, currentTime }, callback) => {
    if (!rooms.has(roomId)) {
      return;
    }
    updateState(roomId, {
      currentTime: Number(currentTime) || 0,
      lastUpdated: Date.now()
    });

    if (typeof callback === "function") {
      callback({ ok: true });
    }
  });

  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    if (!roomId) {
      return;
    }

    const users = getRoomUsers(roomId);
    users.delete(socket.id);

    if (users.size === 0) {
      rooms.delete(roomId);
      roomUsers.delete(roomId);
      return;
    }

    broadcastState(roomId);
  });
});

server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
