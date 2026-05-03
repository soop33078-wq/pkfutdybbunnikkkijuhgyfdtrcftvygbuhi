import { io } from 'https://cdn.socket.io/4.7.2/socket.io.esm.min.js';

// DOM Elements
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
let cw = canvas.width = window.innerWidth;
let ch = canvas.height = window.innerHeight;

const mCanvas = document.getElementById('minimapCanvas');
const mCtx = mCanvas.getContext('2d');

const lobbyScreen = document.getElementById('lobby-screen');
const uiLayer = document.getElementById('ui-layer');
const statusMsg = document.getElementById('matchmaking-status');

const weaponDisplay = document.getElementById('weapon-display');
const overheatBar = document.getElementById('overheat-bar');
const shieldBar = document.getElementById('shield-bar-in');
const healthBar = document.getElementById('health-bar-in');
const shieldNum = document.getElementById('shield-num');
const healthNum = document.getElementById('health-num');
const playerCountDisp = document.getElementById('player-count');
const lobbyCanvas = document.getElementById('lobbyCanvas');
const lCtx = lobbyCanvas ? lobbyCanvas.getContext('2d') : null;
const victoryScreen = document.getElementById('victory-screen');
const victoryText = document.getElementById('victory-text');
const endRankDisp = document.getElementById('end-rank');
const endKillsDisp = document.getElementById('end-kills');
const endTimeDisp = document.getElementById('end-time');
const btnReturn = document.getElementById('btn-return');

let kills = 0;
let matchStartTime = 0;

btnReturn.addEventListener('click', () => {
    if (isOnline) {
        location.reload();
    } else {
        victoryScreen.style.display = 'none';
        lobbyScreen.classList.add('active');
        uiLayer.style.display = 'none';
        gameActive = false;
    }
});

function showEndScreen(win) {
    gameActive = false;
    victoryScreen.style.display = 'flex';
    
    // Award Trophies on Win
    if (win) {
        trophies++;
        saveState();
        syncToServer(); // SYNC ON WIN
    }
    // Placement
    const aliveBots = localBots.filter(b => b.hp > 0).length;
    const rank = win ? 1 : aliveBots + 1;
    endRankDisp.innerText = `#${rank}`;
    
    // Kills
    endKillsDisp.innerText = kills;
    
    // Time
    const duration = Math.floor((Date.now() - matchStartTime) / 1000);
    const mins = Math.floor(duration / 60);
    const secs = duration % 60;
    endTimeDisp.innerText = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
    
    // Text
    if (win) {
        victoryText.innerText = "VICTORY!";
        victoryText.style.color = "var(--neon-gold)";
    } else {
        victoryText.innerText = "GAME OVER";
        victoryText.style.color = "red";
    }
}

// Resize
window.addEventListener('resize', () => {
    cw = canvas.width = window.innerWidth;
    ch = canvas.height = window.innerHeight;
    if (lobbyCanvas) {
        lobbyCanvas.width = cw;
        lobbyCanvas.height = ch;
    }
});

// Map Boundaries Setup
let MAP_W = 4000;
let MAP_H = 4000;
let isArenaMode = false;

// Socket & Multiplayer Setup
let socket = null;
let isOnline = false;
let gameActive = false;
let obstacles = []; // Server generated

// Custom Skin System
let mySkinDataUrl = localStorage.getItem('customSkin') || null;
let mySkinImg = new Image();
if (mySkinDataUrl) mySkinImg.src = mySkinDataUrl;

// Player & Enemies
const player = {
    x: MAP_W / 2, y: MAP_H / 2, vx: 0, vy: 0,
    radius: 15, friction: 0.985,
    heat: 0, maxHeat: 100, overheated: false, lastShot: 0,
    hp: 100, shield: 100, isDead: false,
    ability: 'dash', abilityCd: 0, abilityMaxCd: 5000,
    isCloaked: false, cloakTimer: 0
};
const remotePlayers = {};
const localBots = []; // For Offline Bot Mode
let spawnProtection = 0; // Grace period in ms

// Game Systems
const particles = [];
const projectiles = [];
const mouse = { x: cw / 2, y: ch / 2, down: false };
let voidRadius = Math.max(MAP_W, MAP_H);
const voidShrinkRate = 0.3;
let bannedWeapons = [];
let assignedPlayerStr = null;

// NEW SYSTEMS
const camera = { x: 0, y: 0, shake: 0, zoom: 1, targetZoom: 1 };
const lootItems = [];
const grapple = { 
    active: false, x: 0, y: 0, 
    target: null, // { x, y, type: 'obstacle'|'enemy' }
    length: 0, maxLength: 800
};

const WEAPONS = [
    { name: 'Plasma Pistol', recoil: 4, fireRate: 250, heatCost: 15, color: '#00ffff', damage: 20 },
    { name: 'Kinetic Shotgun', recoil: 15, fireRate: 800, heatCost: 35, color: '#ff8800', damage: 15 },
    { name: 'Railgun Sniper', recoil: 12, fireRate: 1500, heatCost: 50, color: '#ffff00', stopsMomentum: true, damage: 999 },
    { name: 'Gravitational SMG', recoil: 1.5, fireRate: 80, heatCost: 5, color: '#00ffaa', damage: 8 },
    { name: 'Force Launcher', recoil: -8, fireRate: 1000, heatCost: 30, color: '#ff00ff', damage: 40 },
    // PREMIUM WEAPONS (Indices 5 and 6)
    { name: 'Vortex Singularity', recoil: 12, fireRate: 2000, heatCost: 65, color: '#bf00ff', damage: 50, premium: true, cost: 100, icon: '🌀' },
    { name: 'Solar Flare', recoil: 3, fireRate: 300, heatCost: 15, color: '#ffaa00', damage: 25, premium: true, cost: 100, icon: '☀️' }
];
let weaponsIdx = 0;

window.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
window.addEventListener('mousedown', (e) => { 
    if(e.target.tagName !== 'BUTTON') {
        if (e.button === 0) mouse.down = true; 
        if (e.button === 2) startGrapple();
    }
});
window.addEventListener('mouseup', (e) => { 
    if (e.button === 0) mouse.down = false; 
    if (e.button === 2) stopGrapple();
});
window.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('wheel', (e) => {
    if (!gameActive) return;
    let newIdx = weaponsIdx;
    do {
        newIdx = e.deltaY > 0 ? (newIdx + 1) % WEAPONS.length : (newIdx - 1 + WEAPONS.length) % WEAPONS.length;
    } while(bannedWeapons.includes(newIdx));
    weaponsIdx = newIdx;
    updateWeaponUI();
});
window.addEventListener('keydown', (e) => {
    if (!gameActive) return;
    if (e.key >= '1' && e.key <= '9') {
        const idx = parseInt(e.key) - 1;
        if (WEAPONS[idx] && !bannedWeapons.includes(idx)) {
            if (!WEAPONS[idx].premium || inventory.unlocked.includes(idx)) {
                weaponsIdx = idx;
                updateWeaponUI();
            }
        }
    }
    if (e.code === 'ShiftLeft' || e.code === 'Space') useAbility();
    if (e.key.toLowerCase() === 'q') useGravityPulse();
});

// SHOP & PERSISTENCE
let trophies = parseInt(localStorage.getItem('nv_trophies')) || 0;
let rawInv = {};
try { rawInv = JSON.parse(localStorage.getItem('nv_inventory')) || {}; } catch(e) { rawInv = {}; }
let inventory = { 
    bandage: rawInv.bandage || 0, 
    shield: rawInv.shield || 0,
    unlocked: rawInv.unlocked || [] // Array of weapon indices
};

function updateTrophyDisplay() {
    const countEl = document.getElementById('trophy-count');
    const shopCountEl = document.getElementById('shop-trophy-count');
    if (countEl) countEl.innerText = trophies;
    if (shopCountEl) shopCountEl.innerText = trophies;
}

function saveState() {
    localStorage.setItem('nv_trophies', trophies);
    localStorage.setItem('nv_inventory', JSON.stringify(inventory));
    updateTrophyDisplay();
}

const shopScreen = document.getElementById('shop-screen');
document.getElementById('btn-shop').addEventListener('click', () => { shopScreen.classList.add('active'); saveState(); });
document.getElementById('btn-shop-back').addEventListener('click', () => shopScreen.classList.remove('active'));

// ACCOUNT SYSTEM CLIENT
let currentUser = localStorage.getItem('nv_user') || null;

const authPortal = document.getElementById('auth-portal');
const authMsg = document.getElementById('auth-msg');
const displayUserCard = document.getElementById('display-username-card');
const playerRank = document.getElementById('player-rank');
const btnOpenAuth = document.getElementById('btn-open-auth');
const btnLogoutCard = document.getElementById('btn-logout-card');
const cardAvatarIcon = document.getElementById('card-avatar-icon');
const leaderboardScreen = document.getElementById('leaderboard-screen');
const leaderboardList = document.getElementById('leaderboard-list');

if (currentUser) {
    if (!socket) initSocket();
    // Fetch fresh data from server for the auto-logged user
    socket.emit('get_user_data', { username: currentUser });
}

btnOpenAuth.addEventListener('click', () => {
    authPortal.classList.add('active');
});

