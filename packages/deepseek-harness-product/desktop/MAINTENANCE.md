# 企业 Mac 内测维护

在仓库根目录执行。维护分支为 maintenance/dph-rc2。合并上游后核对 assembly.json、钉钉会话、个人 Key 直连、模型配置、专家套件、资料库员工隔离、应用菜单和退出清理。

1. 运行 `node packages/deepseek-harness-product/desktop/mac-release.mjs bump` 递增构建号。测试通过后提交，记录源码提交号。
2. 运行 `DSH_DESKTOP_ASSEMBLY_MANIFEST="$PWD/packages/deepseek-harness-product/desktop/assembly.json" pnpm run package:desktop:mac:arm64:unsigned`。
3. 运行 `node packages/deepseek-harness-product/desktop/mac-release.mjs` 校验镜像并生成安装说明和摘要。隔离启动测试通过后，用输出的标签指向构建提交，上传 DMG 和两个文本文件。
4. 确认附件和标签，再更新项目 Nacos 的 deepseek-harness.desktop.mac-arm64-build。旧版本点击检查更新应打开对应发布页。紧急撤权同时在 Sub2API 停用个人 Key。
