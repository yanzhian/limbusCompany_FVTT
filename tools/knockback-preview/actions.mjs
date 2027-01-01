import { isBuffSource, isWebm } from '../../module/helpers/buff-media.mjs';

// 六项固定动作之后是有序攻击列表。出手序号只取决于剧本，与刷新率、拖动进度无关。
export const fixedActions = ['闲置', '移动', '闪避', '受伤', '防御', '命中'];
export const actionName = (i) => fixedActions[i] ?? '攻击 ' + (i - fixedActions.length + 1);
export const baseSlot = () => ({ source: null, scale: 100, x: 0, y: 0, flip: false, speed: 1 });
export const sampleSet = () =>
  Array.from({ length: 8 }, (_, i) => ({
    ...baseSlot(),
    source: i === 5 ? null : 'sample:' + (i > 5 ? i - 1 : i),
  }));
export const actionKey = (frame, i, set) => {
  const { step: s, t, u, v, w } = frame;
  // 连续交锋不在追击与下一次出刀之间闪回站姿。
  if (s.linked && u < -118) return 1;
  if (t < s.ready) {
    if (i === 0 && s.index === 0 && t >= 120 && t < 490 && s.ready > 650) return 1;
    return 0;
  }
  if ((s.solo || s.shot) && !s.reaction) {
    const hit = set?.[5];
    if (s.win === i && hit?.source) {
      const elapsed = u + (frame.hitLead ?? 146);
      if (elapsed < 0) return 0;
      const duration = hit.image?.gif?.duration ?? hit.image?.video?.duration * 1000;
      if (duration) return elapsed < duration / hit.speed ? 5 : 0;
      return v < 202 ? 5 : 0;
    }
    if (s.lose === i && u >= 0 && v < 0) return 3;
  }
  if (s.follow && s.win === i && v >= 0) {
    if (t < s.dash) return 6 + s.swings[i];
    if (s.continues || t < s.arrive + 34) return 1;
  }
  if (s.reaction && i !== s.striker) {
    if (s.reaction === 'dodge') return u >= -154 && u <= 290 ? 2 : 0;
    return u >= -245 && u <= 250 ? 4 : 0;
  }
  if (s.lose === i && !s.reaction) {
    if (v >= 0 && (s.continues || w < (s.wall ? 308 : 149))) return 3;
    if (s.solo || s.shot) return u >= -235 && v < 0 ? 4 : 0;
  }
  if (!s.reaction && !s.solo && !s.shot && u >= -225 && u < -118) return 1;
  if (u >= -146 && v < (s.solo ? 202 : 112)) return 6 + s.swings[i];
  return s.continues && v >= 0 ? 1 : 0;
};
export function selectSlot(set, key) {
  if (key < 6) return set[key]?.source ? key : 0;
  const attacks = [];
  for (let i = 6; i < set.length; i++) if (set[i].source) attacks.push(i);
  return attacks.length ? attacks[(key - 6) % attacks.length] : 0;
}
export function readSet(payload, allowPath = false) {
  if (
    ![1, 2].includes(payload?.version) ||
    !Array.isArray(payload.actions) ||
    payload.actions.length < (payload.version === 1 ? 5 : 6)
  )
    throw Error('请选择导出的 Token 动作 JSON');
  const rows = [...payload.actions];
  if (payload.version === 1) rows.splice(5, 0, baseSlot());
  return rows.map((entry, i) => {
    const { source, scale, x, y, flip } = entry ?? {};
    if (
      !(
        (source === null && i > 0) ||
        (typeof source === 'string' &&
          ((i >= 5 && (allowPath || source.startsWith('data:')) && isWebm(source) && isBuffSource(source)) ||
            (allowPath &&
            /^(?:https?:\/\/|[^:/]+)[^:]*\.(?:gif|webp|png|jpe?g|svg|avif)(?:[?#].*)?$/i.test(source)) ||
            /^sample:[0-6]$/.test(source) ||
            /^data:image\/(png|webp|jpeg|gif);base64,[a-zA-Z0-9+/]+=*$/.test(source)))
      ) ||
      !Number.isFinite(scale) ||
      scale < 10 ||
      scale > 350 ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      Math.abs(x) > 300 ||
      Math.abs(y) > 300 ||
      typeof flip !== 'boolean'
    )
      throw Error(actionName(i) + ' 的动作数据无效');
    const speed = entry.speed ?? 1;
    if (!Number.isFinite(speed) || speed < 0.1 || speed > 4) throw Error('帧速无效');
    return { source, scale, x, y, flip, speed };
  });
}
