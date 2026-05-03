import express from 'express';
import { Server } from 'socket.io';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Serve static files from the root directory
app.use(express.static(__dirname));

const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*", // allow local dev
        methods: ["GET", "POST"]
    }
});

let waitingPlayers = { br: null, arena: null };
let roomCounter = 0;
let roomsData = {}; // Store map objects for each room

// USER DATABASE
const USERS_FILE = path.join(__dirname, 'users.json');
let users = {};
if (fs.existsSync(USERS_FILE)) {
    try { users = JSON.parse(fs.readFileSync(USERS_FILE)); } catch(e) { users = {}; }
}

function saveUsers() {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

const MAP_W = 4000;
const MAP_H = 4000;

function generateMapData() {
    const obstacles = [];
    // 2 Black holes
    for(let i=0; i<2; i++) {
        obstacles.push({
            id: 'bh_' + i, type: 'blackhole',
            x: Math.random() * (MAP_W - 1000) + 500,
            y: Math.random() * (MAP_H - 1000) + 500,
            radius: 400 // attraction radius
        });
    }
    // 8 Spaceships (Destructible)
    for(let i=0; i<8; i++) {
        obstacles.push({
            id: 'ship_' + i, type: 'spaceship',
            x: Math.random() * (MAP_W - 1000) + 500,
            y: Math.random() * (MAP_H - 1000) + 500,
            radius: 80, // physical bounds
            hp: 300, maxHp: 300
        });
    }
    // 12 Jump Pads
    for(let i=0; i<12; i++) {
        obstacles.push({
            id: 'jump_' + i, type: 'jumppad',
            x: Math.random() * MAP_W, y: Math.random() * MAP_H,
            radius: 40
        });
    }
    // 6 Laser Gates
    for(let i=0; i<6; i++) {
        obstacles.push({
            id: 'laser_' + i, type: 'laser',
            x: Math.random() * MAP_W, y: Math.random() * MAP_H,
            radius: 60, active: true, lastToggle: Date.now()
        });
    }
    // 15 Crates (Destructible)
    for(let i=0; i<15; i++) {
        obstacles.push({
            id: 'crate_' + i, type: 'crate',
            x: Math.random() * MAP_W, y: Math.random() * MAP_H,
            radius: 30, hp: 50, maxHp: 50
        });
    }
    return obstacles;
}

io.on('connection', (socket) => {
    console.log('Client connected:', socket.id);
    
    // Store their custom skin
    socket.skinData = null;

    socket.on('set_skin', (dataUrl) => {
        socket.skinData = dataUrl;
    });

    // ACCOUNT SYSTEM
    socket.on('register', (data) => {
        const { username, password } = data;
        const lowerName = username.toLowerCase();
        if (users[lowerName]) {
            socket.emit('auth_error', 'User already exists');
            return;
        }
        users[lowerName] = {
            password,
            trophies: 0,
            inventory: { bandage: 0, shield: 0, unlocked: [] }
        };
        saveUsers();
        socket.emit('auth_success', { username: lowerName, ...users[lowerName] });
    });

    socket.on('get_user_data', (data) => {
        const { username } = data;
        const lowerName = username.toLowerCase();
        if (users[lowerName]) {
            socket.emit('auth_success', { username: lowerName, ...users[lowerName] });
        }
    });

    socket.on('login', (data) => {
        const { username, password } = data;
        const lowerName = username.toLowerCase();
        const user = users[lowerName];
        if (user && user.password === password) {
            socket.emit('auth_success', { username, ...user });
        } else {
            socket.emit('auth_error', 'Invalid username or password');
        }
    });

    socket.on('sync_progress', (data) => {
        const { username, trophies, inventory } = data;
        if (users[username]) {
            users[username].trophies = trophies;
            users[username].inventory = inventory;
            saveUsers();
        }
    });

    socket.on('get_leaderboard', () => {
        const board = Object.entries(users)
            .map(([name, data]) => ({ name, trophies: data.trophies }))
            .sort((a, b) => b.trophies - a.trophies)
            .slice(0, 10);
        socket.emit('leaderboard_data', board);
    });

    socket.on('matchmake', (data) => {
        const mode = (data && data.mode) || 'br';
        let waitingPlayer = waitingPlayers[mode];
        
        if (waitingPlayer && waitingPlayer !== socket) {
            roomCounter++;
            const roomName = 'room_' + roomCounter;
            
            socket.join(roomName);
            waitingPlayer.join(roomName);
            
            socket.roomName = roomName;
            waitingPlayer.roomName = roomName;
            
            let mapDataInfo = { obstacles: generateMapData(), width: 4000, height: 4000, isArena: false };
            if (mode === 'arena') {
                mapDataInfo = { obstacles: [], width: 1500, height: 1500, isArena: true };
            }
            
            roomsData[roomName] = { 
                obstacles: mapDataInfo.obstacles, 
                bots: [], 
                width: mapDataInfo.width, 
                height: mapDataInfo.height, 
                isArena: mapDataInfo.isArena,
                bans: {}
            };
            
            socket.emit('match_found', { 
                playerStr: 'P2', enemyId: waitingPlayer.id, enemySkin: waitingPlayer.skinData, mapData: roomsData[roomName] 
            });
            
            waitingPlayer.emit('match_found', { 
                playerStr: 'P1', enemyId: socket.id, enemySkin: socket.skinData, mapData: roomsData[roomName] 
            });
            
            waitingPlayers[mode] = null;
            console.log(`Match created: ${roomName} (${mode})`);
        } else {
            waitingPlayers[mode] = socket;
            socket.emit('waiting_in_queue');
            console.log(`${socket.id} waiting for match... (${mode})`);
        }
    });

    // DEV MODE LOGIC (100 BOTS)
    socket.on('join_dev_mode', () => {
        const roomName = 'dev_room';
        socket.join(roomName);
        socket.roomName = roomName;
        
        if (!roomsData[roomName]) {
            roomsData[roomName] = { obstacles: generateMapData(), bots: [], bans: {} };
            // Spawn 23 bots (total 24 with player)
            for(let i=0; i<23; i++) {
                roomsData[roomName].bots.push({
                    id: 'bot_' + i,
                    x: Math.random() * MAP_W,
                    y: Math.random() * MAP_H,
                    vx: (Math.random() - 0.5) * 4,
                    vy: (Math.random() - 0.5) * 4,
                    hp: 100,
                    maxHp: 100
                });
            }
            
            // Start Bot Update Loop for this room
            const interval = setInterval(() => {
                const room = roomsData[roomName];
                if (!room || !room.bots) {
                    clearInterval(interval);
                    return;
                }
                
                room.bots.forEach(bot => {
                    if (bot.hp <= 0) return;
                    bot.x += bot.vx;
                    bot.y += bot.vy;
                    
                    if (bot.x < 15 || bot.x > MAP_W - 15) { bot.vx *= -1; bot.x = Math.max(15, Math.min(MAP_W-15, bot.x)); }
                    if (bot.y < 15 || bot.y > MAP_H - 15) { bot.vy *= -1; bot.y = Math.max(15, Math.min(MAP_H-15, bot.y)); }
                    
                    if (Math.random() < 0.02) {
                        bot.vx = (Math.random() - 0.5) * 4;
                        bot.vy = (Math.random() - 0.5) * 4;
                    }
                });
                
                io.in(roomName).emit('bots_update', room.bots);
                // Update Lasers
                for (const roomName in roomsData) {
                    const room = roomsData[roomName];
                    room.obstacles.forEach(obs => {
                        if (obs.type === 'laser') {
                            if (Date.now() - obs.lastToggle > 2000) {
                                obs.active = !obs.active;
                                obs.lastToggle = Date.now();
                            }
                        }
                    });
                }
                io.emit('map_update', roomsData); // Periodically sync hazard states
            }, 100);
        }
        
        socket.emit('match_found', { 
            playerStr: 'DEV', enemyId: 'NONE', enemySkin: null, mapData: roomsData[roomName] 
        });
        console.log(`${socket.id} joined Dev Mode.`);
    });

    socket.on('ban_weapon', (weaponIdx) => {
        const roomName = socket.roomName;
        if (roomName && roomsData[roomName]) {
            const room = roomsData[roomName];
            if (!room.bans) room.bans = {};
            room.bans[socket.id] = weaponIdx;
            
            if (Object.keys(room.bans).length === 2 || roomName === 'dev_room') {
                const bannedIndices = Object.values(room.bans);
                io.in(roomName).emit('start_match', { bannedWeapons: bannedIndices });
            } else {
                socket.emit('wait_for_ban');
            }
        }
    });

    socket.on('cancel_matchmake', () => {
        if (waitingPlayers.br === socket) waitingPlayers.br = null;
        if (waitingPlayers.arena === socket) waitingPlayers.arena = null;
        console.log(`${socket.id} canceled matchmaking.`);
    });

    // In-game Sync
    socket.on('player_update', (data) => {
        if (socket.roomName) {
            socket.to(socket.roomName).emit('enemy_update', data);
        }
    });

    socket.on('shoot', (data) => {
        if (socket.roomName) {
            socket.to(socket.roomName).emit('enemy_shoot', data);
        }
    });

    socket.on('hit_enemy', (data) => {
        if (!data || !data.id) return;
        
        if (data.id.startsWith('bot_')) {
            const room = roomsData[socket.roomName];
            if (room && room.bots) {
                const bot = room.bots.find(b => b.id === data.id);
                if (bot && bot.hp > 0) {
                    bot.hp -= data.damage;
                    if (bot.hp <= 0) {
                        bot.hp = 0;
                        setTimeout(() => {
                            if (roomsData[socket.roomName]) { // Ensure room still exists
                                bot.hp = 100;
                                bot.x = Math.random() * MAP_W;
                                bot.y = Math.random() * MAP_H;
                            }
                        }, 5000);
                    }
                }
            }
        } else {
            io.to(data.id).emit('take_damage', data.damage);
        }
    });

    socket.on('graple_sync', (data) => {
        if (socket.roomName) {
            socket.to(socket.roomName).emit('graple_sync', { id: socket.id, ...data });
        }
    });

    socket.on('hit_obstacle', (data) => {
        if (!data || !data.id) return;
        if(socket.roomName && roomsData[socket.roomName]) {
            const room = roomsData[socket.roomName];
            const obs = room.obstacles.find(o => o.id === data.id);
            if(obs && obs.hp > 0) {
                obs.hp -= data.damage;
                io.in(socket.roomName).emit('obstacle_update', { id: obs.id, hp: obs.hp });
                
                // SPAWN LOOT ON DESTRUCTION
                if (obs.hp <= 0) {
                    const lootTypes = ['bandage', 'shield', 'trophy'];
                    const type = lootTypes[Math.floor(Math.random() * lootTypes.length)];
                    io.in(socket.roomName).emit('spawn_loot', { 
                        type, 
                        x: obs.x, 
                        y: obs.y 
                    });
                }
            }
        }
    });

    socket.on('disconnect', () => {
        console.log('Client disconnected:', socket.id);
        if (waitingPlayers.br === socket) waitingPlayers.br = null;
        if (waitingPlayers.arena === socket) waitingPlayers.arena = null;
        if (socket.roomName) {
            socket.to(socket.roomName).emit('enemy_disconnected');
            if (socket.roomName !== 'dev_room') {
                delete roomsData[socket.roomName];
            } else {
                // If everyone left the dev room, cleanup? 
                // For now keep it running, but in a real app we'd check io.sockets.adapter.rooms.get('dev_room').size
            }
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Neon Velocity Matchmaking Server running on *${PORT}`);
});

