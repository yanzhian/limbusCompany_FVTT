// 只取数量和版本，不导出用户、文档 ID、人物名称或角色内容。
// 此函数与下载函数同时用于 tools/v14-check 生成的独立 V13 宏，保持无外部依赖。
export async function worldSnapshot(game, config) {
  if (!game.user?.isGM) throw new Error("仅 GM 可以检查世界。");
  if (game.system.id !== "limbusCompany_FVTT") throw new Error("请在边狱巴士都市规则世界中运行。");
  const actors = game.actors.contents, scenes = game.scenes.contents;
  const tokens = scenes.flatMap(scene => scene.tokens.contents);
  const invalid = docs => docs.invalidDocumentIds?.size ?? 0;
  const counts = {
    actors: actors.length,
    players: actors.filter(a => a.type === "character").length,
    npcs: actors.filter(a => a.type === "npc").length,
    facilities: actors.filter(a => ["merchant", "camp", "loot"].includes(a.type)).length,
    worldItems: game.items.size,
    embeddedItems: actors.reduce((n, a) => n + a.items.size, 0),
    scenes: scenes.length,
    tokens: tokens.length,
    unlinked: tokens.filter(t => t.actorId && !t.actorLink).length,
    missingActors: tokens.filter(t => t.actorId && !game.actors.has(t.actorId)).length,
    invalid: invalid(game.actors) + invalid(game.items) + invalid(game.scenes)
      + actors.reduce((n, a) => n + invalid(a.items), 0)
      + scenes.reduce((n, s) => n + invalid(s.tokens), 0),
    actorModels: Object.keys(config.Actor.dataModels).length,
    itemModels: Object.keys(config.Item.dataModels).length,
  };
  for (const key of ["equipment", "skills", "consumables", "containers", "skillbooks",
                     "panics", "backgrounds", "npcs", "adventures"]) {
    const pack = game.packs.get(game.system.id + "." + key);
    try {
      counts["pack_" + key] = pack ? (await pack.getIndex()).size : null;
    } catch {
      // 读取失败要单独标记，不能和空合集混为一谈。
      counts["pack_" + key] = null;
    }
  }
  const modules = {};
  for (const id of ["lib-wrapper", "dice-so-nice", "item-piles"]) {
    const mod = game.modules.get(id);
    modules[id] = mod ? { active: mod.active, version: mod.version } : null;
  }
  return { format: "limbusCompany_FVTT.world-check.1", core: game.version,
    system: game.system.version, modules, counts };
}

// 明细只在本机展示给 GM，不写入可分享的数量报告。
export function missingTokenRows(game) {
  if (!game.user?.isGM) return [];
  const rows = [];
  for (const scene of game.scenes.contents) {
    for (const token of scene.tokens.contents) {
      if (!token.actorId || game.actors.has(token.actorId)) continue;
      const level = scene.levels?.get?.(token.level)?.name;
      rows.push({
        scene: [scene.name, level].filter(Boolean).join(" / "),
        token: token.name || token.id,
        position: [token.x, token.y].join(", "),
        actorId: token.actorId,
      });
    }
  }
  return rows;
}

// 使用当前 FVTT 核心在内存副本上校验局部更新。既不创建文档，也不执行数据库提交。
export function checkActorUpdates(game) {
  if (!game.user?.isGM) throw new Error("仅 GM 可以检查角色。");
  const failures = [];
  let checked = 0;
  for (const actor of game.actors.contents) {
    let step = "构造副本";
    checked++;
    try {
      const copy = actor.clone({}, { save: false, keepId: true });
      step = "角色标志";
      copy.updateSource({ flags: { limbusCompany_FVTT: { updateProbe: true } } }, { dryRun: true });
      if (actor.type !== "character" && actor.type !== "npc") continue;
      step = "BUFF";
      copy.updateSource({ system: { buffs: [] } }, { dryRun: true });
      step = "理智";
      copy.updateSource({ system: { sanity: { value: 0 } } }, { dryRun: true });
    } catch (error) {
      failures.push({ actor: actor.name || actor.id, step, message: error.message ?? String(error) });
    }
  }
  return { checked, failures };
}

export function downloadSnapshot(snapshot) {
  const file = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "Limbus-FVTT-" + snapshot.core + "-check.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const labels = {
  actors: "角色总数", players: "玩家角色", npcs: "NPC", facilities: "商人、战利品和营地",
  worldItems: "世界物品", embeddedItems: "角色内嵌物品", scenes: "场景", tokens: "场景 Token",
  unlinked: "未链接角色的 Token", missingActors: "找不到对应角色的 Token", invalid: "无法加载的文档",
  actorModels: "角色数据模型", itemModels: "物品数据模型",
  pack_equipment: "合集 · 装备", pack_skills: "合集 · 技能", pack_consumables: "合集 · 消耗品与材料",
  pack_containers: "合集 · 容器", pack_skillbooks: "合集 · 技能书", pack_panics: "合集 · 恐慌",
  pack_backgrounds: "合集 · 背景", pack_npcs: "合集 · 角色", pack_adventures: "合集 · 冒险",
};

export function checkRows(current, baseline = null) {
  if (baseline && (baseline.format !== current.format || !baseline.counts)) throw new Error("无效的检查报告。");
  return Object.entries(labels).map(([key, label]) => {
    const now = current.counts[key], before = baseline?.counts[key];
    if (baseline && !(key.startsWith("pack_") && before === null)
        && (!Number.isSafeInteger(before) || before < 0)) throw new Error("检查报告缺失或包含无效计数。");
    const issue = now === null || before === null || (baseline && before !== now)
      || (["missingActors", "invalid"].includes(key) && now > 0)
      || (key === "actorModels" && now !== 5) || (key === "itemModels" && now !== 9);
    return { label, now, before, issue };
  });
}
