/*
 * 编辑器宿主页：夹在应用界面与编辑器之间。
 * 上行（发给应用）：ready、dirty（有没有还没交给本机的改动）、flushed、selection、visible、done、error、close；
 * 下行（应用发来）：flush（把手头改动交出来）、goto（跳到某段、某处修改）、decide（接受或拒绝一处）、undo（撤掉刚才那一处的取舍）。
 * 成品由本机用“底稿加改动”合成，不走编辑器的导出。
 */
(function () {
  "use strict";
  var sid = new URLSearchParams(location.search).get("s");
  window.__kwlOfficeSid = sid;
  var parentOrigin = null;
  var editor = null;
  var dirty = false;
  var composing = false;
  var timer = null;
  var waiting = [];

  function up(type, data) {
    if (window.parent !== window) window.parent.postMessage(Object.assign({ kwlOffice: type, sid: sid }, data || {}), parentOrigin || "*");
  }

  /** 和本机的编辑主机断开了（link.js 来说）：应用据此请律师重新打开。 */
  window.KwlGone = function () {
    up("gone");
  };

  fetch("/session/" + sid, { cache: "no-store" })
    .then(function (r) {
      if (!r.ok) throw new Error("gone");
      return r.json();
    })
    .then(start)
    .catch(function () {
      up("error", { message: "这份文书的编辑窗口已失效，请关掉重新打开。", lost: true });
    });

  function inner() {
    var f = document.querySelector("iframe");
    return f && f.contentWindow;
  }
  /** 一个人编辑时编辑器十分钟才交一次改动；这里停笔一秒多就让它交，崩溃或断电最多丢几秒。 */
  function submit() {
    var w = inner();
    if (w && w.Asc && w.Asc.editor) w.Asc.editor.asc_Save(true);
  }
  function later() {
    clearTimeout(timer);
    timer = setTimeout(function () {
      if (dirty && !composing) submit();
      if (dirty) later();
    }, 1200);
  }

  var tools = null;
  var find = null;
  function unselect() {
    try { inner().Asc.editor.getJsApi().GetDocument().RemoveSelection(); } catch (e) { /* 表格没有这一项，选着那一格就是 */ }
  }
  /** 缺省按宽度缩放；窗口窄时不低于 90%，再小正文就看不清了。窗口放宽后回到按宽度。 */
  function legible(w) {
    var api = w.Asc.editor;
    var held = false;
    api.asc_registerCallback("asc_onZoomChange", function (percent, type) {
      if (type === 2 && percent < 90) {
        held = true;
        setTimeout(function () { api.zoom(90); }, 0);
      } else if (type !== 2 && percent !== 90) held = false;
    });
    w.addEventListener("resize", function () {
      if (held) api.zoomFitToWidth();
    });
    api.zoomFitToWidth();
  }
  /**
   * 只看的表格：整张表放得进窗口就按窗口宽度缩小，最小八成（六成时字约 8 像素，认不清，V57 第五轮界面评审必改 4）；
   * 八成还放不下的，把右边还有几列报给应用，由页面写出来。换工作表、窗口变宽都重算。自己调过大小的不再动。
   */
  function fitSheet(w, widths) {
    var api = w.Asc.editor;
    var set = null;
    function fit() {
      var now = api.asc_getZoom();
      var cols = widths[api.asc_getActiveWorksheetIndex()] || [];
      var room = w.innerWidth - 60; // 行号栏与滚动条
      if (set === null || Math.abs(now - set) <= 0.005) {
        var need = cols.reduce(function (n, x) { return n + x; }, 0);
        set = need > room ? Math.max(0.8, Math.floor((room / need) * 100) / 100) : 1;
        if (Math.abs(now - set) > 0.005) api.asc_setZoom(set);
        now = set;
      }
      steer();
      count();
    }
    var sheet = function () { return api.getJsApi().GetActiveSheet(); };
    var kept = function () {
      try {
        return sheet().GetFreezePanes().GetLocation().GetAddress().split(":").pop().replace(/[^A-Z]/g, "").split("").reduce(function (n, x) { return n * 26 + x.charCodeAt(0) - 64; }, 0);
      } catch (e) {
        return 0;
      }
    };
    /** 滑到哪儿编辑器不报，只能看选中那一格离左边多远；它在冻住的几列里时不会动，先挪到第一个会动的格子上 */
    function steer() {
      try {
        var k = kept();
        if (k > 0 && k < 26 && sheet().GetActiveCell().GetCol() <= k) sheet().GetRange(String.fromCharCode(65 + k) + "1").Select();
      } catch (e) { /* 取不到就只是不报还有几列 */ }
    }
    /** 右边还有几列没露出来。律师自己点了冻住的格子时量不出来，就不写（写错了比不写更误事） */
    function count() {
      var cols = widths[api.asc_getActiveWorksheetIndex()] || [];
      var more = 0;
      try {
        var at = sheet().GetActiveCell().GetCol() - 1;
        if (at >= kept()) {
          var z = api.asc_getZoom();
          var x = api.asc_getActiveCellCoord().asc_getX();
          for (var i = 0; i < at; i++) x -= (cols[i] || 0) * z;
          // 最后一列露出大半就算看得到
          for (var j = 0; j < cols.length; x += cols[j++] * z) if (cols[j] > 0 && x + cols[j] * z * 0.7 > w.innerWidth - 16) more++;
        }
      } catch (e) {
        more = 0;
      }
      up("columns", { more: more });
    }
    fit();
    api.asc_registerCallback("asc_onActiveSheetChanged", function () { setTimeout(fit, 0); });
    w.addEventListener("resize", function () { setTimeout(fit, 0); });
    var later = null;
    ["wheel", "pointerup", "keyup", "pointermove"].forEach(function (k) {
      w.addEventListener(k, function (ev) {
        if (k === "pointermove" && !ev.buttons) return;
        clearTimeout(later);
        later = setTimeout(count, 120);
      }, { capture: true, passive: true });
    });
  }
  /** 选区与看到的页变了就报给应用；停下来才算，不跟着每个按键跑。 */
  function watch(w, edit) {
    var last = "";
    var t = null;
    var look = function (again) {
      if (!edit) return;
      clearTimeout(t);
      t = setTimeout(function () {
        if (composing) return;
        var s = tools.selection();
        var k = JSON.stringify(s);
        if (again || k !== last) up("selection", s);
        last = k;
      }, 250);
    };
    // 律师自己又动了键盘，刚才那一处就不能再从外面撤：撤的会是他后来写的
    w.addEventListener("keydown", function (e) { if (edit && e.isTrusted) tools.touched(); }, true);
    // 编辑器收的是指针事件，点一下、拖选一段都没有 mouseup（V57 第七轮界面评审必改 1）；点一次就报一次：同一段再点，是要再说它
    w.addEventListener("pointerup", function () { look(true); }, true);
    w.addEventListener("keyup", function () { look(false); }, true);
    setInterval(function () {
      if (document.hidden || composing) return;
      var v = tools.visible();
      if (v) up("visible", { texts: v });
    }, 1000);
  }

  function start(c) {
    window.__kwlCfg = c;
    editor = new DocsAPI.DocEditor("editor", {
      type: "desktop",
      width: "100%",
      height: "100%",
      documentType: c.kind,
      document: {
        title: c.title,
        url: "local",
        fileType: c.fileType,
        key: c.docKey,
        permissions: {
          // PDF 只加批注，不改原文：改动追加在原件后面，“涂黑”盖住的字还留在文件里，所以这类入口都不给
          edit: !c.view && !c.reviewOnly && c.kind !== "pdf",
          review: !c.view,
          comment: !c.view,
          download: false,
          print: false,
          copy: true,
          chat: false,
          protect: false,
          fillForms: !c.view,
        },
      },
      editorConfig: {
        mode: c.view ? "view" : "edit",
        lang: "zh-CN",
        region: "zh-CN",
        user: { id: c.user.id, name: c.user.name },
        coEditing: { mode: "fast", change: false },
        customization: {
          about: false,
          feedback: { visible: false },
          help: false,
          chat: false,
          comments: true,
          autosave: true,
          forcesave: false,
          macros: false,
          plugins: false,
          ai: { disabled: true },
          suggestFeature: false,
          mentionShare: false,
          compactHeader: true,
          toolbarHideFileName: true,
          hideRightMenu: true,
          unit: "cm",
          hideRulers: true,
          // 只看演示稿时不露备注栏：里面是空的，还带一条老式滚动条
          hideNotes: c.kind === "slide" && c.view,
          // 笔记本屏幕上先把功能区收成一行页签，正文多三行；点页签就展开，双击页签一直展开（会记住）
          compactToolbar: window.innerHeight < (c.kind === "word" ? 760 : c.kind === "pdf" ? 420 : 620),
          zoom: -2,
          uiTheme: c.theme === "dark" ? "theme-night" : "theme-white",
          logo: { visible: false },
          anonymous: { request: false },
          features: { spellcheck: { mode: false, change: false }, tabStyle: { mode: "line", change: false }, tabBackground: { mode: "toolbar", change: false }, featuresTips: false, roles: false },
          review: { trackChanges: c.reviewOnly || c.trackChanges, showReviewChanges: false, reviewDisplay: "markup", hoverMode: true },
          layout: {
            header: { users: false, save: false, editMode: false, user: false },
            // 只看时不放工具栏，翻页与缩放在下方状态栏，查找用 Ctrl+F
            toolbar: c.view ? false : { file: false, save: false, plugins: false, protect: false, draw: false, collaboration: { mailmerge: false } },
            leftMenu: { mode: false },
            rightMenu: { mode: false },
            statusBar: { textLang: false, docLang: false },
          },
        },
      },
      events: {
        onAppReady: function () {
          var w = inner();
          if (w && w.KwlChrome) w.KwlChrome(c, function (message) { up("notice", { message: message }); });
        },
        onDocumentReady: function () {
          var w = inner();
          if (w) {
            // 正在用输入法拼字时不提交，免得打断
            w.addEventListener("compositionstart", function () { composing = true; }, true);
            w.addEventListener("compositionend", function () { composing = false; if (dirty) later(); }, true);
            // 只看时焦点在版面里，按 Esc 也要能关掉外面的窗口；查找条、菜单开着时先让它们收起
            if (c.view)
              w.addEventListener("keydown", function (ev) {
                if (ev.key !== "Escape") return;
                var up1 = w.document.querySelectorAll(".asc-window, .btn-group.open, .dropdown-menu.show, .menu-container.open");
                for (var i = 0; i < up1.length; i++) if (up1[i].getClientRects().length) return;
                up("close");
              }, true);
          }
          if (w && c.kind === "word") {
            tools = window.KwlDocTools(w);
            watch(w, !c.view);
          }
          if (w) find = window.KwlFind(w, c.kind);
          if (w && w.KwlTrim) w.KwlTrim();
          // PDF 打开就是为了批注：直接停在“批注”这一组
          var notes = w && c.kind === "pdf" && !c.view && w.document.querySelector('a[data-tab="comment"]');
          if (notes) notes.click();
          if (w && c.kind === "word") legible(w);
          if (w && c.view && c.kind === "cell" && c.sheetWidths) fitSheet(w, c.sheetWidths);
          // 只看时编辑器认不出“显示痕迹”这个设置，会照原文显示，修订稿看起来像没改过
          if (w && c.view && c.kind === "word") {
            var a = w.Asc.editor;
            var how = w.Asc.c_oAscDisplayModeInReview;
            if (how && a.asc_SetDisplayModeInReview) a.asc_SetDisplayModeInReview(how.Edit);
          }
          up("ready");
        },
        onDocumentStateChange: function (e) {
          dirty = !!e.data;
          up("dirty", { dirty: dirty });
          if (dirty) later();
          else
            waiting.splice(0).forEach(function (id) {
              up("flushed", { id: id });
            });
        },
        onError: function (e) {
          up("error", { code: e.data && e.data.errorCode, message: e.data && e.data.errorDescription });
        },
        onRequestClose: function () {
          up("close");
        },
      },
    });
    window.__kwlEditor = editor;
    window.addEventListener("message", function (ev) {
      var m = ev.data;
      if (ev.source !== window.parent || !m || typeof m.kwlOffice !== "string") return;
      parentOrigin = ev.origin;
      if (m.kwlOffice === "flush") {
        if (!dirty) return up("flushed", { id: m.id });
        waiting.push(m.id);
        submit();
      }
      if (m.kwlOffice === "theme" && inner() && inner().KwlTheme) inner().KwlTheme(m.theme === "dark" ? "dark" : "light");
      if (m.kwlOffice === "goto" || m.kwlOffice === "decide" || m.kwlOffice === "undo" || m.kwlOffice === "enter") {
        var enter = m.kwlOffice === "enter";
        // 点名的几个字找不到：不动光标，告诉页面没跳成
        if (m.kwlOffice === "goto" && m.pick && !(tools && tools.has(m))) return up("done", { id: m.id, ok: false });
        var hand = function () {
          if (!(m.hand || enter) || !inner() || !inner().KwlHand) return;
          inner().KwlHand();
          inner().focus();
          inner().Asc.editor.asc_enableKeyEvents(true);
        };
        // 跳转时光标要在前后几段里试着找：跳到了再把光标交给律师，免得这一秒里打的字落在上一段
        if (m.kwlOffice !== "goto") hand();
        var cell = m.kwlOffice === "goto" && m.cell && find && find.cell;
        var words = m.kwlOffice === "goto" && (m.find || (c.view && m.text && String(m.text).trim().slice(0, 60)));
        var job = enter ? true : cell ? cell(m.cell) : words ? find && find(words, m.nth) : tools && tools[m.kwlOffice](m);
        Promise.resolve(job || false).then(
          function (ok) {
            if (m.kwlOffice === "goto") hand();
            // 只是带到那一段，那几个字本身不是要看的东西：不标出来，免得像是在说这几个字有问题（V57 第七轮界面评审该改 3）
            if (m.bare && ok) unselect();
            up("done", { id: m.id, ok: ok === true });
          },
          function () { up("done", { id: m.id, ok: false }); },
        );
      }
    });
  }
})();