document.getElementById('btn-auth-back').addEventListener('click', () => {
    authPortal.classList.remove('active');
});

document.getElementById('btn-guest').addEventListener('click', () => {
    authPortal.classList.remove('active');
});

document.getElementById('btn-login').addEventListener('click', () => {
    const userField = document.getElementById('auth-user');
    const passField = document.getElementById('auth-pass');
    const msg = document.getElementById('auth-msg');
    
    if (!userField.value || !passField.value) {
        msg.innerText = "Error: Fields cannot be empty.";
        msg.style.color = "red";
        return;
    }
    
    msg.innerText = "Attempting to link neural path...";
    msg.style.color = "var(--neon-cyan)";
    
    if (!socket) initSocket();
    socket.emit('login', { username: userField.value, password: passField.value });
});

document.getElementById('btn-register').addEventListener('click', () => {
    const userField = document.getElementById('auth-user');
    const passField = document.getElementById('auth-pass');
    const msg = document.getElementById('auth-msg');

    if (!userField.value || !passField.value) {
        msg.innerText = "Error: Fields cannot be empty.";
        msg.style.color = "red";
        return;
    }

    msg.innerText = "Uploading consciousness to grid...";
    msg.style.color = "var(--neon-magenta)";

    if (!socket) initSocket();
    socket.emit('register', { username: userField.value, password: passField.value });
});

document.getElementById('btn-logout-card').addEventListener('click', () => {
    localStorage.removeItem('nv_user');
    location.reload();
});

document.getElementById('btn-leaderboard').addEventListener('click', () => {
    leaderboardScreen.classList.add('active');
    if (!socket) initSocket();
    socket.emit('get_leaderboard');
});
document.getElementById('btn-leaderboard-back').addEventListener('click', () => {
    leaderboardScreen.classList.remove('active');
});

socket.on('leaderboard_data', (data) => {
    leaderboardList.innerHTML = '';
    data.forEach((p, i) => {
        const row = document.createElement('div');
        row.className = 'leaderboard-row';
        row.innerHTML = `<span class="rank">#${i+1}</span> <span class="name">${p.name}</span> <span class="trophies">🏆 ${p.trophies}</span>`;
        leaderboardList.appendChild(row);
    });
});

function loginSuccess(data) {
    currentUser = data.username;
    localStorage.setItem('nv_user', currentUser);
    authPortal.classList.remove('active');
    
    btnOpenAuth.style.display = 'none';
    btnLogoutCard.style.display = 'block';
    displayUserCard.innerText = currentUser;
    cardAvatarIcon.innerText = '🛡️'; 
    
    if (data.trophies !== undefined) {
        trophies = data.trophies;
        inventory = data.inventory || inventory;
        saveState();
    }
    
    updateTrophyDisplay();
    updateWeaponUI();
    
    // Update Rank
    const level = Math.floor(trophies / 5) + 1;
    const titles = ["RECRUIT", "SOLDIER", "MERCENARY", "VETERAN", "ELITE", "LEGEND", "NEON GOD"];
    const title = titles[Math.min(titles.length - 1, Math.floor(level / 2))];
    playerRank.innerText = `LEVEL ${level} ${title}`;
}

function syncToServer() {
    if (currentUser && socket) {
        socket.emit('sync_progress', { 
            username: currentUser, 
            trophies, 
            inventory 
        });
    }
}

document.addEventListener('click', (e) => {
    const btn = e.target.closest('.buy-btn');
    if (!btn) return;
    
    // Prevent double-clicks
    if (btn.disabled) return;
    
    const item = btn.getAttribute('data-item');
    const cost = parseInt(btn.getAttribute('data-cost')) || 1;
    
    console.log(`Neural Shop Request: ${item} for ${cost} trophies`);
    
    if (trophies >= cost) {
        if (item.startsWith('weapon_')) {
            const wIdx = parseInt(item.split('_')[1]);
            if (!inventory.unlocked) inventory.unlocked = [];
            if (inventory.unlocked.includes(wIdx)) {
                alert("Neural link already established.");
                return;
            }
            inventory.unlocked.push(wIdx);
        } else if (item.startsWith('skin_')) {
            if (!inventory.skins) inventory.skins = [];
            if (inventory.skins.includes(item)) {
                alert("Visual core already upgraded.");
                return;
            }
            inventory.skins.push(item);
        } else {
            if (!inventory[item]) inventory[item] = 0;
            inventory[item]++;
        }
        
        trophies -= cost;
        saveState();
        syncToServer();
        updateWeaponUI();
        
        // Visual feedback on button
        btn.innerText = "LINKED";
        btn.style.background = "var(--neon-cyan)";
        setTimeout(() => {
            btn.innerText = `BUY (${cost} 🏆)`;
            btn.style.background = "";
        }, 1000);

        alert(`ACCESS GRANTED: ${item.toUpperCase()} acquired.`);
    } else {
        alert("INSUFFICIENT TROPHIES.");
    }
});

function updateWeaponUI() {
    const hotbar = document.getElementById('weapon-hotbar');
    if (!hotbar) return;
    hotbar.innerHTML = ''; // FIX: Clear before rebuilding
    
    // Weapons 1-5 + Premium
    const weaponIcons = ['🔫', '💥', '⚡', '🔥', '🚀'];
    
    WEAPONS.forEach((w, i) => {
        if (w.premium && !inventory.unlocked.includes(i)) return; // Skip locked premium weapons
        
        const slot = document.createElement('div');
        slot.className = 'hotbar-slot';
        slot.setAttribute('data-key', i + 1);
        
        if (bannedWeapons.includes(i)) {
            slot.style.opacity = '0.3';
            slot.innerHTML = `<span>❌</span>`;
        } else {
            if (i === weaponsIdx) {
                slot.classList.add('active');
                slot.style.setProperty('--active-color', w.color);
            }
            slot.innerHTML = `<span>${w.icon || weaponIcons[i]}</span>`;
        }
        hotbar.appendChild(slot);
    });

    // Items 6-7
    const items = [
        { type: 'bandage', icon: '🩹', count: inventory.bandage, key: 6 },
        { type: 'shield', icon: '🛡️', count: inventory.shield, key: 7 }
    ];

    items.forEach(item => {
        const slot = document.createElement('div');
        slot.className = 'hotbar-slot';
        slot.setAttribute('data-key', item.key);
        slot.innerHTML = `<span>${item.icon}</span> <div class="item-count">${item.count}</div>`;
        if (item.count === 0) slot.style.opacity = '0.3';
        hotbar.appendChild(slot);
    });
}

function useItem(type) {
    if (inventory[type] <= 0) return;
    inventory[type]--;
    if (type === 'bandage') player.hp = Math.min(100, player.hp + 25);
    if (type === 'shield') player.shield = Math.min(100, player.shield + 25);
    saveState();
    updateWeaponUI();
    createSpark(player.x, player.y, 0, 0, type === 'bandage' ? '#00ff00' : '#00aaff');
}

window.addEventListener('keydown', (e) => {
    if (!gameActive) return;
    if (e.key === '6') useItem('bandage');
    if (e.key === '7') useItem('shield');
});

function startGrapple() {
    if (!gameActive || player.isDead) return;
    
    // Find target
    const cameraX = player.x - cw / 2 / camera.zoom;
    const cameraY = player.y - ch / 2 / camera.zoom;
    const worldMouseX = mouse.x / camera.zoom + cameraX;
    const worldMouseY = mouse.y / camera.zoom + cameraY;
    
    let bestTarget = null;
    let minDist = grapple.maxLength;

    // Check Obstacles
    obstacles.forEach(o => {
        if (o.hp > 0 || o.type === 'blackhole') {
            const d = Math.hypot(o.x - worldMouseX, o.y - worldMouseY);
            const distToPlayer = Math.hypot(o.x - player.x, o.y - player.y);
            if (d < o.radius + 20 && distToPlayer < minDist) {
                bestTarget = { x: o.x, y: o.y, type: 'obstacle', id: o.id };
                minDist = distToPlayer;
            }
        }
    });

    if (bestTarget) {
        grapple.active = true;
        grapple.target = bestTarget;
        if (isOnline) socket.emit('graple_sync', { active: true, target: bestTarget });
    }
}

function stopGrapple() {
    grapple.active = false;
    grapple.target = null;
    if (isOnline) socket.emit('graple_sync', { active: false });
}

saveState();
initSocket(); // Initialize socket immediately for account system
updateWeaponUI();

// LOBBY
document.getElementById('btn-solo').addEventListener('click', () => startGame(false, true));

document.getElementById('btn-duos').addEventListener('click', () => {
    if(!socket) initSocket();
    statusMsg.innerText = "Connecting to Server...";
    
    const join = () => {
        socket.emit('set_skin', mySkinDataUrl); 
        socket.emit('matchmake', { mode: 'br' });
    };
    
    if (socket.connected) {
        join();
    } else {
        socket.once('connect', join);
    }
});

document.getElementById('btn-1v1').addEventListener('click', () => {
    if(!socket) initSocket();
    statusMsg.innerText = "Connecting to Server...";
    
    const join = () => {
        socket.emit('set_skin', mySkinDataUrl); 
        socket.emit('matchmake', { mode: 'arena' });
    };
    
    if (socket.connected) {
        join();
    } else {
        socket.once('connect', join);
    }
});




