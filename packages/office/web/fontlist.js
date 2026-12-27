/*
 * 字体下拉列表的样张：官方做法是在服务器上预先画好一张大图；这里在本机现画——每个字体名用它自己的字体写出来，中文字体写中文名。
 * 编辑器来取样张图时，把请求换成刚画好的这一份（格式：宽、行高、行数各 4 字节大端，之后每像素一个透明度，0 后跟连续透明的个数）。
 */
(function () {
  "use strict";
  var infos = null;
  Object.defineProperty(window, "__fonts_infos", {
    configurable: true,
    get: function () {
      return infos;
    },
    set: function (v) {
      infos = v;
      if (v) names = v.map(function (x) { return x[0]; });
    },
  });
  var names = [];
  var open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    var m = /\/fonts_thumbnail(?:_ea)?(?:@([\d.]+)x)?\.png\.bin$/.exec(String(url));
    if (m) arguments[1] = draw(Number(m[1] || 1));
    return open.apply(this, arguments);
  };

  function draw(ratio) {
    var W = Math.round(300 * ratio);
    var H = Math.round(28 * ratio);
    var labels = window.__kwlFontLabels || {};
    var c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    var g = c.getContext("2d", { willReadFrequently: true });
    g.textBaseline = "middle";
    var out = new Uint8Array(12 + names.length * W * H * 2);
    var view = new DataView(out.buffer);
    view.setInt32(0, W);
    view.setInt32(4, H);
    view.setInt32(8, names.length);
    var at = 12;
    var zeros = 0;
    function rest() {
      while (zeros > 0) {
        var n = Math.min(zeros, 255);
        out[at++] = 0;
        out[at++] = n;
        zeros -= n;
      }
    }
    names.forEach(function (name) {
      g.clearRect(0, 0, W, H);
      g.font = 15 * ratio + 'px "' + name.replace(/["\\]/g, "") + '", "PingFang SC", "Microsoft YaHei", sans-serif';
      g.fillText(/^(?:Symbol|Webdings|Wingdings)/.test(name) ? "" : labels[name] || name, 8 * ratio, H / 2 + ratio, W - 16 * ratio);
      if (/^(?:Symbol|Webdings|Wingdings)/.test(name)) {
        g.font = 15 * ratio + 'px "PingFang SC", "Microsoft YaHei", sans-serif'; // 符号字体写不出自己的名字
        g.fillText(name, 8 * ratio, H / 2 + ratio, W - 16 * ratio);
      }
      var px = g.getImageData(0, 0, W, H).data;
      for (var i = 3; i < px.length; i += 4) {
        if (px[i] === 0) zeros++;
        else {
          rest();
          out[at++] = px[i];
        }
      }
    });
    rest();
    return URL.createObjectURL(new Blob([out.subarray(0, at)]));
  }
})();
