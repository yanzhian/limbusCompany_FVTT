import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isNPC,
  isCreature,
  isRemains,
  applyObservation,
  damagePatch,
  observationState,
} from "../module/helpers/npc.mjs";
import { disclosed } from "../module/helpers/observation.mjs";
import { captureSheetView } from "../module/sheets/fullscreen-motion.mjs";
import { LIMBUSCOMPANY } from "../module/config.mjs";

globalThis.Application = globalThis.Item = globalThis.ItemSheet = class {};
globalThis.ActorSheet = class {
  constructor(actor) {
    this.actor = actor;
    this.options = {};
  }
  render() {
    this.opens = (this.opens ?? 0) + 1;
    return this;
  }
  async getData() {
    return {};
  }
};
globalThis.Actor = class {
  async _preUpdate() {}
};
globalThis.foundry = {
  abstract: { TypeDataModel: class {} },
  utils: {
    deepClone: structuredClone,
    escapeHTML: String,
  },
};
globalThis.CONFIG = { LIMBUSCOMPANY };
globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, OBSERVER: 2 } };
globalThis.document = { baseURI: "https://example.org/" };
const { LimbusFullscreenNPCSheet } = await import("../module/sheets/fullscreen-npc.mjs");
const { LimbusActor } = await import("../module/documents/actor.mjs");
const { ClashManager } = await import("../module/helpers/clash.mjs");
const { AttributeCheckDialog } = await import("../module/helpers/dice.mjs");
const system = "limbusCompany_FVTT";
const sheetClass = system + ".LimbusFullscreenNPCSheet";
const gm = { id: "gm", isGM: true, active: true };
const pl = { id: "pl", isGM: false, active: true };

function fixture() {
  const items = new (class extends Map {
    [Symbol.iterator]() {
      return this.values();
    }
    get contents() {
      return [...this.values()];
    }
  })();
  for (const [id, type] of [
    ["a", "equipment"],
    ["b", "skill"],
    ["c", "skill"],
  ]) {
    items.set(id, {
      id,
      name: id,
      type,
      uuid: "Actor.enemy.Item." + id,
      system: { type: "basic", subtype: "weapon", category: "slash", capacity: { w: 1, h: 2 } },
    });
  }
  const actor = {
    id: "enemy",
    type: "npc",
    name: "敌人",
    items,
    flags: { [system]: { npcCreature: true } },
    system: {
      hp: { max: 40, value: 40 },
      ap: { value: 2 },
      level: 3,
      sanity: { value: 32 },
      xp: { value: 5, next: 60 },
      skills: { basic: ["b", "b"], defense: "c" },
      attributes: { per: 5 },
      equipment: { slot1: "a" },
      atk: { base: 5, extra: 0 },
      def: { base: 1, extra: 1 },
      speed: { min: 1, max: 3 },
      resistances: { slash: "x2" },
      buffs: [],
    },
    _calcEquippedStellarCost: () => 0,
    canUserModify: () => true,
    getFlag(ns, key) {
      return this.flags[ns]?.[key];
    },
    async setFlag(ns, key, val) {
      await Promise.resolve();
      this.flags[ns][key] = structuredClone(val);
    },
    async update(patch) {
      for (const [path, value] of Object.entries(patch)) {
        const parts = path.split(".");
        const key = parts.pop();
        parts.reduce((o, k) => (o[k] ??= {}), this)[key] = value;
      }
    },
  };
  const player = {
    type: "character",
    id: "pc",
    testUserPermission: (u) => u === pl,
    system: { sanity: { value: 10 } },
  };
  globalThis.game = {
    user: gm,
    users: Object.assign([gm, pl], { activeGM: gm }),
    actors: new Map([
      [player.id, player],
      [actor.id, actor],
    ]),
    settings: { get: () => undefined },
    i18n: { localize: (k) => k },
  };
  globalThis.ChatMessage = { create: async () => {}, getSpeaker: ({ actor }) => ({ actor: actor.id }) };
  return { actor, player };
}

test("独立 NPC 无需模板标记，体力归零只在重新打开时切到遗物", () => {
  const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  assert.ok(JSON.parse(read("system.json")).styles.includes("styles/fullscreen-npc.css"));
  assert.ok(JSON.parse(read("lang/zh-CN.json")).LIMBUSCOMPANY.Sheet.NPCFullscreen);
  const { actor } = fixture();
  const sheet = new LimbusFullscreenNPCSheet(actor);
  sheet.render(true);
  assert.equal(sheet.opens, 1);
  sheet.rendered = true;
  actor.system.hp.value = 0;
  sheet.render(false);
  assert.equal(sheet._loot, null);
  sheet.rendered = false;
  sheet.render(true);
  assert.equal(sheet._loot.opens, 1);
  sheet.render(true, { npcManage: true });
  assert.equal(sheet.opens, 3);
});

test("旧角色保留 NPC 模板判定，普通玩家角色零体力不变成战利品", () => {
  const { actor } = fixture();
  actor.type = "character";
  actor.system.hp.value = 0;
  assert.equal(isNPC(actor), false);
  actor.flags.core = { sheetClass };
  assert.ok(isRemains(actor) && isCreature(actor));
  actor.flags.core.sheetClass = system + ".LimbusFullscreenSheet";
  assert.ok(!isRemains(actor) && !isCreature(actor));
  game.settings.get = () => ({ Actor: { character: sheetClass } });
  assert.ok(!isNPC(actor));
  delete actor.flags.core.sheetClass;
  assert.ok(isRemains(actor));
});

