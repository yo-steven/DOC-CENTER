const express = require('express');
const session = require('express-session');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const PASS = process.env.PASS;

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 }
}));

function requireAuth(req, res, next) {
  const pub = ['/login', '/login.html'];
  if (req.session.authenticated) return next();
  if (pub.includes(req.path)) return next();
  if (req.path.startsWith('/api/') && req.path !== '/api/login') {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.redirect('/login');
}

// Login page
app.get('/login', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.post('/login', (req, res) => {
  const { password } = req.body;
  if (password === PASS) {
    req.session.authenticated = true;
    res.redirect('/');
  } else {
    res.redirect('/login?error=1');
  }
});

app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

app.use(requireAuth);
app.use(express.static(path.join(__dirname, 'public')));

// --- API ROUTES ---

const DATA_FILE = path.join(__dirname, 'docs.json');

app.get('/api/docs', (req, res) => {
  try {
    const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    res.json(data);
  } catch (e) {
    console.error('Error reading docs.json:', e.message);
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/docs', (req, res) => {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(req.body, null, 2));
    res.json({ success: true });
  } catch (e) {
    console.error('Error writing docs.json:', e.message);
    res.status(500).json({ error: e.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n🧠 Docs Dashboard running at http://localhost:${PORT}\n`);
});