import { createApp } from "./app.js";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 3000;

function parsePort(raw: string | undefined): number | null {
  if (raw === undefined) return DEFAULT_PORT;
  if (!/^\d+$/.test(raw)) return null;

  const port = Number(raw);
  return port >= 1 && port <= 65535 ? port : null;
}

const port = parsePort(process.env.PORT);

if (port === null) {
  console.error("PORT phải là số nguyên từ 1 đến 65535.");
  process.exitCode = 1;
} else {
  createApp().listen(port, HOST, (error) => {
    if (error) {
      console.error(`Không khởi động được server: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    console.log(`API đang nghe tại http://${HOST}:${port}`);
  });
}
