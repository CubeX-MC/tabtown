# TabTown 3D 渲染性能调研与优化规划（Issue #35）

- 状态：阶段 0–5 已实施（见下方“实施进展与最终结果”），持续回归验证
- 基线提交：`97c2bb1`（`main`）
- 关联 Issue：[agent较多时3D渲染卡顿 #35](https://github.com/angushushu/tabtown/issues/35)
- 技术栈：React 18 + `@react-three/fiber` 8.18 + `three` 0.170（WebGL2）
- 范围：浏览器渲染管线、场景层、世界视图到 React 的同步；不改变 Yjs 协议、物理与 AI 对等性。

---

## 0. 实施进展与最终结果

阶段 0–5 已按规划落地并各自提交；每一次提交都通过了 `tsc --noEmit`、全部 Vitest 用例、生产构建与相关 E2E。

| 阶段 | 提交 | 主要落地内容 |
| --- | --- | --- |
| 0 | `61ee22b` | `scripts/perf-agent-scaling.mjs` 基准脚本、`?perf=1` 只读性能面板、`npm run perf:check` draw-call 门禁 |
| 1 | `3c1d20d` | 角色中心化帧循环（`ActorFrameDriver`）与搬运/落地动画驱动器（`HaulAnimator`）；气泡抬升从 O(N²) 改为空间哈希；世界视图按脏区块重建、种子缓存、artifact 身份复用、逐切片 diff、结构化 `patchIfChanged` |
| 2 | `e5fe6fb` | 修复 GLTF 节点名 sanitize 导致 MBTI 模型从未加载的 bug；按材质合并蒙皮网格（平均 6.25→2.9 个、最差 18→8 个）；远景顶点色代理按类型 `InstancedMesh`；近景 LOD 人数/距离预算；标签图集 + 实例化单 draw call；骨架懒构建、`Skeleton.dispose()` 修复、角色不再投影 |
| 3 | `2e31641` | 资源点/静态道具/建筑按材质或磨损档实例化或合并；特征摆件与图腾共享几何/材质；移除 4 类点光源改用加色光斑；阴影手工失效 + 按需重绘；ultra 后处理 MSAA 4→2、bloom 6→4 级；动物不投影 |
| 4 | `5404b66` | 分级 `PerformanceGovernor`（标签→LOD→DPR→装饰，带滞回与缓慢回升，不重建 Canvas）；运行时 `perf` 阶梯写入 store；低帧率按 0.1s 切片追赶模拟；`perf:check` 门禁与 `tests/perf-runtime.test.ts` |
| 5 | `630ace4` | 碰撞查询按「artifacts/containers 引用 + 搬运/就座状态」缓存每个区块的 live collider patch，静止世界不再每次碰撞检测全量重扫 artifact |
| 6 | 本次提交 | 自建微雕按材质合并 part（同一材质只占 1 个网格，幽灵预览并为 1 个网格），按 spec 内容缓存并带引用计数淘汰；自定义雕塑与手持微雕的绘制/投影调用显著减少 |

最终基线（相同环境与方法：RTX 4070、1280×760、DPR 1、normal 档、headless Chromium D3D11、合成 agent）：

| 合成 agent（总 actor） | 改造前 draw calls/帧 | 改造后 draw calls/帧 | 改造前 6× CPU 节流 FPS | 改造后 6× CPU 节流 FPS |
| --- | ---: | ---: | ---: | ---: |
| 0（3） | 337 | 149 | 37 | 35 |
| 30（33） | 851 | 175 | 22 | 35 |
| 60（63） | 1,382 | 173 | 13 | 34 |
| 100（103） | 2,093 | 169 | 10 | 33 |
| 150（153） | 2,984 | 176 | 9 | 32 |

补充：

- 每 agent 边际 draw calls 从 **17.5** 降到约 **0.18**；空场景从 337 降到约 145–150（多次运行 132–150）。
- 75–150 个 agent 时 draw calls 基本不随人数增长（近景完整骨架 12 个封顶 + 远景按 16 种 MBTI 类型实例化 + 标签 1 次绘制）。
- `npm run perf:check` 当前输出：0 agents ≈132–149 draws、100 agents ≈168–171 draws（预算 200 / 260）。
- 注意：阶段 2 同时修复了 MBTI 模板从未匹配成功（GLTFLoader 将空格 sanitize 为下划线）的历史 bug，因此近景角色现在真正显示 16Personalities 模型（此前一直是程序化回退模型）。
- 未覆盖/后续可做：真实集显/移动端矩阵、ultra 4K 实机、真实 WebLLM 推理与 WebGL 的 GPU 竞争实测、`resolveCollisions` 内部分配与空间索引、`ArtifactTotem` 的完全实例化、更多交互拾取的自动化覆盖。

---

## 1. 结论摘要

当前“agent 较多时卡”的主因**不是三角形数量或像素填充率**，而是：

1. **每个 agent 的渲染对象过碎**：一个 MBTI 角色被拆成 4–18 个独立 `SkinnedMesh`，每个都单独绘制并单独进阴影 pass；再加上名牌/气泡/活动标签 3 张独立 Canvas 精灵、接触阴影、光环等，实测**每个 agent 约 +17.5 次 draw call/帧**，而只增加约 720 个三角形。
2. **主线程每帧按对象数量循环**：`ActorMesh`、`useHaulTransform`、`PropMesh`、`BuildingMesh` 等按角色/家具/建筑/农作物/动物实例各自注册 `useFrame`，即使静止、在镜头外、不在搬运中也在每帧做全量 store 读取、`Array.find`、位置写入与临时对象分配；所有 agent 同时说话时气泡抬升还是 O(N²)。
3. **世界视图全量重建导致 React 重渲染风暴**：远端 CRDT 更新最多每 64ms 触发一次 `syncWorldView`，每次都重建全部数组并通过 `withResolvedPhysics` 克隆**每一个** artifact；`React.memo` 的 artifact 节点因对象身份变化全部失效，整层重渲染。agent 越多、世界写入越频繁，重渲染越密。
4. **静态世界本身 draw call 基数偏高**：仅 3 个 agent 的空场景 normal 档已是 **337 次 draw call/帧**（166 个 artifact、171 个资源点各 3 个网格、40 栋建筑、40 盏路灯等）。
5. **缺少预算与分级**：点光源数量随物件无上限增长（每个留声机/灶台/发光地面掉落物一个 `pointLight`）；阴影每帧对所有投影物全量重绘；自适应画质只在连续 4 秒低于 48fps 后降 DPR，且无法识别 CPU 瓶颈，auto 档最终直接整档降到 `low` 并**重建整个 Canvas**。

**实测**（RTX 4070、1280×760、DPR 1、normal 档、headless Chromium D3D11）：无节流时 150 个 agent 仍为 60fps，但 6× CPU 节流下 100 个 agent 只有 10fps、150 个只有 9fps；把渲染分辨率翻倍到 DPR 2（2560×1520）对 103 个 agent 的帧率没有影响。说明当前负载是 **CPU 提交 / 场景遍历 / JS 循环受限**，弱 CPU 设备（集显轻薄本、手机）会大幅掉帧。

优化必须同时覆盖 **agent 管线**、**每帧更新模型**、**世界视图状态层** 与 **静态世界批处理** 四条线；只降 DPR 或只砍草/阴影收益有限。

---

## 2. 测量方法与基线数据

### 2.1 环境与方法

- 机器：NVIDIA GeForce RTX 4070 / 24 线程 / 32GB；Chromium headless（`--enable-gpu --use-angle=d3d11`），窗口 1280×760，DPR 1，画质 `normal`（auto 档在桌面端的选择）。
- 通过 Playwright 打开本地 Vite 页面并离线中继；在页面内动态导入 `src/state/actors.ts`，注入保持存活的合成远程 agent（围绕本机角色 2.5–10.5m 环形分布，使用真实 MBTI 模型与标签），用真实 `useFrame` 与渲染循环测量。
- 指标采集：rAF 帧间隔（`frameStats`）、在 `WebGL2RenderingContext` 各 draw 调用上计数（draw calls / 三角形）、Chrome DevTools `Emulation.setCPUThrottlingRate`（6×）与 `Profiler` 采样（0.2ms 间隔，4 秒，100 个 agent）。
- 局限：合成 agent 不做寻路/推理，但完整走 `ActorMesh` 渲染路径；未覆盖真实 WebRTC 收包、浏览器侧本地模型推理的 GPU 竞争与移动端 GPU。结论用于**相对比较与定位**，绝对值随设备变化。

### 2.2 随 agent 数量的扩展性（normal 档）

| 合成 agent（总 actor） | draw calls/帧 | 三角形/帧 | FPS（无节流） | FPS（6× CPU 节流） |
| --- | ---: | ---: | ---: | ---: |
| 0（3） | 337 | 392,938 | 60 | 37 |
| 10（13） | 506 | 398,205 | 60 | — |
| 30（33） | 851 | 410,700 | 60 | 22 |
| 60（63） | 1,382 | 433,749 | 60 | 13 |
| 100（103） | 2,093 | 464,890 | 60 | 10 |
| 150（153） | 2,984 | 501,264 | 60 | 9 |
| 150 + 全员气泡 | 3,116 | 501,344 | 60 | — |

关键斜率：**每 agent ≈ +17.5 draw calls、+722 三角形**。150 个 agent 时 draw calls 接近 3,000；无节流的 60fps 只是 RTX 4070 的余量，6× CPU 节流下 33/63/103/153 个 actor 分别为 22/13/10/9fps。

对照实验（RTX 4070）：DPR 2（2560×1520）下 33 与 103 个 agent 均为 60fps，与 DPR 1 无差异 → 在该场景下像素填充不是首要瓶颈，减少 CPU 提交和场景图对象数应优先于继续降分辨率。

### 2.3 CPU 采样（100 个 agent，4 秒，共 7,236 个样本）

| 采样归因 | 占比 | 说明 |
| --- | ---: | --- |
| `(idle)` | 41.4% | 无节流 60fps 时的空闲/等待 |
| three.js 渲染提交与遍历相关函数合计 | 约 28% | `renderBufferDirect` 4.6%、`updateMatrixWorld` 4.5%、`projectObject` 2.4%、`bindVertexArray` 2.1%、`renderObject` 2.1%、`update` 2.1%、`copyArray` 2.0%、`multiplyMatrices` 1.8%、`setProgram` 1.3%、`needsUpdate` 1.3%、`intersectsObject` 1.2% 等 |
| `townClient.ts` 内匿名函数（主循环/闭包） | 5.8% | 模拟、同步与每帧闭包 |
| `layout.resolveCollisions` | 3.0% | 每次调用都重建碰撞列表 |
| `landOriginFor`（`townClient.ts`） | 2.0% | 无缓存 |
| `ActorMesh.tsx` / `actorPose.ts` | 约 1.8% | 角色自身的每帧回调 |
| R3F `render` | 0.5% | 框架层本身开销很小 |

非空闲 CPU 时间中，**three.js 场景遍历 + 绘制提交**是最大单项；其次是 `townClient` 主循环与碰撞计算。也就是说，对象数和 draw call 的削减会直接兑现为 CPU 时间下降。

---

## 3. 根因清单（按优先级）

### P0-1 每个 agent 的渲染对象过碎，draw call 放大 17.5×

- 每个角色加载 MBTI 模板的 `SkeletonUtils.clone` 骨架副本（[mbtiAvatars.ts](../src/world/mbtiAvatars.ts#L101-L158)）。解析 `public/models/mbti_16personalities_avatars.glb` 得到每个类型 **4–18 个 `SkinnedMesh` / 2–8 种材质**（ESFJ 18 个、INFP 9、ISTP 8；平均 6.25 个网格、2.9 种材质，796–1,936 三角形/角色）。
- `buildMbtiRig` 把所有网格设成 `castShadow = true` 且 `receiveShadow = true`，因此每个网格在**主 pass + 阴影像素 pass 各绘制一次**。角色近景 LOD 的 4–18 次绘制直接变成 8–36 次。
- [ActorMesh.tsx](../src/world/ActorMesh.tsx#L245-L280) 每个角色还挂载：接触阴影面片、veil、crown、SOS 环、self 环、2 个 blink 网格、3 个独立文字精灵（[textSprite.ts](../src/world/textSprite.ts#L53-L139)）等。每个文字精灵有自己的 Canvas、`CanvasTexture` 与 `SpriteMaterial`，文字变化时新建纹理并 `material.needsUpdate = true`；活动/休息标签会随时间或状态变化触发重绘与纹理上传。按 `SCALE=2` 的满宽 4 行气泡估算单张纹理约 0.85MB（未计 mip），150 个说话 agent 同屏时理论上超过 100MB，且每次文本变化都会重新创建纹理。
- 角色加入/离开时：`loadMbtiTemplates()`（3.5MB GLB，共享缓存）+ 每个角色 `cloneSkinned` + 3 个 Canvas 精灵同步创建；大量 agent 同时加入会造成主线程长任务。
- **资源泄漏**：`MbtiRig.dispose()` 只做 `holder.clear()`（[mbtiAvatars.ts](../src/world/mbtiAvatars.ts#L153-L157)），没有调用 `Skeleton.dispose()`，每个 `SkinnedMesh` 的 `boneTexture` 在角色离开后不会被释放；反复加入/离开会持续累积 GPU 纹理。

### P0-2 每帧回调按对象数量线性增长，且充满无效工作

- `ActorMesh`（[ActorMesh.tsx](../src/world/ActorMesh.tsx#L144-L243)）每个角色一个 `useFrame`：每帧读取整个 store（`useTownStore.getState()` 解构 9 个字段），`activeHauls.find(...)` 线性扫描，创建 `haulAnim` 对象，计算标签与 `bubbleLift`。
- `bubbleLift`（[bubblePick.ts](../src/world/bubblePick.ts#L30-L39)）对每个说话角色遍历全部 `actors`；所有 agent 同时说话时是 **O(N²)/帧**；每个可见角色每帧还会调用 `activityLabel` 读取 store。
- `useHaulTransform`（[ArtifactsLayer.tsx](../src/world/ArtifactsLayer.tsx#L70-L105)）被 7 类 artifact 节点使用：每帧 `getState().activeHauls.find(...)`、重算 `lerpAngle`、`computeDropSquash`、写入 `position/rotation/scale`，无论是否在搬运、是否在镜头内。
- 同样的“按实例 `useFrame`”还出现在：`PropMesh`（[ArtifactPropsLayer.tsx](../src/world/ArtifactPropsLayer.tsx#L130-L150)）、`BuildingMesh`（[BuildingsLayer.tsx](../src/world/BuildingsLayer.tsx#L37-L51)）、`CropMesh`（[FarmingLayer.tsx](../src/world/FarmingLayer.tsx#L20-L33)）、`AnimalMesh`（[AnimalsLayer.tsx](../src/world/AnimalsLayer.tsx#L38-L195)）、`ArtifactTotem`、`ArtifactStatusPill`、`CookingFeedback`、`GroundDropMesh` 等。全项目静态 `useFrame(` 调用点 43 处，实际回调数量 = O(actors + artifacts + props + buildings + crops + animals + chunks)。
- `ArtifactStatusPill` 与 `CookingFeedback` 每帧调用 `sprite.set(...)`/`artifactProductionView`；`CookingFeedback` 即便没有烹饪也每帧计算并保留一个 `pointLight`。
- 生成类工作（世界种子、`heightAt` 等）虽已多数缓存，但 `syncStatus` 每 500ms 对多个大对象做 `JSON.stringify` 深比较（[useTownStore.ts](../src/state/useTownStore.ts#L442-L446)），且每 500ms 重建 `avatarSeeds` 对象（[townClient.ts](../src/app/townClient.ts#L2921-L2952)）。

### P0-3 世界视图全量重建 → React 重渲染风暴

- 远端世界 CRDT 变化经 `createCoalescedScheduler(64, ...)` 合并后调用 `syncWorldView`（[townClient.ts](../src/app/townClient.ts#L469-L557)），agent 越活跃触发越频繁（上限约 15 次/秒）。
- 每次 `syncWorldView` 都：重新生成/合并种子 artifact、`[...mergedMap.values()].map(withResolvedPhysics)`、`filterHiddenArtifacts`、映射搬运状态，然后一次性 `patchTown` 全部世界切片（artifacts/props/crops/animals/groundItems/containers/portals/...）。
- `withResolvedPhysics` 返回 `{ ...artifact, physics }`（[physics.ts](../packages/core/src/protocol/physics.ts#L226-L229)），即**每个 artifact 每次同步都是新对象**。`ArtifactsLayer`、`UnifiedPropsLayer` 等所有 `memo` 节点的 props 全部失效，整层 reconcile；`ArtifactsLayer.map` 还要对每个 artifact 在 `props` 中 `find`。
- 种子 artifact 每次同步重新生成对象，加剧上述问题；所有订阅这些切片的组件（不只是 3D 层）也一起重渲染。

### P1-1 静态世界基础 draw call 高（与 agent 无关的固定成本）

normal 档空场景实测 337 draw calls/帧，基线世界（3 个 actor）：166 个 artifact、171 个资源点、40 栋建筑、8 块农田、8 只动物、40 个灯柱 artifact、9 个传送门拱门。

- `WorldItemsLayer`（[WorldItemsLayer.tsx](../src/world/WorldItemsLayer.tsx#L106-L142)）：每个资源点 3 个网格（接触阴影面、光环环、资源体），且**每个节点内联 new 几何体与材质**；171 个资源点 ≈ 513 个网格组件。
- `BuildingsLayer`（[BuildingsLayer.tsx](../src/world/BuildingsLayer.tsx#L78-L85)）：40 栋建筑每栋独立 `BuildingMesh`（实体 + 发光 + 阴影），共约 80+ 绘制调用。
- `UnifiedPropsLayer`（[ArtifactPropsLayer.tsx](../src/world/ArtifactPropsLayer.tsx#L197-L210)）：同 prefab 的 40 盏路灯、9 个门拱也各自构建几何体、各自 `PropMesh` 网格（每个 1–2 个网格 + 阴影）；只有 `PlacedPropsLayer` 做到了按区块合并（[ArtifactPropsLayer.tsx](../src/world/ArtifactPropsLayer.tsx#L91-L109)），可作为范本。
- `ArtifactsLayer`（[ArtifactsLayer.tsx](../src/world/ArtifactsLayer.tsx#L754-L798)）：每个 artifact 1–6 个网格；`ArtifactTotem` 每个实例单独 `new OctahedronGeometry/TorusGeometry/RingGeometry/CylinderGeometry` 并挂 2 个独立材质（[ArtifactsLayer.tsx](../src/world/ArtifactsLayer.tsx#L697-L751)）；`MicroGeometryMesh` 每个 part 一个网格，最多 12 个 part（[MicroGeometryMesh.tsx](../src/world/MicroGeometryMesh.tsx#L86-L120)），自建微雕即可产生 24 次绘制（含阴影）。
- 地形每个 chunk 4–5 个网格（地面/实体/植被/发光，ultra 另有叶片）× 9 个可见 chunk；远处虽然有视锥剔除，但很多细小物件仍共享刷新。

### P1-2 点光源无预算，随世界物件增长

- `pointLight` 来源：[ArtifactsLayer.tsx](../src/world/ArtifactsLayer.tsx#L282)（留声机）、[ArtifactsLayer.tsx](../src/world/ArtifactsLayer.tsx#L412) 与 [#L481-L583](../src/world/ArtifactsLayer.tsx#L481-L583)（篝火/灶台等 `CookingFeedback`；即使 `intensity=0` 也作为灯光存在并始终参与光照列表）、[WorldItemsLayer.tsx](../src/world/WorldItemsLayer.tsx#L66)（会发光的可拾取物）。
- three.js 前向渲染下，每个可见 `PointLight` 都会进入所有受光材质的逐片元光照循环；灯数量变化还会触发**着色器重编译**。agent 放置灶台/篝火/装饰灯越多，所有表面越慢，且新灯出现时会卡一下。

### P1-3 阴影每帧全量重绘

- Canvas 使用 `shadows="soft"`（PCFSoftShadowMap）；normal 贴图 1024、ultra 2048，阴影相机范围 34m（[richShading.ts](../src/world/richShading.ts#L5-L6)、[SkyAndLight.tsx](../src/world/SkyAndLight.tsx#L142-L153)）。
- 没有关闭 `shadowMap.autoUpdate`；虽然光源按 texel 对齐（避免爬行），但每帧仍重绘全部投影物。所有 agent 的每个 SkinnedMesh 都投影，等于把 agent 的 draw call 再翻一倍；大量静态建筑/资源点也重复进阴影 pass。

### P1-4 后处理（ultra）成本

- [PostPipeline.tsx](../src/world/PostPipeline.tsx#L76-L127)：全分辨率半浮点 HDR + 4×MSAA + 深度纹理的 scene target，半分辨率 AO、光束、blend，6 级 bloom（6 次 down + 5 次 up），最后 final；一次世界渲染 + 约 15 个全屏 pass。仅在 ultra 开启，但 4K/集显上成本显著；目前只有 `hasPost` 一个开关，没有子效果预算。

### P1-5 自适应画质粒度粗、响应慢、方向单一

- [RenderGuards.tsx](../src/world/RenderGuards.tsx#L30-L63)：`AdaptiveResolution` 每 2 秒采样一次，连续 2 次（≥4 秒）低于 48fps 才把 DPR 乘 0.8（最低 0.7）；auto 档在再次不达标时直接 `level: 'low'`，`Canvas` 的 `key` 含 level，导致整块画布重建、着色器重新编译、全部几何/纹理重建（[TownCanvas.tsx](../src/world/TownCanvas.tsx#L41-L103)）。
- 它只降 DPR、不降特性；而实测显示瓶颈在 CPU 提交（DPR 2 与 DPR 1 的 FPS 相同），降 DPR 无法解决 CPU 瓶颈，还可能白白损失清晰度。`low` 档又同时砍掉阴影、草、粒子、叶子、后处理，滑档过猛且不可恢复。
- 画质档位（[quality.ts](../src/world/quality.ts#L18-L22)）没有 agent/标签/点光源/阴影投影者/批处理/LOD 预算。

### P2 附带发现：模拟侧 CPU 与渲染耦合

- 100 agent 采样中 `layout.resolveCollisions` 占 3.0%、`landOriginFor` 占 2.0%。`resolveCollisions` 每次调用都 `filter/map` 重建碰撞列表（[layout.ts](../src/world/layout.ts#L326-L355)）；`landOriginFor` 无缓存（[townClient.ts](../src/app/townClient.ts#L805)）。
- `town.tick(dt)` 由渲染 `useFrame` 驱动（[PlayerController.tsx](../src/world/PlayerController.tsx#L143-L176)、[#L199-L209](../src/world/PlayerController.tsx#L199-L209)、[#L228-L233](../src/world/PlayerController.tsx#L228-L233)）。帧率掉到 10fps 时模拟也只有 10Hz，`dt` 上限 0.1s，使移动/网络更新看起来更“卡”。后续应把模拟步进与渲染帧率解耦。
- 本地模型推理期间 Canvas 切到 `frameloop="demand"` 由 `FrameGovernor` 限 30fps（[TownCanvas.tsx](../src/world/TownCanvas.tsx#L63-L72)），推理本身在 Worker（`agentController.ts`）中，但 WebGPU/WASM 会与 WebGL 竞争 GPU；多 agent 本地推理与渲染叠加的影响本次未测，需在实机模型场景补测。

---

## 4. 优化目标（验收基线）

以当前测量环境为参考（RTX 4070、1280×760、DPR 1、normal 档、合成 agent），目标是：

| 指标 | 现状 | 目标 |
| --- | --- | --- |
| 空场景 draw calls/帧（normal） | 337 | ≤ 160 |
| 100 agent draw calls/帧（normal） | 2,093 | ≤ 650 |
| 每 agent 边际 draw calls（normal） | 17.5 | ≤ 4（近景）/ ≤ 2（远景 LOD） |
| 100 agent draw calls/帧（ultra） | —（未测） | ≤ 1,200 |
| 6× CPU 节流、100 agent FPS | 10 | ≥ 30 |
| 平稳运行主线程 JS（不含 GPU 等待） | 每帧约 8–10ms（按采样折算） | 100 agent 时 ≤ 6ms |
| 角色加入导致的主线程长任务 | ×（未测，实测有 50ms+ 峰值） | p95 ≤ 50ms，无 >100ms 长任务 |
| 中等集显 1080p normal、60 agent | — | 平均 ≥ 50fps、p95 帧 ≤ 24ms |
| 移动端 low、20 agent | — | 平均 ≥ 30fps |
| 视觉 | — | 近景 normal 档无可见缩水；远景 LOD/阴影变化需截图评审 |

以上数字是**工程目标**，由阶段 0 的基准脚本在实现过程中持续校准；在 6× CPU 节流下达到 30fps 意味着普通笔记本 CPU 有足够余量。

---

## 5. 分阶段优化路线

排序原则：先移除每帧 O(对象数) 的无效工作与状态重渲染（低风险、当天可验证），再重构 agent 渲染管线（收益最大），然后做静态世界批处理/光照/阴影/后处理，最后完善自适应治理与基准门禁。阶段 1–2 完成即可拿到大部分收益。

### 阶段 0：可回归的测量基线（0.5–1 天）

- 新增性能基准脚本（Playwright + Vite dev server）：注入 N 个合成 agent（保持 `lastSeen` 存活）、采集 draw calls/三角形/帧率/长任务、可选 CPU 节流倍率与 DPR；输出与第 2 节同格式的表格。
- 增加只读调试开关（查询参数或设置里的“显示性能统计”），显示 `renderer.info.render.calls/triangles`、程序数、几何/纹理数、帧时间，默认关闭。
- 在 `docs/` 固化本文档的基线数字与复现命令，作为每个 PR 的前后对照。
- 验收：一条命令在开发机复现 337 → ~2,093（100 agent）的 draw call 曲线（数值可因世界状态略变，记录实际值）。

### 阶段 1：帧循环与世界状态层（2–4 天，P0，低风险高收益）

1. **去掉按对象的 `useFrame`（核心）**
   - 建立少量中心化系统：角色更新器、搬运/落地动画更新器、标签/状态更新器；各自一个 `useFrame`，按帧遍历数组与脏集合。
   - 静态 artifact/prop/building/crop/ground item 的变换只在 React 提交时写入；每帧只处理 `dirty` 集合（正在被搬运、正在落地挤压、正在变形、选中/悬停环等）。
   - 搬运更新只遍历 `activeHauls`（通常 0–个位数），不再让每个 artifact 反向 `find` 整个 haul 列表。`useHaulTransform` 从 7 类节点中移除，改为由中心系统维护 `Map<artifactId, Object3D>` 或 ref 注册表。
   - `BuildingMesh`、`PropMesh`、`AnimalMesh` 等不再各自每帧读 store；角色/动物/作物更新由中心更新器持有数值状态，必要时用节流（10–15Hz）更新离屏/远景物。
2. **角色每帧回调瘦身**
   - 把 `bubbleLift` 提升为每帧一次 O(N) 计算（先扫描一遍收集说话者位置，再给每个说话者累加），或仅在气泡文本/状态变化时重算；`activityLabel` 改为事件/4Hz 节流更新。
   - 标签与状态 pill：文字只在变化时 `set`；可见性、透明度、缩放由中心更新器批量写；不在每帧构造临时对象（`haulAnim` 等）或做 `getState()` 全量解构。
   - 精简要 store 依赖：每帧所需的字段用版本号/缓存快照读取，避免为取 `isTuring` 等慢变字段每帧解构 store。
3. **世界视图结构化共享**
   - `withResolvedPhysics` 按 artifact 缓存（key: `artifactId` + `lastMutatedAt`/版本/相关字段指纹），未变化的 artifact 复用旧引用；`syncWorldView` 不克隆任何未变 artifact。
   - 种子 artifact 按 chunk 缓存（`seedBuildingArtifacts`/`generateSeedSmallvilleArtifacts`/`generateSeedWorldArtifacts` 结果只在窗口或种子依赖变化时重建）。
   - 按切片 diff：只 `patchTown` 实际变化的 key/元素；数组未变时保留原数组引用。进一步可以把世界数据拆成按 chunk/artifactId 的细粒度订阅，`ArtifactsLayer`、`UnifiedPropsLayer`、`FarmingLayer`、`AnimalsLayer`、`WorldItemsLayer` 只订阅自己需要的部分。
   - 消除 `patchIfChanged` 的 `JSON.stringify` 深比较（用 revision counter 或显式 dirty 标记），只在数据真正改变时写入；`avatarSeeds` 仅在 actor 增删/种子变化时更新。
4. 验收
   - 静态世界里 `useFrame` 回调数量为常数（不随 artifact/建筑数量增长）；可使用调试计数断言。
   - 一次远端世界更新（改 1 个 artifact 的时间戳）只导致对应 artifact 节点重渲染（React Profiler 验证），不再整层重渲染。
   - 6× CPU 节流、100 agent 场景 FPS 相对现状显著提升（目标至少 +50%，最终 ≥ 阶段目标），长任务消失。

### 阶段 2：Agent 渲染管线重构（5–8 天，P0，收益最大）

1. **统一的标签批处理**
   - 所有角色名牌/气泡/活动标签进入一个（或 2 个：名牌、气泡）动态图集纹理 + 单个 `InstancedMesh`（quad 面向相机）；实例矩阵/UV 由中心更新器在文字变化时写，每帧仅更新可见性与透明度/位置。
   - 标签按优先级（本机角色、说话者、最近者）受每档 `maxLabels` 预算限制，超出不显示；过远不生成/不更新。
   - 池化 canvas 与纹理，避免每次文字变化都新建 `CanvasTexture` 与 `material.needsUpdate`；活动标签节流到 4–10Hz；保留 ZH/EN 文本与现有视觉风格（圆角白底、徽标点、气泡尾巴）。
   - `PlotsLayer` 的 `TagLabel`、`PlacedPropsLayer` 的 `PropLabel`、`ArtifactStatusPill` 也可复用同一图集系统（降低世界侧 draw call）。
2. **角色 LOD 与合批**
   - 加载 16 个 MBTI 模板时，按材质合并每个类型的全部 `SkinnedMesh`：ESFJ 18→约 8 个材质组，其余类型 2–3 个；更彻底的做法是把贴图烘焙为顶点色/统一图集，把近景压到 1–2 个蒙皮网格（需要验证外观，可先做按材质合并）。
   - 定义 LOD 分档（阈值可按画质档位配置）：
     - **近景**（如 ≤12–15m）：完整蒙皮骨架 + 合并后的网格（normal 2–4 个 draw，ultra 可保留原始 4–8 个），仅这些角色可投影（或仅最近 N 个）。
     - **中景**（约 15–35m）：同类型角色用 `InstancedMesh`（每个 MBTI 类型 1 个绘制 + 可选 1 个阴影/贴花），实例矩阵由中心更新器每帧/降频写入，播放走路起伏、朝向、坐/倒等姿态；或至少合并为单网格静态姿态。
     - **远景**（>35–45m 或超出标签半径）：仍保留实例化低模/简模（避免角色凭空消失），但在 normal/low 可进一步压成与中景同一个实例批。
   - 所有远景角色退出 `SkinnedMesh` 渲染与逐角色 `useFrame`，场景图对象数从 O(agent×60–90) 降为常数 + 实例缓冲。
   - 角色基本配件实例化：接触阴影（1 次绘制全部）、self/SOS 环、皇冠等改为共享实例或仅在对应状态出现。
3. **阴影与投影预算**
   - 去掉角色所有网格的 `castShadow`（保留现有柔和接触阴影，视觉上几乎无损）；按画质档位只让最近 N 个近景角色投影（ultra 可开），normal 默认 0–4 个。
   - 阴影相机范围/贴图尺寸按档位收敛（normal 1024/28m、ultra 2048/34m）；与阶段 3 的静态阴影缓存一起验收。
4. **生命周期、预加载与对象池**
   - 预加载模板并预先计算合并网格/LOD（放到首帧后空闲时段）；只有晋升到近景 LOD 的角色才创建完整骨架 rig。
   - 按 MBTI 类型池化 rig，角色离开回收；修复 `MbtiRig.dispose()`：调用每个 `SkinnedMesh.skeleton.dispose()`（释放 `boneTexture`），不销毁共享模板几何/材质。
   - 加入角色时不要重建整个 `ActorsLayer`：按 `actorIds` 增量挂载/卸载，单个角色加载/构建放到空闲回调，避免数十个 agent 同时加入的长任务。
5. 验收
   - 100 agent、normal、1280×760：draw calls ≤ 650（现状 2,093）；每 agent 边际 ≤ 4；角色加入 p95 主线程阻塞 ≤ 50ms。
   - 6× CPU 节流、100 agent FPS ≥ 30（现状 10）。
   - 反复加入/离开 1,000 次后 `renderer.info.memory.textures/geometries` 回到基线 ±小量。
   - 近景外观与现有截图对照一致；LOD 切换处无明显跳变/闪烁（滞回）。

### 阶段 3：静态世界批处理、灯光、阴影与后处理（5–8 天，P1）

1. **资源点与地面掉落物**
   - `WorldItemsLayer`：按物品类型 `InstancedMesh`（棱晶、木材、石头三类几何）；接触阴影与光环环也实例化或合并为一个网格；共享模块级材质；取消每节点内联几何/材质创建。预计 171 个节点 × 3 网格 → 个位数 draw calls。
   - 掉落物（`GroundDropMesh`）与容器合并为实例批；只有新掉落/拾取时重建实例表；去掉每件发光掉落物的 `pointLight`（改成自发光 + 地面光斑贴片）。
2. **建筑、道具与地形按块合并**
   - `BuildingsLayer`：对当前窗口内建筑按其材质变体（full/worn/crit）分别合并为几何体，glow 合并为一个网格；40 栋建筑 → 每块约 2 个 draw（solid/glow），只在建筑集合或磨损档变化时重建。
   - `UnifiedPropsLayer`：把同 prefab 重复物（40 盏路灯、9 个门拱、栅栏、长椅）改为实例化或按 chunk 合并（参照 `ArtifactPropsLayer.tsx` 的 `buildLayers`）；仅把需要动态状态的小部件（灯泡、门口光效）拆成独立小层。
   - 地形：把 9 个 chunk 同材质（ground/solid/foliage/glow）合并成 4–5 个跨块几何，窗口切换时重建；树冠叶片仍只在 ultra/对应档位生成。
3. **Artifact 层**
   - `ArtifactTotem`：共享 4 个几何体与 4 种规则色材质（模块级），所有 totem 改为按颜色分组的 `InstancedMesh`；悬浮/旋转动画由中心更新器按实例矩阵写，只更新相机附近（≤45m）实例；4 次总绘制替代 3–4×N 次。
   - `MicroGeometryMesh`：按 `spec` 哈希缓存合并几何体（同材质 part 合并或全部合并后使用顶点色），把最多 12 个网格降为 1–3 个；缓存带上限/LRU 并 `.dispose()`。
   - 对静态且无单独交互动画的 artifact（种子 Smallville/世界种子）按 chunk 合并进静态几何；点击拾取改由空间查询/隐藏包围盒代理完成，保持 `bubblePick`/`crosshairTarget` 行为。
   - 继续保留单件网格的只有：可搬运、有独立动画/状态面板/手持的少数物件；数量上限可控。
4. **灯光预算**
   - 可配置的固定灯光池：normal 0 个点光源，ultra 最多 2–4 个（在每帧/节流调度中分配给最近的活跃火源）；其余篝火/灶台/留声机用自发光材质、加色光斑面片、已有 `LampLight` 式点精灵和地面暖光贴片表达。
   - 任何情况下不通过增删 `pointLight` 改变场景灯光数量（避免着色器重编译与逐片元成本随世界增长）；若必须保留动态灯，则固定数量、复用对象、只改位置/强度。
   - 验收：normal 档 `renderer.info` 中点光源数量为 0；多放 20 个灶台不增加光照成本，不出现卡顿尖峰。
5. **阴影缓存**
   - 设置 `gl.shadowMap.autoUpdate = false`，只在需要时 `needsUpdate = true`：玩家跨 shadow texel、太阳角度/天气变化、投影物增删移动。静态世界/建筑在两次更新之间零阴影绘制。
   - 如果保留近景角色投影：这些角色移动时触发投影更新（或单独使用第二张只含动态投影物的小阴影贴图）；normal 直接取消角色投影以进一步减半。
   - 与阶段 2 的预算表联动：写一个 `markShadowDirty(reason)` 辅助函数并在搬运/落地/建造/时段变化处调用。
6. **后处理（ultra）**
   - 将 AO/光束/混合通道降到 1/4–1/2 分辨率；bloom 6 级降到 4 级并从 1/2 分辨率起；MSAA 4→2 或改用 FXAA/SMAA；相机与物体静止帧可复用上一帧后处理结果（`frameloop="demand"` 式失效或参数比较）。
   - 把 bloom、AO、光束、颗粒拆成独立可开关子项，纳入画质预算；4K 下 ultra 目标 60fps（RTX 4070 参考机）。
7. **画质档位扩展**
   - `QualityProfile` 增补（示例）：`maxLabels`、`maxShadowCasters`、`maxPointLights`、`farLodCutoff`、`nearLodCutoff`、`shadowRange`、`shadowAutoUpdate`、`post` 子项、每块草丛数/粒子数。`low` 档走实例化简模 + 全标签图集 + 无阴影无点光。
8. 验收
   - 空场景 normal draw calls ≤ 160（现状 337）；100 agent normal ≤ 650 且其中世界侧基本不随 agent 数增加。
   - normal 0 点光源；阴影 pass 绘制调用减少 ≥ 70%（缓存生效后稳态接近 0，除触发帧）；ultra 4K 参考机 60fps。
   - 视觉回归截图（normal/ultra 各若干机位、早中晚）经人工对照，允许差异记录在 PR。

### 阶段 4：自适应性能治理与回归门禁（2–4 天）

1. **增量式性能调节器**
   - 以滚动窗口记录 rAF 帧时间、主线程 JS 耗时（可包裹业务更新器计时）与 `renderer.info`；区分 CPU 受限（JS 高/帧长）与 GPU 受限（JS 低但帧长），只在连续 N 帧（约 1–2s）超预算时动作。
   - 降级阶梯（按性价比顺序、带滞回，避免来回切换）：标签数/标签距离 → 远景角色切实例 LOD/减少投影者 → 草/粒子/装饰密度 → DPR（最低 0.75 左右，不低于可读线）→ 后处理子项 → 整档降级。
   - 恢复：连续若干秒有余量（如 p95 < 12ms）且维度未被人为关闭时逐级恢复；用户手动选的画质档不被自动降档覆盖，只在其内部做小步调整；不再通过改变 Canvas `key` 整档重建。
   - 推理模式（`isInferring`，30fps demand）单独策略：保持模拟步进独立，渲染上限与画质自动让出 GPU。
2. **模拟与渲染解耦**
   - `town.tick(dt)` 从 `useFrame` 移到固定步长累加器（如 1/30 s 或 1/20 s，单帧最多追 2–3 步）；渲染帧只做插值展示与动画。低帧率下 agent 移动速度、搬运与网络更新不跟随帧率下降。
   - 检查 `agents.step`、`interpolateRemotes`、`aoi.update` 的步进时机与上限；把纯展示计算（如 `activityLabel`、标签文本、气泡动画）移出模拟 tick。
3. **回归门禁**
   - 把阶段 0 的基准脚本纳入 `e2e/`（或 `scripts/`）：在 CPU 节流 6×、normal、100 合成 agent 下断言 draw calls 上限与最低 FPS（阈值留 15–20% 余量，仅作回归而非精确性能测试）。
   - 新增单测：LOD 选择/滞回、标签图集打包与淘汰、脏集合更新器、`withResolvedPhysics` 身份复用、`patchIfChanged` 无深比较、骨架/几何 `.dispose()` 调用（spy）。
   - 把性能预算写入 [docs/specs/3d-craft-and-audio.md](specs/3d-craft-and-audio.md) 的后续修订（本规划实施完成后）。
4. 验收
   - 人为注入慢帧（6× 节流）后 2 秒内开始降级，恢复余量后逐步回升；不重建 Canvas；10 分钟 cap 内内存稳定。

### 阶段 5：模拟与 AI 侧 CPU（后续，2–4 天，视需要）

- `resolveCollisions`：为每 chunk 预计算静态碰撞体数组（缓存过滤结果），避免每帧 `filter/map` 与跨 chunk 重复构建；移动验证走空间哈希/局部列表。
- `landOriginFor`：按 artifactId + chunk 缓存落点；`townClient` 主循环内减少临时数组/对象分配。
- `syncStatus` 的 `JSON.stringify` 比较替换为版本号；网络统计/peer 行等按需推送。
- AI 事件与聊天高频更新（agentCards 等）是否触发 HUD 大面积重渲染，用 React Profiler 确认后同样做细粒度订阅。
- 本地推理与渲染的 GPU 竞争：在真实模型生成时测量 FPS/帧时间；确认 `FrameGovernor` 的 30fps 上限与推理 Worker 优先级；必要时推理期间进一步降后处理/分辨率。

---

## 6. 工作量、顺序与预期收益

| 阶段 | 主要内容 | 预估工作量 | 风险 | 主要收益 |
| --- | --- | ---: | --- | --- |
| 0 | 基准脚本 + 统计面板 | 0.5–1 天 | 低 | 可复现、可回归 |
| 1 | 中心化更新器 + 状态层身份稳定 | 2–4 天 | 低–中 | 消除 O(对象数)/帧 CPU 工作与 15Hz 整层重渲染；稳帧、降 GC |
| 2 | 标签图集 + 角色 LOD/合批 + 阴影 + 生命周期 | 5–8 天 | 中 | 每 agent draw calls 17.5 → 目标 ≤4；100 agent 2,093 → ≤650；CPU 节流 FPS 10 → ≥30 |
| 3 | 世界批处理 + 灯光池 + 阴影缓存 + 后处理/画质预算 | 5–8 天 | 中 | 空场景 337 → ≤160；世界成本基本与 agent 数解耦；ultra 4K 可用 |
| 4 | 自适应调节器 + 模拟/渲染解耦 + 回归门禁 | 2–4 天 | 中 | 弱设备可优雅降级，不掉入“整档重建”；低帧率下模拟稳定 |
| 5 | 碰撞/落点缓存等模拟 CPU | 2–4 天 | 低 | 100 agent 采样中约 5%+ 的额外主线程开销 |

阶段 1 与阶段 2 是最优先项，预计合计 1–2 周内可拿到约 **60–75%** 的渲染 CPU 收益：去掉每帧无效回调和状态重渲染后，再让每 agent 的绘制提交从 ~17.5 降到个位数，同时世界重渲染不再全量。阶段 3 把世界固定成本从 337 压到 ≤160，并消除随世界物件增长的光照/阴影成本。最终以阶段 0 的基准脚本验收，不单凭肉眼感觉。

---

## 7. 验证清单

每个实施 PR 至少运行：

```bash
npm run typecheck
npm run test:coverage
npm run build
# 及受影响的离线 WebRTC E2E（AGENTS.md 要求）：
TABTOWN_LOCAL_SIGNALING=1 node e2e/v11-render.mjs
TABTOWN_LOCAL_SIGNALING=1 node e2e/v310-camera-mc-controls.mjs
TABTOWN_LOCAL_SIGNALING=1 node e2e/v38-agent-loop.mjs
```

性能专项（阶段 0 起）：基准脚本输出 before/after 表格；阶段 4 起作为回归门禁。

新增单测（对应阶段）：

- 阶段 1：`withResolvedPhysics` 身份复用、`syncWorldView` 仅变更新对象、`patchIfChanged` 无深比较；
- 阶段 2：LOD 选择阈值与滞回、标签图集打包/淘汰/优先级、`MbtiRig.dispose()` 释放骨骼纹理、`ActorMesh` 不再逐角色 `useFrame`；
- 阶段 3：合并几何与原始几何的顶点数/材质分组一致性、实例矩阵生成、拾取映射（`bubblePick`/`crosshairTarget`）；
- 阶段 4：性能调节器状态机（降级/恢复/人工档位保护）、固定步长累加器。

视觉验证：`e2e/v11-render.mjs` 截图类检查之外，新增 normal 与 ultra 的固定机位截图对照（白天/黄昏/夜晚、近景 5 agent、远景 100 agent），人工审阅后作为基线。

---

## 8. 风险与约束

- **AGENTS.md 红线**：`packages/core` 保持零 DOM/Three.js/Node；不新增 `.glb`/纹理/音频外部资源（MBTI 的 GLB 是唯一例外）；新几何/材质必须有 `.dispose()`；UI 文案用 `t(...)` 并补英文；新增世界行为必须保持四端对等；高频移动/动画不写 Yjs。本规划全部在浏览器渲染适配层实现，不改协议。
- **视觉回退**：移除角色投影、远景 LOD、点光改自发光、后处理降采样都会改变画面。缓解：近景 normal 保持现有观感；每次变更配固定机位截图；重要取舍（例如 normal 档关闭角色投影）先在 PR 里给出对照图。
- **拾取与交互**：合批/实例化后 R3F 的指针事件与 `bubblePick`、`crosshairTarget`、`plotPick` 需要同步适配（实例 id、artifact 映射或不可见拾取代理）；补 E2E 覆盖点击/悬停/拖动搬运/放置。
- **阴影缓存边界**：必须覆盖搬运、落地/建造、时段/天气变化、窗口切换等触发点，遗漏会留下“影子不跟人走”的视觉 bug；用集中的 `markShadowDirty` 并在 E2E 里检查启用状态。
- **React 身份复用**：错误的复用会让 UI 不更新或显示旧数据；以 revision/fingerprint 为准并补单测，再用 React Profiler 验证渲染次数。
- **基准波动**：无头浏览器、驱动和后台任务都会影响 FPS。判断以 draw calls/场景对象数/主线程 JS 时间为主，FPS 阈值为辅并留余量；不同硬件上补充手工验证（集显笔记本、手机/平板）。
- **GPU 竞争未测**：本地模型推理（WebGPU/WASM）与 WebGL 的资源竞争可能放大“agent 多时卡”的体感，阶段 0 的基准应在接入真实/模拟推理的两种状态下各跑一遍，再决定阶段 5 是否需要隔离/降载。
- **MBTI 资产许可**：模型为 CC-BY-NC-SA-4.0，运行时做网格合并/LOD 属于本地派生渲染，不新增分发文件；不得将其重新打包为其他资产或引入新的外部模型。

---

## 9. 附：一句话行动清单

1. 先做基准脚本（阶段 0）→ 2. 拆掉逐对象 `useFrame` 与世界视图克隆（阶段 1）→ 3. 标签图集 + 角色 LOD/合批 + 角色不投影（阶段 2）→ 4. 资源点/建筑/道具/artifact 批处理 + 灯光池 + 阴影缓存 + 后处理预算（阶段 3）→ 5. 自适应调节器 + 模拟/渲染解耦 + 回归门禁（阶段 4）。

目标：normal 档 100 个 agent 时 draw calls 从 ~2,100 降到 ≤650、6× CPU 节流下从 10fps 升到 ≥30fps，同时空场景从 337 降到 ≤160，并为后续更多 agent/WebLLM 推理留出余量。
