# 企业桌面项目总览

员工通过钉钉登录桌面。管理员在[网页控制中心](http://www.instudio.me:6206/traefik/deepseek-harness/)管理公司内容和企业服务。

<a id="capabilities"></a>

## 能力入口

| 能力 | 入口与用途 |
| --- | --- |
| 专家与专家团 | “扩展能力 → 专家套件”。在“市场”使用审核通过的公司内容，在“我的”管理个人内容。[内容格式与审核](company-content.md) |
| 技能 | DSH 原生技能提供方加载技能文件，运行权限由宿主管理。 |
| 连接器 | 在“插件 → 连接器”配置自定义 MCP 服务和凭据。 |
| 资料库 | “扩展能力 → 资料库”。浏览个人资料和已授权的共享空间，可从对话附件菜单选择文件。 |

<a id="library-files"></a>

## 资料库文件

所有者管理成员和权限，可编辑成员上传、移动和删除文件。选中文件后使用原生预览或下载原件。Word 和 PowerPoint 通过原生 Office 转换预览。对话产物可通过“保存到资料库”选择归档位置。[权限与文件接口](../../../docs/subsystems/deepseek-harness-product.md)

<a id="repositories-and-architecture"></a>

## 仓库职责

桌面仓库负责 DSH 基线、产品扩展和安装包。企业服务端负责钉钉认证、公司内容审核、资料库权限及文件存储。`k3s-gitops` 保存 Fleet 部署清单。

<a id="development-and-delivery"></a>

## 开发与交付

在仓库根目录运行 `pnpm run dev:product-desktop` 构建并启动产品桌面。Gitea 执行 CI，GitHub 原生 runner 构建 Windows x64 和 macOS ARM64 安装包。[开发入口](../README.md#local-development) · [交付说明](delivery.md) · [签名配置](signing.md)

<a id="verification-and-limitations"></a>

## 验收

本地回归验证产品装配和交互。安装、更新、真实员工权限和模型效果分别验收。[桌面验收](acceptance.md) · [仓库测试](../../../docs/testing.zh.md)
