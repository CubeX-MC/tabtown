# TabTown 物体交互闭环：断链诊断与重构报告

> 范围：`packages/core/src/agent/{affordances,brain,planner,grounding}.ts`、`packages/core/src/protocol/{traits,production,items,stations,v2_1,artifactSync,validator,tap}.ts`、`packages/daemon`、`src/agent`、`src/app/townClient.ts` 与 3D `src/world`。
> 目标闭环：到达物体 → 动态弹出 Affordance 菜单 → 确定性状态结算 → Yjs 原子落盘 → 3D 可见产出。

## 1. 断链诊断（“去烤炉烤面包”）

1. **旧 Affordance 是全局常驻暴露，不是按距离/上下文门控。**
   `buildCoreAffordances()` 每个 tick 都按显著性生成最多 8 个动作，物体的 `station_*`、`craft_recipe`、`mutate_artifact` 等底层动作与聊天、闲逛、探索混在同一全局菜单里。没有 `interaction_radius` 到达门控，也没有“远看能力标签、近看动作开关”的两阶段视图。
2. **没有任何 `arrived` 边沿事件。**
   旧实现只有若干 `dist <= 12` 的候选项；`AgentBrain.tick` 只拿到早已拼好的 `repertoire.affordances`。Agent 进入炉边不会收到一次性 `arrived` 推送，也没有进入 / 离开 / 状态显著变更的状态机。
3. **核心物理/交互规则缺失或依赖用户手写配置。**
   - 没有内置 `heat_source / cooking_surface / container / signboard` Trait 映射；
   - 没有 `bake_bread` 与 `flour` 配方，只有 `cooking_stove` 的旧“生肉/小麦塞入 smelter，等待后取输出”；
   - `container`、`signboard` 没有存/取、读/留言动作；没有统一的灶台冷却与物品产出语义；
   - 越距物体专属调用没有统一 `goto(artifact_id)` 兜底；
   - 到达菜单没有 `available/reason`，小模型无法从“缺面粉”推导子目标。
4. **Yjs 状态写入与 3D 可见反馈不完整。**
   旧的 `station_insert/take` 确实会由内核写入 `artifactStates`，但通用 `mutate_artifact` 可由文本/发言直接改状态，存在“嘴上烤好面包”的路径；旧 3D 仅有有限的炉火点光/烟雾，没有稳定的面包产出实体、烘焙进度或“台面有成品”的持续可读状态。
5. **4B 模型偏向聊天 / 原地复读的 Prompt 与调度原因。**
   - 全局菜单包含 `reply/greet/wander` 等低门槛选项，`MAX_AFFORDANCES=8` 选择熵过高；
   - 没有 arrived 边沿，模型站在炉边每个 tick 都能看到同一菜单，容易反复选择社交/闲逛；
   - `planner` 不读取地标能力标签，不把 `bake_bread` 等作为计划目标；
   - `silentWorkFallback` 只覆盖 wander/harvest 等旧动作，无法把空回复/复读拉回物体工作；
   - 直接工具调用即使越距也会进入业务入口；部分 CoT 模型把最终 JSON 留在 `reasoning_content` 而返回空 `content`。

## 2. 修复后的闭环

