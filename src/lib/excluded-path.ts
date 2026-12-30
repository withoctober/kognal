export function excludedPath(path: string, rules: string[]) {
  const pathname = path.split('?')[0]
  return rules.some((rule) =>
    rule.endsWith('*') ? pathname.startsWith(rule.slice(0, -1)) : rule === pathname,
  )
}
