---
name: DeepSeek Harness 资料库
description: 使用原生控件浏览资源、管理资料和阅读文档。
colors:
  primary-fill: "var(--dsw-alias-button-primary-fill)"
  primary-foreground: "var(--dsw-alias-label-primary-foreground)"
  surface-base: "var(--dsw-alias-bg-base)"
  surface-module: "var(--dsw-alias-bg-module-platform)"
  label-primary: "var(--dsw-alias-label-primary)"
  label-secondary: "var(--dsw-alias-label-secondary)"
  label-tertiary: "var(--dsw-alias-label-tertiary)"
  border: "var(--dsw-alias-border-l2)"
  hover-fill: "var(--dsw-alias-interactive-bg-hover)"
  ready-dot: "var(--dsw-alias-state-success-primary)"
  error: "var(--dsw-alias-state-error-primary)"
typography:
  headline:
    fontFamily: "var(--dsw-font-family)"
    fontSize: "20px"
    fontWeight: 500
    lineHeight: "28px"
  title:
    fontFamily: "var(--dsw-font-family)"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "28px"
    letterSpacing: "-0.02em"
  card-title:
    fontFamily: "var(--dsw-font-family)"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: "24px"
  body:
    fontFamily: "var(--dsw-font-family)"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: "20px"
  composer-reference:
    fontFamily: "var(--dsw-font-family)"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: "22px"
  label:
    fontFamily: "var(--dsw-font-family)"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: "18px"
rounded:
  native-control: "var(--dsw-radius-md)"
  native-control-small: "var(--dsw-radius-sm)"
  library-card: "12px"
  search: "7px"
  navigation-row: "5px"
spacing:
  icon-gap: "4px"
  control-gap: "8px"
  row-padding: "16px"
  card-gap: "16px"
  card-padding: "18px 20px 14px"
components:
  button-primary:
    backgroundColor: "{colors.primary-fill}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.native-control}"
    height: "36px"
    padding: "0 14px"
  button-outline-small:
    textColor: "{colors.label-primary}"
    rounded: "{rounded.native-control-small}"
    typography: "{typography.label}"
    height: "28px"
    padding: "0 10px"
  button-ghost-small:
    textColor: "{colors.label-primary}"
    rounded: "{rounded.native-control-small}"
    typography: "{typography.label}"
    height: "28px"
    padding: "0 10px"
  button-icon-header:
    textColor: "{colors.label-secondary}"
    rounded: "{rounded.native-control-small}"
    height: "28px"
    width: "28px"
    padding: "0"
  search-field:
    backgroundColor: "{colors.surface-base}"
    textColor: "{colors.label-primary}"
    rounded: "{rounded.search}"
    typography: "{typography.body}"
    height: "34px"
    padding: "0 10px"
  library-card:
    backgroundColor: "{colors.surface-base}"
    textColor: "{colors.label-primary}"
    rounded: "{rounded.library-card}"
    padding: "{spacing.card-padding}"
  navigation-row:
    textColor: "{colors.label-secondary}"
    rounded: "{rounded.navigation-row}"
    typography: "{typography.body}"
    padding: "8px"
  status-ready:
    textColor: "{colors.label-primary}"
---

# 资料库设计规范

## 布局与操作

左侧导航包含新建、最近、我的资料和共享空间。右侧按路径、目录标题和文件列表排列。窄窗口将同一导航移到列表上方，保留查询和滚动位置。标题使用 20/28px，路径使用 16/24px，正文使用 13/20px。文件行最小高度 64px，图标为 24px。

目录树使用 DSH 文件树，逐层缩进 18px，按需展开和分页。悬停或键盘聚焦时显示目录操作，打开菜单后固定操作目标。文件和文件夹支持同库拖放，目标必须可编辑。预览、附件卡片、按钮、菜单和弹窗使用 DSH 对应组件。

## 状态与焦点

后台读取保留当前目录已确认的内容、筛选和滚动位置。单页结果隐藏翻页按钮。翻页时按钮保留焦点，读取完成后可继续操作。等待、错误和重试复用原入口，反馈区预留空间。写入发生版本冲突时保留草稿，重新读取权限和版本后再提交。部分上传成功后只重试未确认的文件。

弹窗由原生 Modal 管理焦点。关闭时返回原入口，入口消失时将焦点交回当前搜索框或所属导航。用户已移到其他有效控件时保留焦点。

## 权限

个人资料仅本人可管理和读取。共享空间所有者管理成员与文件，可编辑成员管理文件，只读成员浏览文件。授权对象支持员工、部门和全公司。可用操作跟随服务端返回的权限，每次读写均由服务端校验。

对话成果由用户选择位置后归档。共享文件可展示来源类型，仅创建者可进入原会话。
