function uploadWhere({ guestId, from, until } = {}) {
  const clauses = ["m.status = 'uploaded'"]; const values = [];
  if (guestId) { values.push(guestId); clauses.push(`m.guest_id = $${values.length}`); }
  if (from) { values.push(from); clauses.push(`m.created_at >= $${values.length}`); }
  if (until) { values.push(until); clauses.push(`m.created_at < $${values.length}`); }
  return { where: clauses.join(' AND '), values };
}
const numeric = row => ({ ...row, ...(row.files !== undefined ? { files: Number(row.files) } : {}), ...(row.photos !== undefined ? { photos: Number(row.photos) } : {}), ...(row.videos !== undefined ? { videos: Number(row.videos) } : {}), ...(row.bytes !== undefined ? { bytes: Number(row.bytes) } : {}), ...(row.size_bytes !== undefined ? { size_bytes: Number(row.size_bytes) } : {}) });
export function createAdminStore(pool) {
  return {
    async createAdminSession({ tokenHash, username, credentialVersion, expiresAt }) {
      await pool.query('DELETE FROM walima_admin_sessions WHERE expires_at <= now()');
      await pool.query('INSERT INTO walima_admin_sessions (token_hash, username, credential_version, expires_at) VALUES ($1,$2,$3,$4)', [tokenHash, username, credentialVersion, expiresAt]);
    },
    async findAdminSession(tokenHash, username, credentialVersion) {
      return (await pool.query('SELECT username, expires_at FROM walima_admin_sessions WHERE token_hash=$1 AND username=$2 AND credential_version=$3 AND expires_at > now()', [tokenHash, username, credentialVersion])).rows[0] || null;
    },
    async deleteAdminSession(tokenHash) { await pool.query('DELETE FROM walima_admin_sessions WHERE token_hash=$1', [tokenHash]); },
    async adminSummary(filters) {
      const { where, values } = uploadWhere(filters);
      const result = await pool.query(`SELECT COUNT(*) AS files, COUNT(DISTINCT m.guest_id) AS uploaders, COALESCE(SUM(m.size_bytes),0) AS bytes, COALESCE(SUM(CASE WHEN m.content_type LIKE 'image/%' THEN 1 ELSE 0 END),0) AS photos, COALESCE(SUM(CASE WHEN m.content_type LIKE 'video/%' THEN 1 ELSE 0 END),0) AS videos FROM walima_media_uploads m WHERE ${where}`, values);
      return { ...numeric(result.rows[0]), uploaders: Number(result.rows[0].uploaders) };
    },
    async adminLeaderboard({ limit, offset, ...filters }) {
      const { where, values } = uploadWhere(filters);
      const total = (await pool.query(`SELECT COUNT(DISTINCT m.guest_id) AS total FROM walima_media_uploads m WHERE ${where}`, values)).rows[0].total;
      const result = await pool.query(`SELECT g.id, g.name, g.relation, COUNT(*) AS files, COALESCE(SUM(CASE WHEN m.content_type LIKE 'image/%' THEN 1 ELSE 0 END),0) AS photos, COALESCE(SUM(CASE WHEN m.content_type LIKE 'video/%' THEN 1 ELSE 0 END),0) AS videos, MAX(m.created_at) AS latest_upload FROM walima_media_uploads m JOIN walima_guest_submissions g ON g.id=m.guest_id WHERE ${where} GROUP BY g.id,g.name,g.relation ORDER BY files DESC,g.name ASC,g.id ASC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, limit, offset]);
      return { items: result.rows.map(numeric), total: Number(total) };
    },
    async adminUploaders() {
      return (await pool.query("SELECT g.id,g.name,g.relation,COUNT(*) AS files FROM walima_guest_submissions g JOIN walima_media_uploads m ON m.guest_id=g.id WHERE m.status='uploaded' GROUP BY g.id,g.name,g.relation ORDER BY g.name,g.id LIMIT 1000")).rows.map(numeric);
    },
    async adminMedia({ limit, offset, ...filters }) {
      const { where, values } = uploadWhere(filters);
      const total = (await pool.query(`SELECT COUNT(*) AS total FROM walima_media_uploads m WHERE ${where}`, values)).rows[0].total;
      const result = await pool.query(`SELECT m.id,m.guest_id,m.original_name,m.content_type,m.size_bytes,m.created_at,g.name AS guest_name,g.relation FROM walima_media_uploads m JOIN walima_guest_submissions g ON g.id=m.guest_id WHERE ${where} ORDER BY m.created_at DESC,m.id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, limit, offset]);
      return { items: result.rows.map(numeric), total: Number(total) };
    },
    async adminMediaFile(id) {
      return (await pool.query("SELECT id,object_name,original_name,content_type,size_bytes FROM walima_media_uploads WHERE id=$1 AND status='uploaded'", [id])).rows[0] || null;
    },
  };
}
