import { PRESETS, preset } from "./lab-presets.mjs";
import { parseProject } from "./lab-project.mjs";
import { prepareRenderer } from "./lab-renderer.mjs";

// Socket 只发选项和技能 UUID。贴图已随 Item 同步，不能每次攻击再广播一份。
export function effectRef(item) {
  const id = item?.system?.vfxId || "auto";
  return id.startsWith("custom-") ? { id, uuid: item.uuid } : { id };
}

export function effectOptions(system) {
  const projects = system.vfxProjects ?? [];
  const options = [
    { id: "auto", name: "自动 · 按技能分类" },
    ...PRESETS.map((p, i) => ({ id: p.id, name: ["斩击", "打击", "突刺"][Math.floor(i/3)] + " · " + p.name })),
    ...projects.map(({id, name}) => ({id, name: "自定义 · " + name})),
    { id: "legacy", name: "原版 · 随机招式" },
  ];
  const selected = options.find(o => o.id === system.vfxId) ?? options[0];
  return options.map(o => ({ ...o, selected: o === selected }));
}

// 缓存最近使用的工程（包括正在解码的工程）。同一技能复制后替换贴图也不会串用。
const cache = new Map();
export async function loadEffect(ref, category, item) {
  if (ref?.id === "legacy") return null;
  let custom;
  if (ref?.id?.startsWith("custom-")) {
    const source = item ?? fromUuidSync(ref.uuid);
    custom = source?.system?.vfxProjects?.find(p => p.id === ref.id);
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
