import test from "node:test";
import assert from "node:assert/strict";
import { readBuffEffects } from "../module/helpers/buff-media.mjs";
import { currentBuffStacks } from "../module/helpers/token-buff-effects.mjs";
import { TokenActions, actionSet, actionSlot } from "../module/helpers/token-actions.mjs";
import { ClashKnockback } from "../module/helpers/knockback.mjs";
import { ClashTotalFX } from "../module/helpers/clash-total-fx.mjs";
import { ClashVFX } from "../module/helpers/clash-vfx.mjs";
import { VfxStage } from "../module/helpers/vfx/vfx-stage.mjs";
import { currentTempo } from "../module/helpers/clash-tempo.mjs";

const ns = "limbusCompany_FVTT";
function setup(t) {
  const settings = {
    clashTotalFxSpeed: "standard",
    knockbackMode: true,
    vfxLevel: "full",
    clashTotalFx: false,
  };
  let now = 0,
    serial = 0;
  const queue = new Map(),
    messages = [],
    writes = [],
    images = new Set();
  const point = (x = 0, y = 0) => ({
    x,
    y,
    set(x, y) {
      this.x = x;
      this.y = y;
    },
  });
  const tick = (ms) => {
    now += ms;
    const calls = [...queue.values()];
    queue.clear();
    for (const fn of calls) fn(now);
  };
  t.mock.method(performance, "now", () => now);
  globalThis.requestAnimationFrame = (fn) => {
    queue.set(++serial, fn);
    return serial;
  };
  globalThis.cancelAnimationFrame = (id) => queue.delete(id);
  globalThis.game = {
    user: {},
    settings: { get: (s, k) => settings[k] },
    socket: { emit: (channel, msg) => messages.push(msg) },
  };
  globalThis.CONFIG = { Canvas: {} };
  globalThis.PIXI = {
    Sprite: class {
      anchor = point();
      scale = point();
      position = point();
      destroy() {
        this.destroyed = true;
      }
    },
  };
  globalThis.loadTexture = async (path) => {
    if (path === "missing") throw Error();
    return { width: 120, height: 100, path };
  };
  function make(id, x) {
    const actor = { id, system: { equipment: {} } };
    const doc = {
      id,
      uuid: id,
      actor,
      flags: { [ns]: {} },
      texture: { src: "idle.webp" },
      canUserModify: () => true,
    };
    const token = {
      actor,
      document: doc,
      id,
      w: 100,
      h: 100,
      center: { x, y: 150 },
      mesh: { position: point(x, 150), alpha: 1, renderable: true },
      _limbusRing: { _inPrimary: true, position: point(x, 150) },
    };
    doc.update = async (data, opts) => {
      writes.push({ id, data, opts });
      token.center = { x: data.x + 50, y: data.y + 50 };
      token.mesh.position.set(data.x + 50, data.y + 50);
    };
    return token;
  }
  const a = make("a", 150),
    b = make("b", 250);
  globalThis.canvas = {
    ready: true,
    grid: { size: 100 },
    scene: { id: "scene" },
    dimensions: { sceneX: 0, sceneY: 0, sceneWidth: 1200, sceneHeight: 900 },
    tokens: { placeables: [a, b] },
    primary: {
      addChild(sprite) {
        images.add(sprite);
        sprite.parent = this;
      },
      removeChild(sprite) {
        images.delete(sprite);
      },
    },
  };
  t.after(() => {
    TokenActions.clear();
    for (const k of [
      "game",
      "canvas",
      "CONFIG",
      "PIXI",
      "loadTexture",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ])
      delete globalThis[k];
  });
  return { a, b, tick, settings, messages, writes, images };
}

