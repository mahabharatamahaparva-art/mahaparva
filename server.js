const EXPECTED_PASSWORD = process.env.PASSWORD || 'Alvas@123';

function getExpectedToken() {
  return crypto.createHash('sha256').update(`lock:${EXPECTED_PASSWORD}`).digest('hex');
}

function requireAuth(req, res, next) {
  const expectedToken = getExpectedToken();
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token || token.length !== expectedToken.length) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const isValid = crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expectedToken));
  if (!isValid) {
    return res.status(401).json({ error: 'Invalid password' });
  }

  next();
}

app.post('/api/login', (req, res) => {
  const { password } = req.body || {};

  if (typeof password !== 'string' || password !== EXPECTED_PASSWORD) {
    return res.status(401).json({ error: 'Incorrect password' });
  }

  return res.json({ ok: true, token: getExpectedToken() });
});