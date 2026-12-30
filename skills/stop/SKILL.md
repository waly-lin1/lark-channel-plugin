---
name: stop
description: Stop receiving Lark messages and stop sending answers to Lark
disable-model-invocation: true
---

Listening by this session, if any, has already been released by the plugin hook; other sessions keep listening. Do not run the wait command again and do not send anything to Lark. Answer exactly `[rearm] 本会话已停止监听（其他会话不受影响）`.
