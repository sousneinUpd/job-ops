import type Database from "better-sqlite3";
import { installTaskQueue } from "./queue";

// Also used by standalone launchers that do not run the full migration script.
export function installAgentTables(db: Database.Database) {
  installTaskQueue(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS local_agent_profiles (
      tenant TEXT NOT NULL, user TEXT NOT NULL, profile TEXT NOT NULL,
      schedule TEXT NOT NULL, configured_at INTEGER NOT NULL,
      PRIMARY KEY (tenant,user,profile)
    );
    CREATE TABLE IF NOT EXISTS local_agent_models (
      tenant TEXT NOT NULL, user TEXT NOT NULL, profile TEXT NOT NULL,
      choices TEXT NOT NULL, PRIMARY KEY (tenant,user,profile)
    );
    CREATE TABLE IF NOT EXISTS local_discovery_settings (
      tenant TEXT NOT NULL, user TEXT NOT NULL, profile TEXT NOT NULL,
      config TEXT NOT NULL, PRIMARY KEY (tenant,user,profile)
    );
    CREATE TABLE IF NOT EXISTS local_discovery_views (
      tenant TEXT NOT NULL, user TEXT NOT NULL, profile TEXT NOT NULL,
      job_key TEXT NOT NULL, viewed_at INTEGER NOT NULL,
      PRIMARY KEY (tenant,user,profile,job_key)
    );
    CREATE TABLE IF NOT EXISTS local_discovery (
      tenant TEXT NOT NULL, user TEXT NOT NULL, profile TEXT NOT NULL,
      snapshot TEXT NOT NULL, PRIMARY KEY (tenant,user,profile)
    );
    CREATE TABLE IF NOT EXISTS local_agent_results (
      run_id INTEGER PRIMARY KEY REFERENCES local_task_queue_runs(id) ON DELETE CASCADE,
      summary TEXT NOT NULL
    );
  `);
}
