import { config } from "../src/config.ts";
import { connection, migrate } from "../src/db/client.ts";

const db = await connection();
const applied = await migrate(db);
console.log(`Database schema "${config.databaseSchema}": ${applied.length ? `applied ${applied.join(", ")}` : "already up to date"}`);
await db.close();
