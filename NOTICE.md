# 来源与第三方组件

本仓库是独立维护的衍生版本。没有从原工作区复制 Git 历史。下列版权归属及许可继续适用。

- **Boss Helper** © 2024 Ocyss，基于 [Ocyss/boss-helper 的 09df246](https://github.com/Ocyss/boss-helper/tree/09df246399bd4edd4a1e35793bfe028e23578330) 及后续本地改动。保留[原始 MIT 许可](LICENSE)。上游贡献者名单可在[原仓库](https://github.com/Ocyss/boss-helper/graphs/contributors)查看。
- **devlog-ui** © 2026 Alexander Remer。为方便普通克隆构建，随库提供 [packages/devlog-ui](packages/devlog-ui/) 源码与[独立的 MIT 许可](packages/devlog-ui/LICENSE)。上游项目引用的子模块版本为 [2754bee](https://github.com/Ocyss/devlog-ui/tree/2754bee64a7fc263b287926123acefc39d77107e)。
- **站内消息适配** 继承自 [Boss Helper 的 chat 模块](https://github.com/Ocyss/boss-helper/tree/09df246399bd4edd4a1e35793bfe028e23578330/src/entrypoints/boss/chat)。保留原适配代码的来源说明。上游附带的 geek-chat-sdk v2.0.4 标注 © 2026 KanZhun、MIT。这里未收录该 SDK 的独立压缩包或预构建脚本。
- 其他依赖按各自的许可证提供。具体版本见 [bun.lock](bun.lock)，直接依赖见 [package.json](package.json)。分发编译产物时请另行核对依赖许可与署名要求。

“BOSS 直聘”和“Ghost Job”等名称用于说明适配对象和功能来源。本项目没有获得这些产品的官方背书。代码的开源许可不授予访问第三方服务或数据的权限。
