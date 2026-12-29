/**
 * One-time copy of local JSON data and screenshots (data/) into Postgres.
 *
 *   DATABASE_URL=postgres://... npm run db:import
 *
 * Safe to re-run: existing rows and images are left as they are.
 */
import fs from "fs";
import path from "path";
import { monitorCollection, monitorRunCollection } from "../monitoring/store.js";
import { testCollection, testRunCollection } from "../nlTests/store.js";
import { shareCollection } from "../shares/store.js";
import { ciBatchCollection, ciTokenCollection } from "../ci/store.js";
import { statusCheckCollection, statusPageCollection } from "../status/store.js";
import { exploreRunCollection } from "../explore/store.js";
import { DATA_DIR } from "./collection.js";
import { closePostgres, ensureSchema, query, usePostgres } from "./postgres.js";
import { isValidKey, putBlob } from "./blobs.js";

if (!usePostgres()) {
  console.error("Set DATABASE_URL to the Postgres database to import into.");
  process.exit(1);
}

await ensureSchema();

const collections = [
  monitorCollection,
  monitorRunCollection,
  testCollection,
  testRunCollection,
  shareCollection,
  ciTokenCollection,
  ciBatchCollection,
  statusPageCollection,
  statusCheckCollection,
  exploreRunCollection,
];
let docs = 0;
let skipped = 0;

for (const c of collections) {
  const { file, key, idField = "id" } = c.config;
  const p = path.join(DATA_DIR, file);
  if (!fs.existsSync(p)) continue;
  let list = [];
  try {
    list = JSON.parse(fs.readFileSync(p, "utf8"))[key] ?? [];
  } catch {
    console.warn(`Skipping unreadable ${file}`);
    continue;
  }
  for (const doc of list) {
    if (!doc?.[idField]) continue;
    if (await c.get(doc[idField])) {
      skipped += 1;
      continue;
    }
    try {
      await c.insert(doc);
      docs += 1;
    } catch (err) {
      console.warn(`Could not import ${c.table} ${doc[idField]}: ${err.message}`);
    }
  }
}

let images = 0;
for (const area of ["monitoring", "nl-tests", "explore"]) {
  const root = path.join(DATA_DIR, area);
  if (!fs.existsSync(root)) continue;
  for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(root, dir.name))) {
      const key = `${area}/${dir.name}/${f}`;
      if (!isValidKey(key)) continue;
      const { rows } = await query("SELECT 1 FROM blobs WHERE key = $1", [key]);
      if (rows.length) continue;
      await putBlob(key, fs.readFileSync(path.join(root, dir.name, f)));
      images += 1;
    }
  }
}

console.log(`Imported ${docs} records and ${images} images (${skipped} records already present).`);
await closePostgres();
