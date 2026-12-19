(function () {
  'use strict';

  var $ = function (id) {
    return document.getElementById(id);
  };

  var alertBox = $('alert');
  var loadingBox = $('loadingBox');
  var form = $('registerForm');
  var realNameInput = $('realNameInput');
  var phoneInput = $('phoneInput');
  var submitBtn = $('registerSubmit');
  var waitDialog = $('waitDialog');
  var AVATAR_COLORS = ['#4f46e5', '#2563eb', '#0891b2', '#059669', '#d97706', '#dc2626', '#db2777', '#7c3aed'];
  var submitting = false;
  var leaving = false;

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function colorFor(name) {
    var s = String(name || '');
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
  }

  function firstChar(name) {
    var s = String(name || '?').trim();
    return s ? Array.from(s)[0].toUpperCase() : '?';
  }

  function renderAvatar(el, user) {
    el.innerHTML = '';
    el.style.background = colorFor(user.nickname);
    var initial = firstChar(user.nickname);
    el.textContent = initial;
    if (user.avatar) {
      var img = document.createElement('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.src = user.avatar;
      img.addEventListener('error', function () {
        img.remove();
        el.textContent = initial;
      });
      el.appendChild(img);
    }
  }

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

  function validateName() {
    var name = realNameInput.value.replace(/\s+/g, ' ').trim();
    if (!name) return { error: '请输入姓名' };
    if (!/^[\u4e00-\u9fa5A-Za-z· .\-]+$/.test(name)) {
      return { error: '姓名只能包含中英文、空格和「·」' };
    }
    if (Array.from(name).length > 30) return { error: '姓名不能超过 30 个字符' };
    return { value: name };
  }

  function validatePhone() {
    var phone = normalizePhone(phoneInput.value);
    if (!phone) return { error: '请输入手机号' };
    if (!/^1[3-9]\d{9}$/.test(phone)) return { error: '请输入正确的 11 位手机号' };
    return { value: phone };
  }

  function openWaitDialog(user) {
    var approved = user && user.status === 'approved';
    $('waitTitle').textContent = approved ? '绑定成功' : '申请已提交，等待审批';
    $('waitText').textContent = approved
      ? '你的注册信息已提交，并且账号已通过审批，现在可以正常使用文件云盘。'
      : '你的注册信息已提交，管理员审批通过后即可正常使用文件云盘。审批期间你可以随时关闭页面，稍后使用微信登录查看进度。';
    var name = user && user.realName ? user.realName : '';
    var phone = user && user.phone ? user.phone : '';
    var masked = phone.length === 11 ? phone.slice(0, 3) + '****' + phone.slice(7) : phone;
    $('waitSummary').innerHTML =
      (name ? '<span>姓名：<strong>' + esc(name) + '</strong></span>' : '') +
      (masked ? '<span>手机号：<strong>' + esc(masked) + '</strong></span>' : '');
    $('waitOk').textContent = approved ? '进入系统' : '我知道了，查看审批状态';
    if (waitDialog.open) return;
    waitDialog.returnValue = '';
    waitDialog.showModal();
  }

  function leaveToHome() {
    if (leaving) return;
    leaving = true;
    window.location.href = '/';
  }

  waitDialog.addEventListener('close', function () {
    leaveToHome();
  });
  $('waitOk').addEventListener('click', function () {
    if (waitDialog.open) waitDialog.close('ok');
    leaveToHome();
  });

  realNameInput.addEventListener('input', function () {
    showFieldError('realNameError', '');
    hideAlert();
  });
  phoneInput.addEventListener('input', function () {
    showFieldError('phoneError', '');
    hideAlert();
  });

  form.addEventListener('submit', function (evt) {
    evt.preventDefault();
    if (submitting) return;
    hideAlert();
    var nameResult = validateName();
    var phoneResult = validatePhone();
    showFieldError('realNameError', nameResult.error || '');
    showFieldError('phoneError', phoneResult.error || '');
    if (nameResult.error) {
      realNameInput.focus();
      return;
    }
    if (phoneResult.error) {
      phoneInput.focus();
      return;
    }
    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '正在提交…';
    fetch('/api/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'jobweb',
        Accept: 'application/json',
      },
      credentials: 'same-origin',
      body: JSON.stringify({ realName: nameResult.value, phone: phoneResult.value }),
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
        submitting = false;
        submitBtn.disabled = false;
        submitBtn.textContent = '提交注册申请';
        if (result.status === 401) {
          window.location.href = '/login';
          return;
        }
        if (!result.ok) {
          var msg = (result.data && result.data.error) || '提交失败，请稍后重试';
          if (result.status === 409 && msg.indexOf('手机号') >= 0) {
            showFieldError('phoneError', msg);
          }
          showAlert(msg);
          return;
        }
        openWaitDialog(result.data.user || {});
      })
      .catch(function () {
        submitting = false;
        submitBtn.disabled = false;
        submitBtn.textContent = '提交注册申请';
        showAlert('网络异常，请检查网络后重试');
      });
  });

  $('registerLogout').addEventListener('click', function () {
    fetch('/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'jobweb' } })
      .catch(function () {})
      .then(function () {
        window.location.href = '/login';
      });
  });

  fetch('/api/me', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
    .then(function (res) {
      if (res.status === 401) {
        window.location.href = '/login';
        return null;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    })
    .then(function (data) {
      if (!data) return;
      var user = data.user;
      if (user.registered) {
        window.location.href = '/';
        return;
      }
      if (data.config && data.config.siteName) {
        $('siteName').textContent = data.config.siteName;
        document.title = '绑定账号 · ' + data.config.siteName;
      }
      renderAvatar($('wxAvatar'), user);
      $('wxName').textContent = user.nickname || '微信用户';
      loadingBox.classList.add('hidden');
      form.classList.remove('hidden');
      setTimeout(function () {
        realNameInput.focus();
      }, 30);
    })
    .catch(function () {
      loadingBox.classList.add('hidden');
      showAlert('加载账号信息失败，请刷新重试');
    });
})();
