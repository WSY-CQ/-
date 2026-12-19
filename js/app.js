(function () {
  'use strict';

  var $ = function (id) {
    return document.getElementById(id);
  };

  /* ============================== 状态 ============================== */
  var state = {
    me: null,
    cfg: {},
    files: [],
    folders: [],
    currentFolder: 'all', // 'all' 全部文件 | 'root' 根目录 | 数字 = 某个文件夹 ID
    filesLoaded: false,
    uploads: [],
    movingFileId: null,
    admin: { status: 'pending', q: '', users: [], overview: null },
  };

  var STATUS_TEXT = { pending: '待审批', approved: '已通过', rejected: '已拒绝', disabled: '已停用' };
  var ADMIN_TABS = [
    { key: 'pending', label: '待审批' },
    { key: 'approved', label: '已通过' },
    { key: 'rejected', label: '已拒绝' },
    { key: 'disabled', label: '已停用' },
    { key: 'all', label: '全部' },
  ];
  var AVATAR_COLORS = ['#4f46e5', '#2563eb', '#0891b2', '#059669', '#d97706', '#dc2626', '#db2777', '#7c3aed'];

  /* ============================== 图标 ============================== */
  var ICON = {
    check:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    alert:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><path d="M12 16.5h.01"/></svg>',
    info:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><path d="M12 7.5h.01"/></svg>',
    clock:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/></svg>',
    xCircle:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/></svg>',
    ban:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/></svg>',
    folder:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>',
    grid:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8"/></svg>',
    root:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13.5V7a2 2 0 0 1 2-2h3.6l1.8 1.8H18a2 2 0 0 1 2 2v4.7"/><path d="M3 13.5h5l1.4 2.2h5.2L16 13.5h5v4.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    trash:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9.5 7V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2"/><path d="M6.5 7l.8 11.2a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8L17.5 7"/><path d="M10 11v5.5M14 11v5.5"/></svg>',
  };

  var FILE_ICONS = {
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/></svg>',
    pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M8.5 16.5h7"/><path d="M12 11.5v7m-2.5-2 2.5 2 2.5-2"/></svg>',
    img: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m4.5 17 4.6-4.2 3.4 3.2 2.8-2.5 4.2 3.8"/></svg>',
    sheet:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M4 10h16M4 15h16M10 4v16"/></svg>',
    ppt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="11" rx="2"/><path d="M12 15.5V20M8.5 20h7"/></svg>',
    zip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M4 9h16M12 9v5m-2-2 2 2 2-2"/></svg>',
    video:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m10 9 5 3-5 3z"/></svg>',
    audio:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17V6l10-2v11"/><circle cx="6.5" cy="17" r="2.5"/><circle cx="16.5" cy="15" r="2.5"/></svg>',
    code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13"/></svg>',
    other:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  };

  var EXT_CATEGORY = {};
  function reg(cat, exts) {
    exts.split(' ').forEach(function (e) {
      EXT_CATEGORY[e] = cat;
    });
  }
  reg('img', 'jpg jpeg png gif webp bmp svg ico heic heif tif tiff');
  reg('pdf', 'pdf');
  reg('doc', 'doc docx txt md rtf odt wps');
  reg('sheet', 'xls xlsx csv et ods numbers');
  reg('ppt', 'ppt pptx dps odp key');
  reg('zip', 'zip rar 7z tar gz bz2 xz');
  reg('video', 'mp4 mov avi mkv webm wmv flv m4v');
  reg('audio', 'mp3 wav flac aac ogg m4a wma');
  reg('code', 'js ts jsx tsx json html htm css scss py java c cpp h cs go rs php sh bat sql xml yml yaml');

  /* ============================== 工具函数 ============================== */
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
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

  function firstChar(name) {
    var s = String(name || '?').trim();
    return s ? Array.from(s)[0].toUpperCase() : '?';
  }

  function colorFor(name) {
    var s = String(name || '');
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
  }

  function fileCategory(name, mime) {
    var m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    if (m && EXT_CATEGORY[m[1]]) return EXT_CATEGORY[m[1]];
    var t = String(mime || '');
    if (t.indexOf('image/') === 0) return 'img';
    if (t.indexOf('video/') === 0) return 'video';
    if (t.indexOf('audio/') === 0) return 'audio';
    if (t === 'application/pdf') return 'pdf';
    return 'other';
  }

  /* ------------------------------ 头像 ------------------------------ */
  function renderAvatar(el, user) {
    el.innerHTML = '';
    el.style.background = colorFor(user.nickname);
    el.dataset.initial = firstChar(user.nickname);
    if (user.avatar) {
      var img = document.createElement('img');
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.src = user.avatar;
      img.addEventListener('error', function () {
        img.remove();
        el.textContent = el.dataset.initial || '?';
      });
      el.appendChild(img);
    } else {
      el.textContent = el.dataset.initial || '?';
    }
  }

  function avatarHtml(user) {
    var initial = esc(firstChar(user.nickname));
    var bg = colorFor(user.nickname);
    var inner = user.avatar
      ? '<img data-avatar src="' + esc(user.avatar) + '" alt="" referrerpolicy="no-referrer">'
      : initial;
    return (
      '<span class="avatar" style="background:' +
      bg +
      '" data-initial="' +
      initial +
      '">' +
      inner +
      '</span>'
    );
  }

  function bindAvatarFallbacks(root) {
    root.querySelectorAll('img[data-avatar]').forEach(function (img) {
      img.addEventListener('error', function () {
        var span = img.parentElement;
        img.remove();
        if (span) span.textContent = span.dataset.initial || '?';
      });
    });
  }

  /* ------------------------------ 请求 ------------------------------ */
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

  /* ------------------------------ Toast / 对话框 ------------------------------ */
  function toast(msg, type) {
    var box = $('toasts');
    var el = document.createElement('div');
    el.className = 'toast ' + (type || 'info');
    el.innerHTML = (type === 'success' ? ICON.check : type === 'error' ? ICON.alert : ICON.info) + '<span></span>';
    el.querySelector('span').textContent = msg;
    box.appendChild(el);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () {
        el.remove();
      }, 220);
    }, 3000);
  }

  function confirmDialog(opts) {
    return new Promise(function (resolve) {
      var dlg = $('confirmDialog');
      var ok = $('confirmOk');
      $('confirmTitle').textContent = opts.title || '确认操作';
      $('confirmText').textContent = opts.text || '';
      ok.textContent = opts.okText || '确定';
      ok.className = 'btn ' + (opts.danger === false ? 'btn-primary' : 'btn-danger');
      dlg.returnValue = 'cancel';
      var onClose = function () {
        dlg.removeEventListener('close', onClose);
        resolve(dlg.returnValue === 'ok');
      };
      dlg.addEventListener('close', onClose);
      dlg.showModal();
    });
  }

  /* ============================== 头部 / 路由 ============================== */
  function setPendingBadge(n) {
    var b = $('pendingBadge');
    if (n > 0) {
      b.textContent = n > 99 ? '99+' : String(n);
      b.classList.remove('hidden');
    } else {
      b.classList.add('hidden');
    }
  }

  function applyHeader() {
    var u = state.me;
    var cfg = state.cfg || {};
    document.title = cfg.siteName || '文件云盘';
    $('topSiteName').textContent = cfg.siteName || '文件云盘';
    $('userName').textContent = u.nickname;
    renderAvatar($('userAvatar'), u);
    var isAdmin = u.isAdmin && u.status === 'approved';
    $('navAdmin').classList.toggle('hidden', !isAdmin);
    setPendingBadge(u.pendingCount || 0);
    $('maxSizeText').textContent = (cfg.maxFileSizeMB || 200) + ' MB';
  }

  function showView(name) {
    $('viewGate').classList.toggle('hidden', name !== 'gate');
    $('viewFiles').classList.toggle('hidden', name !== 'files');
    $('viewAdmin').classList.toggle('hidden', name !== 'admin');
    $('navFiles').classList.toggle('active', name === 'files');
    $('navAdmin').classList.toggle('active', name === 'admin');
    if (name === 'gate') renderGate();
    if (name === 'files') loadFiles();
    if (name === 'admin') loadAdmin();
  }

  function route() {
    var u = state.me;
    if (!u.registered) return (window.location.href = '/register');
    var isAdmin = u.isAdmin && u.status === 'approved';
    if (u.status !== 'approved') return showView('gate');
    if (window.location.pathname === '/admin' && isAdmin) return showView('admin');
    if (window.location.pathname === '/admin') window.history.replaceState(null, '', '/');
    showView('files');
  }

  /* ============================== 门禁页 ============================== */
  var GATE_INFO = {
    pending: {
      cls: 'pending',
      icon: ICON.clock,
      title: '账号审核中',
      desc: '你的注册信息已提交，正在等待管理员审批。审批通过后即可上传、下载和管理自己的文件。',
    },
    rejected: {
      cls: 'rejected',
      icon: ICON.xCircle,
      title: '审核未通过',
      desc: '管理员未通过你的使用申请。如有疑问，请联系管理员说明情况。',
    },
    disabled: {
      cls: 'disabled',
      icon: ICON.ban,
      title: '账号已停用',
      desc: '你的账号已被管理员停用，暂时无法使用文件功能。如需恢复，请联系管理员。',
    },
  };

  function renderGate() {
    var u = state.me;
    var info = GATE_INFO[u.status] || GATE_INFO.pending;
    $('gateIcon').className = 'gate-icon ' + info.cls;
    $('gateIcon').innerHTML = info.icon;
    $('gateTitle').textContent = info.title;
    $('gateDesc').textContent = info.desc;
    renderAvatar($('gateAvatar'), u);
    $('gateName').textContent = u.nickname;
  }

  var refreshing = false;
  function refreshMe(showToast) {
    if (refreshing) return;
    refreshing = true;
    var btn = $('gateRefreshBtn');
    var old = btn.textContent;
    btn.disabled = true;
    btn.textContent = '正在刷新…';
    api('/api/me')
      .then(function (data) {
        var wasApproved = state.me.status === 'approved';
        state.me = data.user;
        state.cfg = data.config;
        applyHeader();
        if (state.me.status === 'approved') {
          if (!wasApproved) toast('审批已通过，欢迎使用！', 'success');
          route();
        } else {
          renderGate();
          if (showToast) toast('当前状态：' + (STATUS_TEXT[state.me.status] || state.me.status), 'info');
        }
      })
      .catch(function (e) {
        toast(e.message || '刷新失败', 'error');
      })
      .then(function () {
        refreshing = false;
        btn.disabled = false;
        btn.textContent = old;
      });
  }

  /* ============================== 我的文件 ============================== */
  function loadFiles() {
    if (!state.filesLoaded) {
      $('fileSummary').textContent = '加载中…';
      $('emptyState').classList.add('hidden');
      $('fileTable').classList.remove('hidden');
      $('fileTbody').innerHTML = '<tr><td class="loading-cell" colspan="4">正在加载文件列表…</td></tr>';
      $('folderList').innerHTML = '<li class="folder-empty">正在加载…</li>';
    }
    Promise.all([api('/api/files'), api('/api/folders')])
      .then(function (results) {
        state.files = results[0].files || [];
        state.folders = results[1].folders || [];
        state.filesLoaded = true;
        if (typeof state.currentFolder === 'number' && !findFolder(state.currentFolder)) {
          state.currentFolder = 'all';
        }
        renderFolders();
        renderFiles();
      })
      .catch(function (e) {
        if (e.status === 401) return;
        if (e.status === 403) {
          refreshMe(false);
          return;
        }
        toast(e.message || '加载文件失败', 'error');
      });
  }

  function findFolder(id) {
    for (var i = 0; i < state.folders.length; i++) {
      if (state.folders[i].id === id) return state.folders[i];
    }
    return null;
  }

  function folderLabelOfFile(f) {
    if (f.folderId != null) {
      var fo = findFolder(f.folderId);
      return fo ? fo.name : f.folderName || '文件夹';
    }
    return '根目录';
  }

  function renderFolders() {
    var countIn = function (id) {
      var n = 0;
      state.files.forEach(function (f) {
        if (f.folderId === id) n++;
      });
      return n;
    };
    var rootCount = state.files.filter(function (f) {
      return f.folderId == null;
    }).length;
    var item = function (key, icon, label, count) {
      var active = state.currentFolder === key ? ' active' : '';
      return (
        '<li><button class="folder-item' +
        active +
        '" type="button" data-folder="' +
        key +
        '"><span class="folder-ic" aria-hidden="true">' +
        icon +
        '</span><span class="folder-name">' +
        esc(label) +
        '</span><span class="folder-count">' +
        count +
        '</span></button></li>'
      );
    };
    var html = '';
    html += item('all', ICON.grid, '全部文件', state.files.length);
    html += item('root', ICON.root, '根目录', rootCount);
    html += '<li class="folder-sep">我的文件夹</li>';
    if (!state.folders.length) {
      html += '<li class="folder-empty">还没有文件夹，点击「新建」创建，例如「项目资料」「合同扫描件」。</li>';
    } else {
      state.folders.forEach(function (fo) {
        var active = state.currentFolder === fo.id ? ' active' : '';
        html +=
          '<li class="folder-row">' +
          '<button class="folder-item' +
          active +
          '" type="button" data-folder="' +
          fo.id +
          '" title="' +
          esc(fo.name) +
          '"><span class="folder-ic" aria-hidden="true">' +
          ICON.folder +
          '</span><span class="folder-name">' +
          esc(fo.name) +
          '</span><span class="folder-count">' +
          countIn(fo.id) +
          '</span></button>' +
          '<button class="folder-del" type="button" data-del-folder="' +
          fo.id +
          '" title="删除文件夹" aria-label="删除文件夹 ' +
          esc(fo.name) +
          '">' +
          ICON.trash +
          '</button></li>';
      });
    }
    $('folderList').innerHTML = html;
  }

  function scopedFiles() {
    var scope = state.currentFolder;
    if (scope === 'all') return state.files;
    if (scope === 'root') {
      return state.files.filter(function (f) {
        return f.folderId == null;
      });
    }
    return state.files.filter(function (f) {
      return f.folderId === scope;
    });
  }

  /** 当前上传目标文件夹：进入某个文件夹时为该文件夹，其余情况为根目录 */
  function uploadTargetFolderId() {
    return typeof state.currentFolder === 'number' ? state.currentFolder : null;
  }

  function updateFolderBar() {
    var cur = typeof state.currentFolder === 'number' ? findFolder(state.currentFolder) : null;
    var crumb;
    if (cur) {
      crumb =
        '<span class="crumb-root">我的文件</span><span class="crumb-sep">/</span><span class="crumb-cur" title="' +
        esc(cur.name) +
        '">' +
        esc(cur.name) +
        '</span>';
    } else {
      crumb = '<span class="crumb-cur">' + (state.currentFolder === 'root' ? '根目录' : '全部文件') + '</span>';
    }
    $('folderCrumb').innerHTML = crumb;
    $('uploadTarget').innerHTML = cur
      ? '上传到：<strong>' + esc(cur.name) + '</strong>'
      : '上传到：<strong>根目录</strong>';
  }

  function renderFiles() {
    var all = scopedFiles();
    var q = $('searchInput').value.trim().toLowerCase();
    var list = q
      ? all.filter(function (f) {
          return f.name.toLowerCase().indexOf(q) >= 0;
        })
      : all;
    var totalBytes = all.reduce(function (s, f) {
      return s + (Number(f.size) || 0);
    }, 0);
    updateFolderBar();
    $('fileSummary').textContent = q
      ? '找到 ' + list.length + ' 个文件（共 ' + all.length + ' 个）'
      : '共 ' + all.length + ' 个文件 · 占用 ' + fmtSize(totalBytes);

    var hasFiles = list.length > 0;
    $('fileTable').classList.toggle('hidden', !hasFiles);
    $('emptyState').classList.toggle('hidden', hasFiles);
    if (hasFiles) {
      $('fileTbody').innerHTML = list.map(fileRowHtml).join('');
    } else {
      $('fileTbody').innerHTML = '';
      var cur = typeof state.currentFolder === 'number' ? findFolder(state.currentFolder) : null;
      if (q) {
        $('emptyTitle').textContent = '没有匹配的文件';
        $('emptyDesc').textContent = '没有名称包含「' + q + '」的文件，换个关键词试试。';
      } else if (cur) {
        $('emptyTitle').textContent = '这个文件夹还是空的';
        $('emptyDesc').textContent = '把文件拖到上方区域，或点击「上传文件」，文件会存入「' + cur.name + '」。';
      } else if (state.currentFolder === 'root') {
        $('emptyTitle').textContent = '根目录还没有文件';
        $('emptyDesc').textContent = '把文件拖到上方区域，或点击「上传文件」开始上传；也可以移动到左侧的文件夹里。';
      } else {
        $('emptyTitle').textContent = '还没有文件';
        $('emptyDesc').textContent = '把文件拖到上方区域，或点击「上传文件」开始上传。';
      }
    }
  }

  function fileRowHtml(f) {
    var cat = fileCategory(f.name, f.mime);
    var sub = fmtSize(f.size) + ' · ' + fmtTime(f.createdAt);
    if (state.currentFolder === 'all') sub += ' · ' + esc(folderLabelOfFile(f));
    var moveBtn = state.folders.length
      ? '<button class="btn btn-ghost btn-sm" type="button" data-move="' + Number(f.id) + '">移动</button>'
      : '';
    return (
      '<tr data-id="' +
      f.id +
      '">' +
      '<td><div class="file-name-cell">' +
      '<span class="file-icon fi-' +
      cat +
      '">' +
      (FILE_ICONS[cat] || FILE_ICONS.other) +
      '</span>' +
      '<div class="file-name-text"><span class="file-name" title="' +
      esc(f.name) +
      '">' +
      esc(f.name) +
      '</span><span class="file-sub">' +
      sub +
      '</span></div>' +
      '</div></td>' +
      '<td class="col-size">' +
      fmtSize(f.size) +
      '</td>' +
      '<td class="col-time">' +
      fmtTime(f.createdAt) +
      '</td>' +
      '<td class="col-act"><div class="row-actions">' +
      '<a class="btn btn-soft btn-sm" href="/api/files/' +
      Number(f.id) +
      '/download">下载</a>' +
      moveBtn +
      '<button class="btn btn-danger-ghost btn-sm" type="button" data-del="' +
      Number(f.id) +
      '">删除</button>' +
      '</div></td></tr>'
    );
  }

  /* ------------------------------ 文件夹操作 ------------------------------ */
  var folderCreating = false;

  function showDialogError(id, msg) {
    var el = $(id);
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function openFolderDialog() {
    $('folderNameInput').value = '';
    showDialogError('folderError', '');
    $('folderOk').disabled = false;
    $('folderDialog').showModal();
    setTimeout(function () {
      $('folderNameInput').focus();
    }, 30);
  }

  function closeFolderDialog() {
    var dlg = $('folderDialog');
    if (dlg.open) dlg.close();
  }

  function submitCreateFolder() {
    if (folderCreating) return;
    var input = $('folderNameInput');
    var name = input.value.trim();
    if (!name) {
      showDialogError('folderError', '请输入文件夹名称');
      input.focus();
      return;
    }
    folderCreating = true;
    $('folderOk').disabled = true;
    showDialogError('folderError', '');
    api('/api/folders', { method: 'POST', body: { name: name } })
      .then(function (data) {
        state.folders.push(data.folder);
        state.currentFolder = data.folder.id;
        closeFolderDialog();
        renderFolders();
        renderFiles();
        toast('文件夹「' + data.folder.name + '」已创建', 'success');
      })
      .catch(function (e) {
        if (e.status === 401) return;
        showDialogError('folderError', e.message || '创建失败');
      })
      .then(function () {
        folderCreating = false;
        $('folderOk').disabled = false;
      });
  }

  function handleDeleteFolder(id) {
    var fo = findFolder(id);
    if (!fo) return;
    var inside = state.files.filter(function (f) {
      return f.folderId === id;
    }).length;
    confirmDialog({
      title: '删除文件夹',
      text: inside
        ? '文件夹「' + fo.name + '」内有 ' + inside + ' 个文件，删除文件夹会同时删除这些文件且无法恢复。确定删除吗？'
        : '确定删除空文件夹「' + fo.name + '」吗？',
      okText: '删除',
    }).then(function (ok) {
      if (!ok) return;
      api('/api/folders/' + id, { method: 'DELETE' })
        .then(function (data) {
          state.folders = state.folders.filter(function (x) {
            return x.id !== id;
          });
          state.files = state.files.filter(function (f) {
            return f.folderId !== id;
          });
          if (state.currentFolder === id) state.currentFolder = 'all';
          renderFolders();
          renderFiles();
          var n = data && data.deletedFiles ? data.deletedFiles : 0;
          toast(n ? '文件夹已删除（同时删除 ' + n + ' 个文件）' : '文件夹已删除', 'success');
        })
        .catch(function (e) {
          toast(e.message || '删除文件夹失败', 'error');
        });
    });
  }

  function openMoveDialog(fileId) {
    var f = findFile(fileId);
    if (!f) return;
    state.movingFileId = fileId;
    $('moveFileName').textContent = '将「' + f.name + '」移动到：';
    var opts = '<option value="root">根目录（不放入文件夹）</option>';
    state.folders.forEach(function (fo) {
      opts += '<option value="' + fo.id + '">' + esc(fo.name) + '</option>';
    });
    $('moveSelect').innerHTML = opts;
    $('moveSelect').value = f.folderId == null ? 'root' : String(f.folderId);
    showDialogError('moveError', '');
    $('moveOk').disabled = false;
    $('moveDialog').showModal();
  }

  function closeMoveDialog() {
    var dlg = $('moveDialog');
    if (dlg.open) dlg.close();
    state.movingFileId = null;
  }

  function submitMove() {
    var id = state.movingFileId;
    if (!id) return;
    var f = findFile(id);
    if (!f) return closeMoveDialog();
    var val = $('moveSelect').value;
    var folderId = val === 'root' ? null : Number(val);
    if (f.folderId === folderId || (f.folderId == null && folderId === null)) {
      closeMoveDialog();
      return;
    }
    $('moveOk').disabled = true;
    showDialogError('moveError', '');
    api('/api/files/' + id, { method: 'PATCH', body: { folderId: folderId } })
      .then(function (data) {
        for (var i = 0; i < state.files.length; i++) {
          if (state.files[i].id === id && data.file) state.files[i] = data.file;
        }
        var target = folderId == null ? '根目录' : '「' + ((findFolder(folderId) || {}).name || '文件夹') + '」';
        closeMoveDialog();
        renderFolders();
        renderFiles();
        toast('已移动到' + target, 'success');
      })
      .catch(function (e) {
        if (e.status === 401) return;
        showDialogError('moveError', e.message || '移动失败');
        $('moveOk').disabled = false;
      });
  }

  function findFile(id) {
    for (var i = 0; i < state.files.length; i++) {
      if (state.files[i].id === id) return state.files[i];
    }
    return null;
  }

  function handleDelete(id) {
    var f = findFile(id);
    if (!f) return;
    confirmDialog({
      title: '删除文件',
      text: '确定要删除「' + f.name + '」吗？删除后无法恢复。',
      okText: '删除',
    }).then(function (ok) {
      if (!ok) return;
      api('/api/files/' + id, { method: 'DELETE' })
        .then(function () {
          state.files = state.files.filter(function (x) {
            return x.id !== id;
          });
          renderFolders();
          renderFiles();
          toast('文件已删除', 'success');
        })
        .catch(function (e) {
          toast(e.message || '删除失败', 'error');
        });
    });
  }

  /* ------------------------------ 上传 ------------------------------ */
  var uploadQueue = [];
  var activeUploads = 0;
  var MAX_CONCURRENT = 2;

  function enqueueFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var targetFolder = uploadTargetFolderId();
    var added = 0;
    files.forEach(function (file) {
      if (!file.size) {
        toast('「' + file.name + '」是空文件，已跳过', 'error');
        return;
      }
      if (file.size > state.cfg.maxFileSize) {
        toast('「' + file.name + '」超过单文件大小限制（最大 ' + state.cfg.maxFileSizeMB + ' MB）', 'error');
        return;
      }
      var item = {
        uid: 'u' + Date.now() + Math.random().toString(36).slice(2, 8),
        file: file,
        name: file.name,
        size: file.size,
        folderId: targetFolder,
        progress: 0,
        status: 'queued',
        error: '',
        xhr: null,
      };
      state.uploads.push(item);
      uploadQueue.push(item);
      added++;
    });
    if (added) {
      renderUploads();
      pumpUploads();
    }
  }

  function pumpUploads() {
    while (activeUploads < MAX_CONCURRENT && uploadQueue.length) {
      var item = uploadQueue.shift();
      if (item.status !== 'queued') continue;
      activeUploads++;
      startUpload(item);
    }
  }

  function startUpload(item) {
    item.status = 'uploading';
    item.progress = 0;
    item.error = '';
    var xhr = new XMLHttpRequest();
    item.xhr = xhr;
    xhr.open('POST', '/api/files');
    xhr.setRequestHeader('X-Requested-With', 'jobweb');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(item.name));
    xhr.setRequestHeader('X-File-Type', encodeURIComponent(item.file.type || 'application/octet-stream'));
    if (item.folderId != null) xhr.setRequestHeader('X-Folder-Id', String(item.folderId));
    xhr.upload.onprogress = function (e) {
      if (e.lengthComputable && item.status === 'uploading') {
        item.progress = Math.min(99, Math.round((e.loaded / e.total) * 100));
        updateUploadRow(item);
      }
    };
    xhr.onload = function () {
      var data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch (e) {
        data = null;
      }
      if (xhr.status === 201 && data && data.file) {
        item.status = 'done';
        item.progress = 100;
        state.files.unshift(data.file);
        renderFolders();
        renderFiles();
        toast('「' + item.name + '」上传完成', 'success');
      } else if (xhr.status === 401) {
        window.location.href = '/login';
        return;
      } else {
        item.status = 'error';
        item.error = (data && data.error) || '上传失败（HTTP ' + xhr.status + '）';
      }
      onUploadSettled(item);
    };
    xhr.onerror = function () {
      if (item.status === 'canceled' || item.status === 'done') return;
      item.status = 'error';
      item.error = '网络异常，上传失败';
      onUploadSettled(item);
    };
    xhr.onabort = function () {
      item.status = 'canceled';
      item.error = '已取消上传';
      onUploadSettled(item);
    };
    xhr.send(item.file);
    renderUploads();
  }

  function onUploadSettled(item) {
    item.xhr = null;
    activeUploads = Math.max(0, activeUploads - 1);
    renderUploads();
    pumpUploads();
    if (item.status === 'done') {
      setTimeout(function () {
        var idx = state.uploads.indexOf(item);
        if (idx >= 0 && item.status === 'done') {
          state.uploads.splice(idx, 1);
          renderUploads();
        }
      }, 2500);
    }
  }

  function uploadMetaHtml(item) {
    if (item.status === 'queued') return '<span>等待上传…</span>';
    if (item.status === 'uploading')
      return '<span>上传中 ' + item.progress + '%</span><span>' + fmtSize(item.size) + '</span>';
    if (item.status === 'done') return '<span>上传完成</span><span>' + fmtSize(item.size) + '</span>';
    if (item.status === 'canceled') return '<span>已取消</span>';
    return '<span>' + esc(item.error || '上传失败') + '</span>';
  }

  function uploadRowHtml(item) {
    var metaCls = item.status === 'error' ? ' err' : item.status === 'done' ? ' ok' : '';
    var actions = '';
    if (item.status === 'uploading') {
      actions += '<button class="btn btn-ghost btn-sm" type="button" data-upload-action="cancel">取消</button>';
    }
    if (item.status === 'error') {
      actions += '<button class="btn btn-soft btn-sm" type="button" data-upload-action="retry">重试</button>';
    }
    if (item.status === 'error' || item.status === 'canceled') {
      actions += '<button class="btn btn-ghost btn-sm" type="button" data-upload-action="remove">移除</button>';
    }
    return (
      '<li class="upload-item ' +
      item.status +
      '" data-uid="' +
      item.uid +
      '">' +
      '<div class="upload-info">' +
      '<div class="upload-name" title="' +
      esc(item.name) +
      '">' +
      esc(item.name) +
      '</div>' +
      '<div class="upload-meta' +
      metaCls +
      '">' +
      uploadMetaHtml(item) +
      '</div>' +
      '<div class="progress"><div class="progress-bar" style="width:' +
      (item.progress || 0) +
      '%"></div></div>' +
      '</div>' +
      (actions ? '<div class="upload-actions">' + actions + '</div>' : '') +
      '</li>'
    );
  }

  function renderUploads() {
    var panel = $('uploadPanel');
    if (!state.uploads.length) {
      panel.classList.add('hidden');
      $('uploadList').innerHTML = '';
      $('uploadSummary').textContent = '';
      return;
    }
    panel.classList.remove('hidden');
    $('uploadList').innerHTML = state.uploads.map(uploadRowHtml).join('');
    var active = 0;
    var done = 0;
    var failed = 0;
    state.uploads.forEach(function (it) {
      if (it.status === 'uploading' || it.status === 'queued') active++;
      else if (it.status === 'done') done++;
      else if (it.status === 'error') failed++;
    });
    var parts = [];
    if (active) parts.push(active + ' 个进行中');
    if (done) parts.push(done + ' 个已完成');
    if (failed) parts.push(failed + ' 个失败');
    $('uploadSummary').textContent = parts.join(' · ');
  }

  function updateUploadRow(item) {
    var li = $('uploadList').querySelector('[data-uid="' + item.uid + '"]');
    if (!li) return;
    var bar = li.querySelector('.progress-bar');
    if (bar) bar.style.width = (item.progress || 0) + '%';
    var meta = li.querySelector('.upload-meta');
    if (meta) meta.innerHTML = uploadMetaHtml(item);
  }

  function findUpload(uid) {
    for (var i = 0; i < state.uploads.length; i++) {
      if (state.uploads[i].uid === uid) return state.uploads[i];
    }
    return null;
  }

  /* ============================== 管理员审批 ============================== */
  function loadAdmin() {
    $('adminList').innerHTML = '<div class="list-empty">正在加载…</div>';
    refreshAdminOverview()
      .then(loadAdminUsers)
      .catch(function (e) {
        toast(e.message || '加载失败', 'error');
        $('adminList').innerHTML = '<div class="list-empty">加载失败，请点击右上角「刷新」重试</div>';
      });
  }

  function refreshAdminOverview() {
    return api('/api/admin/overview').then(function (data) {
      state.admin.overview = data.overview;
      setPendingBadge(data.overview.pending);
      renderAdminStats();
      renderAdminTabs();
    });
  }

  function loadAdminUsers() {
    var a = state.admin;
    return api('/api/admin/users?status=' + encodeURIComponent(a.status) + '&q=' + encodeURIComponent(a.q))
      .then(function (data) {
        a.users = data.users || [];
        renderAdminList();
      })
      .catch(function (e) {
        toast(e.message || '加载用户失败', 'error');
        $('adminList').innerHTML = '<div class="list-empty">加载失败，请点击右上角「刷新」重试</div>';
      });
  }

  function renderAdminStats() {
    var o = state.admin.overview || {};
    var cards = [
      { label: '待审批', value: o.pending || 0, cls: 'warn' },
      { label: '已通过', value: o.approved || 0, cls: 'ok' },
      { label: '已拒绝', value: o.rejected || 0, cls: '' },
      { label: '已停用', value: o.disabled || 0, cls: '' },
      { label: '文件总数', value: o.totalFiles || 0, sub: fmtSize(o.totalBytes || 0), cls: '' },
      { label: '用户总数', value: o.totalUsers || 0, cls: '' },
    ];
    $('adminStats').innerHTML = cards
      .map(function (c) {
        return (
          '<div class="stat ' +
          c.cls +
          '"><div class="stat-label">' +
          c.label +
          (c.sub ? ' · ' + esc(c.sub) : '') +
          '</div><div class="stat-value">' +
          c.value +
          '</div></div>'
        );
      })
      .join('');
  }

  function renderAdminTabs() {
    var o = state.admin.overview || {};
    var counts = {
      pending: o.pending || 0,
      approved: o.approved || 0,
      rejected: o.rejected || 0,
      disabled: o.disabled || 0,
      all: o.totalUsers || 0,
    };
    $('adminTabs').innerHTML = ADMIN_TABS.map(function (t) {
      var active = state.admin.status === t.key ? ' active' : '';
      var hot = t.key === 'pending' && counts.pending > 0 ? ' hot' : '';
      return (
        '<button class="tab' +
        active +
        '" type="button" role="tab" data-tab="' +
        t.key +
        '">' +
        t.label +
        '<span class="cnt' +
        hot +
        '">' +
        counts[t.key] +
        '</span></button>'
      );
    }).join('');
  }

  function userCardHtml(u) {
    var badge = '<span class="badge badge-' + u.status + '">' + (STATUS_TEXT[u.status] || u.status) + '</span>';
    var adminBadge = u.isAdmin ? '<span class="badge badge-admin">管理员</span>' : '';
    var identity = u.registered
      ? '<div class="user-identity">姓名：<strong>' +
        esc(u.realName) +
        '</strong><span class="identity-sep">·</span>手机号：<strong>' +
        esc(u.phone) +
        '</strong></div>'
      : '<div class="user-identity muted">尚未提交注册信息</div>';
    var meta = '注册于 ' + fmtTime(u.registeredAt || u.createdAt);
    if (u.lastLoginAt) meta += ' · 最近登录 ' + fmtTime(u.lastLoginAt);
    meta += ' · 文件 ' + u.fileCount + ' 个（' + fmtSize(u.fileBytes) + '）';

    var actions = '';
    if (!u.isAdmin) {
      var btn = function (status, label, cls) {
        return (
          '<button class="btn ' +
          cls +
          ' btn-sm" type="button" data-user="' +
          Number(u.id) +
          '" data-status="' +
          status +
          '" data-nickname="' +
          esc(u.nickname) +
          '">' +
          label +
          '</button>'
        );
      };
      if (u.status === 'pending') {
        actions = btn('approved', '通过', 'btn-primary') + btn('rejected', '拒绝', 'btn-danger-ghost');
      } else if (u.status === 'approved') {
        actions = btn('disabled', '停用', 'btn-ghost');
      } else if (u.status === 'rejected') {
        actions = btn('approved', '通过', 'btn-primary') + btn('disabled', '停用', 'btn-ghost');
      } else if (u.status === 'disabled') {
        actions = btn('approved', '恢复使用', 'btn-primary');
      }
    }

    return (
      '<div class="user-card">' +
      avatarHtml(u) +
      '<div class="user-main">' +
      '<div class="user-title"><span class="user-name">' +
      esc(u.nickname) +
      '</span>' +
      badge +
      adminBadge +
      '</div>' +
      identity +
      '<div class="user-openid" title="' +
      esc(u.openid) +
      '">OpenID: ' +
      esc(u.openid) +
      '</div>' +
      '<div class="user-meta">' +
      meta +
      '</div>' +
      '</div>' +
      (actions ? '<div class="user-actions">' + actions + '</div>' : '') +
      '</div>'
    );
  }

  function renderAdminList() {
    var a = state.admin;
    var root = $('adminList');
    if (!a.users.length) {
      var label = '';
      ADMIN_TABS.forEach(function (t) {
        if (t.key === a.status) label = t.label;
      });
      root.innerHTML =
        '<div class="list-empty">' + (a.q ? '没有找到匹配「' + esc(a.q) + '」的用户' : '暂无' + label + '用户') + '</div>';
      return;
    }
    root.innerHTML = a.users.map(userCardHtml).join('');
    bindAvatarFallbacks(root);
  }

  function changeUserStatus(btnEl) {
    var id = Number(btnEl.dataset.user);
    var status = btnEl.dataset.status;
    var nickname = btnEl.dataset.nickname || '';
    var actionText = status === 'approved' ? '通过' : status === 'rejected' ? '拒绝' : '停用';

    var ask = Promise.resolve(true);
    if (status !== 'approved') {
      ask = confirmDialog({
        title: actionText + '用户',
        text:
          '确定要' +
          actionText +
          '「' +
          nickname +
          '」吗？' +
          (status === 'rejected'
            ? '拒绝后该用户无法使用文件功能，之后仍可改为通过。'
            : '停用后该用户将立即无法上传、下载文件，可随时恢复使用。'),
        okText: actionText,
      });
    }
    ask.then(function (ok) {
      if (!ok) return;
      btnEl.disabled = true;
      api('/api/admin/users/' + id + '/status', { method: 'POST', body: { status: status } })
        .then(function () {
          var msg =
            status === 'approved'
              ? '已通过「' + nickname + '」的申请'
              : status === 'rejected'
                ? '已拒绝「' + nickname + '」'
                : '已停用「' + nickname + '」';
          toast(msg, 'success');
          return refreshAdminOverview().then(loadAdminUsers);
        })
        .catch(function (e) {
          toast(e.message || '操作失败', 'error');
          btnEl.disabled = false;
        });
    });
  }

  /* ============================== 事件绑定 ============================== */
  var adminSearchTimer = null;

  function bindEvents() {
    // 退出
    function doLogout() {
      fetch('/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'jobweb' } })
        .catch(function () {})
        .then(function () {
          window.location.href = '/login';
        });
    }
    $('logoutBtn').addEventListener('click', doLogout);
    $('gateLogoutBtn').addEventListener('click', doLogout);
    $('gateRefreshBtn').addEventListener('click', function () {
      refreshMe(true);
    });

    // 文件夹：新建 / 选择 / 删除
    $('newFolderBtn').addEventListener('click', openFolderDialog);
    $('newFolderBtnTop').addEventListener('click', openFolderDialog);
    $('folderCancel').addEventListener('click', closeFolderDialog);
    $('folderOk').addEventListener('click', submitCreateFolder);
    $('folderNameInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitCreateFolder();
      }
    });
    $('folderNameInput').addEventListener('input', function () {
      showDialogError('folderError', '');
    });
    $('folderList').addEventListener('click', function (e) {
      var del = e.target.closest('[data-del-folder]');
      if (del) {
        e.stopPropagation();
        handleDeleteFolder(Number(del.dataset.delFolder));
        return;
      }
      var btn = e.target.closest('[data-folder]');
      if (!btn) return;
      var key = btn.dataset.folder;
      var next = key === 'all' || key === 'root' ? key : Number(key);
      if (state.currentFolder === next) return;
      state.currentFolder = next;
      renderFolders();
      renderFiles();
    });

    // 移动文件到文件夹
    $('moveCancel').addEventListener('click', closeMoveDialog);
    $('moveOk').addEventListener('click', submitMove);

    // 选择 / 上传
    $('pickBtn').addEventListener('click', function () {
      $('fileInput').click();
    });
    $('dropzone').addEventListener('click', function () {
      $('fileInput').click();
    });
    $('dropzone').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        $('fileInput').click();
      }
    });
    $('fileInput').addEventListener('change', function (e) {
      enqueueFiles(e.target.files);
      e.target.value = '';
    });

    var dropzone = $('dropzone');
    var dragDepth = 0;
    dropzone.addEventListener('dragenter', function (e) {
      e.preventDefault();
      dragDepth++;
      dropzone.classList.add('drag');
    });
    dropzone.addEventListener('dragover', function (e) {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    dropzone.addEventListener('dragleave', function () {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropzone.classList.remove('drag');
    });
    dropzone.addEventListener('drop', function (e) {
      e.preventDefault();
      dragDepth = 0;
      dropzone.classList.remove('drag');
      if (e.dataTransfer && e.dataTransfer.files) enqueueFiles(e.dataTransfer.files);
    });
    // 防止文件拖到页面其他位置时浏览器直接打开文件
    window.addEventListener('dragover', function (e) {
      e.preventDefault();
    });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
    });

    // 上传队列操作
    $('uploadList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-upload-action]');
      if (!btn) return;
      var li = btn.closest('.upload-item');
      var item = li && findUpload(li.dataset.uid);
      if (!item) return;
      var action = btn.dataset.uploadAction;
      if (action === 'cancel') {
        if (item.xhr) item.xhr.abort();
      } else if (action === 'retry') {
        item.status = 'queued';
        item.progress = 0;
        item.error = '';
        uploadQueue.push(item);
        renderUploads();
        pumpUploads();
      } else if (action === 'remove') {
        state.uploads = state.uploads.filter(function (x) {
          return x !== item;
        });
        uploadQueue = uploadQueue.filter(function (x) {
          return x !== item;
        });
        renderUploads();
      }
    });

    // 文件列表操作
    $('fileTbody').addEventListener('click', function (e) {
      var del = e.target.closest('[data-del]');
      if (del) {
        handleDelete(Number(del.dataset.del));
        return;
      }
      var mv = e.target.closest('[data-move]');
      if (mv) openMoveDialog(Number(mv.dataset.move));
    });
    $('searchInput').addEventListener('input', renderFiles);

    // 审批面板
    $('adminRefresh').addEventListener('click', loadAdmin);
    $('adminTabs').addEventListener('click', function (e) {
      var tab = e.target.closest('[data-tab]');
      if (!tab) return;
      if (state.admin.status === tab.dataset.tab) return;
      state.admin.status = tab.dataset.tab;
      renderAdminTabs();
      $('adminList').innerHTML = '<div class="list-empty">正在加载…</div>';
      loadAdminUsers();
    });
    $('adminSearch').addEventListener('input', function (e) {
      var val = e.target.value.trim();
      clearTimeout(adminSearchTimer);
      adminSearchTimer = setTimeout(function () {
        state.admin.q = val;
        loadAdminUsers();
      }, 250);
    });
    $('adminList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-status]');
      if (!btn) return;
      changeUserStatus(btn);
    });
  }

  /* ============================== 启动 ============================== */
  function init() {
    bindEvents();
    api('/api/me')
      .then(function (data) {
        state.me = data.user;
        state.cfg = data.config || {};
        applyHeader();
        route();
      })
      .catch(function (e) {
        if (e.status === 401) return;
        toast(e.message || '页面加载失败，请刷新重试', 'error');
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
