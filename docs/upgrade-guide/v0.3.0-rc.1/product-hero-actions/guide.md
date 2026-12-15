---
kind: upgrade-guide
description: The enterprise desktop client no longer renders the custom conversation.hero.actions slot.
---

# Move desktop actions out of the preset row

English | [中文](guide.zh.md)

## Change

The enterprise desktop client previously rendered `conversation.hero.actions` beside the preset with or without a Session. Plugins registered there no longer appear. Upstream clients did not provide this slot.

## Migration

1. Find `conversation.hero.actions` in your plugin's slot injection, registration and `PropsRuntime` types.
2. For controls that require a blank Session, use `conversation.hero.options` in all three places. For actions needed before a Session exists, move the action to your plugin's own page. The options slot does not render without a Session.
3. Reload the plugin. Verify that the action appears on the chosen page or in the options of a blank Session and that the preset still opens.
