import { coreGeneration } from "./foundry-compat.mjs";

// V14 使用 DialogV2 的窗口、表单和按钮生命周期。原窗口的回调仍可用
// jQuery 读取表单，避免在升级时一起改动技能消耗、物品转移等业务逻辑。
function dialogV2() {
  return coreGeneration() >= 14 ? globalThis.foundry?.applications?.api?.DialogV2 : null;
}

function legacyDialog() {
  return globalThis.foundry?.appv1?.api?.Dialog ?? globalThis.Dialog;
}

// 只给系统自己的二级窗口设置主题，保留 Foundry 和第三方模组原有的窗口。
function panelOptions(width = 432, extra = []) {
  const classes = [...new Set(["dialog", "lc-secondary", ...extra])];
  return { classes, width };
}

export async function confirmAction({ title, content, defaultYes = true }) {
  const DialogV2 = dialogV2();
  const { classes, width } = panelOptions();
  if (!DialogV2) return legacyDialog().confirm({ title, content, defaultYes, options: { classes, width } });
  const answer = await DialogV2.confirm({
    classes, position: { width },
    window: { title },
    content,
    rejectClose: false,
    yes: { label: "确认", default: defaultYes },
    no: { label: "取消", default: !defaultYes },
  });
  // 按 Esc、点右上角、其它关闭结果都不执行删除或重掷。
  return answer === true;
}

export async function showSystemDialog(data, options = {}) {
  const { width, classes } = panelOptions(options.width, options.classes);
  const DialogV2 = dialogV2();
  if (!DialogV2) {
    const Legacy = legacyDialog();
    const app = new Legacy({
      ...data,
      render: html => data.render?.(html, app),
      close: html => data.close?.(html, app),
    }, { width, classes });
    return app.render(true);
  }

  // V2 已经带有外层 form。保留配方、货架和商人窗口的样式与控件，
  // 去掉重复的表单层，否则浏览器会提前关闭外层表单，提交时漏掉字段。
  const content = data.content.replace(/^\s*<form(\s[^>]*)?>([\s\S]*)<\/form>\s*$/i, "<div$1>$2</div>");
  const html = dialog => globalThis.$(dialog.element);
  let submitted = false;
  const buttons = Object.entries(data.buttons).map(([action, button]) => ({
    action,
    label: button.label,
    default: data.default === action,
    callback: async (_event, _button, dialog) => {
      if (submitted) return;
      submitted = true;
      return button.callback?.(html(dialog));
    },
  }));
  // 技能选择器通过点击技能图标提交，V2 仍需提供标准的关闭操作。
  if (!buttons.length) buttons.push({ action: "cancel", label: "取消" });
  return DialogV2.wait({
    window: { title: data.title },
    modal: false, // 配方等窗口需要从侧边栏拖入物品。
    classes, position: { width },
    content,
    buttons,
    rejectClose: false,
    render: (_event, dialog) => data.render?.(html(dialog), dialog),
    close: (_event, dialog) => data.close?.(html(dialog), dialog),
  });
}
