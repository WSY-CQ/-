(function (global) {
  'use strict';

  function $(id) {
    return document.getElementById(id);
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizePhone(raw) {
    var phone = String(raw || '').replace(/[\s-]/g, '');
    if (phone.indexOf('+86') === 0) phone = phone.slice(3);
    else if (/^86\d{11}$/.test(phone)) phone = phone.slice(2);
    return phone;
  }

  function setFieldError(id, msg) {
    var el = $(id);
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function validatePassword(pwd, opts) {
    opts = opts || {};
    var min = opts.min || 6;
    var max = opts.max || 64;
    if (!pwd) return { error: opts.emptyMsg || '请设置密码' };
    if (pwd.length < min) return { error: '密码长度不能少于 ' + min + ' 位' };
    if (pwd.length > max) return { error: '密码长度不能超过 ' + max + ' 位' };
    if (/\s/.test(pwd)) return { error: '密码不能包含空格' };
    if (/[\u0000-\u001f\u007f]/.test(pwd)) return { error: '密码包含非法字符' };
    return { value: pwd };
  }

  function fmtSize(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    var units = ['KB', 'MB', 'GB', 'TB'];
    var i = -1;
    do {
      n /= 1024;
      i++;
    } while (n >= 1024 && i < units.length - 1);
    return n.toFixed(n >= 100 ? 0 : n >= 10 ? 1 : 2) + ' ' + units[i];
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return (
      d.getFullYear() +
      '-' +
      pad2(d.getMonth() + 1) +
      '-' +
      pad2(d.getDate()) +
      ' ' +
      pad2(d.getHours()) +
      ':' +
      pad2(d.getMinutes())
    );
  }

  function api(path, opts) {
    opts = opts || {};
    var headers = { 'X-Requested-With': 'jobweb', Accept: 'application/json' };
    var init = { method: opts.method || 'GET', headers: headers, credentials: 'same-origin' };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return fetch(path, init).then(function (res) {
      return res
        .json()
        .catch(function () {
          return null;
        })
        .then(function (data) {
          if (res.status === 401) {
            window.location.href = '/login';
            var unauth = new Error('未登录');
            unauth.status = 401;
            throw unauth;
          }
          if (!res.ok) {
            var e = new Error((data && data.error) || '请求失败（' + res.status + '）');
            e.status = res.status;
            e.code = data && data.code;
            throw e;
          }
          return data;
        });
    });
  }

  global.Jobweb = {
    $: $,
    esc: esc,
    normalizePhone: normalizePhone,
    setFieldError: setFieldError,
    validatePassword: validatePassword,
    fmtSize: fmtSize,
    fmtTime: fmtTime,
    api: api,
  };
})(window);
