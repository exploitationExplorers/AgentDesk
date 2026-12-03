export function cliLocale(env: NodeJS.ProcessEnv = process.env): "en" | "zh-CN" {
  const locale = env.LC_ALL || env.LC_MESSAGES || env.LANG;
  return /^en(?:[-_.@]|$)/i.test(locale ?? "") ? "en" : "zh-CN";
}
