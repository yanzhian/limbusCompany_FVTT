// 右侧容器只引用当前角色的背包。旧示例用坐标数组存储内容，首次打开时转换为带 ID 的物品。
let boxId;
const box = () => player().items.find((p) => p.id === boxId) ?? publicItems().find((p) => p.id === boxId);
const configOf = (p) => CATALOG[p.key][6];
const pane = document.createElement('section');
pane.id = 'boxPane';
pane.innerHTML =
  '<div class="bar"><h2 id="boxTitle"></h2><button class="action" data-do="back">返回装备栏</button></div><div id="boxView" class="viewport"><div id="boxGrid" data-side="box"></div></div><div class="bar"><span id="boxCount"></span><small>Ctrl + 单击取出</small></div>';
document.getElementById('pockets').append(pane);
function openBox(p) {
  if (!p || !configOf(p)) return;
  if (Array.isArray(p.inside[0])) p.inside = pieces(p.inside);
  selectedId = boxId = p.id;
  paintBox();
}
function paintBox() {
  const b = box();
  $('gear').parentElement.hidden = !!b;
  pane.hidden = !b;
  if (!b) return;
  pane.querySelector('small').textContent = player().items.includes(b) ? 'Ctrl + 单击取出' : '仅查看';
  const [cols, rows] = configOf(b).size;
  $('boxTitle').textContent = info(b.key).name;
  $('boxCount').textContent = totalCells(b.inside) + ' / ' + cols * rows + ' 格';
  $('boxView').style.width = Math.min(380, (365 * cols) / rows) + 'px';
  grid('box', b.inside, cols, rows);
}
function placement(p, b, at, turn = false) {
  const list = (b ? b.inside : player().items).filter((i) => i !== p);
  const [cols, rows] = b ? configOf(b).size : [COLS, 200];
  if (b) {
    const type = info(p.key).type;
    const types = ['', 'equipment', 'equipment', 'equipment', 'consumable', 'material', 'container', 'recipebook'];
    const category = Object.keys(GROUPS).find((k) => GROUPS[k].split(' ').includes(p.key)) || TYPES[type];
    const gate = canContainerAccept(
      { name: info(b.key).name, system: configOf(b) },
      { type: types[type], system: { category } },
    );
    if (!gate.ok) return null;
  }
  const w = turn ? p.h : p.w,
    h = turn ? p.w : p.h;
  const rotated = !!p.rotated !== turn;
  if (at && canPlace(list, at.x, at.y, w, h, cols, rows)) return { ...at, w, h, rotated };
  const spot = autoPlace(list, w, h, cols, rows);
  return spot && { ...spot, rotated: rotated !== !!spot.rotated };
}
function moveInside(p, toBox, at, turn) {
  const b = box();
  if (!b || p === b || !player().items.includes(b)) return;
  if (p.worn && toBox) return notice('请先卸下这件装备');
  const src = b.inside.includes(p) ? b.inside : player().items;
  const dst = toBox ? b.inside : player().items;
  const spot = placement(p, toBox ? b : null, at, turn);
  if (!spot || (src === dst && at && (spot.x !== at.x || spot.y !== at.y)))
    return notice('空间不足或容器不接受该物品');
  if (!src.includes(p)) return;
  if (src !== dst) {
    src.splice(src.indexOf(p), 1);
    dst.push(p);
  }
  Object.assign(p, spot);
  selectedId = p.id;
  commit();
}
