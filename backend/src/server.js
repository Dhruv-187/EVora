import { createApp } from "./app.js";
import { settings } from "./shared/config.js";

const app = createApp();

app.listen(settings.port, () => {
  console.log(`VoltRoute Node.js/Express API running on http://127.0.0.1:${settings.port}`);
});
