---
kind: package-bundle
description: "企业登录、资料库和反馈界面。"
---

# 企业界面

## Summary

本包通过官方界面插槽提供员工登录、资料库、专家套件入口和反馈。布局、焦点和交互规则见[界面设计](DESIGN.md)。

## Table of Contents

- [登录](#登录)
- [资料库](#资料库)
- [创建与反馈](#创建与反馈)
- [模型体验](#model-experience)
- [已知限制](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

## 登录

左下角员工菜单提供登录、设置和反馈，软件更新在桌面应用菜单中检查。同一员工续期时保留页面和草稿；切换员工或退出登录时清除。

## 资料库

- “最近”汇总各库文件，“我的资料”和共享空间按目录浏览。左侧只列文件夹，文件在右侧列表打开。
- 可编辑目录支持上传、新建文件夹、重命名、同库移动和删除。
- 上传文件夹保留层级和空目录，部分失败时只重试未确认的文件。
- 对话加号菜单可搜索并跨目录选择文件，每次最多 20 个、总计 100 MB。
- 对话产物通过“保存到资料库”归档。

## 创建与反馈

创建资料、专家或专家团时，在官方对话中填入需求草稿。反馈支持文字和截图，提交失败时保留草稿。

## Model Experience

### Product 企业界面

#### What the model sees

选中的资料文件通过 `ConversationController.createDrafts` 交给官方附件流程。

#### Token effect

界面不增加模型 Token。

#### KV Cache effect

不影响模型缓存。

## Known Limitations and Deferred Work

- 企业功能需要员工已登录，并能访问企业服务。

### Dev Note

文案放在 `src/locales.ts`，控件和主题使用官方组件。
