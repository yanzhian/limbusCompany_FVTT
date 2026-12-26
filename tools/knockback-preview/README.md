# 拼点击退演出预览

在项目根目录运行 `node tools/knockback-preview/build.mjs Clash-Motion.html`。生成的 HTML 内嵌资源和脚本，可直接离线打开。示例只在页面里绘制，不连接 FVTT，不更新游戏文档。

## 试播

- 连环拼点依次演示 1 格击退、反向 2 格击退、3 格破币追击和伤害结算。最后一击遇墙提前停止，胜方不追击。
- 撞墙引爆中，胜方 31 点，败方身后只有一格空间。接触和撞墙各有一次停顿与冲击。
- 平局反击展示平局重掷、低于 10 点不换格和守方反击。远程击退展示射击后留在原格。
- 「原版位移」用同一组点数、相同落点演示瞬移和先追击再拼刀的顺序。省略网络、投骰等待及部分界面，不能用于测量 FVTT 实际延迟。
- 空格控制播放，R 重播，F 跳到下一处碰撞，方向键前后移动 1/60 秒。时间轴上橙色标记为碰撞，红色为撞墙。音效默认静音，开启后由 Web Audio 合成。
- 「演出调整」可以替换两侧的 Token，选择图片仅在本地使用。两名示例人物分层挥刀，自选整图保留冲刺、倾斜、停顿、后退和追击。导出 JSON 只含场景、速度和参数，不含图片。
- 点数、行动币、生命与理智为示例数据，只演示运动与接触时机。屏幕震动只作用于预览舞台。

## 对应的正式代码

| 位置 | 当前行为 |
|---|---|
| `module/limbusCompany_FVTT.mjs` 的 `knockbackMode` | 世界设置。 |
| `module/helpers/clash.mjs` 的 `_runComboClash` | 常规非平局先等待 `repel`，再调用 `playExchange`。平局直接重掷。伤害阶段先发出攻击特效，随后传入 `chase: false`。 |
| `module/helpers/knockback.mjs` | `approach` 贴身，`repel` 判断击退和追击，`_push` 逐格验证，`_teleport` 用 `animate: false, teleport: true` 写坐标。 |
| `module/helpers/clash-vfx.mjs` | `broadcastClash`、`broadcastStrike`、风线及破币特效广播。 |
| `module/helpers/vfx/vfx-stage.mjs` | `clash` 与 `_contactMs` 根据模板命中时刻安排火花。 |
| `module/helpers/clash-total-fx.mjs` | 点数、行动币、演出队列与音效。 |

预览在构建时读取正式击退阈值、延迟常量和生命环投影。使用 VFX LAB 的四个 V3 预设。两道斩击按各自的命中时间倒推起手，碰撞后才开始退格。预绘静态刀锋，播放时沿曲线裁出可见区间。每帧从同一时间轴求值，拖动进度不会累计偏移。

目前用一维直线场景和已知墙位演示。将来接入时需要保留正式的墙体、占位、远程判定和 GM 委托更新，并区分显示位置和真实落点，避免每帧修改 Token 文档。不要重复结算震颤引爆或扣币。

运行 `node --test tests/knockback-preview.test.mjs` 可复核阈值、追击、碰撞顺序、墙体与回放。
