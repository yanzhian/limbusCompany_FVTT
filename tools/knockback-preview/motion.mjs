// 横轴以一格为单位。剧本只提供已结算点数，位移档位取自正式的 ClashKnockback。
import { ClashKnockback as K } from '../../module/helpers/knockback.mjs';

export const scenes = {
  chain: {
    name: '连环拼点',
    start: [-2.5, 0.5],
    wall: 5,
    rounds: [
      [17, 13],
      [18, 23],
      [32, 25],
    ],
    damage: true,
  },
  drill: {
    name: '攻防演练',
    start: [-2.5, 0.5],
    rounds: [
      [14, 18],
      [16, 16],
      [21, 13],
      [20, 20],
      [26, 17],
    ],
    responses: ['dodge', 'block', 'dodge', 'block'],
    strikers: [0, 1, 1, 0],
    damage: true,
  },
  wall: { name: '撞墙引爆', start: [-0.5, 0.5], wall: 2, rounds: [[31, 18]] },
  tie: {
    name: '平局反击',
    start: [-0.5, 0.5],
    rounds: [
      [16, 16],
      [9, 8],
      [14, 26],
    ],
    damage: true,
  },
  shot: { name: '远程击退', start: [-1.5, 1.5], rounds: [[22, 16]], ranged: true },
};
export const defaults = {
  hold: 134,
  wind: 230,
  lunge: 100,
  flight: 260,
  chase: 185,
  shock: 10,
  fixed: false,
  trails: true,
  fx: true,
  original: false,
  grid: true,
  rings: true,
};
const sat = (v) => Math.max(0, Math.min(1, v));
const progress = (t, s, d) => sat((t - s) / d);
const smooth = (v) => v * v * (3 - 2 * v);
const out = (v) => 1 - (1 - v) ** 3;
const lerp = (a, b, f) => a + (b - a) * f;
const mean = ([a, b]) => (a + b) / 2;

// 先算出每个回合唯一的合法起点和落点，再做表现。回放和拖动时间轴不累加位移。
export function sequence(scene, config = {}) {
  const opt = { ...defaults, ...config },
    list = [];
  const { original } = opt;
  let pos = scene.start.slice(),
    time = 0;
  const opening = !scene.ranged && pos[1] - pos[0] > 1;
  const approach = opening ? 535 : 0;
  if (opening) pos[0] = pos[1] - 1;
  const rounds = scene.rounds.slice();
  const last = rounds.at(-1);
  if (scene.damage && last[0] !== last[1]) rounds.push(last);
  const ap = [2, 1],
    swings = [0, 0];
  for (const [index, points] of rounds.entries()) {
    const solo = index === scene.rounds.length;
    const win = points[0] === points[1] ? -1 : +(points[0] < points[1]);
    const lose = win < 0 ? -1 : 1 - win,
      dir = win === 1 ? -1 : 1;
    const shot = scene.ranged && win === 0;
    const reaction = scene.responses?.[index];
    const striker = scene.strikers?.[index] ?? (solo || shot ? win : null);
    const turn = swings.slice();
    for (let i = 0; i < 2; i++) if (striker == null || striker === i) swings[i]++;
    const cells = reaction || win < 0 || (scene.ranged && lose === 0) ? 0 : K.cellsFor(points[win]);
    const room =
      dir === 1 && scene.wall != null ? Math.max(0, Math.floor(scene.wall - pos[1] - 0.5)) : Infinity;
    const moved = Math.min(cells, room),
      wall = moved < cells;
    const follow = Boolean(moved && !solo && !shot);
    const end = pos.slice();
    if (moved) end[lose] += dir * moved;
    if (follow) end[win] += dir * moved;
    const coins = ap.slice();
    const broken = !solo && !!scene.damage && index === scene.rounds.length - 1 && win >= 0 && ap[lose] > 0;
    if (broken) ap[lose]--;
    const ready = time + (index === 0 ? approach + 230 : 65);
    const decision = ready + opt.wind + 140;
    const hold = reaction === 'dodge' ? 0 : Math.round(opt.hold * (solo ? 1.35 : 1));
    const hit =
      original && !solo && cells ? decision + K.DELAY_RECOIL + (follow ? K.DELAY_CHASE : 0) + 170 : decision;
    const release = original ? decision + K.DELAY_RECOIL : hit + hold;
    const land =
      release +
      (original ? 0 : !cells ? 190 : !moved ? 42 : opt.flight * (0.59 + 0.205 * moved) * (wall ? 0.78 : 1));
    // 弹开后留出一拍，下一次突进从后撤位置起步。
    const dash = original ? land + K.DELAY_CHASE : land + 34;
    const arrive = follow ? dash + (original ? 0 : opt.chase * (0.72 + 0.16 * moved)) : land;
    const finish = Math.max(hit + 380, arrive + (wall ? 390 : 225));
    const contact = reaction
      ? mean(pos) + (striker === 0 ? 1 : -1) * (reaction === 'dodge' ? 0.49 : 0.19)
      : solo || shot
        ? pos[lose]
        : mean(original ? end : pos);
    list.push({
      index,
      points,
      reaction,
      striker,
      swings: turn,
      win,
      lose,
      dir,
      shot,
      solo,
      cells,
      moved,
      wall,
      follow,
      coins,
      broken,
      start: pos,
      end,
      begin: time,
      ready,
      decision,
      hit,
      release,
      land,
      dash,
      arrive,
      finish,
      contact,
    });
    pos = end;
    time = finish;
  }
  // 取整段交锋的范围，避免镜头随着每次挥刀或跳跃来回缩放。
  let left = scene.start[0],
    right = scene.start[1];
  for (const r of list) {
    left = Math.min(left, r.end[0]);
    right = Math.max(right, r.end[1]);
  }
  return { scene, opt, list, approach, left, right, duration: time + 660 };
}

