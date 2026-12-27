/*
 * 文书编辑器里的“按内容找到那一处”：应用侧栏说的是哪一段、谁的哪处修改，编辑器里只有段落对象，靠文字对上。
 * 用的是编辑器公开的文档接口（段落、选区、审阅报告），不碰内部对象；商业构建带自动化接口后可以平移。
 */
window.KwlDocTools = function (w) {
  "use strict";
  var api = w.Asc.editor;
  var strip = function (s) {
    return String(s == null ? "" : s).replace(/[\s\u00a0\u3000]+/g, "");
  };
  var doc = function () {
    return api.getJsApi().GetDocument();
  };
  /**
   * 正文里的段落，连表格里每一格的：先左后右、先上后下，和应用那边读出的次序一样。不算页眉页脚：定位到那里编辑器会切进页眉页脚状态。
   * 表格对象没有“取全部段落”的方法，要逐格走（V57 第六轮界面评审必改 1：格子里的段整个没进清单，“去改”跳到了别人的【待填】上）。
   * rows 是每一段在第几行（同一行表格里的几格算一行），往回看几行时用。
   */
  var paras = function (rows) {
    var out = [];
    var line = 0;
    var walk = function (c, inRow) {
      for (var i = 0, n = c.GetElementsCount(); i < n; i++) {
        var e = c.GetElement(i);
        if (!e) continue;
        var kind = e.GetClassType();
        if (kind === "table") {
          for (var r = 0, R = e.GetRowsCount(); r < R; r++) {
            var row = e.GetRow(r);
            if (!inRow) line++;
            for (var k = 0, C = row.GetCellsCount(); k < C; k++) {
              var cell = row.GetCell(k);
              var body = cell && cell.GetContent();
              if (body) walk(body, true);
            }
          }
        } else {
          var list = kind === "paragraph" ? [e] : e.GetAllParagraphs ? e.GetAllParagraphs() : [];
          for (var j = 0; j < list.length; j++) {
            if (!inRow) line++;
            out.push(list[j]);
            if (rows) rows.push(line);
          }
        }
      }
    };
    walk(doc(), false);
    return out;
  };
  var textOf = function (p) {
    return strip(p.GetText({ Numbering: false }));
  };
  var tick = function (ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  };

  /**
   * 同样文字的段落可能有几处：取第 nth 个。exact 为真时文字要一字不差、第 nth 处也要真有，否则返回空：
   * 要选中几个字让律师接着打字的，宁可不跳，不能跳到别处去。只是带过去看一眼的，找不到完全一样的再找包含或被包含的
   * （带着没处理的修改时，两边的文字会差一截）。
   */
  function findPara(want, nth, exact) {
    var t = strip(want);
    if (!t) return null;
    var list = paras();
    var texts = list.map(textOf);
    var hits = list.filter(function (_p, i) { return texts[i] === t; });
    if (exact) return hits[nth || 0] || null;
    if (hits.length === 0) hits = list.filter(function (_p, i) { return texts[i].length > 1 && (texts[i].indexOf(t) >= 0 || (texts[i].length > 12 && t.indexOf(texts[i]) >= 0)); });
    if (hits.length === 0) {
      var head = t.slice(0, 16);
      hits = list.filter(function (_p, i) { return head.length > 7 && texts[i].indexOf(head) >= 0; });
    }
    return hits[Math.min(nth || 0, hits.length - 1)] || null;
  }

  /** 光标放到这一段开头。 */
  function at(p) {
    (p.GetRange(0, 0) || p).Select();
  }
  /** 选中几个字并让底色画出来：只调 Select，字选上了、画面不重画；选区末尾退一个字再进一个字，走的是键盘那条路，会重画。 */
  function light(r) {
    r.Select();
    var d = doc();
    d.MoveCursorLeft(1, true);
    d.MoveCursorRight(1, true);
  }
  /** 滚到光标那里；编辑器下一拍才滚，等它落位。只滚到刚好露出来为止。 */
  function follow() {
    api.scrollToTarget && api.scrollToTarget();
    return tick(50);
  }

  /**
   * 把这一段停在版面上部，上面留几行上文。编辑器自己只滚到刚好露出来，常常停在最下面一行、被切掉半截；
   * 这里先越过它，再回到它上面几行，最后落到它。
   */
  async function bring(p) {
    var id = p.GetInternalId();
    var row = [];
    var list = paras(row);
    var i = list.findIndex(function (x) { return x.GetInternalId() === id; });
    if (i < 0) return at(p), follow();
    // 往上留几行：正文按字数估高低，表格里一行算一行
    var up = i;
    for (var n = 0; up > 0 && row[i] - row[up] < 5 && n < 200; ) {
      up--;
      if (row[up] !== row[up + 1]) n += 24 + textOf(list[up]).length;
    }
    var past = i;
    while (past < list.length - 1 && row[past] < row[i] + 40) past++;
    var pages = doc().GetCurrentVisiblePages().map(Number);
    var r = p.GetRange(0, 0);
    if (!r || Number(r.GetStartPage()) >= Math.min.apply(null, pages)) {
      at(list[past]);
      await follow();
    }
    // 光标画在哪儿量得出来就照着量：从紧挨着的上一行末尾往上加，加到这一段落在窗口上部为止。
    // 只按字数估，前面是表格或大标题时会差出大半屏（V57 第六轮界面评审该改 3）
    var spots = [];
    for (var k = i - 1; k >= 0 && spots.length < 12; k--) {
      if (row[k] === row[k + 1]) continue;
      var len = list[k].GetText({ Numbering: false }).length;
      (len > 60 ? [len, len >> 1, 0] : [0]).forEach(function (at0) { spots.push([list[k], at0]); });
    }
    var show = async function (s) {
      (s[0].GetRange(s[1], s[1]) || s[0]).Select();
      await follow();
      at(p);
      await follow();
      return caretY();
    };
    for (var m = 0; m < spots.length; m++) {
      var y = await show(spots[m]);
      if (y == null) break;
      if (y < 0.16) continue;
      // 上面那一段太长、或者中间隔着一个分页，把这一段挤到了底下：退回少露一点的那次，再没有就让它自己在最上面
      if (y > 0.6) {
        at(list[past]);
        await follow();
        await show(m > 0 ? spots[m - 1] : [p, 0]);
      }
      return;
    }
    if (y != null) return;
    at(list[up]);
    await follow();
    at(p);
  }
  /** 光标在窗口从上往下几分之几处；没画光标（只看的稿子）时量不出来。 */
  function caretY() {
    var c = w.document.getElementById("id_target_cursor");
    var b = c && c.getBoundingClientRect();
    return b && b.height > 0 ? b.top / w.innerHeight : null;
  }

  /**
   * 这处修改所在的段。应用按“整段的字（含加的、删的）和它是第几处”来说，两边从同一份文书读出，逐字相同；
   * 对不上就是正文已经变了，不去猜最像的那一段。
   */
  function paraOf(c) {
    var t = strip(c.para);
    if (!t) return null;
    return paras().filter(function (p) { return textOf(p) === t; })[c.nth || 0] || null;
  }

  /** 全文还没处理的修改，一处一行：哪一段、谁的、加还是删、什么字。取舍前后各看一眼，确认只动了该动的那一处。 */
  function pending() {
    var all = doc().GetReviewReport();
    var out = [];
    for (var who in all) {
      var list = (all[who] && all[who].reviews) || all[who] || [];
      for (var i = 0; i < list.length; i++) {
        var el = list[i].ReviewedElement;
        out.push({ para: el && el.GetInternalId ? el.GetInternalId() : "", who: who, type: list[i].Type, text: strip(list[i].Value) });
      }
    }
    return out;
  }

  /**
   * 段落里第 from 到第 to 个字（不算空白）的选区。编辑器自己的字数把修改的边界也算进去，直接按字数取会偏一两个字，
   * 所以从段首量起，两头都贴着这几个字。
   */
  function rangeOf(p, from, to) {
    var len = function (n) {
      var r = n > 0 ? p.GetRange(0, n) : null;
      return r ? strip(r.GetText({ Numbering: false })).length : 0;
    };
    var top = p.GetText({ Numbering: false }).length * 2 + 8;
    /** 字数够 want 的最靠前的位置 */
    var reach = function (want) {
      var lo = 0;
      var hi = top;
      while (lo < hi) {
        var mid = (lo + hi) >> 1;
        if (len(mid) < want) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    return p.GetRange(reach(from + 1) - 1, reach(to));
  }

  async function goto(m) {
    if (m.change) {
      var p = paraOf(m.change);
      if (p) {
        await bring(p);
        var cut = (m.change.cuts || [])[0];
        var r = cut && rangeOf(p, cut.from, cut.to);
        if (r) light(r);
        return true;
      }
    }
    var q = spotOf(m);
    if (!q) return false;
    await bring(q);
    // 点名了这一段里的几个字（【待填】）：选中它，直接打字就替换
    var word = strip(m.pick || "");
    if (!word) {
      // 只是让他看见是哪几个字（引用的条号）：选上，光标不交过去；找不到就算了
      var seen = strip(m.show || "");
      var s0 = seen ? textOf(q).indexOf(seen) : -1;
      var s1 = s0 >= 0 ? rangeOf(q, s0, s0 + seen.length) : null;
      if (s1) light(s1);
      return true;
    }
    var from = textOf(q).indexOf(word);
    var hit = rangeOf(q, from, from + word.length);
    if (hit) light(hit);
    return !!hit;
  }

  function spotOf(m) {
    var word = strip(m.pick || "");
    var p = findPara(m.para || m.text || (m.change && m.change.para), m.nth, !!word);
    return p && (!word || textOf(p).indexOf(word) >= 0) ? p : null;
  }
  /** 要去的这一处在不在：不在就不把光标交过去，免得接着打的字落在别处 */
  function has(m) {
    return !m.pick || !!spotOf(m);
  }

  /** 上一次取舍在编辑器里占了几步；之后又改过别的就不能再撤 */
  var last = null;
  function undo() {
    if (!last || !api.asc_getCanUndo()) return false;
    var was = last;
    last = null;
    for (var i = 0; i < was.steps; i++) api.Undo();
    return JSON.stringify(pending()) === was.before;
  }
  function touched() {
    last = null;
  }

  /**
   * 接受或拒绝一处，只动这一处：选中它的字（整段加删的选中整段），交给编辑器处理选区里的修改。
   * 做完核对：别的修改一处没少，这一段剩下的字和预期一样；不一样就退回去，交给应用按段处理。
   */
  async function decide(m) {
    var c = m.change;
    var whole = c.kind === "insert_block" || c.kind === "delete_block";
    var p = paraOf(c);
    if (!p || !(c.cuts || []).length) return false;
    var yes = m.action === "accept";
    var id = p.GetInternalId();
    var before = pending();
    var mine = before.filter(function (r) { return r.para === id; });
    // 整段是新加或要删的，段里又有别的修改：选中整段会一起处理掉
    if (whole && mine.some(function (r) { return r.who !== c.author; })) return false;
    var full = strip(c.para);
    var keep = function (k) { return yes ? k.kind === "add" : k.kind === "del"; };
    var want = "";
    var at0 = 0;
    c.cuts.forEach(function (k) {
      want += full.slice(at0, keep(k) ? k.to : k.from);
      at0 = k.to;
    });
    want += full.slice(at0);
    var steps = 0;
    // 从后往前：前面的字数不受影响
    var jobs = whole ? [p] : c.cuts.slice().reverse().map(function (k) { return function () { return rangeOf(p, k.from, k.to); }; });
    for (var i = 0; i < jobs.length; i++) {
      var r = whole ? p : jobs[i]();
      if (!r) break;
      r.Select();
      if (yes) api.asc_AcceptChangesBySelection(false);
      else api.asc_RejectChangesBySelection(false);
      steps++;
    }
    var after = pending();
    var others = function (l) { return JSON.stringify(l.filter(function (r) { return r.para !== id; })); };
    var gone = whole && !keep(c.cuts[0]);
    var rest = after.filter(function (r) { return r.para === id; });
    var left = mine.length - rest.length;
    var ok = steps === jobs.length && others(before) === others(after) && (gone ? !paras().some(function (x) { return x.GetInternalId() === id; }) : textOf(p) === want && left > 0 && (!whole || rest.length === 0));
    if (!ok) {
      for (var j = 0; j < steps; j++) api.Undo();
      return false;
    }
    last = { before: JSON.stringify(before), steps: steps };
    if (!gone) at(p);
    return true;
  }

  /**
   * 选中了哪几段、选中的字：侧栏“对这一段说意见”用。spots 是每一段的位置：同样文字里的第几处、一共几处、从头数第几段（空段不算）。
   * 只给文字，表格里一样的几格会认到别的格去，意见就改错了地方（V57 第七轮界面评审必改 1）。
   */
  function selection() {
    var r = doc().GetRangeBySelect();
    var ps = r ? r.GetAllParagraphs() : [];
    if (ps.length === 0) {
      var one = doc().GetCurrentParagraph && doc().GetCurrentParagraph();
      if (one) ps = [one];
    }
    var quote = String(api.asc_GetSelectedText() || "").trim();
    ps = ps.slice(0, 200);
    var list = paras();
    var texts = list.map(textOf);
    var where = {};
    list.forEach(function (p, i) { where[p.GetInternalId()] = i; });
    var spots = ps.map(function (p) {
      var i = where[p.GetInternalId()];
      if (i === undefined) return null;
      var same = function (a, b) {
        var n = 0;
        for (var j = a; j < b; j++) if (texts[j] === texts[i]) n++;
        return n;
      };
      return { nth: same(0, i), of: same(0, texts.length), at: texts.slice(0, i).filter(Boolean).length };
    });
    return { paras: ps.map(function (p) { return String(p.GetText({ Numbering: false })).trim(); }), spots: spots, quote: quote.slice(0, 300) };
  }

  /** 眼下看得见的几页上有哪些段（签发前要按节看过）。段落按页递增，折半找起点，长文书也不卡。 */
  var lastPages = "";
  function visible() {
    var pages = doc().GetCurrentVisiblePages().map(Number);
    var key = pages.join();
    if (key === lastPages) return null;
    lastPages = key;
    var list = paras();
    var pageOf = function (i) {
      var r = list[i].GetRange(0, 0) || list[i].GetRange();
      return r ? Number(r.GetStartPage()) : -1;
    };
    var from = Math.min.apply(null, pages);
    var to = Math.max.apply(null, pages);
    var lo = 0;
    var hi = list.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (pageOf(mid) < from) lo = mid + 1;
      else hi = mid;
    }
    var out = [];
    for (var i = lo; i < list.length && pageOf(i) <= to; i++) {
      var t = textOf(list[i]);
      if (t) out.push(t);
    }
    return out;
  }

  return { goto: goto, has: has, decide: decide, undo: undo, touched: touched, selection: selection, visible: visible };
};
