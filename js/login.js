(function () {
  'use strict';

  var $ = function (id) {
    return document.getElementById(id);
  };
  var alertBox = $('alert');
  var loadingBox = $('loadingBox');
  var wechatBox = $('wechatBox');
  var loginTabs = $('loginTabs');
  var devBox = $('devBox');
  var devForm = $('devForm');
  var devSubmit = $('devSubmit');
  var devUser = $('devUser');
  var envHint = $('wechatEnvHint');

  var params = new URLSearchParams(window.location.search);
  var devMode = params.get('dev') === '1';

  function showAlert(msg) {
    alertBox.textContent = msg;
    alertBox.classList.remove('hidden');
  }

  function hideAlert() {
    alertBox.classList.add('hidden');
  }

  function activateMode(mode) {
    var tabs = loginTabs.querySelectorAll('.login-tab');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].dataset.mode === mode;
      tabs[i].classList.toggle('active', on);
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    var panels = document.querySelectorAll('.login-panel');
    for (var j = 0; j < panels.length; j++) {
      panels[j].classList.toggle('hidden', panels[j].dataset.panel !== mode);
    }
  }

  // 地址栏上的错误提示（微信回调失败会带上 ?error=）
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

  loginTabs.addEventListener('click', function (e) {
    var tab = e.target.closest('[data-mode]');
    if (!tab) return;
    activateMode(tab.dataset.mode);
  });

  fetch('/api/auth/config', { headers: { Accept: 'application/json' } })
    .then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    })
    .then(function (cfg) {
      var siteName = cfg.siteName || '文件云盘';
      $('siteName').textContent = siteName;
      document.title = '登录 · ' + siteName;
      loadingBox.classList.add('hidden');
      wechatBox.classList.remove('hidden');

      var qrOn = Boolean(cfg.wechatQrEnabled);
      var mpOn = Boolean(cfg.wechatMpEnabled);
      var inWechat = /MicroMessenger/i.test(navigator.userAgent || '');

      if (!qrOn && !mpOn) {
        envHint.textContent =
          '服务端尚未配置微信登录参数（WECHAT_APPID / WECHAT_SECRET，或 WECHAT_MP_APPID / WECHAT_MP_SECRET），请联系管理员完成配置后再登录。';
        envHint.classList.remove('hidden');
        activateMode('qr');
      } else if (qrOn && mpOn) {
        activateMode(inWechat ? 'mp' : 'qr');
      } else if (qrOn) {
        loginTabs.classList.add('hidden');
        activateMode('qr');
      } else {
        loginTabs.classList.add('hidden');
        activateMode('mp');
      }

      if (cfg.devLogin && devMode) {
        devBox.classList.remove('hidden');
        if (!qrOn && !mpOn) envHint.classList.add('hidden');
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
          var registered = result.data && result.data.user && result.data.user.registered;
          window.location.href = registered ? '/' : '/register';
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
