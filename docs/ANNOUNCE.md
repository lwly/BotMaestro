# 短介绍

发帖时整段复制。仓库地址：https://github.com/lwly/BotMaestro

## 中文

**标题：** 同时开着 Codex 和 Cursor，我做了个本地聊天工作区

我同时用 Codex、Cursor Agent、CodeBuddy、DeepSeek。每一个都关在自己的终端里，同一段上下文要讲好几遍。

BotMaestro 把这些已经登录好的 CLI 收进同一个聊天工作区：左边是项目和会话，中间是对话。Bot 可以起名字、写人设；编成小队后只对队长说话。执行在自己的电脑上，数据默认在 `~/.botmaestro`。人离开电脑时，手机用一次性配对码连上，云端只转发信封，看不到对话正文。

第一次不用登录任何 CLI，内置 mock 就能回一句。Node.js 20+，README 里有一条命令。

https://github.com/lwly/BotMaestro

## English

**Title:** Show HN: BotMaestro – a local chat workspace for Codex, Cursor, and other coding CLIs

I already run Codex, Cursor Agent, CodeBuddy, and DeepSeek. Each one sits in its own terminal, and none of them remember what I told the others.

BotMaestro is a local workspace in front of those CLIs. Projects and sessions on the left, one chat in the middle. A bot is a named contact with an engine and a persona. A team has a captain, and you talk to the captain. The CLIs run on your machine. Data stays in `~/.botmaestro`. A phone can pair with a one-time code; the relay only forwards envelopes and cannot read the conversation.

The first run uses a built-in mock, so you can send a message before logging into any CLI. Node.js 20+. The README starts with one command.

https://github.com/lwly/BotMaestro
