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

function dedupe(path: string): void {
  const text = readFileSync(path, 'utf8')
  const seen = new Set<string>()
  const kept: string[] = []
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') continue
    if (seen.has(line)) continue
    seen.add(line)
    kept.push(line)
  }
  const result = kept.length > 0 ? `${kept.join('\n')}\n` : ''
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

await main()
