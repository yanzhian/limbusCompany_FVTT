// VFX LAB 的工程是纯数据。与编辑器使用相同的坐标、毫秒时间轴和参数范围。
export const MAX_PROJECT_BYTES = 8 * 1024 * 1024;

export function point(path, u, orbit = false) {
  if (orbit) {
    // V3 回锋轨迹经过中间控制点，两端沿椭圆弧延伸。
    const [a, b, end] = path;
    const v = (u - 0.5) * 4.62, c = Math.cos(2.31);
    return a.map((x, i) => {
      const mid = (x + end[i]) / 2;
      return mid + (b[i] - mid) * (Math.cos(v) - c) / (1 - c)
        + (end[i] - x) * 0.5 * Math.sin(v) / Math.sin(2.31);
    });
  }
  return [0, 1].map(j => path[0][j] * (1-u)**2 + 2 * path[1][j] * u * (1-u) + path[2][j] * u*u);
}

export function contact(project) {
  return point(project.path, project.orbit ? 0.5 : 0.64, project.orbit);
}

const range = (n, min, max) => Number.isFinite(n) && min <= n && n <= max;
const pair = (p, min) => Array.isArray(p) && p.length === 2 && p.every(n => range(n, min, 1000));

function check(ok, field) {
  if (!ok) throw Error("无效的 VFX LAB 工程：" + field);
}

export function parseProject(json) {
  check(typeof json === "string" && json.length <= MAX_PROJECT_BYTES, "文件过大");
  let p;
  try { p = JSON.parse(json); } catch { throw Error("无法解析 JSON 文件"); }
  check([1, 2, 3].includes(p?.version) && ["slash", "strike", "thrust"].includes(p.category), "版本或分类");
  check(range(p.hit, 0, 1000), "命中时间");
  check(Array.isArray(p.path) && p.path.length === 3 && p.path.every(q => pair(q, 0)), "轨迹");
  p.hold ??= 0;
  p.kick ??= 0;
  check(range(p.hold, 0, 130) && range(p.kick, 0, 18), "命中反馈");
  check(p.orbit === undefined || typeof p.orbit === "boolean", "回旋轨迹");
  p.offset ??= [0, 0];
  p.token ??= { pos: contact(p), size: 160 };
  check(pair(p.offset, -1000) && pair(p.token.pos, -1000) && range(p.token.size, 40, 420), "Token 或偏移");
  check(Array.isArray(p.layers) && range(p.layers.length, 1, 40), "图层数量");
  for (const [i, l] of p.layers.entries()) {
    const label = "图层 " + (i + 1);
    check(typeof l?.name === "string" && typeof l.tex === "string" &&
      typeof l.color === "string" && /^#[0-9a-f]{6}$/i.test(l.color) &&
      [0,1,2,3,4,5].includes(l.type) && [0,1,2,3].includes(l.blend) &&
      typeof l.show === "boolean" && typeof l.tint === "boolean", label);
    check((l.flat === undefined || typeof l.flat === "boolean") &&
      (l.grain === undefined || Number.isFinite(l.grain)), label + " 贴图或粒子参数");
    l.aspect ??= 100;
    l.cone ??= 360;
    l.length ??= 0;
    l.pierce ??= 0;
    for (const [key, min, max] of [
      ["duration",20,1000], ["start",0,1000-l.duration], ["w",1,900],
      ["alpha",0,100], ["angle",-180,180], ["count",1,300], ["spread",1,700],
      ["glow",0,60], ["reveal",1,100], ["x",-600,600], ["y",-400,400],
      ["aspect",0,1500], ["cone",0,360], ["length",0,1500], ["pierce",0,1500],
    ]) check(range(l[key], min, max), label + " · " + key);
    if (/^u\d+$/.test(l.tex)) {
      const src = p.textures?.[l.tex]?.src;
      check(typeof src === "string" && /^data:image\/(png|webp|jpeg);base64,[a-z0-9+/]+=*$/i.test(src), label + " 自定义贴图");
    } else {
      const builtin = p.version === 3 ? /^t([0-9]|1[0-6])$/ : /^t([0-9]|10)$/;
      check(builtin.test(l.tex), label + " 内置贴图");
    }
  }
  return p;
}