// NETWORKING
function initSocket() {
    if (socket) return;
    // Use window location to find the server automatically
    const serverUrl = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' 
        ? `http://${window.location.hostname}:3000` 
        : undefined;
    socket = io(serverUrl);
    
    // AUTH LISTENERS
    socket.on('auth_success', (data) => {
        loginSuccess(data);
    });

    socket.on('auth_error', (msg) => {
        authMsg.innerText = msg;
    });

    socket.on('waiting_in_queue', () => { statusMsg.innerText = "Searching for matchmaking..."; });
    socket.on('match_found', (data) => {
        statusMsg.innerText = "Match Found! Ban Phase...";
        isOnline = true;
        obstacles = data.mapData.obstacles || []; // Inject server map
        MAP_W = data.mapData.width || 4000;
        MAP_H = data.mapData.height || 4000;
        isArenaMode = data.mapData.isArena || false;
        assignedPlayerStr = data.playerStr;
        
        let enemySkinImg = null;
        if (data.enemySkin) { enemySkinImg = new Image(); enemySkinImg.src = data.enemySkin; }

        let ex = MAP_W/2, ey = MAP_H/2;
        if (isArenaMode) {
            if (assignedPlayerStr === 'P1') {
                ex = MAP_W - 200; ey = MAP_H - 200;
            } else {
                ex = 200; ey = 200;
            }
        }
        remotePlayers[data.enemyId] = { id: data.enemyId, x: ex, y: ey, hp: 100, shield: 100, skin: enemySkinImg };
        
        showBanPhase();
    });
    
    socket.on('wait_for_ban', () => {
        document.getElementById('ban-status').innerText = "Waiting for opponent...";
    });

    socket.on('start_match', (data) => {
        bannedWeapons = data.bannedWeapons || [];
        document.getElementById('ban-screen').style.display = 'none';
        startGame(true);
    });

    socket.on('enemy_update', (d) => {
        if(remotePlayers[d.id]) { Object.assign(remotePlayers[d.id], d); }
    });
    
    socket.on('enemy_shoot', (data) => {
        const weapon = WEAPONS.find(w => w.name === data.weapon) || WEAPONS[0];
        const baseProj = { owner: 'enemy', damage: weapon.damage, x: data.x, y: data.y, color: weapon.color };
        if (weapon.name === 'Kinetic Shotgun') {
            for(let i=0; i<5; i++) {
                let ang = Math.atan2(data.ny, data.nx) + (Math.random()-0.5)*0.5;
                projectiles.push({ ...baseProj, vx: Math.cos(ang)*15, vy: Math.sin(ang)*15, size: 3, life: 60 });
            }
        } else if (weapon.name === 'Railgun Sniper') {
            const beam = { ...baseProj, type: 'beam', x1: data.x, y1: data.y, x2: data.x+data.nx*3000, y2: data.y+data.ny*3000, life: 10, maxLife: 10 };
            projectiles.push(beam);
            checkBeamHits(beam);
        } else {
            projectiles.push({ ...baseProj, vx: data.nx*20, vy: data.ny*20, size: 4, life: 100 });
        }
    });
    
    socket.on('take_damage', (amt) => takeDamage(amt));
    socket.on('obstacle_update', (d) => {
        const obs = obstacles.find(o => o.id === d.id);
        if(obs) obs.hp = d.hp;
    });

    socket.on('bots_update', (bots) => {
        bots.forEach(bot => {
            if (bot.hp > 0) {
                remotePlayers[bot.id] = { ...bot, skin: null, color: '#ff1111' };
            } else {
                delete remotePlayers[bot.id];
            }
        });
    });

    socket.on('enemy_disconnected', () => { alert("Enemy disconnected. You Win!"); location.reload(); });

    socket.on('graple_sync', (data) => {
        if (remotePlayers[data.id]) {
            remotePlayers[data.id].grapple = data.active ? data.target : null;
        }
    });

    socket.on('spawn_loot', (data) => {
        lootItems.push({ ...data, spawnTime: Date.now() });
    });
}



function showBanPhase() {
    lobbyScreen.classList.remove('active');
    const banScreen = document.getElementById('ban-screen');
    banScreen.style.display = 'flex';
    document.getElementById('ban-status').innerText = "Select a weapon to ban";
    
    const grid = document.getElementById('ban-weapons-grid');
    grid.innerHTML = '';
    const weaponIcons = ['🔫', '💥', '⚡', '🔥', '🚀'];
    
    WEAPONS.forEach((w, i) => {
        const item = document.createElement('div');
        item.className = 'shop-item';
        item.style.borderColor = w.color;
        item.innerHTML = `
            <div class="item-icon">${weaponIcons[i]}</div>
            <h3 style="color: ${w.color}">${w.name}</h3>
            <button class="buy-btn" data-idx="${i}">BAN</button>
        `;
        grid.appendChild(item);
        
        item.querySelector('button').addEventListener('click', () => {
            if (document.getElementById('ban-status').innerText.includes("Waiting")) return;
            socket.emit('ban_weapon', i);
            document.getElementById('ban-status').innerText = "Waiting for opponent...";
            grid.querySelectorAll('button').forEach(b => b.style.display = 'none');
            item.style.opacity = '0.5';
            item.style.border = '2px solid red';
        });
    });
}

function findSafeSpawn() {
    let x = MAP_W/2, y = MAP_H/2, safe = false, attempts = 0;
    while (!safe && attempts < 100) {
        x = Math.random() * (MAP_W - 200) + 100;
        y = Math.random() * (MAP_H - 200) + 100;
        safe = true; attempts++;
        for (let obs of obstacles) {
            if (obs.type === 'blackhole' || obs.type === 'laser') {
                if(Math.hypot(x - obs.x, y - obs.y) < (obs.radius || 100) + 200) { safe = false; break; }
            }
        }
    }
    if (isNaN(x)) x = Math.random() * MAP_W;
    if (isNaN(y)) y = Math.random() * MAP_H;
    return { x, y };
}

function startGame(online, botMode = false) {
    isOnline = online; 
    startBGM(); // Start Synthwave
    
    // RESET STATE
    obstacles.length = 0;
    localBots.length = 0;
    projectiles.length = 0;
    particles.length = 0;
    lootItems.length = 0;
    spawnProtection = Date.now() + 3000; // 3 seconds protection

    lobbyScreen.classList.remove('active'); uiLayer.style.display = 'flex'; gameActive = true; updateWeaponUI();
    
    kills = 0; matchStartTime = Date.now();
    if (!online) {
        bannedWeapons = [];
        MAP_W = 8000;
        MAP_H = 8000;
        isArenaMode = false;
        obstacles = [];
        // The Mothership (Center Piece)
        obstacles.push({ 
            id: 'mothership', type: 'mothership', 
            x: MAP_W/2, y: MAP_H/2, 
            radius: 300, hp: 2000, maxHp: 2000 
        });
        
        for(let i=0; i<4; i++) obstacles.push({ id: 'bh_'+i, type: 'blackhole', x: Math.random()*(MAP_W-2000)+1000, y: Math.random()*(MAP_H-2000)+1000, radius: 400 });
        for(let i=0; i<20; i++) obstacles.push({ id: 'ship_'+i, type: 'spaceship', x: Math.random()*(MAP_W-2000)+1000, y: Math.random()*(MAP_H-2000)+1000, radius: 80, hp: 300, maxHp: 300 });
        
        // Use safe spawn for player
        const pSpawn = findSafeSpawn();
        player.x = pSpawn.x; player.y = pSpawn.y;
    } else {
        if (isArenaMode && assignedPlayerStr) {
            if (assignedPlayerStr === 'P1') {
                player.x = 200; player.y = 200;
            } else {
                player.x = MAP_W - 200; player.y = MAP_H - 200;
            }
        } else {
            const pSpawn = findSafeSpawn();
            player.x = pSpawn.x; player.y = pSpawn.y;
        }
    }
    
    player.hp = 100; player.shield = 100; player.isDead = false; voidRadius = Math.max(MAP_W, MAP_H);

    weaponsIdx = 0;
    while(bannedWeapons.includes(weaponsIdx)) weaponsIdx++;
    updateWeaponUI();

    if (!online) {
        if (botMode) {
            localBots.length = 0;
            for(let i=0; i<99; i++) { // 99 bots + 1 player = 100
                const bSpawn = findSafeSpawn();
                localBots.push({
                    id: 'lbot_' + i,
                    x: bSpawn.x, y: bSpawn.y,
                    vx: (Math.random() - 0.5) * 5,
                    vy: (Math.random() - 0.5) * 5,
                    hp: 100, radius: 15,
                    lastShot: 0, 
                    weaponIdx: Math.floor(Math.random() * WEAPONS.length),
                    fireRate: 400 + Math.random() * 800,
                    accuracy: 0.8 + Math.random() * 0.2, // 1 is perfect, 0.8 is shaky
                    burstCount: 0,
                    burstLimit: 3 + Math.floor(Math.random() * 5),
                    nextActionTime: 0
                });
            }
        }
    }
}

