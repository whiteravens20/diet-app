#!/bin/sh
# Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.
#
# The `mirror` service of the Compose files: the instance's own files (its
# library of recipes, the names of ingredients it gave and the version that
# wrote them), copied once an hour into a git repository of the operator's,
# with a commit when something changed, pushed with a deploy key. The release's
# Compose file carries this script in the `entrypoint` of its `mirror` service,
# so that it stays the one file an operator downloads; a test holds the two to
# each other.
#
# It reads the instance's files and the key, and writes only the clone of the
# repository, the host key of the git server, taken on the first connection and
# held to after it, and a report of each round for the admin panel, without the
# repository's address or anything the git server said. Of the instance's files
# it takes those the instance writes, by name, and it runs nothing a repository
# holds: the API, which writes that volume, has no say in what runs here.
#
# A repository that holds files of something else is refused: a wrong address
# would otherwise have them deleted by the copy. An instance that holds no
# recipes, names or products of its own leaves the repository alone: an emptied
# volume or database would otherwise empty the copy too.
set -u

: "${MIRROR_REPO:?set MIRROR_REPO in .env: the SSH address of the repository the copy goes to}"
: "${MIRROR_NAME:?set MIRROR_NAME in .env: the name of this instance, which the commits are made by}"
FILES=${MIRROR_FILES:-/instance}
STATE=${MIRROR_STATE:-/state}
REPORT=${MIRROR_REPORT:-/report}
KEY=${MIRROR_KEY:-/key}
EVERY=${MIRROR_EVERY:-3600}
TREE=$STATE/tree
WHO=$MIRROR_NAME-mirror

export HOME="$STATE"
export GIT_SSH_COMMAND="ssh -i $KEY -o IdentitiesOnly=yes -o BatchMode=yes -o UserKnownHostsFile=$STATE/known_hosts -o StrictHostKeyChecking=accept-new"
export GIT_AUTHOR_NAME="$WHO" GIT_COMMITTER_NAME="$WHO"
export GIT_AUTHOR_EMAIL="$WHO@diet-app.invalid" GIT_COMMITTER_EMAIL="$WHO@diet-app.invalid"

say() {
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"
}

# Git as the copy runs it: no hook and no monitor of the file system, whatever
# the clone's configuration says.
git() {
  command git -c core.hooksPath=/dev/null -c core.fsmonitor=false "$@"
}

# What the panel shows of the copy: how the round that started at $STARTED ended,
# when a commit of the copy last reached the repository, and what the repository
# holds. Each file is written whole, so a reader never finds half of it.
report() {
  pushed=null
  if [ -d "$TREE/.git" ]; then
    branch=$(git -C "$TREE" symbolic-ref --short HEAD)
    when=$(TZ=UTC git -C "$TREE" log -1 --fixed-strings --author="$WHO@" \
      --date=format-local:%Y-%m-%dT%H:%M:%SZ --format=%cd "origin/$branch" 2>/dev/null)
    [ -n "$when" ] && pushed="\"$when\""
    if git -C "$TREE" show "origin/$branch:manifest.json" >"$REPORT/copy.writing" 2>/dev/null; then
      mv "$REPORT/copy.writing" "$REPORT/copy.json"
    else
      rm -f "$REPORT/copy.writing" "$REPORT/copy.json"
    fi
  fi
  printf '{"at":"%s","every":%s,"result":"%s","pushedAt":%s}\n' \
    "$STARTED" "$EVERY" "$1" "$pushed" >"$REPORT/status.writing" &&
    mv "$REPORT/status.writing" "$REPORT/status.json"
}

# Whether the instance holds anything of its own, as its manifest says.
holds_something() {
  grep -Eq '"(recipes|names|products)": *[1-9]' "$FILES/manifest.json" 2>/dev/null
}

# The clone, made in the first round. An empty repository is taken, and so is
# one with nothing but a README, or one this copy has written to before.
clone() {
  [ -d "$TREE/.git" ] && return 0
  rm -rf "$TREE"
  if ! git -c init.defaultBranch=main clone -q "$MIRROR_REPO" "$TREE" 2>"$STATE/clone.log"; then
    say "could not clone $MIRROR_REPO: $(tail -n 1 "$STATE/clone.log")"
    report clone
    return 1
  fi
  others=$(find "$TREE" -mindepth 1 -maxdepth 1 ! -name .git ! -name README.md | head -n 1)
  if [ -n "$others" ] && ! head -n 1 "$TREE/README.md" 2>/dev/null | grep -q '^# Diet App instance files'; then
    say "$MIRROR_REPO holds files of something else, $(basename "$others") among them: give the copy an empty repository of its own"
    rm -rf "$TREE"
    report foreign
    return 1
  fi
}

