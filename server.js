const http = require("http");
const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");

const port = Number(process.env.PORT || 3000);
const root = __dirname;
const dataFile = path.join(root, "rooms.json");
const clients = new Map();
let rooms = loadRooms();
let saveTimer;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
};

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function createId(prefix) {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

function defaultState() {
  return {
    settings: {
      date: todayISO(),
      displayZone: "Europe/London",
      minimumDuration: "30",
    },
    people: [
      {
        id: createId("person"),
        name: "Alice",
        zone: "Europe/London",
        slots: [{ id: createId("slot"), date: todayISO(), start: "09:00", end: "12:00" }],
      },
      {
        id: createId("person"),
        name: "Bo",
        zone: "Asia/Shanghai",
        slots: [{ id: createId("slot"), date: todayISO(), start: "16:00", end: "20:00" }],
      },
    ],
  };
}

function loadRooms() {
  try {
    return JSON.parse(fs.readFileSync(dataFile, "utf8"));
  } catch {
    return {};
  }
}

function queueSaveRooms() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(dataFile, JSON.stringify(rooms, null, 2), (error) => {
      if (error) {
        console.error("Unable to save rooms:", error);
      }
    });
  }, 200);
}

function getRoom(roomId) {
  if (!rooms[roomId]) {
    rooms[roomId] = {
      version: 1,
      state: defaultState(),
      updatedAt: new Date().toISOString(),
    };
    queueSaveRooms();
  }
  return rooms[roomId];
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        request.destroy();
        reject(new Error("Request body is too large"));
      }
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch (error) {
        reject(error);
      }
    });
    request.on("error", reject);
  });
}

function getRoomId(url) {
  const roomId = url.searchParams.get("room");
  return roomId && /^[a-zA-Z0-9_-]{3,80}$/.test(roomId) ? roomId : "default";
}

function broadcast(roomId, payload) {
  const roomClients = clients.get(roomId);
  if (!roomClients) {
    return;
  }

  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of roomClients) {
    client.write(data);
  }
}

async function handleApi(request, response, url) {
  const roomId = getRoomId(url);

  if (url.pathname === "/api/state" && request.method === "GET") {
    sendJson(response, 200, getRoom(roomId));
    return true;
  }

  if (url.pathname === "/api/state" && request.method === "POST") {
    try {
      const body = await readJson(request);
      const room = getRoom(roomId);
      room.version += 1;
      room.state = body.state || defaultState();
      room.updatedAt = new Date().toISOString();
      queueSaveRooms();
      broadcast(roomId, {
        type: "state",
        clientId: body.clientId || "unknown",
        version: room.version,
        state: room.state,
      });
      sendJson(response, 200, { version: room.version });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
    }
    return true;
  }

  if (url.pathname === "/api/events" && request.method === "GET") {
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    response.write("retry: 1000\n\n");

    const roomClients = clients.get(roomId) || new Set();
    roomClients.add(response);
    clients.set(roomId, roomClients);

    request.on("close", () => {
      roomClients.delete(response);
      if (!roomClients.size) {
        clients.delete(roomId);
      }
    });
    return true;
  }

  return false;
}

function serveStatic(request, response, url) {
  const requestedPath = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = path.normalize(path.join(root, requestedPath));

  if (!filePath.startsWith(root) || path.basename(filePath) === "rooms.json") {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }

    response.writeHead(200, {
      "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    response.end(content);
  });
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host}`);

  if (url.pathname.startsWith("/api/")) {
    const handled = await handleApi(request, response, url);
    if (!handled) {
      sendJson(response, 404, { error: "Not found" });
    }
    return;
  }

  serveStatic(request, response, url);
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Timeslot realtime app running at http://localhost:${port}`);
});
