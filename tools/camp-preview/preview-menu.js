// 仅在离线预览窗口内记录聊天卡，不连接 FVTT。
const previewMenu = bindItemMenu(document.getElementById('stage'));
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
