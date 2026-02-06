# MusicMingle

Real-time collaborative music listening with synchronized YouTube playback.

## Requirements

- Node.js 18+
- npm

## Setup

### 1) Install dependencies

```bash
cd server
npm install

cd ../client
npm install
```

### 2) Run the backend

```bash
cd server
npm run dev
```

The server runs on `http://localhost:3001`.

### 3) Run the frontend

```bash
cd client
npm run dev
```

The client runs on `http://localhost:5173`.

## Environment

To point the client to a different backend, set `VITE_SERVER_URL` before running the client.

## Usage

1. Create a room.
2. Share the room link with friends.
3. Paste a YouTube link to set the song.
4. Use the playback controls to play, pause, or seek in sync.
