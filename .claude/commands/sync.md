# リモートとの完全同期

以下のスクリプトをそのまま実行する。

```bash
# Claude Code の Bash ツールでは set -e が機能しないため、失敗時は明示的に終了する
set -uo pipefail

# メインブランチの検出
main_branch=$(git symbolic-ref refs/remotes/origin/HEAD 2>/dev/null | sed 's@^refs/remotes/origin/@@') || {
  git remote set-head origin --auto
  main_branch=$(git symbolic-ref refs/remotes/origin/HEAD | sed 's@^refs/remotes/origin/@@')
} || exit 1
echo "Main branch: $main_branch"

# メインブランチの pull（ローカルにない場合は origin から作成）
git show-ref --verify --quiet "refs/heads/$main_branch" ||
  git branch --track "$main_branch" "origin/$main_branch" || exit 1
git checkout "$main_branch" || exit 1
git pull origin "$main_branch" || exit 1

# リモート追跡ブランチの整理
git remote prune origin || exit 1

# マージ済みローカルブランチの削除
for branch in $(git branch --format='%(refname:short)' | grep -v "^${main_branch}$"); do
  if ! commits=$(git cherry "$main_branch" "$branch"); then
    echo "Skipped: $branch (failed to compare with $main_branch)"
  elif ! grep -q '^+' <<< "$commits"; then
    # rebase merge / cherry-pick: パッチIDが一致
    git branch -D "$branch"
  elif [ "$(git for-each-ref --format='%(upstream:track)' "refs/heads/$branch")" = "[gone]" ]; then
    # squash merge: upstream設定済みだがリモートブランチ削除済み
    git branch -D "$branch"
  else
    echo "Skipped: $branch (has unmerged commits)"
  fi
done
```
