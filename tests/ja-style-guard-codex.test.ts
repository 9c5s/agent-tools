// ja-style-guard: off

import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../.claude/hooks/ja-style-guard.ts', import.meta.url))

async function runHook(toolName: string, input: unknown, cwd = process.cwd(), codex = true) {
  const child = Bun.spawn([process.execPath, script, ...(codex ? ['--codex'] : [])], {
    stdin: new Blob([
      JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: toolName,
        tool_input: input,
        cwd,
      }),
    ]),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  return { code, stdout, stderr }
}

test('Codex のシェルは description がなくても許可します', async () => {
  expect(await runHook('Bash', { command: 'git status --short' })).toEqual({
    code: 0,
    stdout: '',
    stderr: '',
  })
})

test('Claude のシェルは引き続き description の欠落を拒否します', async () => {
  const result = await runHook('Bash', { command: 'git status --short' }, process.cwd(), false)
  expect(result.code).toBe(2)
  expect(result.stderr).toContain('description')
})

test('Codex でも指定された英語の description は拒否します', async () => {
  const result = await runHook('Bash', { command: 'git status', description: 'Check status' })
  expect(result.code).toBe(2)
  expect(result.stderr).toContain('description')
})

test('Codex のシェル内の表記違反は拒否せず警告します', async () => {
  const result = await runHook('Bash', { command: "Write-Output '処理します.'" })
  expect(result.code).toBe(0)
  expect(result.stderr).toBe('')
  expect(JSON.parse(result.stdout).hookSpecificOutput).toMatchObject({
    hookEventName: 'PreToolUse',
    additionalContext: expect.stringContaining('[ja-style-guard:warn]'),
  })
})

test('Codex のパッチに含まれる表記違反の追加行を拒否します', async () => {
  const result = await runHook('apply_patch', {
    command: '*** Begin Patch\n*** Add File: new.md\n+処理します.\n*** End Patch',
  })
  expect(result.code).toBe(2)
  expect(result.stderr).toContain('[ja-style-guard:block]')
  expect(result.stderr).toContain('句読点')
})

test('Codex のパッチの削除行と文脈行は検査しません', async () => {
  const result = await runHook('apply_patch', {
    command:
      '*** Begin Patch\n*** Update File: old.md\n@@\n 文脈です.\n-削除します.\n+修正します。\n*** End Patch',
  })
  expect(result).toEqual({ code: 0, stdout: '', stderr: '' })
})

test('Codex のパッチの語彙違反は警告として返します', async () => {
  const result = await runHook('apply_patch', {
    command: '*** Begin Patch\n*** Add File: new.md\n+処理が落ちる。\n*** End Patch',
  })
  expect(result.code).toBe(0)
  expect(JSON.parse(result.stdout).hookSpecificOutput.additionalContext).toContain('口語')
})

test('Codex の新規ファイルでも除外マーカーを使用できます', async () => {
  const result = await runHook('apply_patch', {
    command:
      '*** Begin Patch\n*** Add File: rules.md\n+<!-- ja-style-guard: off -->\n+禁止します.\n*** End Patch',
  })
  expect(result).toEqual({ code: 0, stdout: '', stderr: '' })
})

test('Codex の除外マーカーは別ファイルの検査を無効化しません', async () => {
  const result = await runHook('apply_patch', {
    command:
      '*** Begin Patch\n*** Add File: rules.md\n+<!-- ja-style-guard: off -->\n*** Add File: new.md\n+処理します.\n*** End Patch',
  })
  expect(result.code).toBe(2)
  expect(result.stderr).toContain('句読点')
})

test('削除行の除外マーカーは新規ファイルの検査を無効化しません', async () => {
  const result = await runHook('apply_patch', {
    command:
      '*** Begin Patch\n*** Update File: old.md\n@@\n-<!-- ja-style-guard: off -->\n*** Add File: new.md\n+処理します.\n*** End Patch',
  })
  expect(result.code).toBe(2)
})

test('既存ファイルの除外マーカーは payload の cwd から解決します', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ja-style-codex-'))
  try {
    writeFileSync(join(directory, 'rules.md'), '<!-- ja-style-guard: off -->\n')
    const result = await runHook(
      'apply_patch',
      {
        command: '*** Begin Patch\n*** Update File: rules.md\n@@\n+禁止します.\n*** End Patch',
      },
      directory,
    )
    expect(result).toEqual({ code: 0, stdout: '', stderr: '' })
  } finally {
    rmSync(directory, { recursive: true })
  }
})

test('Codex の削除専用パッチは許可します', async () => {
  const result = await runHook('apply_patch', {
    command: '*** Begin Patch\n*** Delete File: 日本語.md\n*** End Patch',
  })
  expect(result).toEqual({ code: 0, stdout: '', stderr: '' })
})

test('Codex のコードブロックは既存の検査と同様に除外します', async () => {
  const result = await runHook('apply_patch', {
    command:
      '*** Begin Patch\n*** Add File: sample.md\n+```text\n+処理します.\n+```\n*** End Patch',
  })
  expect(result).toEqual({ code: 0, stdout: '', stderr: '' })
})

test('Codex の MCP ツールも既存の description 検査を使います', async () => {
  const result = await runHook('mcp__example__write', { description: 'Write document' })
  expect(result.code).toBe(2)
  expect(result.stderr).toContain('description')
})

test('パッチの文脈行にあるコードフェンスを尊重します', async () => {
  const result = await runHook('apply_patch', {
    command:
      '*** Begin Patch\n*** Update File: sample.md\n@@\n ```text\n+処理します.\n ```\n+説明します。\n*** End Patch',
  })
  expect(result).toEqual({ code: 0, stdout: '', stderr: '' })
})

test('移動を伴うパッチでも移動元の除外マーカーを尊重します', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ja-style-codex-'))
  try {
    writeFileSync(join(directory, 'rules.md'), '<!-- ja-style-guard: off -->\n')
    const result = await runHook(
      'apply_patch',
      {
        command:
          '*** Begin Patch\n*** Update File: rules.md\n*** Move to: moved.md\n@@\n+禁止します.\n*** End Patch',
      },
      directory,
    )
    expect(result).toEqual({ code: 0, stdout: '', stderr: '' })
  } finally {
    rmSync(directory, { recursive: true })
  }
})
