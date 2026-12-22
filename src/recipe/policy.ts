export interface RecipeCheck { ok: boolean; reasons: string[] }

function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let quote = '';
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index] as string;
    const next = sql[index + 1] ?? '';
    if (lineComment) {
      if (char === '\n') { lineComment = false; current += ' '; }
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') { blockComment = false; index += 1; current += ' '; }
      continue;
    }
    if (quote) {
      current += char;
      if (char === quote && next === quote) { current += next; index += 1; }
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '-' && next === '-') { lineComment = true; index += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (char === "'" || char === '"' || char === '`') { quote = char; current += char; continue; }
    if (char === ';') { if (current.trim()) statements.push(current.trim()); current = ''; continue; }
    current += char;
  }
  if (current.trim()) statements.push(current.trim());
  if (quote || blockComment) statements.push('');
  return statements;
}

function forbiddenToken(statement: string): string | undefined {
  const words = statement.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`/g, ' ');
  const match = /\b(ATTACH|DETACH|PRAGMA|VACUUM|RECURSIVE|load_extension)\b/i.exec(words);
  return match?.[1];
}

export function checkRecipe(sql: string): RecipeCheck {
  const reasons: string[] = [];
  if (typeof sql !== 'string') return { ok: false, reasons: ['recipe must be text'] };
  if (Buffer.byteLength(sql, 'utf8') > 20_000) reasons.push('recipe exceeds 20 kB');
  const statements = splitStatements(sql);
  if (statements.length > 50) reasons.push('recipe exceeds 50 statements');
  for (const statement of statements) {
    const forbidden = forbiddenToken(statement);
    if (forbidden) reasons.push(`forbidden token: ${forbidden}`);
    if (!/^(CREATE\s+TABLE|CREATE\s+INDEX|INSERT\s+INTO|UPDATE\b|ALTER\s+TABLE|DROP\s+TABLE)\b/i.test(statement)) {
      reasons.push('statement type is not allowed');
    }
  }
  return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}
