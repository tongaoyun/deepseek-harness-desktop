#!/bin/sh
set -eu
tag=$(cat UPSTREAM_TAG)
ref="refs/tags/$tag"
git check-ref-format "$ref"
# 在完整克隆中浅拉取会截断历史，发布同步需要完整历史。
depth=
[ "$(git rev-parse --is-shallow-repository)" = false ] || depth=--depth=1
fetch_tag() {
  timeout 180 git -c http.version=HTTP/1.1 fetch $depth --no-tags "$1" "$ref:$ref"
}
if ! git show-ref --verify --quiet "$ref"; then
  fetch_tag origin || fetch_tag origin || fetch_tag https://github.com/deepseek-ai/deepseek-harness.git
fi
actual=$(git rev-parse --verify "$ref^{commit}")
if [ "$actual" != "$(cat UPSTREAM_COMMIT)" ]; then
  echo "Unexpected Harness baseline $tag ($actual)" >&2
  exit 1
fi