test("TOTAL 三档决定 Token 和特效时长，出手序号对时长没有影响", async (t) => {
  const { a, b, settings, tick } = setup(t);
  for (const [mode, duration] of [
    ["slow", 3],
    ["standard", 1],
    ["fast", 1 / 3],
  ]) {
    settings.clashTotalFxSpeed = mode;
    assert.equal(currentTempo(), duration);
    assert.equal(ClashTotalFX._speed(), ClashTotalFX.SPEED_BASE * duration);
    for (const attack of [0, 9, 13]) {
      TokenActions.pair({ a: a.id, b: b.id, attack }, 120, currentTempo(), true);
      tick(duration * 120);
      assert.ok(Math.abs(a.mesh.position.x - 165) < 1e-7);
      assert.equal(a.mesh.position.y, 150);
      assert.equal(b.mesh.position.x, 235);
      tick(duration * 161);
      assert.equal(a.mesh.position.x, 150);
    }
  }
});

test("动作留空、图片无效和未配攻击时保留原图，正常配置按攻击序号循环", async (t) => {
  const { a, b, images, tick } = setup(t);
  const set = { move: { src: "missing" }, attacks: [{ src: "one" }, null, { src: "two", flip: true }] };
  a.actor.prototypeToken = { flags: { [ns]: { tokenActions: set } } };
  assert.equal(actionSet(a.document), set);
  assert.deepEqual(
    [0, 1, 2, 3].map((i) => actionSlot(set, "attack", i)?.src),
    ["one", "two", "one", "two"],
  );
  assert.equal(actionSlot(set, "guard"), null);
  assert.equal(actionSlot({}, "attack"), null);
  TokenActions.warm(a);
  await new Promise((resolve) => setImmediate(resolve));
  TokenActions.pair({ a: "a", b: "b", attack: 1 }, 180, 1, true);
  assert.equal([...images][0].texture.path, "two");
  assert.equal(a.mesh.renderable, false);
  assert.equal(b.mesh.renderable, true);
  assert.equal(a.document.texture.src, "idle.webp");
  tick(200);
  TokenActions.slide({ id: "a", from: a.center, to: { x: 350, y: 150 }, kind: "move", ms: 200 });
  assert.equal(images.size, 0);
  assert.equal(a.mesh.renderable, true);
  tick(100);
  assert.equal(a.mesh.position.x, 250);
  assert.equal(a._limbusRing.position.x, 250);
  TokenActions.clear();
  assert.equal(a.mesh.position.x, 150);
  assert.equal(a._limbusRing.position.x, 150);
  assert.equal(a.document.texture.src, "idle.webp");
});

test("同一场景可接收动作，跨场景、隐藏、关闭时不显示，远端动作消息不修改文档", async (t) => {
  const { b, tick, writes, settings } = setup(t);
  const msg = {
    type: "clashVfx",
    kind: "slide",
    sceneId: "other",
    data: { id: b.id, kind: "hurt", ms: 200, from: b.center, to: { x: 450, y: 150 } },
  };
  for (const variant of ["other", "hidden", "off", "ok"]) {
    msg.sceneId = variant === "other" ? "other" : "scene";
    b.visible = variant !== "hidden";
    settings.vfxLevel = variant === "off" ? "off" : "full";
    await ClashVFX.handleSocketMsg(msg);
    tick(100);
    if (variant === "ok") assert.ok(b.mesh.position.x > 250 && b.mesh.position.x < 450);
    else assert.equal(b.mesh.position.x, 250);
  }
  assert.equal(writes.length, 0);
  VfxStage.clear();
  assert.equal(b.mesh.position.x, 250);
});

test("墙前截停、追击各仅提交一次真实坐标，撞墙只结算一次", async (t) => {
  const { a, b, tick, messages, writes } = setup(t);
  t.mock.method(ClashKnockback, "_wait", async (ms) => tick(ms + 1));
  t.mock.method(ClashVFX, "broadcastDash", () => {});
  CONFIG.Canvas.polygonBackends = { move: { testCollision: (_, to) => to.x > 450 } };
  const hits = [];
  await ClashKnockback.repel({
    winner: a.actor,
    loser: b.actor,
    winScore: 31,
    onWallHit: (actor) => hits.push(actor.id),
  });
  assert.deepEqual(hits, ["b"]);
  assert.deepEqual(
    writes.map(({ id, data }) => [id, data.x]),
    [
      ["b", 400],
      ["a", 300],
    ],
  );
  assert.ok(writes.every((w) => w.opts.teleport && !w.opts.animate));
  assert.deepEqual(
    messages.map((m) => [m.kind, m.data.kind]),
    [
      ["slide", "hurt"],
      ["slide", "move"],
    ],
  );
  assert.equal(a.mesh.position.x, 350);
  assert.equal(b.mesh.position.x, 450);
});

