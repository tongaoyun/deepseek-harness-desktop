# 专家与专家团

在“扩展能力 → 专家套件 → 我的”创建、导入和编辑个人内容。在“市场”使用公司发布的内容。

## 专家包

包目录为 `experts/<slug>/`，必需文件为 `manifest.json` 和 `config/SOUL.md`。可选的 `config/AGENTS.md` 提供工作规则，`references/` 和 `assets/` 存放参考资料与模板。

```json
{
  "worker": { "suggested_name": "order-expert" },
  "description": "核对订单异常并提供处理建议"
}
```

`worker.suggested_name` 使用小写字母、数字和单个连字符，最多 80 字符。简介为 1～2,000 字符。可选的 `tags` 最多 64 项，每项最多 128 字符。展示名称、分类和头像由产品目录管理。

编辑器可导入目录或 ZIP，导出完整 ZIP。导出已发布的专家时，文件须与目录记录的 SHA-256 一致。

每包最多 2,048 个文件，总大小不超过 32 MiB。清单和两份说明各最多 128 KiB。说明使用 UTF-8，`SOUL.md` 必须有正文。路径须可跨平台保存，禁止链接、路径穿越和名称冲突。

## 专家团

团队文件为 `teams/<id>.json`，最大 2 MiB。根字段为 `schemaVersion: 1`、`id`、`team`。`team` 定义目标、约束、交付要求、主理人规则、任务示例和 2～8 位不同成员的分工。成员通过 `expertSlug`、`expertVersion` 和 `expertSha256` 固定版本，`duty`、`instructions` 说明职责。

保存团队时校验成员版本。发布公司团队前，每位成员都须为已发布且可读取的公司专家。控制中心提供完整格式示例。

## 提交与审核

1. 员工在个人专家或专家团条目选择“提交发布”。
2. 管理员在控制中心查看说明、附件及成员版本，通过后发布到市场。拒绝时填写原因，员工可修改后重新提交。
3. 管理员也可直接导入单项资源，核对预览和差异后发布或下架。

提交和审核结果独立于员工的本地内容。公开资源包只包含可分享的说明和资料。

## 同步与存储

服务端通过 Nacos 的 `deepseek-harness-content` 命名空间管理内容。专家使用 AgentSpec，团队文档保存在 Config 的 `DEEPSEEK_HARNESS_CONTENT` Group。PostgreSQL 保存归属、审核记录、版本引用和发布索引。

桌面按员工缓存资源。同步时按索引复用或下载指定版本，校验 SHA-256、文件归属和数量，完整目录就绪后启用。新会话固定资源版本，子会话继承。执行前重新校验固定内容，缺失或损坏时停止执行并保留会话记录。[专家模块](../../../packages/deepseek-harness-product/experts/README.md)
