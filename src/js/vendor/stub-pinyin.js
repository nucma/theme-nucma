/* 经典脚本兜底包专用替身：拼音词典 458KB，只服务「按拼音搜成员」。
   兜底包只在 module 版本跑不起来的浏览器里加载，不值得为它背这份体积；
   搜索会退化成「只按原文匹配」，功能不报错、不白屏。 */
export function pinyin(text) {
  return String(text == null ? '' : text);
}
