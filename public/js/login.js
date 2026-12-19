(function () {
  'use strict';

  var $ = function (id) {
    return document.getElementById(id);
  };
  var alertBox = $('alert');
  var loadingBox = $('loadingBox');
  var wechatBox = $('wechatBox');
  var devBox = $('devBox');
  var devForm = $('devForm');
  var devSubmit = $('devSubmit');
  var devUser = $('devUser');

  function showAlert(msg) {
    alertBox.textContent = msg;
    alertBox.classList.remove('hidden');
  }

  function hideAlert() {
    alertBox.classList.add('hidden');
  }

  // 地址栏上的错误提示（微信回调失败会带上 ?error=）
  var params = new URLSearchParams(window.location.search);
  var err = params.get('error');
  if (err) {
    showAlert(err);
    try {
      params.delete('error');
      var qs = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : ''));
    } catch (e) {
      /* ignore */
    }
  }

  fetch('/api/auth/config', { headers: { Accept: 'application/json' } })
    .then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    })
    .then(function (cfg) {
      if (cfg.siteName) {
        $('siteName').textContent = cfg.siteName;
        document.title = '登录 · ' + cfg.siteName;
      }
      loadingBox.classList.add('hidden');
      if (cfg.wechatEnabled) wechatBox.classList.remove('hidden');
      if (cfg.devLogin) devBox.classList.remove('hidden');
      if (!cfg.wechatEnabled && !cfg.devLogin) {
        showAlert('登录方式尚未配置，请联系管理员检查服务端 .env 配置。');
      }
    })
    .catch(function () {
      loadingBox.classList.add('hidden');
      showAlert('加载登录配置失败，请检查网络后刷新重试。');
    });

  devForm.addEventListener('submit', function (evt) {
    evt.preventDefault();
    var username = devUser.value.trim();
    if (!username) {
      showAlert('请输入测试账号');
      devUser.focus();
      return;
    }
    hideAlert();
    devSubmit.disabled = true;
    devSubmit.textContent = '正在登录…';
    fetch('/auth/dev-login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'jobweb',
        Accept: 'application/json',
      },
      body: JSON.stringify({ username: username }),
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            return { ok: res.ok, status: res.status, data: data };
          });
      })
      .then(function (result) {
        if (result.ok) {
          window.location.href = '/';
          return;
        }
        showAlert((result.data && result.data.error) || '登录失败（' + result.status + '）');
        devSubmit.disabled = false;
        devSubmit.textContent = '进入系统';
      })
      .catch(function () {
        showAlert('网络异常，请稍后重试');
        devSubmit.disabled = false;
        devSubmit.textContent = '进入系统';
      });
  });
})();
