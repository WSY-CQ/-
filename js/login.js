(function () {
  'use strict';

  var $ = function (id) {
    return document.getElementById(id);
  };

  var alertBox = $('alert');
  var loadingBox = $('loadingBox');
  var form = $('loginForm');
  var phoneInput = $('phoneInput');
  var passwordInput = $('passwordInput');
  var submitBtn = $('loginSubmit');
  var pwdToggle = $('pwdToggle');
  var submitting = false;

  function showAlert(msg) {
    alertBox.textContent = msg;
    alertBox.classList.remove('hidden');
  }

  function hideAlert() {
    alertBox.classList.add('hidden');
  }

  function showFieldError(id, msg) {
    var el = $(id);
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function normalizePhone(raw) {
    var phone = String(raw || '').replace(/[\s-]/g, '');
    if (phone.indexOf('+86') === 0) phone = phone.slice(3);
    else if (/^86\d{11}$/.test(phone)) phone = phone.slice(2);
    return phone;
  }

  function validatePhone() {
    var phone = normalizePhone(phoneInput.value);
    if (!phone) return { error: '请输入手机号' };
    if (!/^1[3-9]\d{9}$/.test(phone)) return { error: '请输入正确的 11 位手机号' };
    return { value: phone };
  }

  function validatePassword() {
    var pwd = passwordInput.value;
    if (!pwd) return { error: '请输入密码' };
    return { value: pwd };
  }

  // 地址栏上的错误提示（?error=）
  var params = new URLSearchParams(window.location.search);
  var errParam = params.get('error');
  if (errParam) {
    showAlert(errParam);
    try {
      params.delete('error');
      var qs = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : ''));
    } catch (e) {
      /* ignore */
    }
  }

  fetch('/api/auth/config', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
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
      form.classList.remove('hidden');
      setTimeout(function () {
        phoneInput.focus();
      }, 30);
    })
    .catch(function () {
      loadingBox.classList.add('hidden');
      form.classList.remove('hidden');
      showAlert('加载站点配置失败，仍可尝试登录；若失败请刷新页面重试。');
    });

  pwdToggle.addEventListener('click', function () {
    var show = passwordInput.type === 'password';
    passwordInput.type = show ? 'text' : 'password';
    pwdToggle.textContent = show ? '隐藏' : '显示';
    pwdToggle.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
    pwdToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
    passwordInput.focus();
  });

  phoneInput.addEventListener('input', function () {
    showFieldError('phoneError', '');
    hideAlert();
  });
  passwordInput.addEventListener('input', function () {
    showFieldError('passwordError', '');
    hideAlert();
  });

  form.addEventListener('submit', function (evt) {
    evt.preventDefault();
    if (submitting) return;
    hideAlert();
    var phoneResult = validatePhone();
    var pwdResult = validatePassword();
    showFieldError('phoneError', phoneResult.error || '');
    showFieldError('passwordError', pwdResult.error || '');
    if (phoneResult.error) {
      phoneInput.focus();
      return;
    }
    if (pwdResult.error) {
      passwordInput.focus();
      return;
    }

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '正在登录…';
    fetch('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'jobweb',
        Accept: 'application/json',
      },
      credentials: 'same-origin',
      body: JSON.stringify({ phone: phoneResult.value, password: pwdResult.value }),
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
        submitting = false;
        submitBtn.disabled = false;
        submitBtn.textContent = '登 录';
        var msg = (result.data && result.data.error) || '登录失败（' + result.status + '）';
        if (result.status === 400 && msg.indexOf('手机号') >= 0) {
          showFieldError('phoneError', msg);
          phoneInput.focus();
        } else if (result.status === 401) {
          showFieldError('passwordError', msg);
          passwordInput.focus();
          passwordInput.select();
        } else {
          showAlert(msg);
        }
      })
      .catch(function () {
        submitting = false;
        submitBtn.disabled = false;
        submitBtn.textContent = '登 录';
        showAlert('网络异常，请检查网络后重试');
      });
  });
})();