// GAME LOGIC
function createSpark(x, y, vx, vy, color) {
    if (particles.length > 250) particles.shift(); // Slightly higher cap for more action
    for (let i = 0; i < 5; i++) {
        particles.push({
            x, y, vx: vx + (Math.random() - 0.5) * 5, vy: vy + (Math.random() - 0.5) * 5,
            size: 2 + Math.random() * 2, life: 1, decay: 0.03 + Math.random() * 0.04, color
        });
    }
}

function createImpact(x, y, pvx, pvy, color) {
    // VISCERAL IMPACT!
    if (particles.length > 250) particles.shift();
    for (let i = 0; i < 15; i++) {
        const ang = Math.atan2(pvy, pvx) + Math.PI + (Math.random()-0.5)*1.5;
        const speed = 5 + Math.random() * 8;
        particles.push({
            x, y, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
            size: 2 + Math.random() * 4, life: 1, decay: 0.02 + Math.random() * 0.02, 
            color: Math.random() > 0.5 ? color : '#ff4400' // Mix weapon and damage color
        });
    }
}

function takeDamage(amt, attacker = 'THE VOID', bypassShield = false) {
    if (player.isDead || Date.now() < spawnProtection) return; // PROTECT ON SPAWN
    playSynth('hit');
    
    if (!bypassShield && player.shield > 0) {
        player.shield -= amt;
        if (player.shield < 0) { player.hp += player.shield; player.shield = 0; }
    } else { player.hp -= amt; }
    
    camera.shake = Math.min(20, camera.shake + amt * 0.5); // SHAKE ON DAMAGE

    if (player.hp <= 0 && !player.isDead) { 
        player.hp = 0;
        player.isDead = true;
        addKill(attacker.toUpperCase(), 'SOOP'); // Final feed entry
        createImpact(player.x, player.y, 0, 0, '#ff0000');
    }
}

function shoot() {
    if (player.overheated || !gameActive || player.isDead) return;
    const weapon = WEAPONS[weaponsIdx] || WEAPONS[0]; // Extra safety
    if (Date.now() - player.lastShot < weapon.fireRate) return;
    
    if (player.heat + weapon.heatCost > player.maxHeat) { 
        player.overheated = true; 
        overheatBar.classList.add('overheated'); 
        return; 
    }
    
    player.heat += weapon.heatCost; 
    player.lastShot = Date.now();
    playSynth('shoot'); // Trigger Sound
    
    const nx = player.nx || 1;
    const ny = player.ny || 0;
    
    if (weapon.stopsMomentum) { 
        player.vx = 0; 
        player.vy = 0; 
    }
    
    player.vx -= nx * weapon.recoil; 
    player.vy -= ny * weapon.recoil;
    camera.shake = Math.min(15, camera.shake + Math.abs(weapon.recoil) * 0.8); // SHAKE ON SHOOT
    createSpark(player.x, player.y, nx * 2, ny * 2, weapon.color);
    
    const baseProj = { owner: 'me', damage: weapon.damage, x: player.x, y: player.y, color: weapon.color };
    if (isOnline) socket.emit('shoot', { weapon: weapon.name, x: player.x, y: player.y, nx, ny });

    if (weapon.name === 'Kinetic Shotgun') {
        for(let i = 0; i < 5; i++) {
            let ang = Math.atan2(ny, nx) + (Math.random() - 0.5) * 0.5;
            projectiles.push({ ...baseProj, vx: Math.cos(ang) * 15, vy: Math.sin(ang) * 15, size: 3, life: 60 });
        }
    } else if (weapon.name === 'Railgun Sniper') {
        const beam = { ...baseProj, type: 'beam', x1: player.x, y1: player.y, x2: player.x + nx * 3000, y2: player.y + ny * 3000, life: 10, maxLife: 10 };
        projectiles.push(beam);
        checkBeamHits(beam); // Instant hitscan check
    } else if (weapon.name === 'Vortex Singularity') {
        projectiles.push({ ...baseProj, vx: nx * 10, vy: ny * 10, size: 10, life: 120, special: 'vortex' });
    } else if (weapon.name === 'Solar Flare') {
        projectiles.push({ ...baseProj, vx: nx * 25, vy: ny * 25, size: 6, life: 60, special: 'solar' });
    } else {
        projectiles.push({ ...baseProj, vx: nx * 20, vy: ny * 20, size: 4, life: 100 });
    }
}

function lineCircleDist(x1, y1, x2, y2, cx, cy) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx*dx + dy*dy;
    if (l2 === 0) return Math.hypot(cx - x1, cy - y1);
    let t = ((cx - x1) * dx + (cy - y1) * dy) / l2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(cx - (x1 + t * dx), cy - (y1 + t * dy));
}

function checkBeamHits(beam) {
    if (beam.owner === 'me') {
        // Check Remote Players
        for (const id in remotePlayers) {
            const ep = remotePlayers[id];
            if (lineCircleDist(beam.x1, beam.y1, beam.x2, beam.y2, ep.x, ep.y) < 20) {
                if(isOnline) socket.emit('hit_enemy', { id: ep.id, damage: beam.damage });
                createImpact(ep.x, ep.y, (beam.x2-beam.x1)*0.01, (beam.y2-beam.y1)*0.01, beam.color);
            }
        }
        // Check Bots
        localBots.forEach(bot => {
            if (bot.hp > 0 && lineCircleDist(beam.x1, beam.y1, beam.x2, beam.y2, bot.x, bot.y) < 20) {
                bot.hp -= beam.damage;
                if (bot.hp <= 0) kills++;
                createImpact(bot.x, bot.y, (beam.x2-beam.x1)*0.01, (beam.y2-beam.y1)*0.01, beam.color);
            }
        });
    } else if (beam.owner === 'enemy' || beam.owner.startsWith('bot_') || beam.owner.startsWith('lbot_')) {
        // Check local player
        if (!player.isDead && lineCircleDist(beam.x1, beam.y1, beam.x2, beam.y2, player.x, player.y) < 20) {
            takeDamage(beam.damage);
            createImpact(player.x, player.y, (beam.x2-beam.x1)*0.01, (beam.y2-beam.y1)*0.01, beam.color);
        }
    }
    
    // Check Obstacles
    obstacles.forEach(o => {
        if (o.type === 'spaceship' && o.hp > 0 && lineCircleDist(beam.x1, beam.y1, beam.x2, beam.y2, o.x, o.y) < o.radius) {
            if(isOnline && beam.owner === 'me') {
                socket.emit('hit_obstacle', { id: o.id, damage: beam.damage });
            } else if (!isOnline && beam.owner === 'me') {
                o.hp -= beam.damage;
                if (o.hp <= 0) {
                    const lootTypes = ['bandage', 'shield', 'trophy'];
                    const type = lootTypes[Math.floor(Math.random() * lootTypes.length)];
                    lootItems.push({ type, x: o.x, y: o.y, spawnTime: Date.now() });
                }
            }
            createImpact(o.x, o.y, (beam.x2-beam.x1)*0.01, (beam.y2-beam.y1)*0.01, beam.color);
        }
    });
}

