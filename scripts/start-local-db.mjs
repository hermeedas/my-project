import EmbeddedPostgres from "embedded-postgres";
import { existsSync, mkdirSync } from "fs";

const dataDir = "/tmp/pgtest";
if (!existsSync(dataDir)) {
  mkdirSync(dataDir, { recursive: true });
}

const pg = new EmbeddedPostgres({
  port: 5433,
  databaseDir: dataDir,
  user: "postgres",
  password: "postgres",
  initialDatabase: "postgres",
  persistent: true,
});

try {
  if (!existsSync(`${dataDir}/PG_VERSION`)) {
    await pg.initialise();
  }
  await pg.start();
  console.log("PostgreSQL server running on port 5433");
} catch (err) {
  console.log("Init or start:", err?.message || err);
}

// Keep process alive
setInterval(() => {}, 1000 * 60);
