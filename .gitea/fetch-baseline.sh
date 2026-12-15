#!/bin/sh
set -eu
tag=$(cat UPSTREAM_TAG)
ref="refs/tags/$tag"
git check-ref-format "$ref"
fetch_tag() {
  timeout 180 git -c http.version=HTTP/1.1 fetch --depth=1 --no-tags "$1" "$ref:$ref"
}
if ! git show-ref --verify --quiet "$ref"; then
  fetch_tag origin || fetch_tag origin || fetch_tag https://github.com/deepseek-ai/deepseek-harness.git
fi
actual=$(git rev-parse --verify "$ref^{commit}")
if [ "$actual" != "$(cat UPSTREAM_COMMIT)" ]; then
  echo "Unexpected Harness baseline $tag ($actual)" >&2
  exit 1
fi
