# 转换模块签名公钥配置清单（CI / GitHub Actions）

> 关联审计项：`docs/implementation/KNOWN_ISSUES.md` S2、`docs/reviews/2026-12-06-phase0-security-fixes.md`（68–70 行）。
> 结论：**离线转换模块的 Fail-Closed 已在代码中实现，剩余工作只是发布工程——把正式 Ed25519 公钥填入 GitHub 仓库 Variables。** 在填入之前，离线导入会被拒绝（在线 HTTPS 安装不受影响），这是预期行为。

---

## 1. 现状（代码事实）

- `src-tauri/src/converter.rs:175-191` `public_key()`：读取编译期环境变量 `option_env!("CONVERTER_MANIFEST_PUBLIC_KEY")`；为空→`Ok(None)`；Base64 非法/长度非 32 字节/非合法 Ed25519 公钥→直接报错（Fail-Closed，不静默跳过）。
- `src-tauri/src/converter.rs:210-228` `verify_signature_strict(payload, sig, require_key)`：
  - 有公钥 → 验证 Ed25519 签名；
  - 无公钥且 `require_key=true`（离线导入）→ 返回错误“当前构建未内置转换模块签名公钥（CONVERTER_MANIFEST_PUBLIC_KEY），已拒绝未验签的离线导入…”；
  - 无公钥且 `require_key=false`（在线 HTTPS）→ 告警一次后放行。
- `.github/workflows/build.yml:32`：`CONVERTER_MANIFEST_PUBLIC_KEY: ${{ vars.CONVERTER_MANIFEST_PUBLIC_KEY || '' }}`，构建时通过 `option_env!` 注入。
- 验签对象：
  - 离线/已安装模块：`module.json` 的**原始字节**（`converter.rs:338-345`、`619-622`），签名文件为同目录 `module.sig`（内容为 Base64 文本）。
  - 在线清单：`converter-manifest.json` 原始字节，签名为 `converter-manifest.sig`。
  - 公钥环境变量格式：**32 字节原始 Ed25519 公钥的 STANDARD Base64**（`converter.rs:182-188`，非 PEM、非 DER 整体）。

---

## 2. 生成密钥对（一次性，离线环境执行）

推荐用本机 Node.js（当前环境 v26）：

```js
// gen-key.mjs —— 生成 Ed25519 密钥对，输出公钥（填入 GitHub Variable）与私钥（离线保管）
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
// SPKI DER 末尾 32 字节即原始公钥
const rawPublic = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
writeFileSync('converter-public-key.b64.txt', rawPublic.toString('base64') + '\n');
writeFileSync('converter-private-key.pem', privateKey.export({ format: 'pem', type: 'pkcs8' }));
console.log('CONVERTER_MANIFEST_PUBLIC_KEY =', rawPublic.toString('base64'));
```

> 也可用 OpenSSL：`openssl genpkey -algorithm ed25519 -out converter-private-key.pem`，
> 再取公钥原始 32 字节：`openssl pkey -in converter-private-key.pem -pubout -outform DER | tail -c 32 | openssl base64 -A`（Windows 无 `tail` 时改用 Node 脚本）。

**安全要求**：`converter-private-key.pem` 只保存在离线安全位置；**绝不提交到仓库、不写入 CI 日志、不上传云盘**。

---

## 3. 签名发布产物

对需要分发的每个模块的 `module.json` 原始字节签名，产出 `module.sig`：

```js
// sign-module.mjs —— 对 module.json 原始字节做 Ed25519 签名，输出 Base64 到 module.sig
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const privateKey = createPrivateKey(readFileSync('converter-private-key.pem'));
const payload = readFileSync('module.json'); // 必须是分发的同一份原始字节
writeFileSync('module.sig', sign(null, payload, privateKey).toString('base64') + '\n');
```

在线清单同理：对 `converter-manifest.json` 签名得到 `converter-manifest.sig`。

> 注意：签名必须针对**最终发布的那份字节**。任何重新格式化（缩进、换行、BOM）都会让签名失效。

---

## 4. 配置 GitHub 仓库 Variable

1. 打开仓库 `zhcx/zeditor` → **Settings → Secrets and variables → Actions → Variables**。
2. **New repository variable**：
   - Name：`CONVERTER_MANIFEST_PUBLIC_KEY`
   - Value：第 2 步输出的 Base64 公钥（单行，无引号、无换行）。
3. 保存后重新触发构建（push tag 或手动 re-run workflow）。`build.yml:32` 会把该变量带入编译，`option_env!` 在编译期嵌入。

---

## 5. 验证

1. **构建注入成功**：构建日志中不应出现公钥明文（如果自行打印调试），但发布二进制应内置公钥。
2. **离线导入可通过**：用带签名公钥的构建，导入带合法 `module.sig` 的转换模块 → 应成功；导入**篡改过**的 `module.json`（签名不匹配）→ 应报“转换模块签名验证失败”。
3. **Fail-Closed 回归**：未配置公钥的构建，离线导入应报“已拒绝未验签的离线导入”；在线 HTTPS 安装仍应正常（仅告警一次）。
4. 现有单测 `tests/converterModule.test.ts:20` 断言 manager 引用 `CONVERTER_MANIFEST_PUBLIC_KEY`；`converter.rs` 内已有 `offline_signature_verification_fails_closed_without_public_key` 等用例，改动后应全绿。

---

## 6. 回退

- 若需临时回退：在仓库 Variables 中清空 `CONVERTER_MANIFEST_PUBLIC_KEY` 并重新构建，即回到“无公钥”状态（离线导入继续 Fail-Closed，在线不受影响）。
- 轮换密钥：生成新密钥对 → 用新私钥重签所有 `module.sig` / `converter-manifest.sig` → 更新 Variable → 重新构建。旧公钥签名的包将无法通过新构建的验签，需同步重新发布。

---

## 7. 边界说明

- 本项**不涉及任何代码改动**。代码侧 Fail-Closed 已完备，切勿为了“让离线导入先跑起来”而在代码里放宽 `require_key` 或跳过验签——那会破坏供应链完整性。
- 公钥是公开信息，可以放在仓库 Variable；**私钥**必须离线保管。
