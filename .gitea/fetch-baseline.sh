#!/bin/sh
set -eu
tag=$(cat UPSTREAM_TAG)
ref="refs/tags/$tag"
git check-ref-format "$ref"
fetch_origin_tag() {
  env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy \
    timeout "$1" git -c http.version=HTTP/1.1 fetch $2 --no-tags origin "$ref:$ref" \
    && git show-ref --verify --quiet "$ref"
}
fetch_official_tag() {
  timeout "$1" git -c http.version=HTTP/1.1 fetch $2 --no-tags "$official" "$ref:$ref" \
    && git show-ref --verify --quiet "$ref"
}
official=https://github.com/deepseek-ai/deepseek-harness.git
if ! git show-ref --verify --quiet "$ref"; then
  if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
    fetch_origin_tag 180 --depth=1 || fetch_origin_tag 180 --depth=1 || fetch_official_tag 180 --depth=1
  else
    # 优先直连内网 Gitea origin 拉取完整基线标签（秒级完成），仅在缺失或浅历史时回退官方源。
    if ! (fetch_origin_tag 180 '' || fetch_origin_tag 180 '') || [ "$(git rev-parse --is-shallow-repository)" = true ]; then
      fetch_official_tag 600 '' || fetch_official_tag 600 '' || fetch_official_tag 600 ''
    fi
  fi
fi
actual=$(git rev-parse --verify "$ref^{commit}")
if [ "$actual" != "$(cat UPSTREAM_COMMIT)" ]; then
  echo "Unexpected Harness baseline $tag ($actual)" >&2
  exit 1
fi
