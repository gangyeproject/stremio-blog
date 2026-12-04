export function getReportUrl(addon) {
  const params = new URLSearchParams({
    title: `Addon report: ${String(addon.title || addon.sulg).slice(0, 100)}`,
    body: `Addon page: https://stremioaddonmanager.org/blog/addons/${encodeURIComponent(addon.sulg)}\n\nProblem (unavailable, incorrect details, unsafe behavior or other):\n\nWhen did it happen?\n\nExpected behavior:\n\nDo not include AuthKeys, passwords, private manifest URLs or account details. Reports are public.`,
  });
  return `https://github.com/gangyeproject/stremio-blog/issues/new?${params}`;
}
