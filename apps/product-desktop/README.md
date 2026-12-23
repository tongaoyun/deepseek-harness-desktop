# 企业桌面

企业桌面 = 官方 DeepSeek Harness + 专家套件 + 资料库。员工用钉钉登录；对话、执行、审批、插件和更新都使用官方能力。

| 能力 | 入口 |
| --- | --- |
| 专家套件 | “扩展能力 → 专家套件”。“市场”是公司审核通过的内容，“我的”管理个人内容 |
| 资料库 | “扩展能力 → 资料库”，对话的加号菜单也可选择文件 |
| 公司连接器 | 插件 → 连接器，对话中自动可用；标签可在“已安装”中关闭 |
| 技能、个人连接器、插件 | 官方“插件”页面 |

管理员在[控制中心](http://www.instudio.me:6206/traefik/deepseek-harness/)审核公司内容、管理企业服务。

<a id="local-development"></a>
## 本地开发

在仓库根目录执行：

```sh
pnpm run dev:product-desktop
pnpm run start:product-desktop
```

`dev` 先构建再启动，`start` 直接启动已有构建。完整重建前先退出桌面。官方的 `dev:desktop` 和 `start:desktop` 不加载企业能力。

| 环境变量 | 用途 |
| --- | --- |
| `DSH_PRODUCT_HOME` | Harness 数据目录 |
| `DSH_PRODUCT_USER_DATA` | Electron 用户数据目录 |
| `DEEPSEEK_HARNESS_SERVER_URL` | 开发时使用的服务地址 |

开发数据默认存放在 `apps/desktop/.desktop-build/product-development/`。

## 检查

```sh
pnpm run verify:product
```

依次检查上游补丁、类型和产品测试，再执行构建。只跑测试用 `pnpm run test:product`。

## 文档

- [架构](docs/architecture.md)：模块职责、权限、数据和上游升级
- [专家与专家团](docs/company-content.md)：内容格式、审核和同步
- [构建与发布](docs/delivery.md)：打包、更新渠道和故障恢复
- [签名](docs/signing.md)：证书的准备与保管
- [验收](docs/acceptance.md)：本地、安装包和更新验收
