---
description: "企业桌面的员工身份、资料库和专家集成。"
kind: "package-group"
---

# 企业产品包

## 概述

在仓库根目录运行 `pnpm run verify:product`，依次检查上游补丁、仓库和专家包类型、企业产品与相关原生功能回归，再构建 Host、桌面扩展和 Client。打包预检使用 `pnpm run verify:product:source`，平台任务另行构建。仅复跑行为测试使用 `pnpm run test:product`。这些检查不代替真实员工登录、权限撤销、安装和覆盖升级验收。

本包组将公司服务接入 Harness，提供钉钉登录、资料库和专家。对话、执行、审批、文档预览、技能、MCP 及 Session 持久化使用官方能力。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

| 包 | 职责 |
| --- | --- |
| [product](product/README.md) | 产品协议、服务端访问和员工会话 |
| [runtime](runtime/README.md) | 资料文件处理与公司内容版本 |
| [desktop](desktop/README.md) | 主进程凭据、原生文件、设备上报与启动准备 |
| [experts](experts/README.md) | 专家、专家团及原生委派 |

专家由产品桌面固定装配，页面合入产品 UI，随桌面统一更新。官方 profile 不加载这些产品模块。

企业界面提供中文和英文词条；其他 Harness 语言使用英文词条。

<a id="related-documentation"></a>
## 相关文档

- [项目总览](../../apps/product-desktop/docs/README.md)：员工入口和仓库职责。
- [产品子系统](../../docs/subsystems/deepseek-harness-product.md)：集成与权限规则。
- [桌面构建](../../apps/product-desktop/README.md)：本地启动和交付。

<a id="dev-note"></a>
## 开发备注

增量构建会清理已删除模块的编译产物。桌面扩展通过包根加载，运行时入口由包导出和 Cordis 配置指定。
