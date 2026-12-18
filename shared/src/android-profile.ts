export function normalize(value: string) {
  const u = new URL(value);
  if (!u.hash.startsWith("#/") && !u.hash.startsWith("#!")) u.hash = "";
  if (
    u.hostname === "career.habr.com" &&
    /^\/vacancies\/\d+\/?$/.test(u.pathname)
  )
    return "https://career.habr.com" + u.pathname.replace(/\/$/, "");
  if (/(^|\.)linkedin\.com$/i.test(u.hostname)) {
    const id = u.pathname.match(/^\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/)?.[1];
    if (id) return "https://www.linkedin.com/jobs/view/" + id;
  }
  for (const name of [...u.searchParams.keys()])
    if (/^(utm_|hhtm|gclid|fbclid)/i.test(name)) u.searchParams.delete(name);
  if (
    /(^|\.)hh\.ru$/.test(u.hostname) &&
    /^\/vacancy\/\d+\/?$/.test(u.pathname)
  )
    return "https://hh.ru" + u.pathname.replace(/\/$/, "");
  return u.href;
}

export function jobKey(link: string) {
  try {
    return normalize(link);
  } catch {
    return link;
  }
}
export function androidProfile({
  title,
  jobDescription,
}: {
  title: string;
  jobDescription?: string | null;
}) {
  const role = title.toLowerCase();
  if (
    /стаж[её]р|ученик|младш|джун|\b(?:junior|jr|jun|intern|internship|trainee|graduate)\b/.test(
      role,
    )
  )
    return false;
  if (
    /тестиров|тестирован|аналитик|безопасност|инженер по качеству|датасаен|фронтенд|б[эе]к[еэ]нд|разработчик java\b|\b(?:qa|sdet|tester|data scien\w*|back[- ]?end|front[- ]?end|product manager|reverse engineer|designer|devops|react native|flutter)\b/.test(
      role,
    )
  )
    return false;
  if (
    /android|андроид|\bkmp\b|(?:kotlin|compose)\s*multiplat(?:form|from)/.test(
      role,
    )
  )
    return true;
  const d = jobDescription || "";
  if (/spring boot|react native|flutter|backend-сервис|backend-команд/i.test(d))
    return false;
  return (
    /mobile|мобильн|kotlin|разработчик|программист/.test(role) &&
    /android|андроид|\bkmp\b|kotlin multiplatform/i.test(d)
  );
}
