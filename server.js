require('dotenv').config();
const express = require('express');
const path = require('path');
const { neon } = require('@neondatabase/serverless');

const app = express();
const sql = neon(process.env.DATABASE_URL);
const PORTAL_PASSWORD = process.env.ADMIN_PASSWORD || 'Alvas@123';
const DEFAULT_INSTITUTION = "ALVA'S COLLEGE(AUTONOMOUS)";

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Ensure table and columns exist
async function initDB() {
  await sql`
    CREATE TABLE IF NOT EXISTS students (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      class_name TEXT NOT NULL,
      institution_name TEXT DEFAULT 'ALVA''S COLLEGE(AUTONOMOUS)',
      role_type TEXT DEFAULT 'student',
      attended BOOLEAN DEFAULT FALSE,
      entry_time TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE students ADD COLUMN IF NOT EXISTS entry_time TEXT`;
  await sql`ALTER TABLE students ADD COLUMN IF NOT EXISTS role_type TEXT DEFAULT 'student'`;
  await sql`ALTER TABLE students ADD COLUMN IF NOT EXISTS institution_name TEXT DEFAULT 'ALVA''S COLLEGE(AUTONOMOUS)'`;
}
initDB().catch(console.error);

// Verify portal password
app.post('/api/auth/login', (req, res) => {
  const { password } = req.body || {};
  if (password === PORTAL_PASSWORD) {
    return res.json({ ok: true });
  }
  return res.status(401).json({ error: 'Invalid password' });
});