export function sample(seq, t) {
  const { opt, scene, approach } = seq;
  const step = seq.list.find((r) => t < r.finish) ?? seq.list.at(-1);
  const {
    win,
    lose,
    dir,
    shot,
    solo,
    start,
    end,
    hit,
    release,
    land,
    follow,
    dash,
    arrive,
    wall,
    moved,
    ready,
  } = step;
  const u = t - hit,
    v = t - release,
    w = t - land,
    old = opt.original;
  const pre = smooth(progress(t, ready, opt.wind));
  const launch = progress(t, hit - 140, 140);
  const surge = launch ** 2;
  const fly = progress(t, release, land - release || 1);
  const chase = progress(t, dash, arrive - dash || 1);
  const intro = approach && t < approach;
  const strength = opt.lunge / 100;
  const actors = start.map((x, i) => {
    const face = 1 - i * 2;
    let y = 0,
      tilt = 0,
      swing = 0,
      squash = 0,
      glow = 0;
    const attacker = i === win,
      victim = i === lose;
    const advance = follow && attacker;
    const cap = face === -1 && scene.wall !== undefined && x + 0.5 >= scene.wall ? 0.025 : 1;
    if (intro) {
      if (!i) {
        const f = smooth(progress(t, 145, 310));
        x = old
          ? t < 290
            ? scene.start[i]
            : x
          : lerp(scene.start[i] - 0.12 * Math.sin(Math.PI * sat(t / 145)), x, f);
        if (!old) {
          tilt = 0.24 * Math.sin(Math.PI * f);
          y = -0.1 * Math.sin(Math.PI * f);
          swing = 0.5 * Math.sin(Math.PI * f);
        }
      }
    } else if (old) {
      if ((victim && v >= 0) || (advance && t >= dash)) x = end[i];
    } else if (step.reaction) {
      const dodge = step.reaction === 'dodge';
      const restore = 1 - smooth(progress(v, 45, 240));
      const attack = i === step.striker;
      if (attack) {
        x += face * lerp(-0.22 * pre, (dodge ? 0.49 : 0.315) * strength, surge) * restore;
        tilt = face * lerp(-0.16 * pre, 0.23, surge) * restore;
        y = -0.05 * Math.sin(Math.PI * launch);
        swing = (0.5 * pre - 1.21 * surge) * restore;
      } else if (dodge) {
        const leap = smooth(progress(u, -149, 184)) * (1 - smooth(progress(u, 81, 236)));
        x -= face * 0.91 * leap;
        y = -0.25 * Math.sin(Math.PI * progress(u, -130, 380));
        tilt = -face * 0.13 * leap;
      } else {
        const force = Math.sin(Math.PI * progress(v, 0, 221));
        x -= face * 0.095 * force;
        tilt = face * (0.06 * pre * restore - 0.16 * force);
        glow = u < 0 ? 0 : 0.35 * Math.exp(-u / 60);
      }
    } else {
      const guard = (shot || solo) && victim;
      // 两边各自蓄力，进攻方多前探一点。顶住时脚下、刀和身体都锁在同一时刻。
      const recoil = Math.min(cap, (guard ? 0.075 : 0.31) * strength) * pre;
      const reach = shot
        ? 0
        : solo
          ? attacker
            ? Math.min(0.46, 0.38 * strength)
            : 0
          : (attacker ? 0.166 : 0.135) * strength;
      const offset = lerp(-recoil, reach, surge);
      x += face * offset;
      tilt = face * lerp(-0.17 * pre, guard ? -0.07 : 0.22, surge);
      swing = guard ? -0.32 * pre : 0.52 * pre - 1.14 * surge;
      y = 0.038 * pre - 0.1 * Math.sin(Math.PI * launch) - 0.038 * surge;
      squash = 0.055 * pre * (1 - surge) + 0.044 * surge;
      const hitJolt = u >= 0 ? Math.exp(-u / 52) : 0;
      glow = hitJolt * (victim ? 1 : 0.4);
      x += face * 0.026 * hitJolt * Math.sin(u * 0.3);
      if (v >= 0) {
        if (victim && step.cells) {
          // 撞墙前保持速度。无墙时落地先刹车，随后有一小段失衡回摆。
          const f = wall ? fly * (1.2 - 0.2 * fly) : 1 - (1 - fly) ** 2.25;
          const bounce = w >= 0 ? Math.exp(-w / 90) * Math.sin(w * 0.037) : 0;
          x = lerp(x, end[i], f) + dir * bounce * (wall ? -0.16 : 0.09);
          const launchBlend = sat(fly * 4);
          y = -Math.sin(Math.PI * fly) * (0.085 + 0.054 * moved);
          tilt = lerp(
            tilt,
            dir * (0.46 * Math.sin(Math.PI * fly * 0.84) * (w > 0 ? Math.exp(-w / 72) : 1) - bounce * 0.28),
            launchBlend,
          );
          swing = lerp(swing, 0.54 * Math.sin(Math.PI * fly) + bounce * 0.38, launchBlend);
          squash = (1 - fly) * 0.075 + 0.1 * Math.abs(bounce);
          if (wall && w >= 0) glow = Math.exp(-w / 72);
        } else {
          const recover = smooth(progress(v, 0, advance ? Math.min(dash - release, 160) : 215));
          const retreat = advance ? Math.min(cap, 0.28 * strength) : 0;
          const springBack = start[i] - face * retreat;
          x = lerp(x, springBack, recover);
          // 低点数和平局也要有顿挫，但最终不能换格。
          const spring = Math.sin(Math.PI * progress(v, 0, 216));
          if (!attacker) x -= face * Math.min(cap, 0.16 * strength) * spring;
          tilt *= 1 - recover;
          y *= 1 - recover;
          swing *= 1 - recover;
          squash *= 1 - recover;
          if (advance && t >= dash) {
            const arc = Math.sin(Math.PI * chase);
            x = lerp(springBack, end[i], smooth(chase));
            y = -0.12 * arc;
            tilt = face * 0.32 * arc;
            swing = 0.68 * arc;
            if (t >= arrive) {
              const skid = Math.sin((t - arrive) * 0.036) * Math.exp(-(t - arrive) / 68);
              x += face * 0.09 * skid;
              tilt = face * 0.19 * skid;
            }
          }
        }
      }
    }
    if (scene.wall != null) x = Math.min(x, scene.wall - 0.5);
    if (t >= step.finish) return { x: end[i], y: 0, tilt: 0, swing: 0, squash: 0, glow: 0, face };
    return { x, y, tilt, swing, squash, glow, face };
  });
  // 在双方分开的整段时间内平移，空挥和起手不改变景别。
  const focus = mean(start);
  let pan = lerp(
    focus,
    mean(end),
    smooth(progress(t, release - 84, Math.max(1, (solo || shot ? land + 35 : step.finish) - release + 84))),
  );
  if (approach && t < approach) pan = lerp(mean(scene.start), focus, smooth(t / approach));
  if (opt.fixed) pan = (seq.left + seq.right) / 2;
  const impact = (elapsed) => (elapsed < 0 ? 0 : Math.exp(-elapsed / 61));
  const shake =
    old || opt.fixed || step.reaction === 'dodge'
      ? 0
      : ((impact(u) * (solo ? 1.35 : 1) + (wall ? impact(w) * 1.55 : 0)) * opt.shock) / 100;
  let label;
  if (intro) label = '突进';
  else if (t < ready) label = '对峙';
  else if (old && !solo && t >= release && u < 0) label = follow && t >= dash ? '瞬移追击' : '瞬移击退';
  else if (t < hit - 140) label = '蓄力';
  else if (u < 0) label = shot ? '射击' : '迎击';
  else if (step.reaction) label = step.reaction === 'dodge' ? '闪避' : '防御';
  else if (win < 0) label = '平局 · 重掷';
  else if (v < 0) label = step.broken ? '破币' : solo ? '命中' : '碰撞';
  else if (wall && w >= 0) label = '震颤引爆';
  else if (!moved) label = '招架';
  else label = (follow && w >= 0 ? '追击 ' : '击退 ') + moved + ' 格';
  return { t, step, actors, pan, shake, label, u, v, w };
}

// 戏内坐标以格为单位。留出刀尖、后撤的边距，只有当全景放不下时才水平跟随。
export function framing(seq, frame, visibleCells) {
  const center = (seq.left + seq.right) / 2;
  const full = seq.right - seq.left + 2.5;
  const width = Math.max(visibleCells, seq.opt.fixed || seq.scene.ranged ? full : Math.max(6.25, full - 2.5));
  const travel = Math.max(0, (full - width) / 2);
  const target = Math.max(center - travel, Math.min(center + travel, lerp(center, frame.pan, 0.48)));
  const margin = width / 2 - 0.87;
  const pan = seq.opt.fixed
    ? center
    : Math.max(frame.actors[1].x - margin, Math.min(frame.actors[0].x + margin, target));
  return { pan, width };
}