function update() {
    if(!gameActive) return;

    player.heat = Math.max(0, player.heat - (player.overheated ? 0.5 : 0.2));
    if (player.heat === 0) { player.overheated = false; overheatBar.classList.remove('overheated'); }
    overheatBar.style.width = `${(player.heat/player.maxHeat)*100}%`;
    
    shieldBar.style.width = `${player.shield}%`; shieldNum.innerText = Math.floor(Math.max(0, player.shield));
    healthBar.style.width = `${player.hp}%`; healthNum.innerText = Math.floor(Math.max(0, player.hp));

    // CAMERA LOGIC
    const speed = Math.hypot(player.vx, player.vy);
    camera.targetZoom = 1 / (1 + speed * 0.005);
    camera.zoom += (camera.targetZoom - camera.zoom) * 0.1;
    camera.shake *= 0.9;

    const cameraX = Math.floor(player.x - cw / 2 / camera.zoom);
    const cameraY = Math.floor(player.y - ch / 2 / camera.zoom);
    const worldMouseX = mouse.x / camera.zoom + cameraX;
    const worldMouseY = mouse.y / camera.zoom + cameraY;
    const dx = worldMouseX - player.x;
    const dy = worldMouseY - player.y;
    const dist = Math.hypot(dx, dy) || 1;
    player.nx = dx / dist;
    player.ny = dy / dist;

    if (mouse.down) shoot();
    
    if(!player.isDead) {
        player.x += player.vx; player.y += player.vy;
        player.vx *= player.friction; player.vy *= player.friction;
        
        // Physical Obstacles Interactions
        obstacles.forEach(obs => {
            const dx = obs.x - player.x, dy = obs.y - player.y;
            const dist = Math.hypot(dx,dy) || 1;
            
            if(obs.type === 'blackhole') {
                if (dist < obs.radius) {
                    const pull = (1 - (dist / obs.radius)) * 0.8;
                    player.vx += (dx/dist) * pull; player.vy += (dy/dist) * pull;
                }
                if (dist < 30) { createSpark(player.x, player.y, 0,0, '#8a2be2'); takeDamage(9999, true); }
            } else if((obs.type === 'spaceship' || obs.type === 'mothership') && obs.hp > 0) {
                if (dist < obs.radius + player.radius) {
                    const normalX = dx/dist, normalY = dy/dist;
                    const pLen = Math.hypot(player.vx, player.vy);
                    player.vx = -normalX * pLen * 0.8; player.vy = -normalY * pLen * 0.8;
                    player.x -= normalX * 5; player.y -= normalY * 5;
                    createSpark(player.x, player.y, player.vx, player.vy, '#fff');
                }
            }
        });

        // GRAPPLE PHYSICS
        if (grapple.active && grapple.target) {
            let tx = grapple.target.x, ty = grapple.target.y;
            // If target is obstacle/enemy that moves, update here
            if (grapple.target.type === 'obstacle') {
                const obs = obstacles.find(o => o.id === grapple.target.id);
                if (obs) { tx = obs.x; ty = obs.y; }
            }
            
            const dx = tx - player.x, dy = ty - player.y;
            const dist = Math.hypot(dx, dy) || 1;
            const force = 0.8;
            player.vx += (dx / dist) * force;
            player.vy += (dy / dist) * force;
            
            if (dist > grapple.maxLength) stopGrapple();
        }

        // LOOT COLLECTION
        lootItems.forEach((loot, i) => {
            const dist = Math.hypot(player.x - loot.x, player.y - loot.y);
            if (dist < player.radius + 15) {
                if (loot.type === 'bandage') inventory.bandage++;
                else if (loot.type === 'shield') inventory.shield++;
                else if (loot.type === 'trophy') trophies++;
                else if (loot.type.startsWith('weapon_')) {
                    const wIdx = parseInt(loot.type.split('_')[1]);
                    if (!inventory.unlocked) inventory.unlocked = [];
                    if (!inventory.unlocked.includes(wIdx)) inventory.unlocked.push(wIdx);
                    alert(`EXPERIMENTAL TECH ACQUIRED: ${WEAPONS[wIdx].name.toUpperCase()}`);
                }
                
                lootItems.splice(i, 1);
                saveState();
                updateWeaponUI();
                createSpark(player.x, player.y, 0, 0, '#ffff00');
            }
        });
    }

    // UPDATE LOCAL BOTS
    localBots.forEach(bot => {
        if (bot.hp <= 0) return;
        
        // --- 1. SENSOR & TARGETING ---
        let target = null;
        let minDist = 2000; // Search radius

        // Check distance to player
        const distToPlayer = Math.hypot(player.x - bot.x, player.y - bot.y);
        if (!player.isDead && distToPlayer < minDist) {
            target = { x: player.x, y: player.y, id: 'me' };
            minDist = distToPlayer;
        }

        // Check distance to other bots (FFA mode)
        localBots.forEach(other => {
            if (other === bot || other.hp <= 0) return;
            const d = Math.hypot(other.x - bot.x, other.y - bot.y);
            if (d < minDist) {
                target = { x: other.x, y: other.y, id: other.id };
                minDist = d;
            }
        });

        // --- 2. MOVEMENT & BRAIN (RECOIL DRIVEN) ---
        if (target) {
            const dx = target.x - bot.x, dy = target.y - bot.y;
            const dist = Math.hypot(dx, dy) || 1;
            const nx = dx / dist, ny = dy / dist;
            const weapon = WEAPONS[bot.weaponIdx];

            // 1. RECOIL CHASE: If too far, "Pulse" backwards to boost toward target
            if (dist > 600 && Date.now() > bot.nextActionTime) {
                // To move TOWARD target, we "fire" small thrusts BACKWARDS
                const boostX = -nx, boostY = -ny;
                bot.vx -= boostX * weapon.recoil * 0.5;
                bot.vy -= boostY * weapon.recoil * 0.5;
                createSpark(bot.x, bot.y, boostX * 2, boostY * 2, weapon.color);
                
                bot.burstCount++;
                if (bot.burstCount > 3) {
                    bot.burstCount = 0;
                    bot.nextActionTime = Date.now() + 500 + Math.random()*500; // Delay between boosts
                }
            }

            // 2. COMBAT SHOOTING (Naturally pushes bot back via Recoil)
            if (dist < 1000 && Date.now() > bot.nextActionTime) {
                // Jitter (Human Inaccuracy)
                const error = (1 - bot.accuracy) * 0.4;
                const anx = nx + (Math.random()-0.5) * error;
                const any = ny + (Math.random()-0.5) * error;

                if (Date.now() - bot.lastShot > (bot.fireRate + weapon.fireRate)) {
                    bot.lastShot = Date.now();
                    
                    const baseProj = { owner: bot.id, damage: weapon.damage, x: bot.x, y: bot.y, color: weapon.color };
                    
                    if (weapon.name === 'Kinetic Shotgun') {
                        for(let i=0; i<4; i++) {
                            let ang = Math.atan2(any, anx) + (Math.random()-0.5) * 0.4;
                            projectiles.push({ ...baseProj, vx: Math.cos(ang)*15, vy: Math.sin(ang)*15, size: 3, life: 60 });
                        }
                    } else if (weapon.name === 'Railgun Sniper') {
                        const beam = { ...baseProj, type: 'beam', x1: bot.x, y1: bot.y, x2: bot.x+anx*3000, y2: bot.y+any*3000, life: 10, maxLife: 10 };
                        projectiles.push(beam);
                        checkBeamHits(beam);
                    } else {
                        projectiles.push({ ...baseProj, vx: anx*18, vy: any*18, size: 4, life: 100 });
                    }
                    
                    // RECOIL: This replaces magic "strafing/moving"
                    bot.vx -= anx * weapon.recoil; 
                    bot.vy -= any * weapon.recoil;
                    createSpark(bot.x, bot.y, anx * 2, any * 2, weapon.color);

                    // Burst Logic
                    bot.burstCount++;
                    if (bot.burstCount >= bot.burstLimit) {
                        bot.burstCount = 0;
                        bot.nextActionTime = Date.now() + 800 + Math.random()*1000;
                    }
                }
            }
        } else {
            // Idle Floating (Tiny recoil pulses)
            if (Math.random() < 0.02) { 
                const rx = Math.random()-0.5, ry = Math.random()-0.5;
                bot.vx += rx * 1; bot.vy += ry * 1; 
                if(Math.random() < 0.1) createSpark(bot.x, bot.y, -rx, -ry, '#ffffff');
            }
        }

        // --- 3. PHYSICS & BOUNDARIES ---
        bot.x += bot.vx; bot.y += bot.vy;
        bot.vx *= 0.98; bot.vy *= 0.98; // Slightly less friction for faster movement
        
        if (bot.x < 15 || bot.x > MAP_W - 15) { bot.vx *= -1.2; bot.x = Math.max(15, Math.min(MAP_W-15, bot.x)); }
        if (bot.y < 15 || bot.y > MAP_H - 15) { bot.vy *= -1.2; bot.y = Math.max(15, Math.min(MAP_H-15, bot.y)); }
        
        // Environment Interactions
        obstacles.forEach(obs => {
            const dx = obs.x - bot.x, dy = obs.y - bot.y;
            const dist = Math.hypot(dx,dy) || 1;
            
            if(obs.type === 'blackhole') {
                if (dist < obs.radius) {
                    const pull = (1 - (dist / obs.radius)) * 0.8;
                    bot.vx += (dx/dist) * pull; bot.vy += (dy/dist) * pull;
                }
                if (dist < 30) { createSpark(bot.x, bot.y, 0,0, '#8a2be2'); bot.hp = 0; }
            } else if((obs.type === 'spaceship' || obs.type === 'mothership') && obs.hp > 0) {
                if (dist < obs.radius + bot.radius) {
                    const normalX = dx/dist, normalY = dy/dist;
                    const pLen = Math.hypot(bot.vx, bot.vy);
                    bot.vx = -normalX * pLen * 1.2; bot.vy = -normalY * pLen * 1.2;
                    bot.x -= normalX * 5; bot.y -= normalY * 5;
                    createSpark(bot.x, bot.y, bot.vx, bot.vy, '#fff');
                }
            } else if(obs.type === 'jumppad') {
                if (dist < obs.radius + bot.radius) {
                    bot.vx *= 3; bot.vy *= 3;
                    createImpact(bot.x, bot.y, 0, 0, '#00ffff');
                }
            } else if(obs.type === 'laser' && obs.active) {
                if (dist < obs.radius + bot.radius) {
                    bot.hp -= 2;
                    createSpark(bot.x, bot.y, 0, 0, '#ff0000');
                }
            }
        });

        // Storm/Zone Bounce
        let bDist = Math.hypot(bot.x - MAP_W/2, bot.y - MAP_H/2);
        if (bDist > voidRadius && bDist > 0) {
            let dx = (MAP_W/2 - bot.x) / bDist;
            let dy = (MAP_H/2 - bot.y) / bDist;
            bot.vx += dx * 20;
            bot.vy += dy * 20;
            bot.x += dx * 5;
            bot.y += dy * 5;
            if(Math.random() < 0.3) createImpact(bot.x, bot.y, dx*10, dy*10, '#8a2be2');
        }

        // Handle Bot Death
        if (bot.hp <= 0) {
            bot.hp = 0;
            createSpark(bot.x, bot.y, 0, 0, '#ff0000');
            addKill('SOOP', bot.id); // Triggers Kill Feed
        }
    });

    const aliveBots = localBots.filter(b => b.hp > 0);
    let totalPlayers = aliveBots.length + (player.hp > 0 ? 1 : 0);
    
    let onlineEnemiesAlive = 0;
    if (isOnline) {
        for (const id in remotePlayers) {
            if (remotePlayers[id] && remotePlayers[id].hp > 0) onlineEnemiesAlive++;
        }
        totalPlayers = onlineEnemiesAlive + (player.hp > 0 ? 1 : 0);
    }

    playerCountDisp.innerText = `Players Remaining: ${totalPlayers}`;

    // Win Condition
    if (gameActive && player.hp > 0) {
        if (!isOnline && localBots.length > 0 && totalPlayers <= 1 && Date.now() - matchStartTime > 3000) {
            showEndScreen(true);
        } else if (isOnline && onlineEnemiesAlive === 0 && Date.now() - matchStartTime > 3000) {
            showEndScreen(true);
        }
    }
    
    if (gameActive && player.hp <= 0) {
        showEndScreen(false);
    }
    
    // Map Boundaries
    if (player.x < player.radius) { player.x = player.radius; player.vx *= -0.8; createSpark(player.x, player.y, 5, 0, '#fff'); }
    if (player.x > MAP_W - player.radius) { player.x = MAP_W - player.radius; player.vx *= -0.8; createSpark(player.x, player.y, -5, 0, '#fff'); }
    if (player.y < player.radius) { player.y = player.radius; player.vy *= -0.8; createSpark(player.x, player.y, 0, 5, '#fff'); }
    if (player.y > MAP_H - player.radius) { player.y = MAP_H - player.radius; player.vy *= -0.8; createSpark(player.x, player.y, 0, -5, '#fff'); }
    
    if (!isArenaMode) {
        voidRadius -= voidShrinkRate;
        let dist = Math.hypot(player.x - MAP_W/2, player.y - MAP_H/2);
        if (dist > voidRadius && dist > 0) {
            let dx = (MAP_W/2 - player.x) / dist;
            let dy = (MAP_H/2 - player.y) / dist;
            player.vx += dx * 25;
            player.vy += dy * 25;
            player.x += dx * 5;
            player.y += dy * 5;
            createImpact(player.x, player.y, dx*10, dy*10, '#8a2be2');
        }
    }
    
    particles.forEach((p, i) => { p.x+=p.vx; p.y+=p.vy; p.vx*=0.95; p.vy*=0.95; p.life-=p.decay; if(p.life<=0) particles.splice(i,1); });
    
    projectiles.forEach((p, i) => {
        if (p.type === 'beam') { p.life--; if(p.life<=0) projectiles.splice(i,1); return; }
        p.x+=p.vx; p.y+=p.vy; p.life--; let hit = false;
        
        // SPECIAL EFFECTS
        if (p.special === 'vortex') {
            // Pull nearby entities
            const pullRadius = 300;
            [player, ...localBots].forEach(ent => {
                if (ent.hp <= 0 || ent === player && p.owner === 'me') return;
                const dx = p.x - ent.x, dy = p.y - ent.y;
                const d = Math.hypot(dx, dy);
                if (d < pullRadius) {
                    const force = (1 - d/pullRadius) * 2;
                    ent.vx += (dx/d) * force; ent.vy += (dy/d) * force;
                }
            });
            if (Math.random() < 0.3) createSpark(p.x, p.y, (Math.random()-0.5)*5, (Math.random()-0.5)*5, p.color);
        }
        if (p.special === 'solar') {
            if (Math.random() < 0.2) {
                particles.push({ 
                    x: p.x, y: p.y, vx: (Math.random()-0.5)*2, vy: (Math.random()-0.5)*2, 
                    size: 15, life: 1, decay: 0.05, color: '#ffaa00' 
                });
            }
        }
        
        // Hit Player (if projectile is from bot or remote)
        if (!player.isDead && p.owner !== 'me' && Math.hypot(p.x - player.x, p.y - player.y) < player.radius + p.size/2) {
            takeDamage(p.damage, p.owner || 'UNKNOWN');
            createImpact(p.x, p.y, p.vx, p.vy, p.color);
            hit = true;
        }

        if (!hit) {
            for (const id in remotePlayers) {
                const ep = remotePlayers[id];
                if (Math.hypot(p.x - ep.x, p.y - ep.y) < 15 + p.size/2) {
                    if(isOnline) socket.emit('hit_enemy', { id: ep.id, damage: p.damage });
                    createImpact(p.x, p.y, p.vx, p.vy, p.color); hit = true; break;
                }
            }
        }
        
        if (!hit) {
            for (let bot of localBots) {
                if (bot.hp > 0 && p.owner !== bot.id && Math.hypot(p.x - bot.x, p.y - bot.y) < 15 + p.size/2) {
                    bot.hp -= p.damage;
                    if (bot.hp <= 0) {
                        if (p.owner === 'me') kills++;
                        addKill(p.owner === 'me' ? 'SOOP' : p.owner.toUpperCase(), bot.id.toUpperCase());
                    }
                    createImpact(p.x, p.y, p.vx, p.vy, p.color);
                    hit = true; break;
                }
            }
        }

        if(!hit) {
            for(let o of obstacles) {
                if((o.type === 'spaceship' || o.type === 'mothership') && o.hp > 0 && Math.hypot(p.x - o.x, p.y - o.y) < o.radius + p.size/2) {
                    if(isOnline) {
                        socket.emit('hit_obstacle', { id: o.id, damage: p.damage });
                    } else {
                        o.hp -= p.damage;
                        if (o.hp <= 0) {
                            const lootTypes = o.type === 'mothership' ? ['weapon_5', 'weapon_6'] : ['bandage', 'shield', 'trophy'];
                            const type = lootTypes[Math.floor(Math.random() * lootTypes.length)];
                            lootItems.push({ type, x: o.x, y: o.y, spawnTime: Date.now() });
                        }
                    }
                    createSpark(p.x, p.y, -p.vx*0.2, -p.vy*0.2, p.color); hit = true; break;
                }
            }
        }
        if(hit || p.x<0 || p.x>MAP_W || p.y<0 || p.y>MAP_H || p.life<=0) projectiles.splice(i,1);
    });

    if (isOnline && socket) socket.emit('player_update', { id: socket.id, x: player.x, y: player.y, hp: player.hp, shield: player.shield, nx: player.nx, ny: player.ny });
}

