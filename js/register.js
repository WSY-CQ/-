(function () {
  'use strict';

  var $ = Jobweb.$;
  var esc = Jobweb.esc;
  var normalizePhone = Jobweb.normalizePhone;
  var showFieldError = Jobweb.setFieldError;

  var alertBox = $('alert');
  var loadingBox = $('loadingBox');
  var form = $('registerForm');
  var realNameInput = $('realNameInput');
  var phoneInput = $('phoneInput');
  var passwordInput = $('passwordInput');
  var confirmInput = $('confirmInput');
  var inviteInput = $('inviteInput');
  var submitBtn = $('registerSubmit');
  var waitDialog = $('waitDialog');
  var submitting = false;
  var leaving = false;
  var pwdRules = { min: 6, max: 64 };

  function showAlert(msg) {
    alertBox.textContent = msg;
    alertBox.classList.remove('hidden');
  }

  function hideAlert() {
    alertBox.classList.add('hidden');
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

  function validatePassword() {
    return Jobweb.validatePassword(passwordInput.value, pwdRules);
  }

  function validateConfirm(pwd) {
    var confirm = confirmInput.value;
    if (!confirm) return { error: '请再次输入密码' };
    if (confirm !== pwd) return { error: '两次输入的密码不一致' };
    return { value: confirm };
  }

  function bindToggle(btnId, input) {
    $(btnId).addEventListener('click', function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      $(btnId).textContent = show ? '隐藏' : '显示';
      $(btnId).setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
      $(btnId).setAttribute('aria-pressed', show ? 'true' : 'false');
      input.focus();
    });
  }

  function openWaitDialog(user) {
    var approved = user && user.status === 'approved';
    $('waitTitle').textContent = approved ? '注册成功' : '注册成功，等待审批';
    $('waitText').textContent = approved
      ? '你的账号已注册成功并已通过审批，现在可以登录使用文件云盘。'
      : '你的注册申请已提交，管理员审批通过后即可登录使用文件云盘。审批期间你可以关闭页面，稍后再从登录页登录查看状态。';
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

  [
    ['realNameInput', 'realNameError'],
    ['phoneInput', 'phoneError'],
    ['passwordInput', 'passwordError'],
    ['confirmInput', 'confirmError'],
    ['inviteInput', 'inviteError'],
  ].forEach(function (pair) {
    $(pair[0]).addEventListener('input', function () {
      showFieldError(pair[1], '');
      hideAlert();
    });
  });

  bindToggle('pwdToggle', passwordInput);
  bindToggle('confirmToggle', confirmInput);

  fetch('/api/auth/config', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
    .then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    })
    .then(function (cfg) {
      if (cfg.siteName) {
        $('siteName').textContent = cfg.siteName;
        document.title = '注册账号 · ' + cfg.siteName;
      }
      pwdRules.min = Number(cfg.passwordMinLength) || 6;
      pwdRules.max = Number(cfg.passwordMaxLength) || 64;
      passwordInput.maxLength = pwdRules.max;
      confirmInput.maxLength = pwdRules.max;
      passwordInput.placeholder = '请设置 ' + pwdRules.min + '–' + pwdRules.max + ' 位密码，不含空格';
      loadingBox.classList.add('hidden');
      form.classList.remove('hidden');
      setTimeout(function () {
        realNameInput.focus();
      }, 30);
    })
    .catch(function () {
      loadingBox.classList.add('hidden');
      form.classList.remove('hidden');
      showAlert('加载站点配置失败，仍可尝试提交注册；若失败请刷新页面重试。');
    });

  form.addEventListener('submit', function (evt) {
    evt.preventDefault();
    if (submitting) return;
    hideAlert();
    var nameResult = validateName();
    var phoneResult = validatePhone();
    var pwdResult = validatePassword();
    var confirmResult = pwdResult.error ? { error: '' } : validateConfirm(pwdResult.value);
    showFieldError('realNameError', nameResult.error || '');
    showFieldError('phoneError', phoneResult.error || '');
    showFieldError('passwordError', pwdResult.error || '');
    showFieldError('confirmError', confirmResult.error || '');
    if (nameResult.error) return realNameInput.focus();
    if (phoneResult.error) return phoneInput.focus();
    if (pwdResult.error) return passwordInput.focus();
    if (confirmResult.error) return confirmInput.focus();

    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '正在提交…';
    fetch('/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'jobweb',
        Accept: 'application/json',
      },
      credentials: 'same-origin',
      body: JSON.stringify({
        realName: nameResult.value,
        phone: phoneResult.value,
        password: pwdResult.value,
        confirmPassword: confirmResult.value,
        inviteCode: inviteInput.value.trim(),
      }),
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
        if (!result.ok) {
          var msg = (result.data && result.data.error) || '提交失败，请稍后重试';
          if (result.status === 409 && msg.indexOf('手机号') >= 0) {
            showFieldError('phoneError', msg);
            phoneInput.focus();
          } else if (msg.indexOf('姓名') >= 0) {
            showFieldError('realNameError', msg);
            realNameInput.focus();
          } else if (msg.indexOf('密码') >= 0) {
            showFieldError('passwordError', msg);
            passwordInput.focus();
          } else if (result.data && String(result.data.code || '').indexOf('invite') === 0) {
            showFieldError('inviteError', msg);
            inviteInput.focus();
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
})();
