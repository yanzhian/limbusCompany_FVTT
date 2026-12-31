import { test } from "node:test";
import assert from "node:assert/strict";
import { squadRoster, memberState, droppedActorId } from "../module/helpers/squad-roster.mjs";
import { SquadTransition, slideSquad } from "../module/helpers/squad-motion.mjs";
import { TokenRingHUD } from "../module/helpers/token-ring-hud.mjs";
import { SquadHUD } from "../module/sheets/squad-hud.mjs";

const character = (id) => ({
  id,
  type: "character",
  name: id,
  testUserPermission: (_, level) => level === "OBSERVER",
});
const roster = (ids) => ids.map((id) => ({ active: true, character: { id }, name: "用户" + id }));
const actors = new Map(["a", "b", "c", "manual"].map((id) => [id, character(id)]));
const gm = { isGM: true },
  player = { isGM: false };
const ids = (entries) => entries.map(({ actor }) => actor.id);

test("小队栏按已有顺序向上新增，重复绑定不重复绘制，不改写战斗编队", () => {
  const saved = Object.freeze(["b", "a", "manual"]);
  const users = [...roster(["a", "b", "a", "c"]), { active: true }, { active: true, character: { id: "gone" } }];
  const first = squadRoster({ actors, users, saved, viewer: gm });
  assert.deepEqual(ids(first), ["b", "a", "manual", "c"]);
  assert.equal(first[1].users.length, 2);
  users[1].active = false;
  const next = squadRoster({ actors, users, saved, previous: ids(first), viewer: gm });
  assert.deepEqual(ids(next), ["a", "manual", "c"]);
  users[1].active = true;
  assert.deepEqual(ids(squadRoster({ actors, users, saved, previous: ids(next), viewer: gm })), [
    "a",
    "manual",
    "c",
    "b",
  ]);
  assert.deepEqual(saved, ["b", "a", "manual"]);
});

test("玩家看不到无观察权限、离线、未绑定的手动成员或非玩家角色", () => {
  const all = new Map(actors);
  all.set("b", { ...character("b"), testUserPermission: () => false });
  all.set("npc", { ...character("npc"), type: "npc" });
  const users = roster(["a", "b", "c", "npc"]);
  users[2].active = false;
  const options = { actors: all, users, saved: ["manual", "b", "a", "npc", "c"] };
  assert.deepEqual(ids(squadRoster({ ...options, viewer: player })), ["a"]);
  assert.deepEqual(ids(squadRoster({ ...options, viewer: gm })), ["manual", "b", "a"]);
  users[0].character = null;
  assert.deepEqual(ids(squadRoster({ ...options, viewer: player })), []);
});

test("真实阈值和状态顺序保留，过滤下回合，支持无理智、负体力及大于三点行动值", () => {
  const actor = {
    ...character("a"),
    hasSanity: false,
    system: {
      hp: { value: -2, max: 0 },
      sanity: { value: -57 },
      ap: { value: 12 },
      chaosThresholds: [{ percent: 15 }, { percent: 70, triggered: true }],
      buffs: [
        { type: "guard", whenAdded: "下回合" },
        ...Array.from({ length: 9 }, (_, i) => ({ type: "burn", intensity: i, stacks: i + 1 })),
      ],
    },
  };
  const state = memberState({ actor });
  assert.equal(state.max, 1);
  assert.equal(state.hp, -2);
  assert.equal(state.san, null);
  assert.equal(state.ap, 12);
  assert.deepEqual(state.thresholds, [
    { percent: 70, triggered: true },
    { percent: 15, triggered: false },
  ]);
  assert.equal(state.buffs.length, 9);
  assert.equal(state.buffs[7].intensity, 7);
  assert.equal(state.buffs[7].stacks, 8);
  assert.match(state.buffs[0].icon, /Buff_icon/);
  actor.hasSanity = true;
  assert.equal(memberState({ actor }).san, -45);
  assert.equal(TokenRingHUD.CFG.pos.hp.x, -40);
  assert.equal(TokenRingHUD.CFG.pos.san.x, 40);
});

test("可识别世界 Actor 和当前 Token，不把合集 UUID 的尾段当成世界角色", () => {
  const board = { tokens: new Map([["token", { actor: actors.get("a") }]]) };
  assert.equal(droppedActorId({ type: "Actor", uuid: "Actor.a" }), "a");
  assert.equal(droppedActorId({ type: "Actor", uuid: "Compendium.m.n.Actor.a" }), null);
  assert.equal(droppedActorId({ type: "Token", uuid: "Scene.s.Token.token" }, board), "a");
  assert.equal(droppedActorId({ type: "Token", tokenId: "other" }, board), null);
});

test("从下到上向右滑入，从上到下向左滑出，延迟只按可见行计算", () => {
  const rows = ["底", "中", "顶"].map((name) => ({ animate: (frames, options) => ({ name, frames, options }) }));
  const enter = slideSquad(rows, true),
    exit = slideSquad(rows, false);
  assert.deepEqual(
    enter.map((a) => a.name),
    ["底", "中", "顶"],
  );
  assert.deepEqual(
    exit.map((a) => a.name),
    ["顶", "中", "底"],
  );
  for (const batch of [enter, exit]) {
    assert.equal(batch[0].options.delay, 0);
    assert.ok(batch[2].options.delay > batch[1].options.delay && batch[1].options.delay > 0);
    assert.equal(batch[0].options.fill, "both");
    assert.ok(batch[1].frames.every((f) => f.transform.startsWith("translateX(")));
  }
  assert.deepEqual(enter[0].frames, exit[0].frames.toReversed());
});

test("连续切换时取消旧退场，不会在展开后再次隐藏，完成后清理动画", async () => {
  const motion = new SquadTransition(),
    called = [];
  const row = { animate: () => ({ finished: Promise.resolve(), cancel() {} }) };
  const first = motion.play([row], false, () => called.push("隐藏"));
  motion.cancel();
  const last = motion.play([row], true, () => called.push("展开"));
  await Promise.all([first, last]);
  assert.deepEqual(called, ["展开"]);
  assert.equal(motion.animations.size, 0);
});

test("GM 手动编队拒绝普通玩家及重复写入，只改选定队伍", async () => {
  const writes = [];
  globalThis.game = { user: player, settings: { get: () => ["a"], set: (...args) => writes.push(args) } };
  try {
    const hud = new SquadHUD();
    await hud.edit(1, "b", true);
    game.user = gm;
    await hud.edit(1, "a", true);
    await hud.edit(2, "b", true);
    assert.deepEqual(writes, [["limbusCompany_FVTT", "squadTeam2", ["a", "b"]]]);
  } finally {
    delete globalThis.game;
  }
});