test("非所有者触发击退仍走 GM 委托，伤害阶段不追击", async (t) => {
  const { a, b, messages, writes } = setup(t);
  t.mock.method(ClashKnockback, "_wait", async () => {});
  b.document.canUserModify = () => false;
  await ClashKnockback.repel({ winner: a.actor, loser: b.actor, winScore: 10, chase: false });
  const gm = messages.filter((m) => m.type === "gmDocUpdate");
  assert.equal(gm.length, 1);
  assert.deepEqual(gm[0].data, { x: 300, y: 100 });
  assert.equal(gm[0].uuid, b.document.uuid);
  assert.equal(writes.length, 0);
});

test("关闭 TOTAL 黑条后，防御与反击回调仍按顺序执行一次", async (t) => {
  setup(t);
  const calls = [];
  await ClashTotalFX.playSequence({
    order: ["def", "atk"],
    startDice: (k) => calls.push("roll " + k),
    onSideDone: async (k) => calls.push("act " + k),
  });
  assert.deepEqual(calls, ["roll def", "act def", "roll atk", "act atk"]);
});

test("按双方最晚命中帧触发碰撞，慢速和快速只按 TOTAL 缩放一次", async (t) => {
  const { a, b, settings } = setup(t);
  const log = [];
  t.mock.method(VfxStage, "_resolve", async () => null);
  t.mock.method(VfxStage, "_play", (_, sin) => ({
    hit: sin === "A" ? 120 : 210,
    engine: {
      clashAt() {
        log.push("spark");
      },
    },
  }));
  t.mock.method(VfxStage, "_wait", async (ms) => {
    log.push(ms);
  });
  t.mock.method(TokenActions, "pair", (pair, ms, tempo) => log.push([pair.a, pair.b, ms, tempo]));
  t.mock.method(ClashVFX, "burst", () => log.push("burst"));
  for (const [mode, factor] of [
    ["slow", 3],
    ["standard", 1],
    ["fast", 1 / 3],
  ]) {
    settings.clashTotalFxSpeed = mode;
    log.length = 0;
    await ClashVFX.broadcastClash(a.actor, b.actor, { sinA: "A", sinD: "D", burst: true, attack: 18 });
    assert.deepEqual(log, [["a", "b", 210, factor], 210 * factor, "burst", "spark", "spark", 160 * factor]);
  }
});

test("同名 NPC 副本只移动发起交锋的 Token，击退模式关闭时不产生位移", async (t) => {
  const { a, b, settings, writes, messages } = setup(t);
  const copy = { ...a, document: { id: "copy" }, controlled: true };
  canvas.tokens.placeables.unshift(copy);
  a.actor.token = a.document;
  assert.equal(TokenActions.tokenOf(a.actor), a);
  settings.knockbackMode = false;
  TokenActions.pair({ a: "a", b: "b", defense: "dodge" }, 100, 1);
  await ClashKnockback.repel({ winner: a.actor, loser: b.actor, winScore: 30 });
  assert.equal(a.mesh.position.x, 150);
  assert.equal(b.mesh.position.x, 250);
  assert.deepEqual(writes, []);
  assert.deepEqual(messages, []);
});