function drawPlayerCircle(c, x, y, r, skinImg, weaponColor, nx = 0, ny = 0, skinId = null) {
    if (isNaN(x) || isNaN(y) || isNaN(r)) return;

    // 1. DYNAMIC NEON GLOW (SHINY & BRIGHT)
    const flicker = 10 + Math.random() * 30; // Broken neon flicker
    const intensity = 20 + Math.random() * 40;
    
    c.save();
    if (skinId === 'skin_chrome') {
        c.shadowBlur = intensity;
        c.shadowColor = '#ffffff';
        c.strokeStyle = '#ffffff';
    } else if (skinId === 'skin_obsidian') {
        c.shadowBlur = intensity;
        c.shadowColor = '#bf00ff';
        c.strokeStyle = '#bf00ff';
    } else {
        // Standard subtle glow for non-skin users
        c.shadowBlur = 5; 
        c.shadowColor = weaponColor;
        c.strokeStyle = weaponColor;
    }
    
    // Draw Gun Barrel with Glow
    if (nx !== 0 || ny !== 0) {
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(x + nx * r, y + ny * r);
        c.lineTo(x + nx * (r + 15), y + ny * (r + 15));
        c.stroke();
    }

    // 2. CORE BODY
    const hasValidSkin = skinImg && skinImg.complete && skinImg.naturalWidth > 0;
    if (hasValidSkin) {
        c.save(); 
        c.beginPath(); 
        c.arc(x, y, r, 0, Math.PI * 2); 
        c.clip();
        c.drawImage(skinImg, x - r, y - r, r * 2, r * 2); 
        c.restore();
        
        // Metallic Overlay for Chrome
        if (skinId === 'skin_chrome') {
            const grad = c.createLinearGradient(x - r, y - r, x + r, y + r);
            grad.addColorStop(0, 'rgba(255,255,255,0.8)');
            grad.addColorStop(0.5, 'rgba(200,200,250,0.2)');
            grad.addColorStop(1, 'rgba(255,255,255,0.8)');
            c.fillStyle = grad;
            c.beginPath(); c.arc(x,y,r,0,Math.PI*2); c.fill();
        }
        
        c.lineWidth = 3;
        c.beginPath(); 
        c.arc(x, y, r, 0, Math.PI * 2); 
        c.stroke();
    } else {
        // DEFAULT NEON SHELL
        if (skinId === 'skin_obsidian') {
            c.fillStyle = '#050510';
        } else {
            c.fillStyle = '#1a1a1a'; 
        }
        c.lineWidth = 4;
        c.beginPath(); 
        c.arc(x, y, r, 0, Math.PI * 2); 
        c.fill(); 
        c.stroke();
    }
    
    // 3. EXTRA "BROKEN" ENERGY RINGS
    if (skinId) {
        c.globalAlpha = 0.5;
        c.lineWidth = 1;
        c.beginPath();
        c.arc(x, y, r + 8 + Math.random() * 5, 0, Math.PI * 2);
        c.stroke();
        c.globalAlpha = 1.0;
    }

    c.restore();
    c.shadowBlur = 0;
}

