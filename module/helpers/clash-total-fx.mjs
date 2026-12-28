/**
 * 普通交锋只画上下金线。Token 面板随骰子定格、累加修正、破币。
 * 决胜后收回横线，伤害结算按固定角度从对角入场。
 * 斜条先同步胜方逐骰威力，再显示真正的结算伤害。
 */
import { currentTempo, dicePlaybackRate } from "./clash-tempo.mjs";
import { ClashOverlay } from "./clash-overlay.mjs";

const rollCount = (parts, panel) => parts?.[0]?.pips?.length ?? panel?.count ?? 0;

/** 分段：{ name: 显示名, value: 数值 } */
export class ClashTotalFX {
  static _overlay = null;

  /** 从启动 Dice So Nice 起最多等一秒，揭骰间隔单独跟随演出速度。 */
  static DICE_WAIT_MS = 1000;
  static DIE_STEP_MS = 720;

  /** 完整骰数的最短展示时长（ms，还会被 _speed() 缩放） */
  static ROLL_MS = 400;

  /** 连击窗口：上一次交锋结束后多久没有新交锋，黑条才退场 */
  static CHAIN_GRACE = 1200;

  /** 骰子图标：一般骰子用硬币正面，【不可摧毁】用不可摧毁的硬币 */
  static DICE_ICON = {
    default: "systems/limbusCompany_FVTT/assets/icons/Base_icon/硬币_正面.webp",
    unbreakable: "systems/limbusCompany_FVTT/assets/icons/Base_icon/不可摧毁的硬币.webp",
  };

  /** 破碎动画时长（ms） */
  static BREAK_MS = 100;

  /**
   * 音效（占位空音频，替换同名文件即可换声）
   * - add   骰子落定后，等级差/BUFF 等加值逐条浮现时，每条"当"一声
   * - break 硬币碎裂（3 个候选）
   * - win   败方已经没有硬币可碎，这一败即决出胜负（3 个候选）
   * - hit   【伤害计算】命中（3 个候选）
   * - tremor 【震颤引爆】
   * - chaos  进入【混乱阈值】
   * 数组即多个候选，每次随机挑一个，避免连击时听着重复。
   */
  static AUDIO = "systems/limbusCompany_FVTT/assets/audio";
  static SFX = {
    add: `${ClashTotalFX.AUDIO}/clash_number_tick.wav`,
    break: [1, 2, 3].map((i) => `${ClashTotalFX.AUDIO}/clash_coin_break_${i}.wav`),
    win: [1, 2, 3].map((i) => `${ClashTotalFX.AUDIO}/clash_win_${i}.wav`),
    hit: [1, 2, 3].map((i) => `${ClashTotalFX.AUDIO}/clash_hit_${i}.wav`),
    tremor: `${ClashTotalFX.AUDIO}/clash_tremor_burst.wav`,
    chaos: `${ClashTotalFX.AUDIO}/clash_chaos.wav`,
  };

  /** 伤害结算演出标记 */
  static LABEL_DAMAGE = "伤害计算";

  /** 本次拼点中是否发生过【震颤引爆】——为真时【伤害计算】的命中声换成引爆声 */
  static _tremorPending = false;

  /**
   * 调试开关：控制台里 `ClashTotalFX.DEBUG = true` 打开，
   * 会把每次演出的硬币数、来源、行动值打进控制台。
   */
  static DEBUG = false;

  static _log(...args) {
    if (this.DEBUG) console.log("%c[LimbusFX]", "color:#34c8df;font-weight:bold", ...args);
  }

  /** 连击链状态 */
  static _chain = { active: false, timer: null };

  /** 系统 socket 频道（与 ClashManager 共用同一条） */
  static SOCKET = "system.limbusCompany_FVTT";

  /** 收到开始消息就登记，即使还在排队也能接住信号。已结束的迟到信号直接忽略。 */
  static _remoteSignals = new Map();

