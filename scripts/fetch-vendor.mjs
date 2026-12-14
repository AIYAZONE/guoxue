// 下载 supabase-js UMD 产物到 shared/vendor/（入库，保证无打包器直接 <script src> 可用）
//   npm run vendor
// 源地址可用 SUPABASE_JS_URL 覆盖（境内网络见 README「账号与同步」的镜像兜底命令）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'shared', 'vendor', 'supabase-js@2.js');

const SRC =
  process.env.SUPABASE_JS_URL ||
  'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.js';

const MIN_BYTES = 50 * 1024;

async function main() {
  console.log(`下载 supabase-js → ${SRC}`);
  const res = await fetch(SRC, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);

  const text = await res.text();
  const bytes = Buffer.byteLength(text, 'utf8');

  if (!text.includes('createClient')) {
    throw new Error('内容校验失败：未找到 createClient 标记');
  }
  if (bytes < MIN_BYTES) {
    throw new Error(`内容校验失败：体积过小（${bytes} 字节 < ${MIN_BYTES}）`);
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, text, 'utf8');
  console.log(
    `已写入 ${path.relative(ROOT, OUT)}（${(bytes / 1024).toFixed(1)} KB）`
  );
}

main().catch((err) => {
  console.error(`vendor 下载失败：${err.message}`);
  console.error('境内网络可改用 npmmirror 镜像：');
  console.error(
    '  curl -L https://registry.npmmirror.com/@supabase/supabase-js/-/supabase-js-2.39.7.tgz -o /tmp/sb.tgz'
  );
  console.error(
    '  tar -xzf /tmp/sb.tgz -C /tmp package/dist/umd/supabase.js && cp /tmp/package/dist/umd/supabase.js shared/vendor/supabase-js@2.js'
  );
  process.exit(1);
});
