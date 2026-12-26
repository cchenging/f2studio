/**
 * 正文指纹：用来判断「分镜是不是基于当前这版正文拆出来的」。
 *
 * 不追求密码学强度，只要两件事：同一文本稳定得到同一结果、改动一个字符就变。
 * 统一按 LF 归一再去首尾空白，避免 Windows/Unix 换行差异造成假过期。
 */
export function contentHash(text: string): string {
  const s = String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 = (h1 ^ c) >>> 0;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (Math.imul(h2 ^ c, 0x85ebca6b) + i) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}