- **两阶段暴露**：规划模式由 `buildCoreAffordances(..., { planning: true })` 过滤所有工位底层动作，最多展示 5 个远距地标 `approach_artifact`，带极简 `tags`（如 `["bake_bread","warm_up","add_fuel"]`），映射为 `goto({ target: artifact_id, x, z })`。
- **到达边沿**：`createArrivalTracker()` 只 emit 一次 `entered`；在半径内仅在 `stateText / production / output / lastMutatedAt` 等显著签名变化时 emit 一次 `state_changed`；站定不变不会重复弹窗。
- **2–5 项到达菜单**：`buildArtifactMenu()` 始终包含 `leave`；锁定核心动作仍显示 `available:false + reason`（内核默认英文，例如 `Requires Flour x1 (backpack: 0)`；浏览器中文通过 `t()` 注入 `需要 面粉 x1（当前背包: 0）`）。
- **本地化文案**：`production.ts` 不再硬编码中文，默认 `DEFAULT_PRODUCTION_COPY` 为英文并接受 `copy?: ProductionCopy`；`buildArtifactMenu`/`buildPlanningList` 的标签全部经 `AffordanceLabels` 注入（浏览器实现在 `src/agent/artifactText.ts`，英文映射在 `src/i18n/en.ts`）。Daemon / AgentBrain 提示词与回执统一为英文，英文界面不再混出中文。
- **越距兜底**：`gateArtifactInteraction()` 在 `AgentBrain` 中把越距的物体专属工具调用改写为 `goto(artifact_id)`；daemon 工具入口同样返回 `too_far` + `goto` 引导；`mapAffordanceToTapTool()` 对远距到达动作先 `goto`。`reachFor()` 对物体动作使用 `interactionRadius`（默认 2.8m，自定义 2–6m），工位动作使用 2.6m，与 daemon / 浏览器执行端一致。
- **确定性内核**：`applyArtifactAction()` 是浏览器 / daemon 共用纯函数：校验条件 → 消费背包 → 更新物体 `station/production/traits` → 返回回执与失败原因。失败时原样返回 artifact 与 inventory，不会部分写入。`bake_bread` 不覆写 smelter 的 `burnStartedAt/burnDurationMs/cookStartedAt/cookElapsedMs`，并在炉灶正在加工其他食材时锁定并给出原因；叠烤时台面 `stateText` 写入真实总数（`x2`/`x3`…）；`add_fuel` 记录炉膛真实燃料堆叠数量；`leave_message` 先经 `cleanAgentSpeech` 再 `escapeUntrustedWorldText`。
- **访问控制**：`artifactAccessError()`（`v2_1.ts`）是共用纯函数；daemon `artifact_action`（可自动出示与 `gateIssuerPeerId` 匹配的持有承诺函，或显式 `attachedClaimId`）与浏览器 `townClient.survivalAs` 使用同一校验，支持 `public / holder / claim_gated / trust_gated`。
- **Yjs**：`SemanticArtifact` 新增持久字段 `traits / interactionRadius / production`，经 `artifactSync.ts` 的 `toStateRecord/apply` 同步；daemon `refreshChunkDocView` 的内联 `artifactStates` 重放同样校验并合并这三个字段；浏览器 `townClient` 与 daemon `executeTool` 用 `putArtifact` / `writeChunkRecord('artifactStates')` 原子落盘（`artifact_action` 在 loopback 模式也写本地 chunk doc），`artifact_mutate` 广播携带 `traits / interactionRadius / production` 供即时合并。
- **3D**：`ArtifactsLayer` 监听 Yjs 投影后的 store artifact；先判 6 秒烘焙窗口再判 `production.output`，因此 `bake_bread` 立即结算后仍显示实时进度牌（如 `烘焙中 42%`），窗口结束显示 `热面包 ×N 已出炉`；火焰、蒸汽与文字牌初始 `visible={false}`，空闲物件首帧不闪烁。
- **行动权重 / CoT**：`planner` 将地标 tags 写入提示词并优先绑定能执行目标的锚点；`AgentBrain` 在 arrived / 有 tag 物体时，对空输出、纯 prose、锁定选项与静默观察执行可用工作兜底（必要时 `leave` 退出）；`silentWorkFallback()` 只选 `take_output / read_sign / warm_up` 或 `leave`/非侵入工作，不会自动消耗背包或写容器；锁定选项的因果记忆在 daemon（即使同时发出 fallback 动作）与浏览器 Worker 都会落盘；`openaiClient` 的 `recoverTrailingActionFromThought()` 仅在推理末尾存在完整动作 JSON 且 `content` 为空时恢复结构。工作台在通用与 planning 视图均暴露 `flour`（`wheat x2 → flour x1`）配方。