test("NPC 镜头把 Token 放在右侧，遗物模式切回左下", () => {
  const { actor } = fixture();
  const target = { visible: true, center: { x: 100, y: 300 }, w: 100, h: 100 };
  const view = {
    ready: true,
    stage: { pivot: { x: 40, y: 40 }, scale: { x: 1 } },
    scene: { id: "a" },
    app: { screen: { width: 1600, height: 900 } },
  };
  for (const [layout, x, y] of [
    ["npc", 1200, 288],
    ["loot", 400, 702],
  ]) {
    const { focus } = captureSheetView(actor, target, view, layout);
    assert.equal(Math.round(800 + (100 - focus.x) * focus.scale), x);
    assert.equal(Math.round(450 + (300 - focus.y) * focus.scale), y);
  }
});

test("正式卡隐藏理智、恐慌、未观察装备与技能，同一技能只公开一次，GM 视角不改进度", async () => {
  const { actor } = fixture();
  const sheet = new LimbusFullscreenNPCSheet(actor);
  const data = await sheet.getData();
  assert.equal(data.sheetPages.length, 3);
  assert.ok(data.fields.every((f) => f.key !== "system.sanity.value"));
  assert.ok([...data.gear, ...data.grouped, ...data.physical, ...data.sins].every((s) => s.unknown));
  assert.equal(data.sinResistances.length, 0);
  assert.equal(data.grouped.length, 2);
  sheet._gmView = true;
  assert.equal((await sheet.getData()).observing, false);
  game.user = pl;
  actor.flags[system].npcObservation = { level: 2, known: ["b"] };
  const partial = await sheet.getData();
  assert.equal(partial.grouped[0].unknown, false);
  assert.equal(partial.grouped[1].unknown, true);
  actor.flags[system].npcObservation.level = 4;
  const full = await sheet.getData();
  assert.equal(full.observing, false);
  assert.equal(full.sinResistances.length, 7);
  actor.flags[system].npcCreature = false;
  assert.equal((await sheet.getData()).sheetPages.length, 4);
});

test("正式承受结算只在实际受伤后公开对应物理和罪孽抗性，护盾全吸收不揭露", async () => {
  const { actor } = fixture();
  actor.system.buffs = [{ id: "shield", type: "shield", stacks: 5 }];
  const hit = { category: "slash", sinType: "wrath", silent: true };
  await ClashManager._applyAndSendTake(actor, 5, hit);
  assert.equal(actor.system.hp.value, 40);
  assert.deepEqual(observationState(actor).observation.known, []);
  await ClashManager._applyAndSendTake(actor, 6, hit);
  assert.equal(actor.system.hp.value, 34);
  assert.deepEqual(observationState(actor).observation, { level: 1, known: ["slash", "wrath"] });
  assert.deepEqual(damagePatch(actor, 30, "custom", "unknown"), { "system.hp.value": 30 });
  actor.flags[system].npcCreature = false;
  assert.deepEqual(damagePatch(actor, 30, "slash", "gloom"), { "system.hp.value": 30 });
});

test("感知结果按观察者理智判定，主 GM 串行处理两次成功，失败、无权角色和死亡后不推进", async () => {
  const { actor, player } = fixture();
  const messages = [];
  ChatMessage.create = async (data) => messages.push({ ...data, author: pl });
  globalThis.Roll = class {
    async evaluate() {
      this.terms = [{ results: [{ result: 51 }, { result: 59 }, { result: 60 }] }];
    }
  };
  await AttributeCheckDialog._executeRoll(player, "感知", 3, 2, 0, { actorId: "enemy", target: "a" });
  assert.ok(!messages[0].flags);
  await AttributeCheckDialog._executeRoll(player, "感知", 3, 1, 0, { actorId: "enemy", target: "a" });
  const result = messages[1];
  const check = (target) => ({
    ...result,
    flags: { [system]: { npcCheck: { ...result.flags[system].npcCheck, target } } },
  });
  await applyObservation({ ...result, author: gm });
  assert.equal(observationState(actor).observation.level, 1);
  await Promise.all([applyObservation(result), applyObservation(check("b"))]);
  assert.deepEqual(observationState(actor).observation, { level: 3, known: ["a", "b"] });
  actor.system.hp.value = 0;
  await applyObservation(check("c"));
  assert.equal(observationState(actor).observation.level, 3);
  actor.system.hp.value = 2;
  await applyObservation(check("c"));
  assert.equal(observationState(actor).observation.level, 4);
  assert.ok(disclosed(observationState(actor), "envy"));
});

test("无理智模式屏蔽理智和恐慌增减，复活清除搜索状态", async () => {
  const { actor } = fixture();
  const npc = Object.assign(new LimbusActor(), actor);
  assert.equal(npc.hasSanity, false);
  npc._safeUpdateSelf = () => assert.fail("不应修改理智");
  await npc.setSanity(-45);
  await npc.performPanicCheck();
  npc.system.hp.value = 0;
  npc.flags[system].npcSearched = ["a"];
  const patch = { system: { sanity: { value: 0 }, panicCounters: { fear: 3 }, hp: { value: 10 } } };
  await npc._preUpdate(patch);
  assert.deepEqual(patch, { system: { hp: { value: 10 } }, flags: { [system]: { npcSearched: [] } } });
});
