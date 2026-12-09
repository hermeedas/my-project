import { defineConfig } from "drizzle-kit";
import { config } from "dotenv";

// Load local development environment variables.
// Drizzle Kit runs outside Next.js, so .env.local must be loaded explicitly.
config({ path: ".env.local" });

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
throw new Error(
"DATABASE_URL is required — set DATABASE_URL in .env.local, then run: npx drizzle-kit migrate"
);
}

export default defineConfig({
dialect: "postgresql",
schema: "./src/db/schema.ts",
dbCredentials: {
url: databaseUrl,
},
});