## 3. 默认 Trait → Affordance 映射

| Trait | 自动挂载动作 | 说明 |
| --- | --- | --- |
| `heat_source` | `warm_up`、`add_fuel` | 添柴消耗背包燃料；取暖返回回执 |
| `cooking_surface` | `bake_bread`（需组合 `heat_source` 才可用） | 单 `cooking_surface` 保留锁定项并说明“需要 热源” |
| `cooking_surface + heat_source` | `bake_bread`、`warm_up`、`add_fuel`、`take_output` | `flour x1 → 热面包 x1`，冷却 2.5s，视觉工作窗 6s |
| `container` | `store_item`、`take_item` | 容量 24；失败返回“容器已满/容器是空的” |
| `signboard` | `read_sign`、`leave_message` | 留言写入 `production.message` 与 `stateText` |
| 无 Trait 通用物件 | `mutate_artifact`、`leave` | 保留通用语义交互，但不再承担生产结算 |

内置 `catalogId` 推断：`cooking_stove → cooking_surface + heat_source`、`campfire_hearth → heat_source`、`icebox_cooler / crate / lockbox → container`、`public_chalkboard / signpost / board / notebox → signboard`。Agent 通过 `create_artifact` 可显式传 `traits` 与 `interactionRadius`，未显式传时由 `catalogId` 自动推断并随 Yjs 状态记录保存。

## 4. 改动文件

### Core 协议与内核
- `packages/core/src/protocol/traits.ts`（新增）：Trait 定义、推断、能力 tags、`production` 结构校验、默认半径。
- `packages/core/src/protocol/production.ts`（新增）：`applyArtifactAction`、可用性/缺失原因、`flour → bread` 配方、容器/告示牌/燃料结算。
- `packages/core/src/protocol/limits.ts`（新增）：无依赖 chunk 上限，解耦 constants ↔ v2_1/items 循环。
- `packages/core/src/protocol/v2_1.ts`、`validator.ts`、`artifactSync.ts`、`items.ts`、`stations.ts`、`tap.ts`、`constants.ts`、`ecology.ts`、`landmarks.ts`、`mediaRelic.ts`。
- `packages/core/src/agent/affordances.ts`：两阶段菜单、arrival tracker、gate、映射、prompt 状态格式、fallback。
- `packages/core/src/agent/brain.ts`：arrival 注入、锁定兜底、越距 gate、工作优先 fallback、planner 能力标签。
- `packages/core/src/agent/planner.ts`：能力标签提示、`bake_bread` 等计划目标、锚点优先。
- `packages/core/src/agent/grounding.ts`、`packages/core/src/llm/openaiClient.ts`、`packages/core/src/index.ts`。

### Daemon / Browser
- `packages/daemon/src/daemon.ts`：`artifact_action` 与 8 个专属工具入口、`too_far` 引导、Yjs `artifactStates` 落盘、资源投影中的 `traits/production/tags`。
- `packages/daemon/src/fleet/agentLoop.ts`：arrival tracker、能力 tags 映射、salient 预算优先保留 trait 物体、TTL 回执。
- `src/agent/agent.worker.ts`、`src/agent/engines/fsmEngine.ts`、`src/agent/artifactText.ts`（浏览器 `ProductionCopy` / 到达菜单本地化）、`src/agent/types.ts`、`src/agent/agentController.ts`、`src/agent/prompt.ts`、`src/agent/senses.ts`。
- `src/app/townClient.ts`、`src/app/artifactCopy.ts`。

### 3D / i18n
- `src/world/ArtifactsLayer.tsx`、`src/world/artifactModels.ts`、`src/world/itemCatalog.ts`、`src/i18n/en.ts`。

### 测试
- `tests/artifact-affordances.test.ts`、`tests/artifact-closed-loop-fixes.test.ts`（新增）。

## 5. 运行结果