function drawMinimap() {
    if (!mCtx) return;
    mCtx.clearRect(0,0, 200, 200);
    const scale = 200 / MAP_W;
    if (!isArenaMode) {
        mCtx.fillStyle = 'rgba(138, 43, 226, 0.4)'; mCtx.beginPath(); mCtx.arc(100, 100, Math.max(0, voidRadius * scale), 0, Math.PI*2); mCtx.fill();
    }
    obstacles.forEach(o => {
        if(o.type === 'blackhole') { mCtx.fillStyle = 'purple'; mCtx.beginPath(); mCtx.arc(o.x*scale, o.y*scale, 2, 0, Math.PI*2); mCtx.fill(); }
        if(o.type === 'spaceship' && o.hp > 0) { mCtx.fillStyle = 'gray'; mCtx.fillRect(o.x*scale - 3, o.y*scale - 3, 6, 6); }
    });
    mCtx.fillStyle = 'red';
    for(const id in remotePlayers) { const ep = remotePlayers[id]; mCtx.beginPath(); mCtx.arc(ep.x*scale, ep.y*scale, 3, 0, Math.PI*2); mCtx.fill(); }
    localBots.forEach(bot => { if(bot.hp > 0) { mCtx.beginPath(); mCtx.arc(bot.x*scale, bot.y*scale, 2, 0, Math.PI*2); mCtx.fill(); }});
    if(!player.isDead) { mCtx.fillStyle = '#00ff00'; mCtx.beginPath(); mCtx.arc(player.x*scale, player.y*scale, 4, 0, Math.PI*2); mCtx.fill(); }
}

function draw() {
    // Reset transform for full clear
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1.0;
    ctx.globalCompositeOperation = 'source-over';
    
    // Background clear
    ctx.fillStyle = '#0a0a10';
    ctx.fillRect(0, 0, cw, ch);
    
    if (!gameActive) return;
    
    const cameraX = player.x - cw / 2 / camera.zoom; 
    const cameraY = player.y - ch / 2 / camera.zoom;
    
    ctx.save(); 
    // Apply Zoom & Shake
    ctx.translate(cw/2, ch/2);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-cw/2, -ch/2);
    
    const sx = (Math.random()-0.5) * camera.shake;
    const sy = (Math.random()-0.5) * camera.shake;
    ctx.translate(-cameraX + sx, -cameraY + sy); 
    
    // Draw Map Boundaries
    ctx.strokeStyle = '#00ffff'; 
    ctx.lineWidth = 15; 
    ctx.strokeRect(0, 0, MAP_W, MAP_H);
    
    // Draw Safe Zone (Void)
    if (!isArenaMode) {
        const validVoidRadius = Math.max(0, isNaN(voidRadius) ? 0 : voidRadius);
        ctx.beginPath(); 
        ctx.arc(MAP_W / 2, MAP_H / 2, validVoidRadius, 0, Math.PI * 2);
        ctx.strokeStyle = '#8a2be2'; 
        ctx.lineWidth = 4; 
        ctx.stroke();
    }
    
    // Render Obstacles
    obstacles.forEach(o => {
        if (!o || isNaN(o.x) || isNaN(o.y)) return;
        
        if (o.type === 'blackhole') {
            const grad = ctx.createRadialGradient(o.x, o.y, Math.max(1, o.radius * 0.1), o.x, o.y, o.radius);
            grad.addColorStop(0, '#000'); 
            grad.addColorStop(0.2, '#1a0033'); 
            grad.addColorStop(1, 'rgba(138, 43, 226, 0)');
            
            ctx.fillStyle = grad;
            ctx.beginPath(); 
            ctx.arc(o.x, o.y, o.radius, 0, Math.PI * 2); 
            ctx.fill();
            
            ctx.fillStyle = '#000'; 
            ctx.beginPath(); 
            ctx.arc(o.x, o.y, Math.max(1, o.radius * 0.1), 0, Math.PI * 2); 
            ctx.fill();
        } else if (o.type === 'spaceship' && o.hp > 0) {
            ctx.strokeStyle = '#00ffff'; 
            ctx.fillStyle = `rgba(0,255,255, ${Math.max(0.1, o.hp / o.maxHp)})`;
            ctx.beginPath(); 
            ctx.arc(o.x, o.y, o.radius, 0, Math.PI * 2); 
            ctx.fill(); 
            ctx.stroke();
        } else if (o.type === 'mothership' && o.hp > 0) {
            // Mega Mothership Draw
            ctx.save();
            ctx.shadowBlur = 30;
            ctx.shadowColor = '#bc13fe';
            ctx.strokeStyle = '#bc13fe';
            ctx.lineWidth = 10;
            ctx.beginPath();
            ctx.arc(o.x, o.y, o.radius, 0, Math.PI * 2);
            ctx.stroke();
            
            ctx.fillStyle = 'rgba(10, 10, 30, 0.9)';
            ctx.fill();
            
            // Core Glow
            ctx.fillStyle = '#bc13fe';
            ctx.globalAlpha = 0.5 + Math.sin(Date.now()*0.002)*0.2;
            ctx.beginPath();
            ctx.arc(o.x, o.y, o.radius * 0.4, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
    });
    
    // Render Remote Players
    for (const id in remotePlayers) { 
        const ep = remotePlayers[id];
        if (ep && !isNaN(ep.x) && !isNaN(ep.y)) {
            drawPlayerCircle(ctx, ep.x, ep.y, 15, ep.skin, '#ff0000', ep.nx, ep.ny); 
        }
    }
    
    // Render Local Bots
    localBots.forEach(bot => { 
        if (bot && bot.hp > 0 && !isNaN(bot.x) && !isNaN(bot.y)) {
            const w = WEAPONS[bot.weaponIdx] || WEAPONS[0];
            // Compute bot aim angle
            let bnx = 0, bny = 0;
            if (bot.vx || bot.vy) {
                const bLen = Math.hypot(bot.vx, bot.vy) || 1;
                bnx = -bot.vx/bLen; bny = -bot.vy/bLen;
            }
            drawPlayerCircle(ctx, bot.x, bot.y, 15, null, w.color, bnx, bny); 
        }
    });
    
    
    // Render Particles
    particles.forEach(p => { 
        if (isNaN(p.x) || isNaN(p.y)) return;
        ctx.fillStyle = p.color; 
        ctx.globalAlpha = Math.max(0, p.life * 0.8); 
        ctx.beginPath(); 
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); 
        ctx.fill(); 
    });
    ctx.globalAlpha = 1;
    
    // Render Projectiles
    projectiles.forEach(p => { 
        if (p.type === 'beam') { 
            ctx.globalAlpha = Math.max(0, p.life / p.maxLife); 
            ctx.lineWidth = 8; 
            ctx.strokeStyle = p.color;
            ctx.beginPath(); 
            ctx.moveTo(p.x1, p.y1); 
            ctx.lineTo(p.x2, p.y2); 
            ctx.stroke();
            
            ctx.lineWidth = 2; 
            ctx.strokeStyle = '#fff'; 
            ctx.stroke();
            ctx.globalAlpha = 1;
        } else {
            if (isNaN(p.x) || isNaN(p.y)) return;
            ctx.globalAlpha = 0.4; 
            ctx.fillStyle = p.color;
            ctx.beginPath(); 
            ctx.arc(p.x, p.y, p.size + 4, 0, Math.PI * 2); 
            ctx.fill();
            
            ctx.globalAlpha = 1.0; 
            ctx.fillStyle = '#fff';
            ctx.beginPath(); 
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); 
            ctx.fill();

            // BLOOM TRAILS
            ctx.shadowBlur = 15;
            ctx.shadowColor = p.color;
            ctx.strokeStyle = p.color;
            ctx.lineWidth = p.size;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x - p.vx * 2, p.y - p.vy * 2);
            ctx.stroke();
            ctx.shadowBlur = 0;
        }
    });

    // Render Loot
    lootItems.forEach(loot => {
        ctx.shadowBlur = 10;
        ctx.shadowColor = loot.type === 'bandage' ? '#00ff00' : (loot.type === 'shield' ? '#00aaff' : (loot.type.startsWith('weapon') ? '#bf00ff' : '#ffff00'));
        ctx.fillStyle = '#fff';
        ctx.font = '20px Arial';
        ctx.textAlign = 'center';
        let icon = '🏆';
        if (loot.type === 'bandage') icon = '🩹';
        else if (loot.type === 'shield') icon = '🛡️';
        else if (loot.type === 'weapon_5') icon = '🌀';
        else if (loot.type === 'weapon_6') icon = '☀️';
        ctx.fillText(icon, loot.x, loot.y + 7);
        ctx.shadowBlur = 0;
        
        // Floating effect
        loot.y += Math.sin(Date.now() * 0.005) * 0.2;
    });

    // Render Grappling Hook
    if (grapple.active && grapple.target) {
        ctx.strokeStyle = '#00ffff';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(player.x, player.y);
        ctx.lineTo(grapple.target.x, grapple.target.y);
        ctx.stroke();
        ctx.setLineDash([]);
        
        // Glow at hook point
        ctx.shadowBlur = 10;
        ctx.shadowColor = '#00ffff';
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(grapple.target.x, grapple.target.y, 5, 0, Math.PI*2);
        ctx.fill();
        ctx.shadowBlur = 0;
    }

    // Render Remote Grapples
    for (const id in remotePlayers) {
        const ep = remotePlayers[id];
        if (ep && ep.grapple) {
            ctx.strokeStyle = 'rgba(0, 255, 255, 0.4)';
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 5]);
            ctx.beginPath();
            ctx.moveTo(ep.x, ep.y);
            ctx.lineTo(ep.grapple.x, ep.grapple.y);
            ctx.stroke();
            ctx.setLineDash([]);
        }
    }
    
    // Render Local Player
    if (!player.isDead && !isNaN(player.x) && !isNaN(player.y)) {
        // Flicker during spawn protection
        if (Date.now() < spawnProtection && Math.floor(Date.now() / 100) % 2 === 0) {
            ctx.globalAlpha = 0.3;
        }
        
        const w = WEAPONS[weaponsIdx] || WEAPONS[0]; 
        const equippedSkinId = (inventory.skins && inventory.skins.length > 0) ? inventory.skins[inventory.skins.length - 1] : null;
        drawPlayerCircle(ctx, player.x, player.y, player.radius, mySkinImg, w.color, player.nx, player.ny, equippedSkinId);
        ctx.globalAlpha = 1.0;
        
        // Draw Aim Line
        ctx.beginPath(); 
        ctx.moveTo(player.x, player.y);
        const dx = (mouse.x / camera.zoom + cameraX) - player.x;
        const dy = (mouse.y / camera.zoom + cameraY) - player.y;
        const d = Math.hypot(dx, dy) || 1; 
        ctx.lineTo(player.x + (dx / d) * 30, player.y + (dy / d) * 30);
        ctx.strokeStyle = 'rgba(255,255,255,0.5)'; 
        ctx.lineWidth = 1; 
        ctx.stroke();
    }
    
    ctx.restore();
    
    // DEBUG LAYER (Absolute Screen Coordinates)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    
    if (Math.random() < 0.01) {
        console.log("GAME LOOP RUNNING! Player at:", player.x, player.y);
    }
}