test("命中只切换攻击者，目标受伤，命中 GIF 独立播完且可以被下一击打断", async (t) => {
  const { a, b, images, tick } = setup(t);
  const src =
    "data:image/gif;base64,R0lGODlhKAAoAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAKAAoAAACJ4SPqcvtD6OctNqLs968+w+G4kiW5omm6sq27gvH8kzX9o3n+s4jBQAh+QQAFAAAACwAAAAAKAAoAIAAAP8AAAACJ4SPqcvtD6OctNqLs968+w+G4kiW5omm6sq27gvH8kzX9o3n+s4jBQA7";
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
      }),
    }),
  };
  t.after(() => delete globalThis.document);
  PIXI.Texture = { from: () => ({ height: 40, path: "hit", baseTexture: { update() {} }, destroy() {} }) };
  a.document.flags[ns].tokenActions = {
    attacks: [{ src: "first" }, { src: "second" }],
    hit: { src, speed: 0.5 },
  };
  b.document.flags[ns].tokenActions = { hurt: { src: "hurt" } };
  TokenActions.warm(a);
  TokenActions.warm(b);
  await new Promise((r) => setImmediate(r));
  const paths = () => Array.from(images, (x) => x.texture.path);
  const attack = { a: "a", b: "b", loser: "b", attack: 1 };
  TokenActions.pair(attack, 100, 1, true);
  tick(110);
  assert.deepEqual(paths(), ["second", "hurt"]);
  TokenActions.pair(attack, 100, 1);
  assert.deepEqual(paths(), ["hit"]);
  tick(100);
  assert.deepEqual(paths(), ["hit", "hurt"]);
  tick(200);
  assert.deepEqual(paths(), ["hit"]);
  tick(300);
  assert.deepEqual(paths(), []);
  TokenActions.pair(attack, 100, 1);
  tick(100);
  TokenActions.pair({ ...attack, attack: 0 }, 100, 1, true);
  assert.deepEqual(paths(), ["first"]);
});

function actionHooks(t) {
  const hooks = {};
  globalThis.Hooks = { on: (key, fn) => (hooks[key] = fn) };
  t.after(() => delete globalThis.Hooks);
  TokenActions.init();
  return hooks;
}

test("掷骰前就镜像右侧闲置，动作结束和刷新保留朝向，换边重新计算，清场还原", async (t) => {
  const { a, b, messages, writes, tick } = setup(t);
  const hooks = actionHooks(t);
  a.mesh.scale = { x: 0.8, y: 1 };
  b.mesh.scale = { x: 1.25, y: 1.5 };
  await ClashVFX.broadcastFacing(a, b);
  assert.equal(messages[0].kind, "face");
  assert.equal(a.mesh.scale.x, 0.8);
  assert.deepEqual(b.mesh.scale, { x: -1.25, y: 1.5 });
  b.mesh.scale.x = 1.25;
  hooks.refreshToken(b);
  assert.equal(b.mesh.scale.x, -1.25);
  TokenActions.pair({ a: a.id, b: b.id }, 120, 1, true);
  tick(301);
  assert.equal(b.mesh.scale.x, -1.25);
  a.center.x = 350;
  await ClashVFX.handleSocketMsg(messages[0]);
  assert.equal(a.mesh.scale.x, -0.8);
  assert.equal(b.mesh.scale.x, 1.25);
  VfxStage.clear();
  assert.equal(a.mesh.scale.x, 0.8);
  assert.deepEqual(writes, []);
});

test("五骰伤害首道特效直接播放一次命中，后四道不重启，目标仍在接触帧受伤", async (t) => {
  const { a, b, images, tick } = setup(t);
  a.document.flags[ns].tokenActions = { hit: { src: "finish" }, attacks: [{ src: "swing" }] };
  b.document.flags[ns].tokenActions = { hurt: { src: "hurt" } };
  TokenActions.preparePair({ a: a.id, b: b.id });
  await new Promise((resolve) => setImmediate(resolve));
  const paths = () => Array.from(images, (sprite) => sprite.texture.path);
  const before = [];
  const after = [];
  t.mock.method(VfxStage, "_resolve", async () => null);
  t.mock.method(VfxStage, "_play", () => {
    before.push(paths());
    return { hit: 180 };
  });
  t.mock.method(VfxStage, "_wait", async (ms) => {
    after.push(paths());
    tick(ms);
  });
  await ClashVFX.broadcastStrike(a.actor, b.actor, { swings: 5 });
  assert.equal(before.length, 5);
  assert.deepEqual(after[0], ["finish"]);
  assert.deepEqual(after[1], ["finish"]);
  assert.deepEqual(after[2], ["finish", "hurt"]);
  assert.deepEqual(after[3], []);
  assert.ok(!after.flat().includes("swing"));
  assert.deepEqual(paths(), []);
});