  /** 远端播放队列：广播来得比播得快，必须排队，否则几段演出会在同一块 DOM 上打架 */
  static _queue = Promise.resolve();
  static _generation = 0;

  static _enqueue(fn) {
    const generation = this._generation;
    this._queue = this._queue
      .then(() => {
        if (generation === this._generation) return fn();
      })
      .catch((err) => console.error("[LimbusFX]", err));
    return this._queue;
  }

  /** 本次演出的 id（广播与落定信号靠它配对） */
  static _fxId = 0;
  static _nextFxId() {
    return `${game.userId ?? "u"}-${++this._fxId}`;
  }

  static _emit(payload) {
    try {
      game.socket?.emit?.(this.SOCKET, payload);
    } catch (err) {
      /* 单机或断线时忽略 */
    }
  }

  static _deferred() {
    let resolve;
    const promise = new Promise((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  /**
   * 远端消息处理（由主入口的 socket 总分发调用）。
   * 发起演出的客户端广播开始和各方的揭骰信号，
   * 其他客户端依此播放相同的骰面和加值。
   */
  static async handleSocketMsg(msg) {
    if (msg?.type === "clashFxSfx") {
      this._sfx(msg.key, msg.volume ?? 0.8);
      return;
    }
    if (!msg?.type?.startsWith?.("clashFx") || !this._enabled()) return;
    if (msg?.type === "clashFxSettle") {
      this._remoteSignals.get(msg.fxId)?.[msg.side]?.resolve();
      return;
    }
    if (msg?.type === "clashFxDamage") {
      this._enqueue(() => this.damage(msg.totals, msg.fxId, false));
      return;
    }
    // 远端的容量扩散按实际命中顺序逐次累加。
    if (msg?.type === "clashFxSpread") {
      if (msg.act === "open")
        return void this._enqueue(() =>
          this.spreadOpen({ label: msg.label, total: msg.total, broadcast: false }),
        );
      if (msg.act === "tick")
        return void this._enqueue(() =>
          this.spreadTick({ from: msg.from, to: msg.to, ms: msg.ms, combo: msg.combo, broadcast: false }),
        );
      if (msg.act === "close") return void this._enqueue(() => this.spreadClose({ broadcast: false }));
      return;
    }
    if (msg?.type !== "clashFxStart") return;

    const fxId = msg.fxId ?? "";
    const signals = { atk: this._deferred(), def: this._deferred() };
    this._remoteSignals.set(fxId, signals);
    this._enqueue(async () => {
      const common = {
        atkParts: msg.atkParts ?? [],
        defParts: msg.defParts ?? [],
        broadcast: false,
        atkDiceType: msg.atkDiceType ?? "default",
        defDiceType: msg.defDiceType ?? "default",
        atkCoins: msg.atkCoins ?? 0,
        defCoins: msg.defCoins ?? 0,
        noBreak: !!msg.noBreak,
        hitSfx: !!msg.hitSfx,
        panels: msg.panels,
        fxId,
        decisive: !!msg.decisive,
        lost: msg.lost,
      };

      try {
        if (msg.mode === "solo") {
          const side = msg.side ?? "atk";
          await this.playSolo({
            side,
            panel: msg.panel,
            opponentDice: msg.opponentDice,
            fxId,
            parts: msg.parts ?? [],
            reroll: !!msg.reroll,
            label: msg.label ?? "",
            diceType: msg.diceType ?? "default",
            coins: msg.coins ?? 0,
            broadcast: false,
            startDice: msg.withDice === false ? null : () => [signals[side].promise],
          });
        } else if (msg.mode === "seq") {
          await this.playSequence({
            order: msg.order ?? ["def", "atk"],
            panels: msg.panels,
            fxId,
            parts: msg.parts ?? {},
            diceType: msg.diceType ?? {},
            coins: msg.coins ?? {},
            hitOn: msg.hitOn ?? [],
            label: msg.label ?? "",
            broadcast: false,
            startDice: msg.withDice === false ? null : (side) => [signals[side].promise],
          });
        } else {
          await this.play({
            ...common,
            rerollSides: msg.rerollSides ?? [],
            label: msg.label ?? "",
            // 该段没有 DSN 演出时，远端也按固定时长揭骰。
            startDice: msg.withDice === false ? null : () => [signals.atk.promise, signals.def.promise],
          });
        }
      } finally {
        this._remoteSignals.delete(fxId);
      }
    });
  }

  /** 每方只发一次揭骰信号，Dice So Nice 晚到的完成回调不会重复触发。 */
  static _wrapSignals(signals, sides, broadcast, fxId = "") {
    return signals.map(async (signal, i) => {
      let timer;
      try {
        await Promise.race([
          Promise.resolve(signal).catch(() => {}),
          new Promise((resolve) => {
            timer = setTimeout(resolve, this.DICE_WAIT_MS);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      if (broadcast) this._emit({ type: "clashFxSettle", side: sides[i], fxId });
    });
  }

  /** 播放一次音效（音频未就绪或被浏览器拦截时静默失败） */
  static _sfx(key, volume = 0.6) {
    const entry = this.SFX[key];
    // 数组 = 多个候选音效，随机挑一个
    const src = Array.isArray(entry) ? entry[Math.floor(Math.random() * entry.length)] : entry;
    if (!src) return;
    try {
      const helper = foundry?.audio?.AudioHelper ?? globalThis.AudioHelper;
      helper?.play?.({ src, volume, autoplay: true, loop: false }, false);
    } catch (err) {
      /* 忽略：音效不该影响演出 */
    }
  }

  /**
   * 播放音效并广播给其他客户端。
   * 战斗结算大多只在一台机器上跑（常常是 GM 端），像【震颤引爆】【混乱阈值】
   * 这种全场都该听见的声音要走这里。
   */
  static broadcastSfx(key, volume = 0.8) {
    this._sfx(key, volume);
    this._emit({ type: "clashFxSfx", key, volume });
  }

  /**
   * 【震颤引爆】：引爆的当下就发声，同时记下标记——本次拼点的【伤害计算】
   * 不再播命中声（命中声被引爆声取代）。一次拼点里连爆多次也只响一次。
   */
  static tremorBurst() {
    if (this._chain.active && this._tremorPending) return; // 本次拼点已经响过
    if (this._chain.active) this._tremorPending = true;
    this.broadcastSfx("tremor");
  }

  static _enabled() {
    return game.settings?.get?.("limbusCompany_FVTT", "clashTotalFx") !== false;
  }

  /**
   * 演出节奏缩放。默认档就是原先的"极速"（约原始时长的 35%），
   * 另外两档分别是它的 3 倍时长与 1/3 时长。
   */
  static SPEED_BASE = 0.35;
  static _speed() {
    return this.SPEED_BASE * currentTempo();
  }

  /* ─── 基础动作 ────────────────────────────────────────────────────────── */

  /** 停顿：按当前节奏缩放（骰子动画本身不受影响，它由 DiceSoNice 控制） */
  static _sleep(ms) {
    return new Promise((r) => setTimeout(r, Math.round(ms * this._speed())));
  }

  static clear() {
    this._generation++;
    clearTimeout(this._chain.timer);
    this._chain = { active: false, timer: null };
    this._overlay?.destroy();
    this._retiring?.destroy();
    this._retiring = null;
    this._overlay = null;
    this._tremorPending = false;
    for (const signals of this._remoteSignals.values()) {
      signals.atk.resolve();
      signals.def.resolve();
    }
    this._remoteSignals.clear();
  }

  static _begin(fxId, fresh = false) {
    if (fresh || !this._overlay?.el.isConnected) {
      this._overlay?.destroy();
      this._retiring?.destroy();
      this._retiring = null;
      this._overlay = new ClashOverlay(this.DICE_ICON, this.BREAK_MS);
    }
    clearTimeout(this._chain.timer);
    this._chain = { active: true, timer: null, fxId };
    return this._overlay;
  }

  // 防止旧的退场计时器移除新一轮的金线。伤害结算等待真实结果期间留出兜底时间。
  static _exitExchange(motionMs = 0, hold = this.CHAIN_GRACE * this._speed()) {
    const view = this._overlay;
    if (!view) return;
    clearTimeout(this._chain.timer);
    const timeout = performance.now() + hold + motionMs;
    this._chain.timeout = timeout;
    this._chain.timer = setTimeout(
      () => {
        if (view !== this._overlay) return;
        this._retiring = view;
        view.close();
        this._overlay = null;
        this._chain = { active: false, timer: null };
        this._tremorPending = false;
      },
      Math.round(hold + motionMs),
    );
  }

  static holdForMotion(ms) {
    if (this._chain.timer && performance.now() + ms + this.CHAIN_GRACE * this._speed() > this._chain.timeout)
      this._exitExchange(ms);
  }

  static _prepareRoll(row, parts, rate) {
    const first = parts[0];
    const pips = first?.pips;
    row.remaining = rollCount(parts, row);
    row.rollRate = rate ?? dicePlaybackRate(row.remaining);
    row.bumpAt = -Infinity;
    // 从已结算的骰值倒推起点，保留自定义 BUFF 对总点数的修正。行动币独立于剩余骰数。
    row.value = pips?.length
      ? first.value - (row.negative ? -1 : 1) * pips.reduce((sum, v) => sum + v, 0)
      : 0;
  }

  static async _roll(row, parts, signal, withSfx = true) {
    // 已经排到的远端信号或未启用 DSN 时，也先留一拍展示完整的 +xDy。
    await Promise.all([signal, this._sleep(this.ROLL_MS)]);
    const first = parts[0];
    const pips = first?.pips;
    // 旧消息可能只有总值，直接揭示总值，不补掷或虚构骰面。
    if (!pips?.length) {
      row.remaining = 0;
      row.value = first?.value ?? 0;
      row.bumpAt = performance.now();
      return;
    }
    for (const [i, pip] of pips.entries()) {
      if (i) await this._sleep(this.DIE_STEP_MS / row.rollRate);
      row.remaining--;
      row.value = row.remaining ? row.value + (row.negative ? -pip : pip) : first.value;
      row.bumpAt = performance.now();
      if (withSfx) this._sfx("add");
    }
  }

  static async _revealParts(row, parts, withSfx = true) {
    for (const part of parts.slice(1)) {
      await this._sleep(500);
      row.value += part.value;
      row.bumpAt = performance.now();
      if (withSfx) this._sfx("add");
    }
    return row.value;
  }

  static _judge(view, atk, def, noBreak) {
    if (atk.value === def.value) {
      this._sfx("win");
      return;
    }
    const [winner, loser] = atk.value > def.value ? [atk, def] : [def, atk];
    winner.wonAt = performance.now();
    this._sfx(!noBreak && view.breakCoin(loser) ? "break" : "win");
  }

  static async play({
    atkParts = [],
    defParts = [],
    rerollSides = [],
    label = "",
    panels = {},
    lost = {},
    atkDiceType = "default",
    defDiceType = "default",
    atkCoins = 0,
    defCoins = 0,
    noBreak = false,
    hitSfx = false,
    decisive = false,
    startDice = null,
    broadcast = true,
    fxId = this._nextFxId(),
  } = {}) {
    if (!this._enabled()) {
      await startDice?.();
      return;
    }
    if (broadcast)
      this._emit({
        type: "clashFxStart",
        fxId,
        mode: "play",
        atkParts,
        defParts,
        rerollSides,
        label,
        panels,
        lost,
        atkDiceType,
        defDiceType,
        atkCoins,
        defCoins,
        noBreak,
        hitSfx,
        decisive,
        withDice: !!startDice,
      });
    const view = this._begin(fxId, !!startDice || Number.isFinite(this._overlay?.flatOut));
    const atk = view.setRow(
      "atk",
      panels.atk,
      { count: atkCoins, type: atkDiceType, lost: lost.atk },
      rerollSides.includes("atk"),
    );
    const def = view.setRow(
      "def",
      panels.def,
      { count: defCoins, type: defDiceType, lost: lost.def },
      rerollSides.includes("def"),
    );
    const rate = dicePlaybackRate(rollCount(atkParts, atk), rollCount(defParts, def));
    this._prepareRoll(atk, atkParts, rate);
    this._prepareRoll(def, defParts, rate);
    if (startDice) await this._sleep(510);
    const raw = await startDice?.();
    const signals = startDice ? this._wrapSignals([raw?.[0], raw?.[1]], ["atk", "def"], broadcast, fxId) : [];
    const tickAtk = atk.remaining >= def.remaining;
    await Promise.all([
      this._roll(atk, atkParts, signals[0], tickAtk),
      this._roll(def, defParts, signals[1], !tickAtk),
    ]);
    await this._sleep(260);
    await Promise.all([
      this._revealParts(atk, atkParts, atkParts.length >= defParts.length),
      this._revealParts(def, defParts, defParts.length > atkParts.length),
    ]);
    await this._sleep(240);
    this._judge(view, atk, def, noBreak);
    if (decisive) {
      view.retract();
      // 闪避成功时没有伤害阶段。其余决胜交锋收线后直接开始切入，
      // 与后续击退及 Dice So Nice 的异步等待互不阻塞。
      if (!noBreak || hitSfx) view.damage(atk.value > def.value ? "atk" : "def");
    }
    if (hitSfx && atk.value !== def.value) this._sfx(this._tremorPending ? "tremor" : "hit", 0.8);
    await this._sleep(500);
    if (this._overlay === view && this._chain.fxId === fxId)
      this._exitExchange(
        0,
        decisive && (!noBreak || hitSfx) ? 5000 : Math.max(750, this.CHAIN_GRACE * this._speed()),
      );
    return fxId;
  }

  // 格挡、反击的动作回调不依赖客户端是否开启了 TOTAL。
  static async playSequence({
    order = ["def", "atk"],
    parts = {},
    diceType = {},
    coins = {},
    panels = {},
    hitOn = [],
    label = "",
    startDice = null,
    onSideDone = null,
    broadcast = true,
    fxId = this._nextFxId(),
  } = {}) {
    if (!this._enabled()) {
      for (const side of order) {
        startDice?.(side);
        await onSideDone?.(side);
      }
      return;
    }
    if (broadcast)
      this._emit({
        type: "clashFxStart",
        fxId,
        mode: "seq",
        order,
        parts,
        diceType,
        coins,
        hitOn,
        label,
        panels,
        withDice: !!startDice,
      });
    const view = this._begin(fxId, true);
    const rate = dicePlaybackRate(...order.map((side) => rollCount(parts[side], panels[side])));
    for (const side of order) {
      const row = view.setRow(side, panels[side], { count: coins[side], type: diceType[side] });
      this._prepareRoll(row, parts[side] ?? [], rate);
      await this._sleep(420);
      const raw = startDice?.(side);
      const [signal] = startDice
        ? this._wrapSignals([Array.isArray(raw) ? raw[0] : raw], [side], broadcast, fxId)
        : [];
      await this._roll(row, parts[side] ?? [], signal);
      await this._sleep(200);
      await this._revealParts(row, parts[side] ?? []);
      if (hitOn.includes(side)) this._sfx(this._tremorPending ? "tremor" : "hit", 0.8);
      await onSideDone?.(side);
      await this._sleep(300);
    }
    view.retract();
    if (this._overlay === view && this._chain.fxId === fxId) this._exitExchange(0, 5000);
    return fxId;
  }

  static async playSolo({
    side = "atk",
    parts = [],
    reroll = false,
    label = "",
    panel,
    opponentDice,
    diceType = "default",
    coins = 0,
    startDice = null,
    broadcast = true,
    fxId = this._nextFxId(),
  } = {}) {
    if (!this._enabled()) {
      await startDice?.();
      return;
    }
    if (broadcast)
      this._emit({
        type: "clashFxStart",
        fxId,
        mode: "solo",
        side,
        parts,
        reroll,
        label,
        panel,
        opponentDice,
        diceType,
        coins,
        withDice: !!startDice,
      });
    const damage = label === this.LABEL_DAMAGE;
    const view = this._begin(fxId, !damage || !!this._overlay?.totals);
    if (damage) await new Promise((resolve) => setTimeout(resolve, view.damage(side)));
    const row = view.rows[side] ?? view.setRow(side, panel, { count: coins, type: diceType }, reroll);
    // 决胜骰沿用双方拼点时的倍率，单方面攻击与独立重投按自身骰数判断。
    const rate =
      damage && opponentDice == null ? row.rollRate : dicePlaybackRate(rollCount(parts, row), opponentDice);
    this._prepareRoll(row, parts, rate);
    view.replaying = damage;
    if (!damage) await this._sleep(420);
    const raw = await startDice?.();
    const [signal] = startDice ? this._wrapSignals([raw?.[0]], [side], broadcast, fxId) : [];
    await this._roll(row, parts, signal);
    await this._sleep(260);
    await this._revealParts(row, parts);
    if (damage) {
      if (!this._tremorPending) this._sfx("hit", 0.8);
      this._tremorPending = false;
    }
    await this._sleep(600);
    if (this._overlay === view && this._chain.fxId === fxId) this._exitExchange(0, damage ? 15000 : 5000);
    return fxId;
  }

  // 只接收已经算好的伤害。迟到的旧消息不能覆盖下一场拼点。
  static async damage(totals, fxId, broadcast = true) {
    if (!fxId || !this._enabled() || !totals || ![totals.atk, totals.def].some(Number.isFinite)) return;
    if (broadcast) this._emit({ type: "clashFxDamage", fxId, totals });
    if (this._chain.fxId !== fxId || !this._overlay) return;
    const view = this._overlay;
    const winner = Number.isFinite(totals.atk) ? "atk" : "def";
    view.damage(winner);
    view.show(totals);
    this._exitExchange(0, Math.max(0, view.cutAt - performance.now()) + 1250);
  }

  static async spreadOpen({ label = "容量扩散", total = 0, broadcast = true } = {}) {
    if (!this._enabled()) return;
    if (broadcast) this._emit({ type: "clashFxSpread", act: "open", label, total });
    this._begin(this._nextFxId(), true);
    this._exitExchange(0, 15000);
  }

  static async spreadTick({ from = 0, to = 0, ms = 200, combo = "", broadcast = true } = {}) {
    if (!this._enabled()) return;
    if (broadcast) this._emit({ type: "clashFxSpread", act: "tick", from, to, ms, combo });
    if (!this._tremorPending) this._sfx("hit", 0.8);
    this._tremorPending = false;
    const view = this._overlay;
    if (!view) return;
    view.retract();
    view.damage("atk");
    this._exitExchange(0, 15000);
    const steps = Math.min(14, Math.max(1, to - from));
    for (let i = 1; i <= steps; i++) {
      view.show({ atk: Math.round(from + ((to - from) * i) / steps) });
      await new Promise((r) => setTimeout(r, ms / steps));
    }
  }

  static spreadClose({ broadcast = true } = {}) {
    if (!this._enabled()) return;
    if (broadcast) this._emit({ type: "clashFxSpread", act: "close" });
    this._exitExchange(0, 1100);
  }
}