// LOBBY ANIMATION ENGINE
let lobbyParticles = [];
let lobbyHexagons = [];
function initLobbyAnim() {
    if (!lCtx) return;
    lobbyCanvas.width = cw;
    lobbyCanvas.height = ch;
    lobbyParticles = Array.from({length: 50}, () => ({
        x: Math.random() * cw, y: Math.random() * ch, 
        v: Math.random() * 2 + 1, len: Math.random() * 100 + 50,
        opacity: Math.random() * 0.5 + 0.1
    }));
    lobbyHexagons = Array.from({length: 12}, () => ({
        x: Math.random() * cw, y: Math.random() * ch,
        r: Math.random() * 150 + 50, rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.01,
        pulse: Math.random() * Math.PI * 2,
        color: Math.random() > 0.5 ? '#00ffff' : '#bc13fe'
    }));
}

function animateLobby() {
    if (gameActive || !lCtx) {
        requestAnimationFrame(animateLobby);
        return;
    }
    lCtx.clearRect(0, 0, cw, ch);
    
    // 1. Data Streams
    lobbyParticles.forEach(p => {
        lCtx.strokeStyle = '#00ffff';
        lCtx.globalAlpha = p.opacity;
        lCtx.lineWidth = 1;
        lCtx.beginPath();
        lCtx.moveTo(p.x, p.y);
        lCtx.lineTo(p.x, p.y + p.len);
        lCtx.stroke();
        p.y += p.v;
        if (p.y > ch) { p.y = -p.len; p.x = Math.random() * cw; }
    });

    // 2. Floating Wireframe Hexagons
    lobbyHexagons.forEach(h => {
        h.rot += h.vr;
        h.pulse += 0.02;
        const s = h.r + Math.sin(h.pulse) * 15;
        lCtx.strokeStyle = h.color;
        lCtx.globalAlpha = 0.2;
        lCtx.lineWidth = 2;
        
        // Shadow for depth
        lCtx.shadowBlur = 10;
        lCtx.shadowColor = h.color;
        
        lCtx.beginPath();
        for(let i=0; i<6; i++) {
            const angle = h.rot + (i * Math.PI * 2) / 6;
            const x = h.x + Math.cos(angle) * s;
            const y = h.y + Math.sin(angle) * s;
            if (i === 0) lCtx.moveTo(x, y); else lCtx.lineTo(x, y);
        }
        lCtx.closePath();
        lCtx.stroke();
        lCtx.shadowBlur = 0;
        
        // Minor movement
        h.y -= 0.5;
        if (h.y < -h.r) {
            h.y = ch + h.r;
            h.x = Math.random() * cw;
        }
    });

    // 4. DISTANT NEON CITY SILHOUETTES
    lCtx.fillStyle = '#050510';
    lCtx.globalAlpha = 1.0;
    for(let i=0; i<5; i++) {
        const x = (i * (cw/4) + Date.now()/50) % (cw + 400) - 200;
        const h = 200 + Math.sin(i) * 50;
        lCtx.fillRect(x, ch - h, 150, h);
        lCtx.strokeStyle = '#00ffff';
        lCtx.globalAlpha = 0.3;
        lCtx.strokeRect(x, ch - h, 150, h);
    }

    // 3. Digital Sweep Flare
    const sweepY = (Date.now() / 25) % (ch * 2.5);
    const grad = lCtx.createLinearGradient(0, sweepY - 300, 0, sweepY);
    grad.addColorStop(0, 'transparent');
    grad.addColorStop(0.5, 'rgba(0, 255, 255, 0.05)');
    grad.addColorStop(1, 'transparent');
    lCtx.fillStyle = grad;
    lCtx.fillRect(0, 0, cw, ch);

    lCtx.globalAlpha = 1.0;
    requestAnimationFrame(animateLobby);
}

initLobbyAnim();
animateLobby();

// SYNTHESIZED SOUNDSCAPE
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
function playSynth(type) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    
    const now = audioCtx.currentTime;
    if (type === 'shoot') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(800, now);
        osc.frequency.exponentialRampToValueAtTime(100, now + 0.1);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
        osc.start(); osc.stop(now + 0.1);
    } else if (type === 'dash') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(200, now);
        osc.frequency.exponentialRampToValueAtTime(800, now + 0.2);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
        osc.start(); osc.stop(now + 0.2);
    } else if (type === 'hit') {
        osc.type = 'square';
        osc.frequency.setValueAtTime(150, now);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.05);
        osc.start(); osc.stop(now + 0.05);
    }
}

// KILL FEED SYSTEM
const killFeed = document.getElementById('kill-feed');
function addKill(attacker, victim, weapon) {
    const feed = document.getElementById('kill-feed');
    if (!feed) return; // Safety check
    const item = document.createElement('div');
    item.className = 'kill-item';
    item.innerHTML = `<span style="color:var(--neon-cyan)">${attacker}</span> <span style="color:#aaa">>></span> ${victim}`;
    feed.appendChild(item);
    setTimeout(() => item.remove(), 5000);
}

// PROCEDURAL SYNTH BGM
let musicInterval = null;
function startBGM() {
    if (musicInterval) clearInterval(musicInterval);
    let step = 0;
    musicInterval = setInterval(() => {
        if (!gameActive) return;
        const now = audioCtx.currentTime;
        
        // 1. Bass Kick
        if (step % 4 === 0) {
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            osc.connect(gain); gain.connect(audioCtx.destination);
            osc.frequency.setValueAtTime(60, now);
            osc.frequency.exponentialRampToValueAtTime(0.01, now + 0.1);
            gain.gain.setValueAtTime(0.2, now);
            gain.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
            osc.start(); osc.stop(now + 0.1);
        }
        
        // 2. Off-beat Snare/Noise
        if (step % 4 === 2) {
            const bufferSize = audioCtx.sampleRate * 0.05;
            const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
            const data = buffer.getChannelData(0);
            for(let i=0; i<bufferSize; i++) data[i] = Math.random() * 2 - 1;
            const source = audioCtx.createBufferSource();
            const gain = audioCtx.createGain();
            source.buffer = buffer;
            source.connect(gain); gain.connect(audioCtx.destination);
            gain.gain.setValueAtTime(0.05, now);
            gain.gain.exponentialRampToValueAtTime(0.01, now + 0.05);
            source.start();
        }
        
        step = (step + 1) % 16;
    }, 150); // 100 BPM approx
}

function loop() { 
    update(); 
    draw(); 
    if (gameActive) drawMinimap();
    requestAnimationFrame(loop); 
}

loop();
