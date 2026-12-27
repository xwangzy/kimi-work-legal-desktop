/*
 * 顶替编辑器的 socket.io：编辑器以为自己连着协同服务，实际每条消息都交给本机的编辑器主机。
 * 发送合并成一次请求；接收用长轮询，断一次不丢消息（按序号续取）。
 */
(function () {
  "use strict";
  function post(url, body) {
    return fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  }
  window.io = function (options) {
    var sid = window.parent.__kwlOfficeSid; // 宿主页与编辑器同源
    var url = "/link/" + sid;
    var handlers = {};
    var managerHandlers = {};
    var queue = [];
    var sending = false;
    var after = 0;
    var alive = false;
    var fails = 0;
    var retries = 0;

    function fire(map, name, arg) {
      (map[name] || []).slice().forEach(function (fn) {
        try {
          fn(arg);
        } catch (e) {
          setTimeout(function () {
            throw e;
          });
        }
      });
    }
    function flush() {
      if (sending || queue.length === 0) return;
      sending = true;
      var batch = queue.splice(0, 200);
      post(url, batch).then(
        function (r) {
          sending = false;
          // 后台服务正在重启：改动留着重发；会话已经不在了的才算断开
          if (r.status >= 502 && r.status <= 504 && ++retries < 40) {
            queue = batch.concat(queue);
            return setTimeout(flush, 500);
          }
          retries = 0;
          if (!r.ok) return gone();
          flush();
        },
        function () {
          sending = false;
          queue = batch.concat(queue);
          setTimeout(flush, 500);
        },
      );
    }
    function gone() {
      if (!alive) return;
      alive = false;
      if (window.parent.KwlGone) window.parent.KwlGone();
      fire(handlers, "disconnect", "io server disconnect");
    }
    function poll() {
      if (!alive) return;
      fetch(url + "/next?after=" + after, { cache: "no-store" })
        .then(function (r) {
          if (r.status === 404) return gone();
          return r.json().then(function (d) {
            fails = 0;
            after = d.next;
            d.msgs.forEach(function (m) {
              fire(handlers, "message", m);
            });
            poll();
          });
        })
        .catch(function () {
          fails += 1;
          if (fails > 20) return gone();
          setTimeout(poll, Math.min(3000, 200 * fails));
        });
    }
    var socket = {
      auth: options.auth || {},
      connected: false,
      io: {
        opts: options,
        on: function (n, fn) {
          (managerHandlers[n] = managerHandlers[n] || []).push(fn);
        },
        reconnectionAttempts: function () {},
        reconnectionDelay: function () {},
        reconnectionDelayMax: function () {},
        randomizationFactor: function () {},
        setOpenToken: function () {},
        setSessionToken: function () {},
      },
      on: function (n, fn) {
        (handlers[n] = handlers[n] || []).push(fn);
        return socket;
      },
      off: function (n, fn) {
        handlers[n] = (handlers[n] || []).filter(function (x) {
          return x !== fn;
        });
      },
      emit: function (n, data) {
        if (n !== "message") return socket;
        queue.push({ msg: data });
        if (!sending) Promise.resolve().then(flush);
        return socket;
      },
      connect: function () {
        if (alive) return socket;
        alive = true;
        socket.connected = true;
        queue.push({ connect: socket.auth && socket.auth.data });
        flush();
        setTimeout(function () {
          fire(handlers, "connect");
        });
        poll();
        return socket;
      },
      disconnect: function () {
        alive = false;
        socket.connected = false;
        fire(handlers, "disconnect", "io client disconnect");
        return socket;
      },
    };
    setTimeout(socket.connect);
    return socket;
  };
})();
