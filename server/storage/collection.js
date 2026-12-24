/**
 * A small async document store with two backends:
 *  - Postgres (DATABASE_URL set): one table per collection, documents in a jsonb column.
 *  - JSON files (default, local dev): the same files AppLens used before, e.g. data/monitoring/monitors.json.
 *
 * File mode is single-process only; run separate web/worker processes with Postgres.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { query, transaction, usePostgres } from "./postgres.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, "..", "..", "data");

/* ---------- JSON file backend ---------- */

function readFile(file) {
  const p = path.join(DATA_DIR, file);
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) ?? {};
  } catch {
    return {};
  }
}

function writeFile(file, data) {
  const p = path.join(DATA_DIR, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, p);
}

const clone = (v) => (v == null ? v : structuredClone(v));

/**
 * @param {string} table  Postgres table name
 * @param {object} opts
 * @param {string} opts.file       JSON file (relative to data/) for file mode
 * @param {string} opts.key        array key inside that file
 * @param {string} [opts.idField]  document id field (default "id")
 * @param {string} [opts.parentField]
 * @param {string} [opts.userField]
 * @param {string} opts.sortField  ISO timestamp field used for ordering
 * @param {string[]} [opts.lookupFields]  fields allowed in findOne()
 */
export function collection(table, opts) {
  const { file, key, idField = "id", parentField = null, userField = null, sortField, lookupFields = [] } = opts;
  const idOf = (d) => String(d[idField]);
  const sortOf = (d) => d[sortField] ?? new Date().toISOString();

  const fileApi = {
    async get(id) {
      return clone((readFile(file)[key] ?? []).find((d) => idOf(d) === String(id)) ?? null);
    },
    async list({ userId, parentId, limit, order = "desc", since } = {}) {
      let docs = readFile(file)[key] ?? [];
      if (userId && userField) docs = docs.filter((d) => !d[userField] || d[userField] === userId);
      if (parentId !== undefined && parentField) docs = docs.filter((d) => d[parentField] === parentId);
      if (since) docs = docs.filter((d) => String(sortOf(d)) >= since);
      docs = [...docs].sort((a, b) => String(sortOf(a)).localeCompare(String(sortOf(b))));
      if (order === "desc") docs.reverse();
      return clone(limit ? docs.slice(0, limit) : docs);
    },
    async findOne(field, value) {
      if (!lookupFields.includes(field)) throw new Error(`Lookup on ${field} is not allowed.`);
      return clone((readFile(file)[key] ?? []).find((d) => d[field] === value) ?? null);
    },
    async insert(doc) {
      const data = readFile(file);
      data[key] = [...(data[key] ?? []), doc];
      writeFile(file, data);
      return clone(doc);
    },
    /** patch: object or (current) => object. Atomic within this process (no await between read and write). */
    async update(id, patch) {
      const data = readFile(file);
      const doc = (data[key] ?? []).find((d) => idOf(d) === String(id));
      if (!doc) return null;
      Object.assign(doc, typeof patch === "function" ? patch(clone(doc)) : patch);
      writeFile(file, data);
      return clone(doc);
    },
    async remove(id) {
      const data = readFile(file);
      const before = (data[key] ?? []).length;
      data[key] = (data[key] ?? []).filter((d) => idOf(d) !== String(id));
      writeFile(file, data);
      return data[key].length < before;
    },
    /** Remove documents by ids or by parent; returns the removed documents. */
    async removeMany({ ids, parentId, before } = {}) {
      const data = readFile(file);
      const idSet = ids ? new Set(ids.map(String)) : null;
      const removed = [];
      data[key] = (data[key] ?? []).filter((d) => {
        const hit =
          (idSet && idSet.has(idOf(d))) ||
          (parentId !== undefined && parentField && d[parentField] === parentId) ||
          (before && String(sortOf(d)) < before);
        if (hit) removed.push(d);
        return !hit;
      });
      if (removed.length) writeFile(file, data);
      return removed;
    },
  };

  const cols = (doc) => [
    idOf(doc),
    parentField ? doc[parentField] ?? null : null,
    userField ? doc[userField] ?? null : null,
    sortOf(doc),
    JSON.stringify(doc),
  ];

  const pgApi = {
    async get(id) {
      const { rows } = await query(`SELECT data FROM ${table} WHERE id = $1`, [String(id)]);
      return rows[0]?.data ?? null;
    },
    async list({ userId, parentId, limit, order = "desc", since } = {}) {
      const where = [];
      const params = [];
      if (userId && userField) {
        params.push(userId);
        where.push(`(user_id IS NULL OR user_id = $${params.length})`);
      }
      if (parentId !== undefined && parentField) {
        params.push(parentId);
        where.push(`parent_id = $${params.length}`);
      }
      if (since) {
        params.push(since);
        where.push(`sort_at >= $${params.length}`);
      }
      let sql = `SELECT data FROM ${table}`;
      if (where.length) sql += ` WHERE ${where.join(" AND ")}`;
      sql += ` ORDER BY sort_at ${order === "asc" ? "ASC" : "DESC"}`;
      if (limit) {
        params.push(Number(limit));
        sql += ` LIMIT $${params.length}`;
      }
      const { rows } = await query(sql, params);
      return rows.map((r) => r.data);
    },
    async findOne(field, value) {
      if (!lookupFields.includes(field)) throw new Error(`Lookup on ${field} is not allowed.`);
      const { rows } = await query(`SELECT data FROM ${table} WHERE data->>$1 = $2 LIMIT 1`, [field, String(value)]);
      return rows[0]?.data ?? null;
    },
    async insert(doc) {
      try {
        await query(
          `INSERT INTO ${table} (id, parent_id, user_id, sort_at, data) VALUES ($1, $2, $3, $4, $5)`,
          cols(doc),
        );
      } catch (err) {
        if (err.code === "23505") throw new Error("That value is already taken.");
        throw err;
      }
      return doc;
    },
    async update(id, patch) {
      return transaction(async (client) => {
        const { rows } = await client.query(`SELECT data FROM ${table} WHERE id = $1 FOR UPDATE`, [String(id)]);
        if (!rows[0]) return null;
        const doc = rows[0].data;
        Object.assign(doc, typeof patch === "function" ? patch(structuredClone(doc)) : patch);
        const [, parent, user, sortAt, json] = cols(doc);
        try {
          await client.query(
            `UPDATE ${table} SET parent_id = $2, user_id = $3, sort_at = $4, data = $5 WHERE id = $1`,
            [String(id), parent, user, sortAt, json],
          );
        } catch (err) {
          if (err.code === "23505") throw new Error("That value is already taken.");
          throw err;
        }
        return doc;
      });
    },
    async remove(id) {
      const { rowCount } = await query(`DELETE FROM ${table} WHERE id = $1`, [String(id)]);
      return rowCount > 0;
    },
    async removeMany({ ids, parentId, before } = {}) {
      const where = [];
      const params = [];
      if (ids) {
        params.push(ids.map(String));
        where.push(`id = ANY($${params.length})`);
      }
      if (parentId !== undefined && parentField) {
        params.push(parentId);
        where.push(`parent_id = $${params.length}`);
      }
      if (before) {
        params.push(before);
        where.push(`sort_at < $${params.length}`);
      }
      if (!where.length) return [];
      const { rows } = await query(`DELETE FROM ${table} WHERE ${where.join(" OR ")} RETURNING data`, params);
      return rows.map((r) => r.data);
    },
  };

  // Pick the backend per call so tests/scripts can set DATABASE_URL before first use.
  const api = {};
  for (const name of Object.keys(fileApi)) {
    api[name] = (...args) => (usePostgres() ? pgApi : fileApi)[name](...args);
  }
  api.table = table;
  api.config = opts;
  return api;
}