test("原生移动按每段水平位移翻面，纯上下移动保持朝向，设施不翻转", (t) => {
  const { a, b, writes } = setup(t);
  const hooks = actionHooks(t);
  for (const token of [a, b]) {
    token.actor.type = token === a ? "character" : "npc";
    token.mesh.scale = { x: 1.25, y: 0.75 };
    const doc = token.document;
    doc.object = token;
    doc.x = 100;
    hooks.drawToken(token);
    doc.x = 70;
    hooks.refreshToken(token);
    assert.deepEqual(token.mesh.scale, { x: -1.25, y: 0.75 });
    doc.y = 30;
    hooks.updateToken(doc, { y: doc.y });
    hooks.refreshToken(token);
    assert.equal(token.mesh.scale.x, -1.25);
    doc.x = 90;
    hooks.updateToken(doc, { x: doc.x });
    assert.equal(token.mesh.scale.x, 1.25);
    doc.x = 0;
    hooks.refreshToken(token);
    assert.equal(token.mesh.scale.x, -1.25);
    assert.equal(doc.rotation, undefined);
  }
  VfxStage.clear();
  b.actor.type = "merchant";
  b.document.x = -100;
  hooks.refreshToken(b);
  assert.equal(b.mesh.scale.x, 1.25);
  assert.deepEqual(writes, []);
});

test("上下对抗沿用原来的左右朝向，斜向对抗看目标，击退落点不覆盖朝向", async (t) => {
  const { a, b, images, tick } = setup(t);
  const hooks = actionHooks(t);
  b.center = { x: a.center.x, y: a.center.y + 100 };
  for (const token of [a, b]) {
    token.actor.type = "character";
    token.mesh.scale = { x: token === a ? -1 : 1, y: 1 };
    token.mesh.position.set(token.center.x, token.center.y);
    token.document.object = token;
    token.document.x = token.center.x - 50;
    token.document.flags[ns].tokenActions = { attacks: [{ src: token.id }] };
    hooks.drawToken(token);
  }
  const pair = { a: a.id, b: b.id };
  TokenActions.preparePair(pair);
  await new Promise((resolve) => setImmediate(resolve));
  TokenActions.pair(pair, 120, 1, true);
  assert.deepEqual([...images].map((sprite) => Math.sign(sprite.scale.x)), [-1, 1]);
  tick(300);
  b.center.x += 100;
  b.document.x += 100;
  b.mesh.position.set(b.center.x, b.center.y);
  hooks.refreshToken(b);
  TokenActions.preparePair(pair);
  assert.deepEqual([a.mesh.scale.x, b.mesh.scale.x], [1, -1]);
  const to = { x: b.center.x + 100, y: b.center.y };
  TokenActions.slide({ id: b.id, from: b.center, to, kind: "hurt", ms: 180 });
  b.center = to;
  b.document.x += 100;
  hooks.updateToken(b.document, { x: b.document.x });
  tick(200);
  hooks.refreshToken(b);
  assert.equal(b.mesh.scale.x, -1);
});

