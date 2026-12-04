import { createApp } from "./app.js";
import { ConfigError, loadEnv, type Env } from "./config/env.js";

const HOST = "127.0.0.1";

function readConfig(): Env | null {
  try {
    return loadEnv(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    return null;
  }
}

const env = readConfig();

if (env === null) {
  process.exitCode = 1;
} else {
  createApp().listen(env.PORT, HOST, (error) => {
    if (error) {
      console.error(`Không khởi động được server: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    console.log(`API đang nghe tại http://${HOST}:${env.PORT}`);
  });
}