# What the repository says of itself, written once: the operator may change it,
# and the copy leaves it alone after that.
readme() {
  [ -f "$TREE/README.md" ] && return 0
  cat >"$TREE/README.md" <<EOF
# Diet App instance files: $MIRROR_NAME

The files the Diet App instance "$MIRROR_NAME" keeps in its directory of its own
files, copied here by its \`mirror\` service so that they outlive the server.

- \`manifest.json\`: the version of the application that wrote the files, and
  how many recipes, names and products they hold.
- \`recipes/library.json\`: every recipe of the instance's own library, by
  slug, with its lines in their order.
- \`ingredient-overrides.json\`: the names of ingredients the instance gave,
  without those the catalogue's own data gives as they are.
- \`products.json\`: the products the instance accepted from its people,
  without their authors.

The instance writes these files from its database after every ship into it,
every restore and every update of the catalogue. Once an hour the service copies
them here, and commits as \`$WHO\` only when something changed. A file
removed from the instance is removed here too, unless the instance holds no
recipes, names or products at all: then the copy leaves this repository as it is. This
README is the one file the copy leaves alone.

## Restoring

1. Copy the files into the \`instance-data\` volume of the instance.
2. Start the stack. If the instance had foods of a USDA import, run the importer
   on the admin panel's Catalogue tab first.
3. Choose **Update database** there, which loads the catalogue's own data that the
   instance's recipes are made of.
4. Under "This instance's own files", choose **Restore from these files**.

A restore refuses files that a newer version of the application wrote, as
\`manifest.json\` says: update the application first.
EOF
}

# The files the instance writes (`instance-export.ts`), by name: its manifest,
# the names of ingredients, the products and the files of recipes. Nothing else
# of the volume is taken, no link and no name that begins with a dot, so that a
# directory of git's or a hook put there never reaches the clone, and a file the
# instance is still writing (`.writing`) is not one of its files yet.
copy_files() {
  for name in manifest.json ingredient-overrides.json products.json; do
    if [ -f "$FILES/$name" ] && [ ! -L "$FILES/$name" ]; then
      cp "$FILES/$name" "$TREE/$name"
    fi
  done
  [ -d "$FILES/recipes" ] && [ ! -L "$FILES/recipes" ] || return 0
  for file in "$FILES"/recipes/*.json; do
    if [ -f "$file" ] && [ ! -L "$file" ]; then
      mkdir -p "$TREE/recipes"
      cp "$file" "$TREE/recipes/"
    fi
  done
}

# The repository as it is now: its history is the repository's, the files are
# the instance's. An operator's change of the README is taken in, and a commit
# an earlier round could not push is made again from the files.
catch_up() {
  if ! git -C "$TREE" fetch -q origin 2>"$STATE/fetch.log"; then
    say "could not reach $MIRROR_REPO: $(tail -n 1 "$STATE/fetch.log")"
    report unreachable
    return 1
  fi
  branch=$(git -C "$TREE" symbolic-ref --short HEAD)
  if git -C "$TREE" rev-parse -q --verify "origin/$branch" >/dev/null; then
    git -C "$TREE" reset -q --hard "origin/$branch"
  else
    # Still empty: nothing has reached it, whatever this clone committed.
    git -C "$TREE" update-ref -d HEAD 2>/dev/null
  fi
}

round() {
  STARTED=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  if ! holds_something; then
    say "the instance holds no recipes, names or products of its own: the repository stays as it is"
    report empty
    return 0
  fi
  clone || return 1
  catch_up || return 1
  find "$TREE" -mindepth 1 -maxdepth 1 ! -name .git ! -name README.md -exec rm -rf {} +
  copy_files
  readme
  git -C "$TREE" add -A
  if git -C "$TREE" diff --cached --quiet; then
    report ok
    return 0
  fi
  git -C "$TREE" commit -q -m "Instance files of $(date -u '+%Y-%m-%d %H:%M') UTC"
  if git -C "$TREE" push -q origin HEAD 2>"$STATE/push.log"; then
    say "pushed a commit to $MIRROR_REPO"
    report ok
  else
    say "could not push to $MIRROR_REPO: $(tail -n 1 "$STATE/push.log")"
    report push
  fi
}

while :; do
  round
  [ "${MIRROR_ONCE:-}" = 1 ] && exit 0
  sleep "$EVERY"
done
