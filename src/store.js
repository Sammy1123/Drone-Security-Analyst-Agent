// Frame-by-frame index in SQLite (sql.js, so the same file runs in Node and the browser).
const SCHEMA = `
CREATE TABLE frames(id INTEGER PRIMARY KEY, t INTEGER, sortie INTEGER, x REAL, y REAL, alt REAL, heading REAL, battery REAL, caption TEXT);
CREATE TABLE detections(frame_id INTEGER, t INTEGER, entity_id INTEGER, class TEXT, label TEXT, colour TEXT, make TEXT, action TEXT, zone TEXT, x REAL, y REAL);
CREATE TABLE entities(id INTEGER PRIMARY KEY, class TEXT, label TEXT, first_seen INTEGER, last_seen INTEGER, visits INTEGER, sightings INTEGER, last_zone TEXT, confirmed INTEGER);
CREATE TABLE events(t INTEGER, frame_id INTEGER, entity_id INTEGER, kind TEXT, text TEXT);
CREATE TABLE alerts(id INTEGER PRIMARY KEY, t INTEGER, frame_id INTEGER, rule TEXT, severity TEXT, entity_id INTEGER, zone TEXT, title TEXT, reason TEXT, recommend TEXT);
CREATE TABLE coverage(t INTEGER, frame_id INTEGER, zone TEXT, fraction REAL);
CREATE INDEX ix_frames_t ON frames(t);
CREATE INDEX ix_det_t ON detections(t);
CREATE INDEX ix_det_class ON detections(class, t);
CREATE INDEX ix_det_entity ON detections(entity_id, t);
CREATE INDEX ix_cov ON coverage(zone, t);
CREATE VIRTUAL TABLE captions USING fts4(caption);
`;

export class FrameStore {
  constructor(SQL) {
    this.db = new SQL.Database();
    this.db.run(SCHEMA);
    this.cache = {};
  }

  run(sql, params) {
    (this.cache[sql] ??= this.db.prepare(sql)).run(params);
  }

  record({ frame: f, matches, views, merged, events, alerts }) {
    const tel = f.telemetry, t = f.t;
    this.db.run('BEGIN');
    this.run('INSERT INTO frames VALUES(?,?,?,?,?,?,?,?,?)', [f.id, t, tel.sortie ?? 0, tel.x, tel.y, tel.alt, tel.heading ?? 0, tel.battery ?? null, f.caption]);
    this.run('INSERT INTO captions(docid, caption) VALUES(?,?)', [f.id, f.caption]);
    for (const { det, entity: e } of matches) {
      this.run('INSERT INTO detections VALUES(?,?,?,?,?,?,?,?,?,?,?)', [f.id, t, e.id, det.cls, e.label, det.colour, det.make, det.action, det.zone, det.pos[0], det.pos[1]]);
      this.run('INSERT OR REPLACE INTO entities VALUES(?,?,?,?,?,?,?,?,?)', [e.id, e.cls, e.label, e.firstSeen, e.lastSeen, e.visits.length, e.sightings, e.zone, +e.confirmed]);
    }
    for (const { from, to } of merged) {
      for (const table of ['detections', 'events', 'alerts']) this.run(`UPDATE ${table} SET entity_id=? WHERE entity_id=?`, [to, from]);
      this.run('DELETE FROM entities WHERE id=?', [from]);
    }
    for (const v of views) this.run('INSERT INTO coverage VALUES(?,?,?,?)', [t, f.id, v.zone, v.fraction]);
    for (const e of events) this.run('INSERT INTO events VALUES(?,?,?,?,?)', [t, f.id, e.entityId, e.kind, e.text]);
    for (const a of alerts) this.run('INSERT INTO alerts VALUES(?,?,?,?,?,?,?,?,?,?)', [a.id, t, f.id, a.rule, a.severity, a.entityId, a.zone, a.title, a.reason, a.recommend]);
    this.db.run('COMMIT');
  }

  all(sql, params = []) {
    const stmt = this.db.prepare(sql, params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();
    return rows;
  }

  // For model-written SQL: one read-only statement, bounded output.
  select(sql, limit = 60) {
    const q = sql.trim().replace(/;\s*$/, '');
    if (!/^(select|with)\b/i.test(q) || /;|\b(insert|update|delete|drop|alter|create|attach|pragma|replace)\b/i.test(q)) {
      throw new Error('Only a single SELECT statement is allowed.');
    }
    return this.all(`SELECT * FROM (${q}) LIMIT ${limit}`);
  }

  // Frames filtered by any mix of time range, object class, zone and caption text.
  frames({ from, to, cls, zone, text, limit = 1000 } = {}) {
    const where = [], params = [];
    const add = (clause, ...p) => { where.push(clause); params.push(...p); };
    if (from != null) add('f.t >= ?', from);
    if (to != null) add('f.t <= ?', to);
    if (cls || zone) {
      const c = [cls && 'class = ?', zone && 'zone = ?'].filter(Boolean).join(' AND ');
      add(`f.id IN (SELECT frame_id FROM detections WHERE ${c})`, ...[cls, zone].filter(Boolean));
    }
    const words = text?.toLowerCase().match(/[a-z0-9]+/g);
    if (words) add('f.id IN (SELECT docid FROM captions WHERE caption MATCH ?)', words.map((w) => `${w}*`).join(' '));
    return this.all(`SELECT f.* FROM frames f ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY f.t, f.id LIMIT ${limit}`, params);
  }

  // The looks at a zone on either side of a moment.
  looks(zone, t, minFraction = 0.4) {
    const pick = (cmp, dir) => this.all(`SELECT t, frame_id FROM coverage WHERE zone=? AND fraction>=? AND t ${cmp} ? ORDER BY t ${dir} LIMIT 1`, [zone, minFraction, t])[0] ?? null;
    return { before: pick('<=', 'DESC'), after: pick('>', 'ASC') };
  }
}
