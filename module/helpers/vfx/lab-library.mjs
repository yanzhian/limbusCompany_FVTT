import { PRESETS, preset } from "./lab-presets.mjs";
import { parseProject } from "./lab-project.mjs";
import { prepareRenderer } from "./lab-renderer.mjs";

// 下拉框只负责添加模板，已添加的每一行（含重复项）各占一次抽取机会。
export const effectOptions = [
  { id: "legacy", name: "原版 · 随机招式" },
  ...PRESETS.map((p, i) => ({ id: p.id, name: ["斩击", "打击", "突刺"][Math.floor(i / 3)] + " · " + p.name })),
];

export function appendEffect(projects, entry, id) {
  const base = entry.name;
  let name = base;
  for (let i = 2; projects.some(p => p.name === name); i++) name = base + " (" + i + ")";
  return [...projects, { ...entry, id, name }];
}

// 结算端每次重新抽取，Socket 仅广播抽中项的引用。原版招式也共享同一个随机数。
export function effectRef(item, random = Math.random) {
  const projects = item?.system?.vfxProjects ?? [];
  const roll = random();
  const picked = projects[Math.floor(roll * projects.length)];
  if (!picked) return { id: "legacy", roll };
  if (picked.presetId) return { id: picked.presetId };
  return { id: picked.id, uuid: item.uuid };
}

// 缓存最近使用的工程（包括正在解码的工程）。同一技能复制后替换贴图也不会串用。
const cache = new Map();
export async function loadEffect(ref, category, item) {
  if (!ref?.id || ref.id === "legacy") return null;
  let custom;
  if (ref?.id?.startsWith("custom-")) {
    const source = item ?? fromUuidSync(ref.uuid);
    custom = source?.system?.vfxProjects?.find(p => p.id === ref.id);
    if (!custom?.json) return null;
  }
  const index = PRESETS.findIndex(p => p.id === ref?.id);
  const fallback = category === "strike" ? 3 : category === "thrust" ? 6 : 0;
  const key = custom?.json ?? (index < 0 ? fallback : index);
  if (!cache.has(key)) {
    const project = parseProject(typeof key === "number" ? JSON.stringify(preset(key)) : key);
    const ready = prepareRenderer(project).then(render => ({
      render, hit: project.hit, size: project.token.size,
      // V3 即使把震动设为零也应尊重工程值，不叠加旧舞台的固定震动。
      ownShake: project.version === 3,
    }));
    cache.set(key, ready);
    if (cache.size > 4) cache.delete(cache.keys().next().value);
    ready.catch(() => cache.delete(key));
  }
  return cache.get(key);
}
