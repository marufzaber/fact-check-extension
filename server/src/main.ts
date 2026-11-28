import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";

const config = loadConfig();
const server = Bun.serve({ port: config.port, fetch: createApp(config) });
console.log(`fact-check server listening on port ${server.port}`);
