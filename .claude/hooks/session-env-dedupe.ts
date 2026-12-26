// SessionStart の hook: セッションの環境変数のファイルから、同じ行の重複を除く
//
// Codex のプラグインの SessionStart の hook は、圧縮や再開のたびに同じ export の行を
// CLAUDE_ENV_FILE へ書き足す。Claude Code はこの内容を Bash の命令の文字列に埋め込むので、
// 重複が積もると Windows で約 8,000 文字を超え、bash に渡る文字列が切れて構文の誤りになる

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Claude Code が読む hook のファイルの名前
const HOOK_FILE = /^(setup|sessionstart|cwdchanged|filechanged)-hook-\d+\.sh$/
const SESSION_ID = /^[0-9A-Za-z-]+$/

// 1 行で完結し 展開を含まない export の行 (これ以外は重複していても意味が変わりうるので残す)
const EXPORT_LINE = /^export [A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|[A-Za-z0-9_./:@%+,-]*)\r?$/

// 同じ export の行は最後の出現だけを残す (変数の最終的な値を変えないため)
export function dedupeLines(text: string): string {
  const lines = text.split('\n')
  const last = new Map<string, number>()
  lines.forEach((line, index) => {
    if (EXPORT_LINE.test(line)) last.set(line, index)
  })
  return lines
    .filter((line, index) => !EXPORT_LINE.test(line) || last.get(line) === index)
    .join('\n')
}

function dedupe(path: string): void {
  const text = readFileSync(path, 'utf8')
  const result = dedupeLines(text)
  if (result !== text) writeFileSync(path, result, 'utf8')
}

async function main(): Promise<void> {
  let sessionId: unknown
  try {
    sessionId = JSON.parse((await Bun.stdin.text()) || '{}').session_id
  } catch {
    return
  }
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return
  const folder = join(homedir(), '.claude', 'session-env', sessionId)
  if (!existsSync(folder)) return
  for (const name of readdirSync(folder).sort()) {
    if (HOOK_FILE.test(name)) dedupe(join(folder, name))
  }
}

if (import.meta.main) await main()
