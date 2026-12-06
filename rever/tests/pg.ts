// Postgres אמיתי בתוך הבדיקות (pglite = Postgres ב-WASM): כל המיגרציות, עם תפקידי Supabase מדומים
import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";

export async function freshPg() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema if not exists storage; create table if not exists storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);`);
  const dir = new URL("../supabase/migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(f, dir), "utf8"));
  return db;
}
