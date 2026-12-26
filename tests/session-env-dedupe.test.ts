import { expect, test } from 'bun:test'
import { dedupeLines } from '../.claude/hooks/session-env-dedupe'

test('dedupeLines は繰り返された export の行を 1 つにする', () => {
  expect(dedupeLines("export A='1'\nexport A='1'\nexport A='1'\n")).toBe("export A='1'\n")
})

test('dedupeLines は最後の出現を残し 変数の最終的な値を変えない', () => {
  expect(dedupeLines("export MODE='a'\nexport MODE='b'\nexport MODE='a'\n")).toBe(
    "export MODE='b'\nexport MODE='a'\n",
  )
})

test('dedupeLines は 1 行で完結する export 以外の行を重複していても残す', () => {
  const text = "export TEXT='first\nsame\nsame\nlast'\ncat <<EOF\nsame\nEOF\n"
  expect(dedupeLines(text)).toBe(text)
})

test('dedupeLines は変数を展開する export の行を残す', () => {
  const text = 'export P="$P:/x"\nexport P="$P:/x"\n'
  expect(dedupeLines(text)).toBe(text)
})

test('dedupeLines は重複のない内容を変えない', () => {
  const text = "export A='1'\n\nexport B=2\n"
  expect(dedupeLines(text)).toBe(text)
})