- `npm run build:packages`：通过。
- `npm run typecheck`：通过。
- `npx vitest run --reporter=dot`：**80 个测试文件、721 条测试全部通过**。
- `npm run test:coverage`：全部通过；Statements **88.58%**、Branches **80.74%**、Functions **88.62%**、Lines **90.16%**（均 ≥ 80%）。
- `npm run build`：通过（Vite 生产构建成功）。
- `TABTOWN_LOCAL_SIGNALING=1 node e2e/v23-webrtc-daemon.mjs`：全部通过（`zero protocol violations`）。
- `node e2e/v11-render.mjs`：**6 项全部通过**。

新增测试覆盖（`tests/artifact-affordances.test.ts` + `tests/artifact-closed-loop-fixes.test.ts`）：
1. 远距 planning 只暴露 `bake_bread/warm_up` tags + `goto`，不把 `bake_bread` 当全局可执行工具；
2. 到达 `entered` 菜单 2–5 项、`bake_bread` 锁定且提示缺面粉、`leave` 必在；
3. 越距 `bake_bread` 被 gate 成 `goto(artifact_id)`；
4. 获取面粉后重新到达菜单变为 `available:true`；
5. `applyArtifactAction` 原子扣除 1 面粉、更新炉台 `production + smelter.output + activityKind`、生成面包输出；叠烤 2/3 个时 `stateText` 与总数一致；
6. smelter 正在加工时 `bake_bread` 锁定且原状态不变；仅炉火燃烧时保留 `burnStartedAt/cookStartedAt/cookElapsedMs`；`add_fuel` 记录真实燃料堆叠数；
7. Yjs state record 经 `createYjsWorld` 真实落盘并可回读；daemon 单端重放只含 state record 的 `traits/interactionRadius/production` 全部保留；
8. 双 daemon 通过 Yjs + `artifact_mutate` 广播同步告示牌动作，广播与 `town://artifacts` 均带 `traits/interactionRadius/production` 且留言文本被不可信边界围栏；
9. daemon mock-LLM 全链路：无面粉 → 远距 goto → 到达锁定菜单（同时落盘缺面粉记忆）→ 采麦磨粉 → 再次到达 → `bake_bread` → 校验库存/炉台/面包/回执；
10. 烘焙后 `state_changed` 只触发一次，下一 tick 站定不重复弹窗；
11. CoT 模型空 `content` 时从尾随推理 JSON 恢复结构化动作；
12. `claim_gated` / `trust_gated` 共享访问校验；daemon `artifact_action` 无券拒绝、持券（自动匹配）成功；
13. 工作台通用与 planning 菜单均暴露 `flour` 配方；`silentWorkFallback` 不自动消耗背包/写容器；
14. 内核英文默认文案、可注入本地化 `ProductionCopy`、浏览器中文 `t()` 文案与 EN 映射；
15. `leave_message` 拒绝 JSON 泄漏并中和分隔符伪造；`reachFor`/errand 使用 2.8m 默认与自定义半径。

## 6. 3D 可视化状态

| 状态 | 视觉 |
| --- | --- |
| `bake_bread` 进行中（6s 工作窗） | 炉台脉动点光、炉膛火焰、4 股上升蒸汽、动态文字牌 `烘焙中 42%` |
| 面包产出 | 炉台表面真实生成 1–4 个程序化面包模型（`buildBreadModel`），状态牌 `热面包 ×1 已出炉`；`take_output` 后随 Yjs 状态消失 |
| 炉台 idle / 冷却 | 火焰、蒸汽、点光全部消失；无残留弹窗 |
| 装备 `heat_source` 的 campfire | 沿用既有火焰，新增燃料后由 `production.burningUntil` 输出 `炉火正旺` 状态 |
| 自定义 Trait 物件（无 curated 模型） | `TraitFixtureNode` 程序化设备；带 `cooking_surface` 时同样显示面包与烘焙反馈 |
| 其他工位 | 既有 Gramophone/Lectern/Bookshelf/ArchiveDesk、可搬运、损坏、状态牌逻辑保持不变 |
