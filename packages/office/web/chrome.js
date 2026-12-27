/*
 * 编辑器界面按本产品收拾（在编辑器自己的窗口里跑）：修改人颜色与应用图例一致；不提供成批接受别人的修改；
 * 收掉要联网或与应用重复的入口。只用编辑器网页层公开的控件对象，认不出就保持原样。
 */
(function () {
  "use strict";
  // 打开就是修订模式，应用里已经写明，不再弹提示；这些键是编辑器自己记“不再显示”的地方
  try {
    ["de-track-changes-tip", "de-new-changes", "de-hide-quick-print"].forEach(function (k) {
      localStorage.setItem(k, "1");
    });
  } catch (e) {
    /* 存不下就多看一次提示 */
  }

  var root = document.documentElement;
  function theme(t) {
    root.dataset.theme = t;
  }
  var first = window.parent.__kwlCfg || {};
  theme(first.theme || "light");
  root.dataset.kind = first.kind || "";
  root.classList.add(/Mac/.test(navigator.userAgent) ? "plat-darwin" : "plat-win32");
  /** 应用切换明暗时跟着换，不用重开 */
  window.KwlTheme = function (t) {
    theme(t);
    var themes = window.Common && window.Common.UI && window.Common.UI.Themes;
    if (themes && themes.setTheme) themes.setTheme(t === "dark" ? "theme-night" : "theme-white");
  };

  /** 每个人一种颜色，分深浅：深的画修订的字，浅的画批注的底（选中的那条深一点）。用同一档的话，字就埋在底色里看不见了。 */
  var PEOPLE = { ai: "purple", self: "green", member: "blue", external: "orange" };

  function colors(w, cfg) {
    var api = w.Asc && w.Asc.editor;
    var common = w.AscCommon;
    if (!api || !common || !api.asc_getUserColorById) return;
    // 内部函数名每个版本都不同，从公开接口的实现里认出来
    var m = /AscCommon\.([\w$]+)\(\w+,null/.exec(String(api.asc_getUserColorById));
    var orig = m && common[m[1]];
    if (typeof orig !== "function") return;
    var css = getComputedStyle(root);
    var made = {};
    var Color = orig("kwl-probe", null, false, false).constructor;
    common[m[1]] = function (id, name, dark, numeric) {
      if (!id && !name) return orig(id, name, dark, numeric);
      var who = name ? cfg.people[name] || (id ? "member" : "external") : String(id).indexOf(cfg.user.id) === 0 ? "self" : "member";
      // 编辑器用这一位说要哪一档：true 或 1 深，-1 是没选中的批注底，0 是选中的
      var step = dark === true || dark > 0 ? "-700" : dark === -1 ? "-50" : "-200";
      var key = who + step + (numeric ? "#" : "");
      if (!made[key]) {
        var hex = css.getPropertyValue("--kwl-p-" + PEOPLE[who] + step).trim().slice(1);
        var n = parseInt(hex, 16);
        if (hex.length !== 6 || isNaN(n)) return orig(id, name, dark, numeric);
        made[key] = numeric ? { v: n } : { v: new Color(n >> 16, (n >> 8) & 255, n & 255, 255) };
      }
      return made[key].v;
    };
  }

  /**
   * 刚打开时不把键盘抢过去：编辑器一开就把光标放进正文，律师在别处打的字、按的 Tab 会落进文书里。
   * 点进来，或用 Tab 走进来之后才让它拿光标。
   */
  function waitForHand() {
    var used = false;
    var on = function (e) {
      if (e.isTrusted) used = true;
    };
    ["pointerdown", "keydown"].forEach(function (k) {
      window.addEventListener(k, on, true);
    });
    var focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function () {
      if (used) return focus.apply(this, arguments);
    };
    var whole = window.focus;
    window.focus = function () {
      if (used) whole.call(window);
    };
    /** 应用让光标过来（跳到某一处、说“我来改”）时放开 */
    window.KwlHand = function () {
      used = true;
    };
  }
  waitForHand();

  /** 一处一处接受：成批的入口都不给，选中一片再点接受也只处理光标所在的一处。 */
  function oneByOne(w, say) {
    var api = w.Asc.editor;
    ["asc_AcceptAllChanges", "asc_RejectAllChanges"].forEach(function (k) {
      if (typeof api[k] === "function")
        api[k] = function () {
          say("AI 和外部的修改要一处一处处理，请在右侧逐条接受或拒绝。");
        };
    });
  }

  function hide(x) {
    if (x && x.setVisible) x.setVisible(false);
  }
  function trim(w) {
    var app = w.DE || w.SSE || w.PE || w.PDFE;
    if (!app || !app.getController) return;
    var get = function (name) {
      try {
        var c = app.getController(name);
        return c && (c.view || (c.getView && c.getView()) || c.toolbar);
      } catch (e) {
        return null;
      }
    };
    var review = get("Common.Controllers.ReviewChanges");
    if (review) {
      [review.btnAccept, review.btnReject].forEach(function (b) {
        ((b && b.menu && b.menu.items) || []).forEach(function (i) {
          if (i.value === "all") hide(i);
        });
      });
      [review.btnCompare, review.btnCombine, review.btnMailRecepients, review.btnCoAuthMode, review.btnHistory, review.btnSharing].forEach(hide);
    }
    // 深浅色跟着客户端走，编辑器里不再单独选一次
    var look = get("ViewTab");
    if (look) [look.btnInterfaceTheme, look.btnDarkDocument].forEach(hide);
  }

  window.KwlChrome = function (cfg, say) {
    [colors, oneByOne].forEach(function (f) {
      try {
        f(window, f === colors ? cfg : say);
      } catch (e) {
        console.warn("界面收拾没做成", e);
      }
    });
  };
  window.KwlTrim = function () {
    try {
      trim(window);
    } catch (e) {
      console.warn("界面收拾没做成", e);
    }
  };
})();
