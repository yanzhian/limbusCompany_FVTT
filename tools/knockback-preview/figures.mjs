// 离线示例立绘。每行依次为腰部、躯干倾角、两脚、持刀手、刃向、另一只手。
// 以双脚的地面中点为共同原点，武器和衣摆可以伸到相邻格。
const stances = [
  [0, -109, -3, -54, 52, -47, -92, 17, 47, -181],
  [-29, -83, 45, -126, 67, -102, -70, 143, 76, -102],
  [-22, -103, -27, -110, 97, -61, -93, 30, 18, -163],
  [7, -95, -35, -88, 91, 37, -100, 141, 4, -174],
  [0, -102, 5, -97, 95, -71, -159, 0, 70, -157],
  [-16, -65, 29, -126, 74, 70, -105, -22, 25, -85],
  [-7, -52, 30, -124, 93, 76, -63, -2, 35, -67],
];
export function figureSource(side, index) {
  const [hx, hy, angle, back, front, handX, handY, edge, otherX, otherY] = stances[index];
  const red = side === 1,
    gust = [1, 2, 3, 5, 6].includes(index);
  const bright = red ? '#ff6848' : '#fff642',
    accent = red ? '#bb1f1b' : '#c5aa0a';
  const paths = (d, fill, stroke = '#0c090e', width = 3) =>
    '<path d="' + d + '" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + width + '"/>';
  const line = (d, color, w = 2) => paths(d, 'none', color, w);
  const group = (x, y, a, content) =>
    '<g transform="translate(' + x + ' ' + y + ') rotate(' + a + ')">' + content + '</g>';
  const joint = (x, y, x1, y1, r, color, wrap = false) => {
    const len = Math.hypot(x1 - x, y1 - y);
    let result = paths(
      'M-3 -' + r + ' L' + len + ' -' + r * 0.74 + ' v' + 1.53 * r + ' L-3 ' + r + 'Z',
      color,
    );
    result += line('M0 -' + r * 0.69 + ' L' + len + ' -' + r * 0.52, '#d3ccc345');
    if (wrap)
      for (let z = 6; z < len - 5; z += 9)
        result += line('M' + z + ' -' + r * 0.76 + 'l6 ' + r * 1.56, '#161319', 2.2);
    return group(x, y, (Math.atan2(y1 - y, x1 - x) * 180) / Math.PI, result);
  };
  function leg(foot, frontLeg) {
    const x = hx + (frontLeg ? 16 : -16),
      knee = foot + (frontLeg ? 10 : 15),
      ky = hy * 0.54 - (frontLeg ? 14 : 0);
    return (
      joint(x, hy, knee, ky, 19, '#242028') +
      joint(knee, ky, foot, -8, 13, 'url(#cloth)', true) +
      group(
        foot,
        -10,
        0,
        paths('M-11 -9L9 -8 17 0 29 5 29 10H-13Z', '#201d25') + line('M-10 7H26', '#756354'),
      )
    );
  }
  const a = (angle * Math.PI) / 180;
  const transform = (x, y) => [
    hx + x * Math.cos(a) - y * Math.sin(a),
    hy + x * Math.sin(a) + y * Math.cos(a),
  ];
  function arm(x, y, left) {
    const [sx, sy] = transform(left ? -25 : 26, -61);
    const elbowX = (sx + x) * 0.5 + (left ? -14 : 13),
      elbowY = (sy + y) * 0.5 + 16;
    return (
      joint(sx, sy, elbowX, elbowY, 17, 'url(#black)') +
      joint(elbowX, elbowY, x, y, 12, 'url(#cloth)', true) +
      group(
        sx,
        sy,
        angle,
        paths('M-20 -9L-10 -18 14 -14 20 2 9 13 -19 8Z', '#30282c') + line('M-16 -5L8 3 15 0', accent, 3),
      )
    );
  }
  const glove = (x, y) =>
    group(
      x,
      y,
      0,
      paths('M-13 -9L-2 -12 11 -7 12 6 7 12 -10 9Z', '#19151d') +
        line('M-9 -6l3 13M-1 -6l3 14M6 -5l2 12', '#776565'),
    );
  const ribbon = (x, y, tilt) =>
    group(
      x,
      y,
      tilt,
      paths('M-5 0L6 0 7 46 12 73 3 68 0 79 -8 66 -5 31Z', accent, '#171412', 2) +
        line('M1 5L-2 29 2 66M4 18L5 40', bright, 2.5),
    );
  const cloth = group(
    hx,
    hy,
    angle * 0.41,
    paths('M-39 -15L33 -13 68 67 42 58 28 73 -9 59 -85 65 -68 41 -109 53Z', 'url(#black)') +
      paths('M-23 -8L-28 54 36 57 17 -5Z', '#29252a') +
      line('M-25 45L18 49 23 42M-36 2L-56 49M-9 4L-15 37M27 2L45 48', '#5e5353', 2) +
      line('M-19 27L0 13 16 28 0 43Z M0 14V40M-12 27H12', '#968268', 1.8),
  );
  const chest = group(
    hx,
    hy,
    angle,
    paths('M-41 -66L-23 -83 20 -88 45 -57 24 -22 30 5 -40 4 -32 -24Z', 'url(#black)') +
      paths('M-32 -61L-10 -76 0 -52 28 -79 33 -54 -9 -8Z', '#3d383b') +
      paths('M-25 -20L27 -49 31 -42 -15 -15Z', accent) +
      paths('M-32 -18L27 -13 30 0 -36 -6Z', '#17151d') +
      paths('M-7 -18H12V-3H-7Z', '#bba261') +
      paths('M-2 -14H7V-7H-2Z', '#57332a', 'none') +
      ribbon(-10, -7, gust ? 60 : 12) +
      ribbon(7, -6, gust ? 43 : -6),
  );
  const sword = group(
    handX,
    handY,
    edge,
    paths('M-78 -4L23 -8V8L-78 4Z', '#34303b') +
      Array.from({ length: 9 }, (_, i) => line('M' + (-70 + i * 10) + ' -5l6 10', '#807775', 3)).join('') +
      paths('M14 -17H21L25 14 15 20Z', '#8e6548') +
      paths('M22 -10L242 -4 280 10 190 14 22 10Z', 'url(#steel)', '#08070b', 4) +
      paths('M30 4L215 4 275 10 166 12 23 9Z', bright, 'none') +
      paths('M174 0L203 -4 232 -3 226 1 259 3 273 8 172 4 201 2Z', accent, 'none') +
      line('M25 -8L241 -3 279 9', bright, 1.3),
  );
  const sheath = group(
    hx - 6,
    hy - 46,
    angle * 0.37 + (index === 0 ? 61 : 135),
    paths('M-210 -5H-129V6H-210Z', '#211c1d') +
      paths('M-151 -10H160L176 -1 165 13H-151Z', '#311b1a') +
      paths('M-140 -5H169V8H-140Z', '#5f2920') +
      Array.from({ length: 20 }, (_, i) =>
        line('M' + (-137 + i * 15) + ' 5l9 -9 3 6', i % 4 ? '#cb6937' : '#eeae44', 2),
      ).join('') +
      line('M-145 -10V12M-140 -10V12M153 -9V12M160 -9V12', '#ae8456', 4),
  );
  const face =
    paths('M-42 -36L39 -44 46 -9 54 2 46 6 38 22 17 30 -21 15 -44 11Z', '#f1dacf') +
    paths('M10 -12L42 -9 26 2 19 0Z', '#17121c') +
    paths('M22 -9H33L26 -1 23 -2Z', red ? '#ff5622' : '#4fbdce', 'none') +
    line('M37 12L43 11', '#693b31', 1.7);
  const hair =
    paths(
      'M-19 13L-37 37 -35 23 -58 34 -49 9 -69 17 -59 -21 -76 -34 -39 -45 -46 -64 -12 -58 10 -71 31 -54 68 -63 49 -40 72 -27 51 -24 57 -11 27 -23 37 -5 9 -17 1 16 -7 3 -18 28Z',
      'url(#hair)',
    ) + line('M-54 19L-33 -26 -29 2 -10 -23 -15 3M20 -48L39 -37 14 -39', '#85818b', 2);
  let headdress;
  if (red)
    headdress =
      paths('M-57 -19L-78 -64 -48 -50 -17 -24 -23 1Z', '#7b271b') +
      paths('M-48 -42L-32 -23 6 -33 49 -19 63 -36 53 -3 29 11 -1 -4 -17 23 -47 12Z', '#292432') +
      paths('M3 -13L49 -10 21 0Z', '#ff6128', '#0a090e', 2) +
      paths('M11 5L46 6 47 15 33 32 -14 11Z', '#251d27') +
      line('M18 9L23 19M28 10L32 24M37 12L39 20', '#d99258');
  else
    headdress =
      paths('M-113 -62Q-54 -45 -15 -88Q9 -51 91 -26L116 -11Q71 -7 12 -21L-64 -39Z', 'url(#black)') +
      paths('M-102 -67L-72 -60 -30 -82 -9 -80 27 -50 68 -36 87 -26 62 -24 -21 -42 -64 -43Z', 'url(#cloth)') +
      line(
        'M-97 -60L-59 -46 -29 -55 -7 -45 17 -39 40 -30 81 -24 M-71 -59L-59 -46M-42 -74L-29 -55M-15 -77L-6 -46M13 -60L17 -39M34 -47L40 -30M-36 -74L-18 -66 5 -63',
        '#100e16',
        4,
      ) +
      paths('M-118 -53L-61 -47 -8 -40 45 -24 95 -20 119 -7 19 -21 -71 -38Z', '#151218') +
      line('M-111 -53L-26 -39 12 -28 80 -17', '#827269') +
      group(-71, -41, 0, '<g transform="scale(.74 1.61)">' + ribbon(0, 0, gust ? 62 : 1) + '</g>') +
      group(69, -16, 0, '<g transform="scale(.74 1.46)">' + ribbon(0, 0, gust ? 41 : -3) + '</g>');
  const [neckX, neckY] = transform(0, -112);
  const head = group(
    neckX,
    neckY,
    angle * 0.4 + (index === 3 ? -18 : 0),
    paths('M-52 -40L-37 23 -89 44 -27 31 5 43 26 -41Z', '#231f28') +
      face +
      hair +
      paths('M-52 13L-16 19 41 31 19 51 -37 41Z', red ? '#aa2019' : '#2c262b') +
      line('M-43 19L13 38 30 35', '#80706b') +
      headdress,
  );
  const tail = group(
    ...transform(-22, -79),
    gust ? 8 : 0,
    paths('M3 -8Q-58 12 -95 -14L-144 -19 -120 -1 -159 2Q-65 34 3 6Z', red ? '#ab201a' : '#373037') +
      line('M-12 2Q-81 13 -130 -6', red ? bright : '#594d45', 4),
  );
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="1350" height="720" viewBox="-450 -375 900 480"><defs>' +
    ['black:#493d42:#15141a', 'steel:#645954:#201722', 'cloth:#675d60:#423e48', 'hair:#fff9eb:#b6b2bc']
      .map((s) => {
        const [id, c1, c2] = s.split(':');
        return (
          '<linearGradient id="' +
          id +
          '" x2=".3" y2="1"><stop stop-color="' +
          c1 +
          '"/><stop offset="1" stop-color="' +
          c2 +
          '"/></linearGradient>'
        );
      })
      .join('') +
    '</defs><g stroke-linejoin="round" stroke-linecap="round">' +
    sheath +
    tail +
    leg(back, false) +
    leg(front, true) +
    cloth +
    arm(otherX, otherY, false) +
    chest +
    head +
    arm(handX, handY, true) +
    sword +
    glove(handX, handY) +
    glove(otherX, otherY) +
    '</g></svg>'
  );
}