test("BUFF 特效配置兼容旧动作，限制格式与正整数门槛，不序列化预览播放器", () => {
  const row = { source: "worlds/团/心.webm", buff: "charge", stacks: 5 };
  assert.deepEqual(readBuffEffects(), []);
  assert.deepEqual(readBuffEffects([{ ...row, image: {} }]), [
    { ...row, behind: true, scale: 100, x: 0, y: 0, flip: false, speed: 1 },
  ]);
  for (const source of ["/fx.GIF?t=2", "http://localhost:30000/worlds/团/心.webm", "data:video/webm;base64,YWJj"]) {
    const parsed = readBuffEffects([{ ...row, source, speed: 1.5, behind: false }]);
    assert.deepEqual(readBuffEffects(JSON.parse(JSON.stringify(parsed))), parsed);
  }
  for (const invalid of [
    { buff: "  " }, { stacks: 0 }, { stacks: 1.2 }, { speed: 5 }, { behind: "false" },
    { source: "fx.png" }, { source: "javascript:bad.gif" }, { source: "data:text/html;base64,YWJj" },
  ]) assert.throws(() => readBuffEffects([{ ...row, ...invalid }]), /BUFF 特效 1/);
});

test("BUFF 特效只读取已生效层数，支持中文名和带标点的自定义状态", () => {
  const buffs = [
    { type: "charge", stacks: 4, potency: 20, whenAdded: "延续回合" },
    { type: "charge", stacks: 8, whenAdded: "下回合" },
    { type: "custom", name: "试验·火＋", stacks: 3 },
  ];
  assert.equal(currentBuffStacks(buffs, "充能"), 4);
  assert.equal(currentBuffStacks(buffs, "charge"), 4);
  assert.equal(currentBuffStacks(buffs, "试验·火+"), 3);
  assert.equal(currentBuffStacks(buffs, "试验·火"), 0);
  assert.equal(currentBuffStacks([], "charge"), 0);
});

test("BUFF 达标时循环跟随击退，加层不中断，层数下降、隐藏或场景卸载时清理", async (t) => {
  const { a, b, tick, settings, images, writes } = setup(t);
  const hooks = actionHooks(t);
  const videos = [];
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "video");
      const video = {
        videoHeight: 100,
        set src(value) {
          this.path = value;
          queueMicrotask(() => this.onloadeddata?.());
        },
        play() { this.playing = true; },
        pause() { this.playing = false; },
        removeAttribute() { this.path = null; },
        load() {},
      };
      videos.push(video);
      return video;
    },
  };
  PIXI.Texture = { from: () => ({ destroy() { this.destroyed = true; } }) };
  t.after(() => delete globalThis.document);
  const rule = { src: "心.webm", buff: "charge", stacks: 5, behind: true, scale: 120, x: 10, y: -20, speed: 1.5 };
  const prototypeToken = { flags: { [ns]: { tokenActions: { buffEffects: [rule] } } } };
  const buff = { type: "charge", stacks: 4 };
  Object.assign(a.actor, { type: "character", prototypeToken });
  Object.assign(b.actor, { type: "npc", prototypeToken });
  a.actor.system.buffs = [buff, { type: "charge", stacks: 99, whenAdded: "下回合" }];
  hooks.canvasReady();
  assert.equal(videos.length, 0);
  buff.stacks = 5;
  hooks.updateActor(a.actor);
  await settle();
  assert.equal(images.size, 1);
  const [fx] = images;
  const [video] = videos;
  assert.ok(video.playing && video.loop && video.muted);
  assert.equal(video.playbackRate, 1.5);
  assert.equal(fx.scale.y, 1.2);
  assert.equal(fx.sort, -0.25);
  assert.deepEqual([fx.position.x, fx.position.y], [160, 130]);
  buff.stacks = 8;
  hooks.updateActor(a.actor);
  TokenActions.slide({ id: a.id, from: a.center, to: { x: 320, y: 150 }, kind: "hurt", ms: 300 });
  tick(150);
  hooks.refreshToken(a);
  assert.ok(fx.position.x > 160);
  assert.equal(fx.position.x, a.mesh.position.x + 10);
  assert.equal(videos.length, 1);
  tick(200);
  buff.stacks = 3;
  hooks.updateActor(a.actor);
  assert.ok(fx.destroyed && !video.playing && !video.path);
  assert.equal(images.size, 0);
  b.actor.system.buffs = [{ type: "charge", stacks: 7 }];
  b.document.flags[ns].tokenActions = { buffEffects: [{ ...rule, behind: false }] };
  hooks.drawToken(b);
  await settle();
  assert.equal([...images][0].sort, 0.25);
  b.visible = false;
  hooks.refreshToken(b);
  assert.equal(images.size, 0);
  b.visible = true;
  hooks.refreshToken(b);
  hooks.destroyToken(b);
  await settle();
  assert.equal(images.size, 0);
  assert.equal(videos.at(-1).path, null);
  hooks.drawToken(b);
  await settle();
  assert.equal(images.size, 1);
  settings.vfxLevel = "off";
  TokenActions.refreshEffects();
  assert.equal(images.size, 0);
  settings.vfxLevel = "full";
  TokenActions.refreshEffects();
  await settle();
  assert.equal(images.size, 1);
  hooks.canvasTearDown();
  assert.equal(images.size, 0);
  assert.ok(videos.every(v => !v.playing && !v.path));
  assert.deepEqual(writes, []);
});

