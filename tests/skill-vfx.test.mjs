// 无需 Foundry，运行 node --test tests/skill-vfx.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { appendEffect, effectOptions, effectRef } from "../module/helpers/vfx/lab-library.mjs";
import { PRESETS, presetById } from "../module/helpers/vfx/lab-presets.mjs";
import { parseProject, point } from "../module/helpers/vfx/lab-project.mjs";

const read = project => parseProject(JSON.stringify(project));

test("九个可独立选择的预设覆盖六种图层，默认使用原版随机招式", () => {
  assert.equal(effectOptions[0].id, "legacy");
  assert.equal(effectOptions.length, 10);
  for (const vfxId of [undefined, "auto", "slash-1", "custom-1"]) {
    assert.deepEqual(effectRef({ system: { vfxId } }, () => 0.25), { id: "legacy", roll: 0.25 });
  }
  assert.equal(new Set(PRESETS.map(p => p.id)).size, 9);
  const types = new Set();
  PRESETS.forEach(({id}, i) => {
    const project = read(presetById(id));
    const category = ["slash", "strike", "thrust"][Math.floor(i / 3)];
    assert.equal(id, "v3-" + category + "-" + (i % 3 + 1));
    assert.equal(effectOptions[i + 1].id, id);
    assert.equal(project.category, category);
    assert.equal(project.version, 3);
    assert.equal(project.style, 3);
    assert.equal(project.hit, [182, 158, 235, 232, 170, 247, 148, 236, 178][i]);
    assert.equal(project.layers.length, [14, 10, 13, 17, 17, 18, 11, 15, 13][i]);
    project.layers.forEach(l => types.add(l.type));
  });
  assert.deepEqual([...types].sort(), [0, 1, 2, 3, 4, 5]);
});

test("旧模板和同序号 V3 模板可在同一技能中独立抽取", () => {
  for (const {id} of PRESETS) {
    const old = id.slice(3);
    const item = {system: {vfxProjects: [{presetId: old}, {presetId: id}]}};
    const before = read(presetById(effectRef(item, () => 0).id));
    const after = read(presetById(effectRef(item, () => 0.9).id));
    assert.ok(before.version < 3);
    assert.equal(after.version, 3);
    assert.equal(before.category, after.category);
    assert.notDeepEqual(before.layers, after.layers);
  }
});

test("V1 使用默认命中点，V2 保留 Token 和偏移", () => {
  const p = read(presetById("slash-1"));
  assert.deepEqual(p.token, { pos: point(p.path, 0.64), size: 160 });
  const custom = read({ ...p, version: 2, token: { pos: [200,300], size: 210 }, offset: [-50, 12] });
  assert.deepEqual(custom.offset, [-50, 12]);
  assert.deepEqual(custom.token, { pos: [200,300], size: 210 });
});

test("拒绝越界参数、缺失贴图及外部 URL", () => {
  const p = presetById("strike-2");
  assert.throws(() => read({ ...p, layers: Array(41).fill(p.layers[0]) }));
  assert.throws(() => read({ ...p, token: { size: 0, pos: [0,0] } }));
  assert.throws(() => read({ ...p, hit: 1001 }));
  for (const patch of [{count: 301}, {start: 999}, {tex: "u101"}, {tex: "t11"}]) {
    assert.throws(() => read({ ...p, layers: [{...p.layers[0], ...patch}] }));
  }
  p.layers[0].tex = "u101";
  p.textures = { u101: { src: "https://example.invalid/image.png" } };
  assert.throws(() => read(p));
});

test("自定义选项仅在当前技能可见，复制后广播使用副本 UUID", () => {
  const project = { id: "custom-1", name: "测试", json: JSON.stringify(presetById("thrust-1")) };
  const system = { vfxId: project.id, vfxProjects: [project] };
  const copy = structuredClone(system);
  system.vfxProjects = [];
  assert.equal(effectRef({ system }).id, "legacy");
  assert.equal(effectRef({ system: copy }).id, project.id);
  assert.deepEqual(effectRef({ uuid: "Item.copy", system: copy }), { id: project.id, uuid: "Item.copy" });
});

test("V3 回锋使用轨迹中点，支持六张新贴图及命中反馈", () => {
  const p = { ...presetById("v3-slash-1") };
  p.layers = p.layers.slice(0, 6).map((l, i) => ({ ...l, tex: "t" + (11 + i) }));
  const project = read(p);
  assert.deepEqual(project.token.pos, p.path[1]);
  assert.deepEqual([project.hold, project.kick], [40, 4]);
  assert.equal(project.layers[5].tex, "t16");
  for (const patch of [{hold: 131}, {kick: 19}, {orbit: "false"}, {version: 4}]) {
    assert.throws(() => read({ ...p, ...patch }));
  }
  for (const patch of [{tex: "t17"}, {grain: "text"}, {flat: 1}]) {
    assert.throws(() => read({ ...p, layers: [{...p.layers[0], ...patch}] }));
  }
});

test("V3 另存的旧工程沿用贝塞尔轨迹和旧画风", () => {
  const old = read(presetById("slash-2"));
  const saved = read({ ...presetById("slash-2"), version: 3 });
  assert.deepEqual(saved.token, old.token);
  assert.equal(saved.style, undefined);
  assert.deepEqual(saved.layers, old.layers);
  assert.deepEqual([saved.hold, saved.kick], [0, 0]);
});

test("列表按追加顺序混合模板和 JSON，每行等概率，重复模板可独立移除", () => {
  const entry = { name: "断流", presetId: "slash-1", json: "" };
  let pool = appendEffect([], entry, "preset-a");
  pool = appendEffect(pool, { name: "导入", json: "{}" }, "custom-b");
  pool = appendEffect(pool, entry, "preset-c");
  const item = { uuid: "Item.1", system: { vfxProjects: pool, vfxId: "strike-3" } };
  assert.deepEqual(pool.map(p => p.name), ["断流", "导入", "断流 (2)"]);
  const pick = n => effectRef(item, () => n);
  assert.deepEqual(pick(0), { id: "slash-1" });
  assert.deepEqual(pick(0.5), { id: "custom-b", uuid: item.uuid });
  assert.deepEqual(pick(0.999), { id: "slash-1" });
  item.system.vfxProjects = pool.filter(p => p.id !== "preset-a");
  assert.equal(pick(0).id, "custom-b");
  assert.equal(pick(0.5).id, "slash-1");
});
