// Tokenizer 会在捕获阶段拦截 data-edit 点击。全屏卡需要先排除拖动，再调用模组。
export function portraitTokenizer() {
  const mod = game.modules?.get("vtta-tokenizer");
  if (!mod?.active) return null;
  const api = typeof mod.api?.tokenizeActor === "function" ? mod.api : globalThis.Tokenizer;
  if (typeof api?.tokenizeActor !== "function") return null;
  // 与 Tokenizer 自带的角色卡入口使用相同的玩家权限判断。
  if (game.user.can?.("FILES_UPLOAD") === false && game.settings.get("vtta-tokenizer", "disable-player")) return null;
  return api;
}

export async function editPortrait(sheet, event, onPick) {
  const actor = sheet.actor;
  const tokenizer = portraitTokenizer();
  if (tokenizer && !event.shiftKey) {
    try {
      const token = sheet.token;
      if (token && typeof tokenizer.tokenizeSceneToken === "function") {
        await tokenizer.tokenizeSceneToken({ actor, token });
      } else {
        await tokenizer.tokenizeActor(actor);
      }
      return;
    } catch (error) {
      console.warn("limbusCompany_FVTT | Tokenizer 启动失败", error);
      ui.notifications.warn("Tokenizer 启动失败，已切换到文件选择器。");
    }
  }
  const Picker = foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
  new Picker({
    type: "image",
    current: actor.img,
    callback: (path) => {
      if (path) return onPick(path);
    },
  }).render(true);
}
