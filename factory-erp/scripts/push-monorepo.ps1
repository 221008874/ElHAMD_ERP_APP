<#
.SYNOPSIS
  Pushes this working copy into the ElHAMD monorepo on GitHub.

.DESCRIPTION
  The remote repository is a monorepo: this app lives in `factory-erp/` next to
  other projects (general/, procurement/, production/ ...), while THIS local
  repository is rooted at the app folder itself.

  That mismatch is why a plain `git push` is wrong here: a root commit pushed
  to `main` would replace the whole monorepo with this folder's contents and
  delete every sibling project. This script instead:

    1. fetches the latest origin/main,
    2. takes the tree of your HEAD (COMMIT YOUR CHANGES FIRST),
    3. grafts it under `factory-erp/` onto origin/main's tree,
    4. commits that with your latest commit message and pushes it to main.

  Nothing outside `factory-erp/` is ever touched.

.EXAMPLE
  scripts/push-monorepo.ps1 -WhatIf        # show what would be pushed
  scripts/push-monorepo.ps1                # push
  scripts/push-monorepo.ps1 -Message "fix(ui): ..."
#>
param(
  [string]$Message,
  [switch]$WhatIf,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$remote = 'origin'
$branch = 'main'
$prefix = 'factory-erp/'

function Invoke-Git {
  # No param() block on purpose. An advanced function receives PowerShell's
  # COMMON parameters, and `-p` is an abbreviation of `-PipelineVariable`:
  # `git commit-tree $tree -p $parent -m $msg` silently swallowed `-p $parent`
  # and produced a ROOT commit, which the remote rejects as non-fast-forward.
  # A simple function forwards every token verbatim.
  $gitArgs = $args
  $out = & git -C $repoRoot @gitArgs
  if ($LASTEXITCODE -ne 0) { throw "git $($gitArgs -join ' ') failed (exit $LASTEXITCODE)" }
  return $out
}

# 0. Refuse to run over uncommitted work: only HEAD is pushed, so anything
#    staged/unstaged would silently stay behind.
$dirty = & git -C $repoRoot status --porcelain
if ($dirty) {
  Write-Error 'Working tree has uncommitted changes. Commit them first (git add -A; git commit -m ...).'
  exit 1
}

# 1. Latest remote tip.
Invoke-Git fetch --depth 1 $remote $branch | Out-Null
$parent = (Invoke-Git rev-parse "refs/remotes/$remote/$branch").Trim()

# 2. What we are publishing.
$localTree = (Invoke-Git rev-parse 'HEAD^{tree}').Trim()

if (-not $Message) {
  $Message = (Invoke-Git log -1 --pretty=%B) -join "`n"
  $Message = $Message.Trim()
}
if (-not $Message) { $Message = 'chore: sync factory-erp' }

# 3. Graft the local tree under `factory-erp/` onto the remote tree.
$idx = Join-Path $env:TEMP ("push-monorepo-" + [guid]::NewGuid().ToString('N'))
$env:GIT_INDEX_FILE = $idx
try {
  Invoke-Git read-tree $parent
  Invoke-Git rm -r --cached --quiet -- ":/$prefix"
  Invoke-Git read-tree --prefix=$prefix $localTree
  $finalTree = (Invoke-Git write-tree).Trim()
} finally {
  Remove-Item Env:GIT_INDEX_FILE -ErrorAction SilentlyContinue
  Remove-Item $idx -ErrorAction SilentlyContinue
}

$changed = Invoke-Git diff-tree -r --name-status $parent $finalTree
if (-not $changed) {
  Write-Host 'Nothing to push: HEAD already matches origin/main.'
  exit 0
}

Write-Host "Changes to publish (parent $($parent.Substring(0,7))):"
$changed | ForEach-Object { Write-Host "  $_" }

$commit = (Invoke-Git commit-tree $finalTree -p $parent -m $Message).Trim()

if ($WhatIf) {
  Write-Host ''
  Write-Host "WhatIf: would push $($commit.Substring(0,7)) to $remote/$branch"
  exit 0
}

# Pushing to main deploys (Vercel builds from the branch), so confirm unless -Force.
if (-not $Force) {
  $answer = Read-Host "Push $($commit.Substring(0,7)) to $remote/$branch ? [y/N]"
  if ($answer -notmatch '^(y|yes|نعم)$') {
    Write-Host 'Aborted.'
    exit 1
  }
}

Invoke-Git push $remote "${commit}:refs/heads/$branch"
Write-Host "Pushed $($commit.Substring(0,7)) to $remote/$branch"