// Protect API routes behind portal password header
function requireAuth(req, res, next) {
  const token = req.get('x-portal-auth');
  if (token !== PORTAL_PASSWORD) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

function extractDatePart(dtStr) {
  if (!dtStr) return '';
  return String(dtStr).trim().slice(0, 10); // YYYY-MM-DD
}

function normalizeInstitution(val) {
  const cleaned = String(val || '').trim();
  return cleaned || DEFAULT_INSTITUTION;
}

async function findSameDayDuplicate({ name, class_name, institution_name, role_type, entry_time }) {
  const normName = String(name || '').trim().toLowerCase();
  const normClass = String(class_name || '').trim().toLowerCase();
  const normInst = normalizeInstitution(institution_name).toLowerCase();
  const cleanRole = role_type === 'staff' ? 'staff' : 'student';
  const dateKey = extractDatePart(entry_time);

  if (!normName || !dateKey) return null;

  const rows = await sql`
    SELECT id, name, class_name,
           COALESCE(NULLIF(TRIM(institution_name), ''), ${DEFAULT_INSTITUTION}) AS institution_name,
           COALESCE(role_type, 'student') AS role_type,
           attended, entry_time
    FROM students
    WHERE LOWER(TRIM(name)) = ${normName}
      AND LOWER(TRIM(class_name)) = ${normClass}
      AND LOWER(TRIM(COALESCE(NULLIF(TRIM(institution_name), ''), ${DEFAULT_INSTITUTION}))) = ${normInst}
      AND COALESCE(role_type, 'student') = ${cleanRole}
      AND LEFT(COALESCE(entry_time, ''), 10) = ${dateKey}
    LIMIT 1
  `;
  return rows[0] || null;
}

// 1. Get all entries (ordered by attendance date/time, newest first)
app.get('/api/students', requireAuth, async (req, res) => {
  try {
    const dateFilter = (req.query.date || '').trim();
    const institutionFilter = (req.query.institution || '').trim();

    let rows;
    if (dateFilter && institutionFilter) {
      rows = await sql`
        SELECT id, name, class_name,
               COALESCE(NULLIF(TRIM(institution_name), ''), ${DEFAULT_INSTITUTION}) AS institution_name,
               COALESCE(role_type, 'student') AS role_type,
               attended, entry_time
        FROM students
        WHERE LEFT(COALESCE(entry_time, ''), 10) = ${dateFilter}
          AND LOWER(TRIM(COALESCE(NULLIF(TRIM(institution_name), ''), ${DEFAULT_INSTITUTION}))) = ${institutionFilter.toLowerCase()}
        ORDER BY entry_time DESC, id DESC
      `;
    } else if (dateFilter) {
      rows = await sql`
        SELECT id, name, class_name,
               COALESCE(NULLIF(TRIM(institution_name), ''), ${DEFAULT_INSTITUTION}) AS institution_name,
               COALESCE(role_type, 'student') AS role_type,
               attended, entry_time
        FROM students
        WHERE LEFT(COALESCE(entry_time, ''), 10) = ${dateFilter}
        ORDER BY entry_time DESC, id DESC
      `;
    } else if (institutionFilter) {
      rows = await sql`
        SELECT id, name, class_name,
               COALESCE(NULLIF(TRIM(institution_name), ''), ${DEFAULT_INSTITUTION}) AS institution_name,
               COALESCE(role_type, 'student') AS role_type,
               attended, entry_time
        FROM students
        WHERE LOWER(TRIM(COALESCE(NULLIF(TRIM(institution_name), ''), ${DEFAULT_INSTITUTION}))) = ${institutionFilter.toLowerCase()}
        ORDER BY entry_time DESC, id DESC
      `;
    } else {
      rows = await sql`
        SELECT id, name, class_name,
               COALESCE(NULLIF(TRIM(institution_name), ''), ${DEFAULT_INSTITUTION}) AS institution_name,
               COALESCE(role_type, 'student') AS role_type,
               attended, entry_time
        FROM students
        ORDER BY entry_time DESC, id DESC
      `;
    }

    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 2. Check for matching/similar names (e.g. "pratheek" matches "Pratheeksha")
app.get('/api/students/check', requireAuth, async (req, res) => {
  try {
    const name = (req.query.name || '').trim();
    if (!name) return res.json([]);
    const pattern = `%${name.toLowerCase()}%`;
    const rows = await sql`
      SELECT id, name, class_name,
             COALESCE(NULLIF(TRIM(institution_name), ''), ${DEFAULT_INSTITUTION}) AS institution_name,
             COALESCE(role_type, 'student') AS role_type,
             attended, entry_time
      FROM students
      WHERE LOWER(name) LIKE ${pattern}
      ORDER BY
        CASE WHEN LOWER(name) LIKE ${name.toLowerCase() + '%'} THEN 0 ELSE 1 END,
        entry_time DESC,
        id DESC
    `;
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. Add a new entry (blocks duplicate on the same day)
app.post('/api/students', requireAuth, async (req, res) => {
  try {
    const { name, class_name, institution_name, role_type, attended, entry_time } = req.body;
    const cleanName = String(name || '').trim();
    const cleanClass = String(class_name || '').trim();
    const cleanInstitution = normalizeInstitution(institution_name);
    const cleanRole = role_type === 'staff' ? 'staff' : 'student';
    const cleanTime = String(entry_time || '').trim();

    if (!cleanName || !cleanClass || !cleanTime) {
      return res.status(400).json({ error: 'Name, Class/Dept, and Date & Time are required.' });
    }

    const existingSameDay = await findSameDayDuplicate({
      name: cleanName,
      class_name: cleanClass,
      institution_name: cleanInstitution,
      role_type: cleanRole,
      entry_time: cleanTime
    });

    if (existingSameDay) {
      return res.status(409).json({
        error: 'Duplicate entry on the same day is not allowed.',
        existing: existingSameDay
      });
    }

    const [student] = await sql`
      INSERT INTO students (name, class_name, institution_name, role_type, attended, entry_time)
      VALUES (${cleanName}, ${cleanClass}, ${cleanInstitution}, ${cleanRole}, ${Boolean(attended)}, ${cleanTime})
      RETURNING *
    `;
    res.status(201).json(student);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. Bulk upload entries (skips or updates same-day duplicates)
app.post('/api/students/bulk', requireAuth, async (req, res) => {
  try {
    const { entries, onDuplicate = 'skip' } = req.body || {};
    if (!Array.isArray(entries) || entries.length === 0) {
      return res.status(400).json({ error: 'No bulk entries provided.' });
    }

    let added = 0;
    let updated = 0;
    let skipped = 0;
    const errors = [];

    for (let i = 0; i < entries.length; i++) {
      const item = entries[i] || {};
      const cleanName = String(item.name || '').trim();
      const cleanClass = String(item.class_name || '').trim();
      const cleanInstitution = normalizeInstitution(item.institution_name);
      const cleanRole = item.role_type === 'staff' ? 'staff' : 'student';
      const cleanTime = String(item.entry_time || '').trim();
      const isAttended = Boolean(item.attended);

      if (!cleanName || !cleanClass || !cleanTime) {
        errors.push({ row: i + 1, name: cleanName || '(blank)', reason: 'Missing name, class/dept, or date/time' });
        continue;
      }

      const existingSameDay = await findSameDayDuplicate({
        name: cleanName,
        class_name: cleanClass,
        institution_name: cleanInstitution,
        role_type: cleanRole,
        entry_time: cleanTime
      });

      if (existingSameDay) {
        if (onDuplicate === 'update') {
          await sql`
            UPDATE students
            SET attended = ${isAttended},
                entry_time = ${cleanTime},
                institution_name = ${cleanInstitution}
            WHERE id = ${existingSameDay.id}
          `;
          updated++;
        } else {
          skipped++;
        }
        continue;
      }

      await sql`
        INSERT INTO students (name, class_name, institution_name, role_type, attended, entry_time)
        VALUES (${cleanName}, ${cleanClass}, ${cleanInstitution}, ${cleanRole}, ${isAttended}, ${cleanTime})
      `;
      added++;
    }

    res.json({ added, updated, skipped, errors });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Mark an existing matching record as attended
app.patch('/api/students/:id/attend', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { attended, entry_time } = req.body;
    const [updated] = await sql`
      UPDATE students
      SET attended = ${Boolean(attended)},
          entry_time = COALESCE(NULLIF(${entry_time || ''}, ''), entry_time)
      WHERE id = ${id}
      RETURNING *
    `;
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 6. Full Edit of an existing record (prevents creating a same-day duplicate with another row)
app.put('/api/students/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, class_name, institution_name, role_type, attended, entry_time } = req.body;
    const cleanName = String(name || '').trim();
    const cleanClass = String(class_name || '').trim();
    const cleanInstitution = normalizeInstitution(institution_name);
    const cleanRole = role_type === 'staff' ? 'staff' : 'student';
    const cleanTime = String(entry_time || '').trim();

    if (!cleanName || !cleanClass || !cleanTime) {
      return res.status(400).json({ error: 'Name, Class/Dept, and Date & Time are required.' });
    }

    const existingSameDay = await findSameDayDuplicate({
      name: cleanName,
      class_name: cleanClass,
      institution_name: cleanInstitution,
      role_type: cleanRole,
      entry_time: cleanTime
    });

    if (existingSameDay && String(existingSameDay.id) !== String(id)) {
      return res.status(409).json({
        error: 'Another entry already exists for this person on the selected day.',
        existing: existingSameDay
      });
    }

    const [updated] = await sql`
      UPDATE students
      SET name = ${cleanName},
          class_name = ${cleanClass},
          institution_name = ${cleanInstitution},
          role_type = ${cleanRole},
          attended = ${Boolean(attended)},
          entry_time = ${cleanTime}
      WHERE id = ${id}
      RETURNING *
    `;
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

if (process.env.NODE_ENV !== 'production') {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
}

module.exports = app;