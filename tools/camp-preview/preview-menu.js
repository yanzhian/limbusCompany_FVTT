// 仅在离线预览窗口内记录聊天卡，不连接 FVTT。
function previewMenu(event, name, actions) {
  const symbols = { '查看/编辑': '✎', 发送聊天框: '➤', 拆分: '✂', 删除: '×' };
  renderContextMenu(
    event,
    actions.map(([label, callback]) => ({
      name: label,
      callback,
      icon: '<i>' + (symbols[label] || '▸') + '</i>',
    })),
  );
  document.querySelector('.limbus-context-menu').setAttribute('aria-label', name);
}

function previewSplit(p, items, cols, rows, save) {
  const max = p.q - 1;
  const field =
    '<label>拆出数量<input type="number" name="qty" value="1" min="1" max="' + max + '" required></label>';
  const apply = (data) => {
    const q = Number(data.get('qty'));
    if (!items.includes(p) || !Number.isInteger(q) || q < 1 || q >= p.q) return notice('数量已改变');
    const spot = autoPlace(items, p.w, p.h, cols, rows);
    if (!spot) return notice('没有空位可以拆分');
    items.push({ ...p, ...spot, id: makeId(), q, rotated: !!p.rotated !== !!spot.rotated, locked: false });
    p.q -= q;
    save();
  };
  if (typeof confirmBtn === 'function') modal('拆分', field + confirmBtn('拆分'), apply);
  else modal('拆分', field, '拆分', apply);
}
const previewMessages = [];
function postItem(p) {
  const d = info(p.key);
  previewMessages.unshift(`<div class="detail"><span class="thumb"><img src="${ART[p.key]}" alt=""></span>
    <div><h3>${d.name} ×${p.q}</h3><p>${TYPES[d.type]} · ${TIERS[d.tier]} · ${p.w} × ${p.h}</p></div></div>`);
  previewChat();
}
function previewChat() {
  showChatDialog('聊天框 · 离线预览', previewMessages.join('') || '<p>尚未发送物品</p>');
}
