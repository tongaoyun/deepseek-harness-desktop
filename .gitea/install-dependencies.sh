#!/bin/sh
set -eu
# Keep the internal package registry outside the GitHub download proxy.
export NO_PROXY="${NO_PROXY:-${no_proxy:-localhost,127.0.0.1,::1}},192.168.2.9"
export no_proxy="$NO_PROXY"

runtime=$(mktemp -d)
version=$(node -p "require('./package.json').engines.node.match(/[0-9]+\.[0-9]+\.[0-9]+/)[0]")
binary=node-linux-$(node -p process.arch)
manager=$(node -p "require('./package.json').packageManager")
npm install --prefix "$runtime" --no-audit --fund=false --ignore-scripts "$binary@$version" "$manager"
bin="$runtime/node_modules/$binary/bin"
export PATH="$bin:$runtime/node_modules/.bin:$PATH"
printf '%s\n' "$runtime/node_modules/.bin" "$bin" >> "$GITHUB_PATH"
node --version
test "$(node -p process.versions.node)" = "$version"
pnpm config set store-dir /tmp/ci-pnpm-store

manifest=packages/client/ui-sidebar-documentpreview/package.json
cp "$manifest" pnpm-lock.yaml "$runtime/"
restore() {
  cp "$runtime/package.json" "$manifest"
  cp "$runtime/pnpm-lock.yaml" pnpm-lock.yaml
}
trap restore EXIT
sed -i 's#https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz#http://192.168.2.9:18082/xlsx/-/xlsx-0.20.3.tgz#g' "$manifest" pnpm-lock.yaml
pnpm install --frozen-lockfile