test("Token WebM 按攻击槽位选取、同源独立播放，命中单次播完并可打断", async t => {
  const { a, b, images, tick, writes } = setup(t);
  const hooks = actionHooks(t);
  const videos = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, "video");
      const video = {
        duration: 1.2, videoWidth: 180, videoHeight: 100, currentTime: 0, paused: true, starts: 0,
        set src(path) {
          this.path = path;
          queueMicrotask(() => this.onloadeddata?.());
        },
        async play() { this.starts++; this.paused = false; },
        pause() { this.paused = true; },
        removeAttribute() { this.path = ""; },
        load() {},
      };
      videos.push(video);
      return video;
    },
  };
  t.after(() => delete globalThis.document);
  PIXI.Texture = { from: video => ({ video, height: video.videoHeight, destroy() { this.destroyed = true; } }) };
  const src = "worlds/团/出刀.WebM?v=1";
  a.document.flags[ns].tokenActions = {
    hit: { src, speed: 0.8 },
    attacks: [{ src: "static" }, {}, { src, speed: 1.6, x: 10, scale: 130, flip: true }],
  };
  b.document.flags[ns].tokenActions = { attacks: [{ src, speed: 2 }], hurt: { src: "hurt" } };
  const pair = { a: "a", b: "b", attack: 1 };
  TokenActions.preparePair(pair);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(videos.length, 2);
  TokenActions.pair(pair, 100, 1, true);
  const [left, right] = videos;
  assert.ok(left.muted && !left.loop && !left.paused);
  assert.equal(left.playbackRate, 1.6);
  assert.equal(right.playbackRate, 2);
  assert.equal([...images][0].scale.x, -1.3);
  assert.equal([...images][0].position.x, 160);
  left.currentTime = 0.2;
  tick(280);
  assert.ok(left.paused && right.paused);
  assert.equal(left.currentTime, 0);
  TokenActions.pair({ ...pair, loser: "b" }, 100, 1);
  assert.equal(left.playbackRate, 0.8);
  tick(105);
  assert.equal([...images][1].texture.path, "hurt");
  tick(1300);
  assert.equal(left.starts, 2);
  assert.ok(!left.paused && !a.mesh.renderable);
  tick(100);
  assert.ok(left.paused && a.mesh.renderable);
  TokenActions.pair({ ...pair, loser: "b" }, 100, 1);
  TokenActions.pair({ ...pair, attack: 2 }, 100, 1, true);
  assert.ok(left.paused && !right.paused);
  assert.equal([...images][0].texture.path, "static");
  hooks.destroyToken(a);
  assert.ok(!left.path && right.path);
  TokenActions.clear();
  assert.ok(right.paused && !right.path && !images.size);
  assert.deepEqual(writes, []);
});
