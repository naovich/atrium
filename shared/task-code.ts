const prefixedTitle = /^([A-Z][A-Z0-9]{0,15}(?:-[A-Z]{0,8}[0-9]{1,10}){1,2})\s+[·—–:]\s+(.+)$/s;

export function importedTaskCode(name: string): string | undefined {
  const match = prefixedTitle.exec(name);
  if (!match?.[1] || match[1].startsWith('AT-')) return undefined;
  return match[1];
}

export function taskCaption(name: string, code: string): string {
  const match = prefixedTitle.exec(name);
  return match?.[1] === code ? (match[2] ?? name) : name;
}
