# 签名

`internal` 使用免费的固定自签证书，`signed` 使用付费证书。两种模式的区别和仓库变量见[构建与发布](delivery.md#update-modes)。

## 免费内部签名

只需创建一次证书，目录必须在仓库外且尚不存在：

```sh
node apps/product-desktop/scripts/create-internal-identity.mjs --directory /absolute/private/internal-macos
```

脚本生成有效期十年的 `identity.p12`、`password` 和公开的 `identity.json`。

1. 将 P12 的 Base64 和密码通过标准输入写入 GitHub 源码仓库的 Secrets：`DESKTOP_INTERNAL_MAC_CERTIFICATE`、`DESKTOP_INTERNAL_MAC_PASSWORD`。
2. 将 `identity.json` 中的指纹写入 GitHub 和 Gitea 的变量 `DESKTOP_INTERNAL_MAC_CERTIFICATE_SHA256`。
3. P12 与密码分开备份，确认可恢复后再删除本机副本。

所有版本必须使用同一证书；更换后旧版本无法自动更新。自签包首次安装仍有系统安全提示。

## 正式签名

| 平台 | 需要准备 |
| --- | --- |
| macOS | [Apple Developer Program](https://developer.apple.com/programs/enroll/) 组织账号、[Developer ID Application](https://developer.apple.com/support/developer-id/) 证书及私钥、App Store Connect API Key |
| Windows | 公司代码签名证书、兼容 SafeNet `eToken Base Cryptographic Provider` 的硬件令牌及驱动、SignTool |
| 签名机 | Windows x64 和 Mac ARM64 各一台原生 runner |

1. 按官方说明配置 [Mac 签名公证](../../desktop/packaging/README.zh.md)和 [Windows 签名机](../../desktop/windows-signing/README.zh.md)。购买 Windows 证书前，先向供应商确认令牌兼容。
2. 按[正式签名更新](delivery.md#signed)配置 runner 和仓库变量。
3. 两个平台分别完成[更新验收](acceptance.md#native-update)后再启用分发。

两个平台都配置后才能发布。Windows 令牌报错时停止操作，不要反复尝试 PIN。

## 凭据保管

私钥、P12 密码、`.p8` 和令牌 PIN 只保存在受控凭据存储或签名机中，不写入仓库、日志、聊天或命令参数。签名机只运行审核过的本项目代码。
