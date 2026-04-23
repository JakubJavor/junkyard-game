const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http);

app.use(express.static(__dirname));

const MAP_SIZE = 4000;
const MAX_PER_ROOM = 15;
let rooms = {};

const JUNK_TYPES = [
    { type: 0, mass: 5 }, { type: 1, mass: 25 }, { type: 2, mass: 120 }
];

const BOT_NAMES = [
    "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Omega", "X-Ray", "Zod", "Goliath", "Slayer", 
    "Reaper", "Vortex", "Shadow", "Ghost", "Blade", "Hunter", "Predator", "Maxim", "Ace", "Flash",
    "Crusher", "Tank", "Bullet", "Sniper", "Rogue", "Savage", "Havoc", "Panic", "Storm", "Thunder",
    "Volt", "Neon", "Cyber", "Droid", "Mecha", "Steel", "Iron", "Carbon", "Bolt", "Socket", "Wire"
];

function createRoom(roomId) {
    rooms[roomId] = {
        id: roomId,
        players: {},
        bots: {},
        junk: [],
    };
    console.log(`Room ${roomId} created.`);
}

function spawnBot(room) {
    const id = 'bot_' + Math.random().toString(36).substr(2, 9);
    const startScore = 200 + Math.random() * 600; 
    room.bots[id] = {
        id: id,
        isBot: true,
        x: Math.random() * MAP_SIZE,
        y: Math.random() * MAP_SIZE,
        vx: 0, vy: 0,
        score: startScore,
        hp: 100,
        size: 1 + (startScore / 10000),
        name: "🤖 " + BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)]
    };
}

function updateRoomLogic(room) {
    const humanCount = Object.keys(room.players).length;
    const botCount = Object.keys(room.bots).length;
    const targetBots = Math.max(0, MAX_PER_ROOM - humanCount);

    if (botCount < targetBots) spawnBot(room);
    if (botCount > targetBots) delete room.bots[Object.keys(room.bots)[0]];

    if (room.junk.length < 300) {
        room.junk.push({
            id: Math.random(),
            x: Math.random() * MAP_SIZE,
            y: Math.random() * MAP_SIZE,
            ...JUNK_TYPES[Math.floor(Math.random() * JUNK_TYPES.length)]
        });
    }

    let all = {...room.players, ...room.bots};
    let entities = Object.values(all);

    entities.forEach(p => {
        if (p.isBot) {
            let target = null;
            let minDist = 1000;
            let fleeing = false;

            entities.forEach(other => {
                if (p.id === other.id) return;
                let d = Math.hypot(p.x - other.x, p.y - other.y);
                if (d < 400 && other.score > p.score * 1.2) {
                    target = other;
                    fleeing = true;
                } 
                else if (!fleeing && d < 600 && p.score > other.score * 1.2) {
                    target = other;
                    minDist = d;
                }
            });

            if (!target) {
                room.junk.forEach(j => {
                    let d = Math.hypot(p.x - j.x, p.y - j.y);
                    if (d < minDist) {
                        target = j;
                        minDist = d;
                    }
                });
            }

            if (target) {
                let dx = target.x - p.x;
                let dy = target.y - p.y;
                let angle = Math.atan2(dy, dx);
                if (fleeing) angle += Math.PI;
                p.vx += Math.cos(angle) * 0.35;
                p.vy += Math.sin(angle) * 0.35;
            }
        }

        p.x += p.vx; p.y += p.vy;
        p.vx *= 0.94; p.vy *= 0.94;
        p.x = Math.max(0, Math.min(MAP_SIZE, p.x));
        p.y = Math.max(0, Math.min(MAP_SIZE, p.y));

        for (let i = room.junk.length - 1; i >= 0; i--) {
            let item = room.junk[i];
            if (Math.hypot(p.x - item.x, p.y - item.y) < 55 * p.size) {
                p.score += item.mass;
                p.hp = Math.min(100, p.hp + 1);
                p.size = 1 + (p.score / 10000);
                room.junk.splice(i, 1);
            }
        }

        entities.forEach(p2 => {
            if (p.id === p2.id) return;
            let d = Math.hypot(p.x - p2.x, p.y - p2.y);
            if (d < (p.size + p2.size) * 40) {
                if (p.score > p2.score * 1.1) {
                    p2.hp -= 4; 
                    if (p2.hp <= 0) {
                        p.score += Math.floor(p2.score * 0.6);
                        if (!p2.isBot) io.to(p2.id).emit('died', { killer: p.name });
                        delete room.players[p2.id];
                        delete room.bots[p2.id];
                    }
                }
            }
        });
    });
}

io.on('connection', (socket) => {
    socket.on('joinGame', (data) => {
        let roomId = Object.keys(rooms).find(id => Object.keys(rooms[id].players).length < MAX_PER_ROOM);
        if (!roomId) {
            roomId = 'room_' + Date.now();
            createRoom(roomId);
        }

        const cleanName = (data.name || "Pilot").trim().substring(0, 10);
        
        // OPRAVA VLAJEK: Lepší detekce kódu země
        let lang = "un";
        if (data.lang) {
            let parts = data.lang.split('-');
            lang = parts[parts.length - 1].toLowerCase(); // vezme 'cz' z 'cs-CZ'
            if (lang === "en") lang = "gb"; // FlagCDN používá gb pro anglii
            if (lang === "cs") lang = "cz"; // Oprava pro češtinu
            if (lang.length !== 2) lang = "un"; // Failback
        }

        rooms[roomId].players[socket.id] = {
            id: socket.id, x: Math.random() * MAP_SIZE, y: Math.random() * MAP_SIZE,
            vx: 0, vy: 0, score: 0, hp: 100, size: 1, name: `${lang.toUpperCase()} ${cleanName}`
        };
        socket.join(roomId);
    });

    socket.on('move', (data) => {
        for (let rId in rooms) {
            let p = rooms[rId].players[socket.id];
            if (p && data) {
                let dx = data.x - p.x;
                let dy = data.y - p.y;
                let dist = Math.hypot(dx, dy);
                if (dist > 1) {
                    let speed = Math.min(0.4, 0.5 / (1 + p.score / 10000));
                    p.vx += (dx / dist) * speed;
                    p.vy += (dy / dist) * speed;
                }
                break;
            }
        }
    });

    socket.on('disconnect', () => {
        for (let rId in rooms) {
            if (rooms[rId].players[socket.id]) {
                delete rooms[rId].players[socket.id];
                if (Object.keys(rooms[rId].players).length === 0) delete rooms[rId];
                break;
            }
        }
    });
});

setInterval(() => {
    for (let rId in rooms) {
        updateRoomLogic(rooms[rId]);
        let room = rooms[rId];
        let all = {...room.players, ...room.bots};
        io.to(rId).emit('gameState', {
            players: all, junk: room.junk,
            leaderboard: Object.values(all).sort((a,b)=>b.score-a.score).slice(0,10).map(e=>({name:e.name, score:Math.floor(e.score)}))
        });
    }
}, 1000 / 60);

http.listen(3000, () => console.log('Server running on 3000'));