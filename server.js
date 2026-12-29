// ============================================
// Vexor Developer Panel - Backend Server
// ไฟล์นี้คือ "ฐานข้อมูล + ระบบ IP + ตัวนับเวลา"
// รันด้วย: node server.js (ต้องมี Node.js + express)
// ============================================
const express = require('express');
const fs = require('fs');
const path = require('path');
const app = express();

app.use(express.json());
app.use(express.static('public'));

const DB_FILE = path.join(__dirname, 'db.json');

// ---------- ฐานข้อมูล (JSON) ----------
function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    const init = { keys: [], ips: {} };
    fs.writeFileSync(DB_FILE, JSON.stringify(init, null, 2));
    return init;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}
function saveDB(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

// ---------- ล็อกอิน (Vexor / Vexor) ----------
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  if (username === 'Vexor' && password === 'Vexor')
    res.json({ ok: true, token: 'vexor-admin' });
  else
    res.status(401).json({ ok: false, error: 'ชื่อหรือรหัสผ่านไม่ถูกต้อง' });
});

function auth(req, res, next) {
  if (req.headers['authorization'] === 'vexor-admin') next();
  else res.status(401).json({ ok: false, error: 'Unauthorized' });
}

// ---------- สร้างคีย์ (สุ่มไม่ซ้ำ + ใส่จำนวนวันเอง) ----------
app.post('/api/keys/create', auth, (req, res) => {
  const { days, count } = req.body;
  const db = loadDB();
  const created = [];

  for (let i = 0; i < count; i++) {
    let key;
    do {
      key = 'VX-' + Math.random().toString(36).slice(2, 10).toUpperCase()
                + '-' + Math.random().toString(36).slice(2, 10).toUpperCase();
    } while (db.keys.some(k => k.key === key));

    db.keys.push({
      key,
      days: Number(days),
      createdAt: Date.now(),
      activated: false,
      activatedAt: null,
      expiresAt: null,
      lockedIp: null,
      ipHistory: []
    });
    created.push(key);
  }
  saveDB(db);
  res.json({ ok: true, keys: created });
});

// ---------- ดูรายการคีย์ทั้งหมด ----------
app.get('/api/keys', auth, (req, res) => {
  const db = loadDB();
  const now = Date.now();
  const keys = db.keys.map(k => ({
    ...k,
    remainingMs: k.expiresAt ? Math.max(0, k.expiresAt - now) : null
  }));
  res.json({ ok: true, keys });
});

// ---------- ลบคีย์ ----------
app.delete('/api/keys/:key', auth, (req, res) => {
  const db = loadDB();
  db.keys = db.keys.filter(k => k.key !== req.params.key);
  saveDB(db);
  res.json({ ok: true });
});

// ============================================
// จุดสำคัญ: สคริปต์เรียก這裡เพื่อยืนยันคีย์
// - ครั้งแรก: เริ่มนับเวลา + ล็อก IP
// - ครั้งถัดไป: ตรวจว่า IP ตรงไหม + คีย์หมดอายุหรือยัง
// - นับเวลาต่อแม้ปิดเกม (เพราะ expiresAt เป็น absolute)
// ============================================
app.post('/api/script/check', (req, res) => {
  const { key, ip } = req.body;
  if (!key || !ip) return res.status(400).json({ ok: false, error: 'Missing key or ip' });

  const db = loadDB();
  const k = db.keys.find(x => x.key === key);
  if (!k) return res.json({ ok: false, error: 'ไม่พบคีย์นี้' });

  // ครั้งแรกที่ใช้งาน → activate + lock IP + เริ่มนับเวลา
  if (!k.activated) {
    k.activated = true;
    k.activatedAt = Date.now();
    k.expiresAt = Date.now() + k.days * 86400000;
    k.lockedIp = ip;
    k.ipHistory.push(ip);
    if (!db.ips[ip]) db.ips[ip] = { lastSeen: 0, count: 0 };
    db.ips[ip].lastSeen = Date.now();
    db.ips[ip].count++;
    saveDB(db);
    return res.json({
      ok: true, status: 'activated',
      lockedIp: ip, remainingMs: k.expiresAt - Date.now()
    });
  }

  // IP ไม่ตรง → ปฏิเสธ
  if (k.lockedIp !== ip)
    return res.json({ ok: false, error: 'คีย์ถูกล็อกกับ IP อื่น', lockedIp: k.lockedIp });

  // หมดอายุ
  if (Date.now() > k.expiresAt)
    return res.json({ ok: false, error: 'คีย์หมดอายุแล้ว' });

  // อัปเดตสถิติการรัน
  if (!db.ips[ip]) db.ips[ip] = { lastSeen: 0, count: 0 };
  db.ips[ip].lastSeen = Date.now();
  db.ips[ip].count++;
  saveDB(db);

  res.json({
    ok: true, status: 'active',
    lockedIp: k.lockedIp, remainingMs: k.expiresAt - Date.now()
  });
});

// ---------- สถิติสด (นับคน/IP ที่กำลังรัน) ----------
app.get('/api/stats', auth, (req, res) => {
  const db = loadDB();
  const now = Date.now();
  const activeIps = [];
  for (const [ip, data] of Object.entries(db.ips)) {
    // ถือว่า "กำลังรัน" ถ้า heartbeat ภายใน 60 วินาที
    if (now - data.lastSeen < 60000)
      activeIps.push({ ip, lastSeen: data.lastSeen, count: data.count });
  }
  res.json({
    ok: true,
    activeIps,
    totalUsers: activeIps.length,
    serverTime: now
  });
});

app.listen(3000, () => console.log('✅ Vexor Panel: http://localhost:3000'));
