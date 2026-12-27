/*
 * 在版面里找到第 nth 次出现的几个字并选中（文书、表格、演示、PDF 都能用）。
 * 用的是编辑器自己的查找：会翻到那一页、显示选区；只看时也行。
 */
window.KwlFind = function (w, kind) {
  "use strict";
  var api = w.Asc.editor || w.editor;

  /** 查一次；回应可能走返回值，也可能走回调。返回一共几处。 */
  function once(props) {
    return new Promise(function (done) {
      var over = false;
      var end = function (n) {
        if (over) return;
        over = true;
        done(Number(n) || 0);
      };
      setTimeout(function () { end(0); }, 6000);
      var n = kind === "cell" ? api.asc_findText(props, end) : api.asc_findText(props, true, end);
      if (typeof n === "number") end(n);
      else if (n && typeof n.then === "function") n.then(end, function () { end(0); });
      else if (n === true) end(1);
    });
  }

  function propsOf(text) {
    if (kind === "cell") {
      var o = new w.Asc.asc_CFindOptions();
      o.asc_setFindWhat(text);
      o.asc_setScanForward(true);
      o.asc_setIsMatchCase(true);
      o.asc_setIsWholeCell(false);
      o.asc_setScanOnOnlySheet(w.Asc.c_oAscSearchBy ? w.Asc.c_oAscSearchBy.Workbook : 1);
      o.asc_setScanByRows(true);
      o.asc_setLookIn(w.Asc.c_oAscFindLookIn.Value);
      return o;
    }
    var s = new w.AscCommon.CSearchSettings();
    s.put_Text(text);
    s.put_MatchCase(true);
    s.put_WholeWords(false);
    return s;
  }

  /** 表格里的一格：切到那张工作表，选中它。工作表名对不上、不是一格的地址，不乱跳。 */
  function cell(to) {
    if (kind !== "cell" || !/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(String(to.ref || ""))) return false;
    for (var i = 0; i < api.asc_getWorksheetsCount(); i++) {
      if (api.asc_getWorksheetName(i) !== to.sheet) continue;
      if (api.asc_getActiveWorksheetIndex() !== i) api.asc_showWorksheet(i);
      api.asc_findCell(to.ref);
      return true;
    }
    return false;
  }

  async function words(text, nth) {
    if (!String(text || "").trim()) return false;
    var home = kind === "word" && api.pluginMethod_MoveCursorToStart;
    if (home) api.pluginMethod_MoveCursorToStart(true);
    var n = await once(propsOf(text));
    if (!n) return false;
    var more = Math.min(nth || 0, n - 1);
    for (var i = 0; i < more; i++) await once(propsOf(text));
    return true;
  }
  words.cell = cell;
  return words;
};
