// Băm mật khẩu bằng Argon2id của node:crypto, lưu dạng chuỗi PHC trong users.password_hash.
import { argon2, randomBytes, timingSafeEqual } from "node:crypto";

const MEMORY_KIB = 19_456;
const PASSES = 2;
const PARALLELISM = 1;
const SALT_BYTES = 16;
const TAG_BYTES = 32;

// Giới hạn khi đọc chuỗi đã lưu, để một chuỗi hỏng không ép tiến trình dùng quá nhiều tài nguyên.
const MAX_MEMORY_KIB = 65_536;
const MAX_PASSES = 10;
const MAX_PARALLELISM = 4;

// Muối dài 8 đến 64 byte, tag đúng 32 byte, base64 không có ký tự đệm.
const PHC_PATTERN =
  /^\$argon2id\$v=19\$m=([1-9]\d{0,5}),t=([1-9]\d?),p=([1-9])\$([A-Za-z0-9+/]{11,86})\$([A-Za-z0-9+/]{43})$/;

interface Cost {
  memory: number;
  passes: number;
  parallelism: number;
}

interface StoredHash extends Cost {
  salt: Buffer;
  tag: Buffer;
}

function derive(password: string, salt: Buffer, cost: Cost): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      "argon2id",
      { message: password, nonce: salt, tagLength: TAG_BYTES, ...cost },
      (error, tag) => (error ? reject(error) : resolve(tag)),
    );
  });
}

const encodeBase64 = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");

// Buffer.from bỏ qua dữ liệu thừa, nên mã hóa lại để chắc chuỗi ở đúng dạng chuẩn.
function decodeBase64(value: string): Buffer | null {
  const bytes = Buffer.from(value, "base64");
  return encodeBase64(bytes) === value ? bytes : null;
}

function parseHash(storedHash: string): StoredHash | null {
  const match = PHC_PATTERN.exec(storedHash);
  if (!match) return null;
  const [, m, t, p, encodedSalt, encodedTag] = match as unknown as string[];

  const memory = Number(m);
  const passes = Number(t);
  const parallelism = Number(p);
  if (memory < 8 * parallelism || memory > MAX_MEMORY_KIB) return null;
  if (passes > MAX_PASSES || parallelism > MAX_PARALLELISM) return null;

  const salt = decodeBase64(encodedSalt!);
  const tag = decodeBase64(encodedTag!);
  if (!salt || !tag) return null;
  return { memory, passes, parallelism, salt, tag };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const tag = await derive(password, salt, {
    memory: MEMORY_KIB,
    passes: PASSES,
    parallelism: PARALLELISM,
  });
  return `$argon2id$v=19$m=${MEMORY_KIB},t=${PASSES},p=${PARALLELISM}$${encodeBase64(salt)}$${encodeBase64(tag)}`;
}

// Chuỗi băm hỏng hoặc ngoài giới hạn trả false. Lỗi của chính phép băm vẫn được ném ra.
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const stored = parseHash(storedHash);
  if (!stored) return false;
  const { salt, tag, ...cost } = stored;
  return timingSafeEqual(await derive(password, salt, cost), tag);
}
