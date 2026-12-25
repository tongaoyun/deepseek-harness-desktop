#!/bin/sh
set -eu
tag=$(cat UPSTREAM_TAG)
ref="refs/tags/$tag"
git check-ref-format "$ref"
fetch_tag() {
  timeout "$1" git -c http.version=HTTP/1.1 fetch $2 --no-tags "$3" "$ref:$ref" && git show-ref --verify --quiet "$ref"
}
official=https://github.com/deepseek-ai/deepseek-harness.git
if ! git show-ref --verify --quiet "$ref"; then
  if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
    fetch_tag 180 --depth=1 origin || fetch_tag 180 --depth=1 origin || fetch_tag 180 --depth=1 "$official"
  else
    # 发布同步需要完整历史，而 Gitea 只存了标签的浅历史。
    fetch_tag 600 '' "$official" || fetch_tag 600 '' "$official" || fetch_tag 600 '' "$official"
  fi
fi
actual=$(git rev-parse --verify "$ref^{commit}")
if [ "$actual" != "$(cat UPSTREAM_COMMIT)" ]; then
  echo "Unexpected Harness baseline $tag ($actual)" >&2
  exit 1
fi
