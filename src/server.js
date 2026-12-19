import { createApp } from "./app.js";
import { settings } from "./shared/config.js";
import { connectMongo, getDbStatus } from "./shared/db/mongo.js";

const app = createApp();

await connectMongo();
const dbStatus = getDbStatus();
console.log(
  `VoltRoute Storage Mode: ${dbStatus.storage_mode} (db=${dbStatus.database})${
    dbStatus.last_error ? ` — ${dbStatus.last_error}` : ""
  }`
);

app.listen(settings.port, () => {
  console.log(`VoltRoute Node.js/Express API running on http://127.0.0.1:${settings.port}`);
});
