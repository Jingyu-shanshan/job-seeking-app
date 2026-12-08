# 申请材料质量改进实施计划

按用户提供的 2026-12-08 设计执行。每一项先运行失败测试，再实现并重跑。使用虚构资料、现有 PostgreSQL 测试库和 Chrome 验收，不调用真实模型。

1. 草稿生成示例。先在 `drafts/routes.test.ts` 捕获两种实际请求中的系统提示，覆盖候选人证据优先、倒序、行动与团队成果归属和求职信首段；再更新 `drafts/write.ts`。
2. 岗位摘要和匹配。测试入职后使用产品作为职责，明确实操才是要求；仅有相关集成经历的实操要求返回 unknown 并引用事实。更新 `jd/summarise.ts`、`matching/match.ts` 及对应校验和测试。
3. 草稿选材。测试缺少匹配、匹配过期、事实权限变化、被移除或未经核验的要求和部分符合的引用；复用当前快照要求及匹配函数，只传已核验要求、匹配引用和获准事实。
4. 生成版本。测试相同结构化输入重复拒绝、输入变化解锁重写、同输入并发及失败重试。将要求和匹配引用的稳定标识保存在 artifact，并由草稿详情和职位详情使用同一个比较。保留准备流程跳过行为和历史记录。
5. 审稿及事实提示。使用 `draft-page.spec.ts`、`job-detail.spec.ts`、`facts.spec.ts` 先验证新增检查、可迁移证据和缺证据链接、事实填写指南及明确的重写入口，再改现有组件。
6. 打印及 PDF。测试短项目分页、稀疏末页提醒、历史 PDF 和原地址链接，保留语言和已有校验。使用现有 PDF 逐页数据、Angular 文档模板与 Chromium 验收脚本。将新文档模板版本持久化，旧版本保留原显示内容。
7. 使用虚构的 Integration Developer 材料贯通 Chromium 流程。跑完整单元和集成套件、类型检查、构建、格式和 lint。核对冻结附件及未验证的真实样稿边界。

## 验收命令

- 草稿、匹配、空库迁移和旧数据升级用 `npm test -w @jsa/server`，连接本地隔离的 PostgreSQL 测试库。
- 审稿、岗位和事实表单用 `npm test -w @jsa/web`。
- 全量回归用 `npm test`、`npm run typecheck`、`npm run lint` 和 `npm run db:restore-drill`。
- 运行 `npm run build` 后，执行 `node --env-file=.env scripts/ui-acceptance.mjs` 检查真实 Chrome 打印、上传及冻结附件。
