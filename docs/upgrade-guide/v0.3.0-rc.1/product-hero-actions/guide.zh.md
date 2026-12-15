---
kind: upgrade-guide
description: 企业桌面端不再渲染自定义插槽 conversation.hero.actions。
---

# 将桌面端操作移出预设栏

[English](guide.md) | 中文

## 变更

原先无论是否已有会话，企业桌面端都会在预设旁渲染 `conversation.hero.actions`。注册到这里的插件控件现在不再显示。上游客户端没有提供过这个插槽。

## 迁移

1. 在插件的插槽注入、注册和 `PropsRuntime` 类型中查找 `conversation.hero.actions`。
2. 对于需要空白会话的控件，将这三处改用 `conversation.hero.options`。如果需要在创建会话前操作，将入口移到插件自己的页面。没有会话时，选项插槽不会显示。
3. 重新加载插件，确认入口出现在目标页面或空白会话的选项中，并检查预设仍能打开。
