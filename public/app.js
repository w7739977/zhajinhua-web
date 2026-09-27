(function () {
  'use strict';

  // ============================================================
  // Utilities
  // ============================================================

  const $ = (sel) => document.querySelector(sel);
  const $app = () => $('#app');

  function generateId() {
    return 'p_' + Math.random().toString(36).substr(2, 10) + Date.now().toString(36);
  }

  function hashColor(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = str.charCodeAt(i) + ((h << 5) - h);
    const colors = ['#ef4444','#f97316','#eab308','#22c55e','#06b6d4','#3b82f6','#8b5cf6','#ec4899'];
    return colors[Math.abs(h) % colors.length];
  }

  function renderAvatar(name, size, extraClass) {
    var initial = (name || '?')[0];
    var bg = hashColor(name || '?');
    return '<div class="avatar ' + (extraClass || '') + '" style="background:' + bg +
      ';width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size * 0.45) + 'px">' +
      escHtml(initial) + '</div>';
  }

  function getCardColorClass(card) {
    var text = typeof card === 'string' ? card : (card && card.text);
    if (!text) return '';
    return (text.startsWith('♥') || text.startsWith('♦')) ? 'poker-card-text-red' : '';
  }

  function escHtml(s) {
    if (!s) return '';
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function jsAttr(s) {
    if (s == null) return '';
    return String(s)
      .replace(/\\/g, '\\\\')
      .replace(/'/g, '\\x27')
      .replace(/"/g, '&quot;')
      .replace(/</g, '\\x3c')
      .replace(/>/g, '\\x3e');
  }

  // ============================================================
  // Toast & Loading
  // ============================================================

  function showToast(msg, duration) {
    duration = duration || 2000;
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    $('#toast-container').appendChild(el);
    setTimeout(function () { el.remove(); }, duration);
  }

  function showLoading(msg) {
    var overlay = $('#loading-overlay');
    overlay.querySelector('.loading-text').textContent = msg || '加载中...';
    overlay.style.display = 'flex';
  }

  function hideLoading() {
    $('#loading-overlay').style.display = 'none';
  }

  // ============================================================
  // State
  // ============================================================

  var state = {
    playerId: localStorage.getItem('playerId') || (function () {
      var id = generateId();
      localStorage.setItem('playerId', id);
      return id;
    })(),
    userInfo: JSON.parse(localStorage.getItem('userInfo') || 'null'),
    currentPage: '',

    roomId: '',
    isOwner: false,
    room: null,
    selfPlayer: null,
    otherPlayers: [],
    leftPlayers: [],
    rightPlayers: [],
    status: 'waiting',
    dealerOpenId: '',
    isDealer: false,
    hasDealt: false,
    canDeal: false,
    hasBet: false,
    canBet: false,
    canOpen: false,
    selectedPlayers: {},
    selectedCount: 0,
    isNavigatingToResult: false,

    roundResult: null,
    roomPlayers: [],
    pendingMemberBanners: null
  };

  // ============================================================
  // Member Action Banner
  // ============================================================

  var MEMBER_BANNER_PRIORITIES = {
    banker: 40,
    open_card: 30,
    join: 20,
    bet: 10
  };
  var memberBannerQueue = window.MemberBannerQueue.createMemberBannerQueue({
    maxPending: 8,
    maxSeen: 100
  });
  var memberBannerActiveNode = null;
  var memberBannerActiveElement = null;
  var memberBannerCompletionTimer = null;
  var memberBannerAnimationHandler = null;
  var memberBannerDrainScheduled = false;

  function isMemberBannerPayloadValid(event) {
    if (!event || !event.eventId || !event.roomId || !String(event.nickname || '').trim()) return false;
    if (!Object.prototype.hasOwnProperty.call(MEMBER_BANNER_PRIORITIES, event.type)) return false;
    if (event.priority !== MEMBER_BANNER_PRIORITIES[event.type]) return false;
    if (!event.memberLevel || event.bannerTheme !== 'casino_spectacle') return false;
    if (!Array.isArray(event.privilegeFlags) ||
        !event.privilegeFlags.includes('banner:' + event.type)) return false;
    if (!event.message || !event.subtitle) return false;
    return true;
  }

  function isMemberBannerContextAllowed(roomId) {
    var roomMatches = state.roomId === String(roomId);
    return roomMatches && (state.currentPage === 'room' || state.currentPage === 'result');
  }

  function removeActiveMemberBanner() {
    if (memberBannerCompletionTimer != null) {
      clearTimeout(memberBannerCompletionTimer);
      memberBannerCompletionTimer = null;
    }
    if (memberBannerActiveElement && memberBannerAnimationHandler) {
      memberBannerActiveElement.removeEventListener('animationend', memberBannerAnimationHandler);
    }
    memberBannerAnimationHandler = null;
    memberBannerActiveElement = null;
    if (memberBannerActiveNode && memberBannerActiveNode.parentNode) {
      memberBannerActiveNode.parentNode.removeChild(memberBannerActiveNode);
    }
    memberBannerActiveNode = null;
  }

  function scheduleMemberBannerDrain() {
    if (memberBannerDrainScheduled) return;
    memberBannerDrainScheduled = true;
    Promise.resolve().then(function () {
      memberBannerDrainScheduled = false;
      drainMemberBanners();
    });
  }

  function completeMemberBanner(eventId) {
    if (!memberBannerQueue.active() || memberBannerQueue.active().eventId !== eventId) return;
    removeActiveMemberBanner();
    memberBannerQueue.finish(eventId);
    scheduleMemberBannerDrain();
  }

  function playMemberBanner(event) {
    if (!isMemberBannerContextAllowed(event.roomId)) {
      memberBannerQueue.finish(event.eventId);
      scheduleMemberBannerDrain();
      return;
    }

    var layer = document.createElement('div');
    layer.className = 'member-banner-layer';
    var banner = document.createElement('div');
    banner.className = 'member-banner member-banner--casino-spectacle';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');

    var ornamentTop = document.createElement('span');
    ornamentTop.className = 'member-banner-ornament ornament-top';
    var ornamentBottom = document.createElement('span');
    ornamentBottom.className = 'member-banner-ornament ornament-bottom';
    var crown = document.createElement('span');
    crown.className = 'member-banner-crown';
    crown.textContent = '♛';
    var copy = document.createElement('div');
    copy.className = 'member-banner-copy';
    var message = document.createElement('div');
    message.className = 'member-banner-message';
    message.textContent = event.message;
    var subtitle = document.createElement('div');
    subtitle.className = 'member-banner-subtitle';
    subtitle.textContent = event.subtitle;
    var particles = document.createElement('span');
    particles.className = 'member-banner-particles';
    var shine = document.createElement('span');
    shine.className = 'member-banner-shine';

    copy.appendChild(message);
    copy.appendChild(subtitle);
    banner.appendChild(ornamentTop);
    banner.appendChild(ornamentBottom);
    banner.appendChild(crown);
    banner.appendChild(copy);
    banner.appendChild(particles);
    banner.appendChild(shine);
    layer.appendChild(banner);
    document.body.appendChild(layer);

    memberBannerActiveNode = layer;
    memberBannerActiveElement = banner;
    var completed = false;
    function finish() {
      if (completed) return;
      completed = true;
      completeMemberBanner(event.eventId);
    }
    memberBannerAnimationHandler = function (animationEvent) {
      if (animationEvent.target !== banner) return;
      if (animationEvent.animationName === 'memberBannerLifecycle' ||
          animationEvent.animationName === 'memberBannerLifecycleReduced') finish();
    };
    banner.addEventListener('animationend', memberBannerAnimationHandler);
    memberBannerCompletionTimer = setTimeout(finish, 3300);
  }

  function drainMemberBanners() {
    if (memberBannerQueue.active()) return;
    var event = memberBannerQueue.takeNext();
    if (!event) return;
    playMemberBanner(event);
  }

  var MemberBannerManager = {
    enqueue: function (event) {
      if (!isMemberBannerPayloadValid(event)) return false;
      if (!isMemberBannerContextAllowed(event.roomId)) return false;
      var accepted = memberBannerQueue.enqueue(event);
      if (accepted) scheduleMemberBannerDrain();
      return accepted;
    },
    enqueueMany: function (events) {
      var manager = this;
      (Array.isArray(events) ? events : []).forEach(function (event) {
        manager.enqueue(event);
      });
    },
    clear: function () {
      removeActiveMemberBanner();
      memberBannerQueue.clear();
      memberBannerDrainScheduled = false;
    },
    isContextAllowed: isMemberBannerContextAllowed,
    hasSeen: function (eventId) { return memberBannerQueue.hasSeen(eventId); }
  };
  window.MemberBannerManager = MemberBannerManager;

  function stageMemberBanners(roomId, events) {
    state.pendingMemberBanners = {
      roomId: String(roomId),
      events: Array.isArray(events) ? events.slice() : []
    };
  }

  function consumePendingMemberBanners() {
    var pending = state.pendingMemberBanners;
    if (!pending || pending.roomId !== state.roomId) return;
    state.pendingMemberBanners = null;
    MemberBannerManager.enqueueMany(pending.events);
  }

  // ============================================================
  // API
  // ============================================================

  function api(endpoint, data) {
    var body = Object.assign({}, data || {}, { playerId: state.playerId });
    return fetch('/api/' + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); });
  }

  // ============================================================
  // Socket.IO
  // ============================================================

  var socket = null;
  var currentSocketRoom = null;
  var propMenuLayer = null;
  var propMenuTargetId = null;
  var activePropNodes = [];
  var activePropAnimations = [];

  var PROP_ASSETS = {
    egg: {
      projectile: '/assets/props/egg-projectile.webp',
      impact: '/assets/props/egg-impact.webp',
      splat: '/assets/props/egg-splat.webp'
    },
    tomato: {
      projectile: '/assets/props/tomato-projectile.webp',
      impact: '/assets/props/tomato-impact.webp',
      splat: '/assets/props/tomato-splat.webp'
    }
  };

  function preloadPropAssets() {
    Object.keys(PROP_ASSETS).forEach(function (propType) {
      Object.keys(PROP_ASSETS[propType]).forEach(function (phase) {
        var image = new Image();
        image.src = PROP_ASSETS[propType][phase];
      });
    });
  }

  function initSocket() {
    if (socket) return;
    socket = io({ reconnectionDelay: 1000, reconnectionDelayMax: 5000 });

    socket.on('roomUpdate', function (room) {
      if (state.currentPage === 'room' && room.roomId === state.roomId) {
        updateRoomView(room);
      }
    });

    socket.on('memberBanner', function (event) {
      MemberBannerManager.enqueue(event);
    });

    socket.on('propThrown', function (data) {
      playPropThrown(data);
    });

    socket.on('roundReset', function (data) {
      if (data.roomId === state.roomId) {
        if (state.currentPage === 'result') {
          state.roundResult = null;
          state.roomPlayers = [];
          navigate('/room/' + state.roomId + (state.isOwner ? '/owner' : ''));
        }
      }
    });

    socket.on('playerKicked', function (data) {
      if (data.roomId === state.roomId && data.kickedPlayerId === state.playerId) {
        MemberBannerManager.clear('player-kicked');
        state.pendingMemberBanners = null;
        showToast('你已被移出房间');
        leaveSocketRoom();
        navigate('/');
      }
    });

    socket.on('reconnect', function () {
      if (currentSocketRoom) {
        socket.emit('joinRoom', currentSocketRoom, state.playerId);
        if (state.currentPage === 'room') fetchRoom();
      }
    });
  }

  function joinSocketRoom(roomId) {
    if (!socket) return;
    if (currentSocketRoom && currentSocketRoom !== roomId) {
      socket.emit('leaveRoom', currentSocketRoom);
    }
    currentSocketRoom = roomId;
    socket.emit('joinRoom', roomId, state.playerId);
  }

  function leaveSocketRoom() {
    if (!socket || !currentSocketRoom) return;
    socket.emit('leaveRoom', currentSocketRoom);
    currentSocketRoom = null;
  }

  function isPropInteractionAvailable() {
    return state.currentPage === 'room' &&
      (state.status === 'waiting' || state.status === 'swapping' || state.status === 'betting' || state.status === 'opening');
  }

  function getRoomAvatar(playerId) {
    var avatars = document.querySelectorAll('.room-page .avatar-wrap[data-player-id]');
    for (var i = 0; i < avatars.length; i++) {
      if (avatars[i].getAttribute('data-player-id') === playerId) return avatars[i];
    }
    return null;
  }

  function getAvatarCenter(playerId) {
    var avatar = getRoomAvatar(playerId);
    if (!avatar) return null;
    var rect = avatar.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      element: avatar
    };
  }

  function closePropMenu() {
    if (propMenuLayer && propMenuLayer.parentNode) propMenuLayer.parentNode.removeChild(propMenuLayer);
    propMenuLayer = null;
    propMenuTargetId = null;
  }

  function trackPropNode(node) {
    activePropNodes.push(node);
    return node;
  }

  function removePropNode(node) {
    var index = activePropNodes.indexOf(node);
    if (index >= 0) activePropNodes.splice(index, 1);
    if (node && node.parentNode) node.parentNode.removeChild(node);
  }

  function trackPropAnimation(animation) {
    activePropAnimations.push(animation);
    function untrack() {
      var index = activePropAnimations.indexOf(animation);
      if (index >= 0) activePropAnimations.splice(index, 1);
    }
    animation.finished.then(untrack, untrack);
    return animation;
  }

  function runPropAnimation(element, keyframes, options) {
    if (element && typeof element.animate === 'function') {
      return trackPropAnimation(element.animate(keyframes, options));
    }

    var timer = null;
    var rejectFinished = null;
    var finished = new Promise(function (resolve, reject) {
      rejectFinished = reject;
      timer = setTimeout(resolve, (options && options.duration) || 0);
    });
    return trackPropAnimation({
      finished: finished,
      cancel: function () {
        if (timer == null) return;
        clearTimeout(timer);
        timer = null;
        rejectFinished(new Error('animation cancelled'));
      }
    });
  }

  function clearPropAnimations() {
    activePropAnimations.slice().forEach(function (animation) {
      try { animation.cancel(); } catch (e) { /* ignore */ }
    });
    activePropAnimations = [];
    activePropNodes.slice().forEach(removePropNode);
    activePropNodes = [];
  }

  function createPropImage(src, className, size, center) {
    var image = document.createElement('img');
    image.src = src;
    image.alt = '';
    image.draggable = false;
    image.className = className;
    image.style.width = size + 'px';
    image.style.height = size + 'px';
    image.style.left = (center.x - size / 2) + 'px';
    image.style.top = (center.y - size / 2) + 'px';
    document.body.appendChild(image);
    return trackPropNode(image);
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  async function playPropImpact(propType, targetPlayerId, reducedMotion) {
    var assets = PROP_ASSETS[propType];
    var target = getAvatarCenter(targetPlayerId);
    if (!assets || !target || state.currentPage !== 'room' || state.status === 'opened') return;

    var impact = createPropImage(assets.impact, 'prop-effect prop-impact', 82, target);
    var impactAnimation = runPropAnimation(impact, [
      { transform: 'scale(0.35) rotate(-12deg)', opacity: 0 },
      { transform: 'scale(1.18) rotate(5deg)', opacity: 1, offset: 0.7 },
      { transform: 'scale(1)', opacity: 0.92 }
    ], { duration: reducedMotion ? 170 : 220, easing: 'cubic-bezier(.2,.85,.35,1)', fill: 'forwards' });

    if (!reducedMotion && target.element && target.element.animate) {
      trackPropAnimation(target.element.animate([
        { transform: 'translateX(0) scale(1)' },
        { transform: 'translateX(-4px) scale(.9)' },
        { transform: 'translateX(4px) scale(.96)' },
        { transform: 'translateX(-2px) scale(1)' },
        { transform: 'translateX(0) scale(1)' }
      ], { duration: 180, easing: 'ease-out' }));
    }

    try { await impactAnimation.finished; } catch (e) { removePropNode(impact); return; }
    removePropNode(impact);

    target = getAvatarCenter(targetPlayerId);
    if (!target || state.currentPage !== 'room' || state.status === 'opened') return;
    var splat = createPropImage(assets.splat, 'prop-effect prop-splat', 86, target);
    var splatAnimation = runPropAnimation(splat, [
      { transform: 'scale(.68)', opacity: 0 },
      { transform: 'scale(1)', opacity: 0.96, offset: 0.25 },
      { transform: 'scale(1.05)', opacity: 0 }
    ], { duration: reducedMotion ? 260 : 440, easing: 'ease-out', fill: 'forwards' });
    try { await splatAnimation.finished; } catch (e) { /* cancelled */ }
    removePropNode(splat);
  }

  async function playPropThrown(data) {
    if (!data || !PROP_ASSETS[data.propType]) return;
    if (!isPropInteractionAvailable() || data.roomId !== state.roomId) return;
    if (!data.senderPlayerId || !data.targetPlayerId || data.senderPlayerId === data.targetPlayerId) return;

    var start = getAvatarCenter(data.senderPlayerId);
    var end = getAvatarCenter(data.targetPlayerId);
    if (!start || !end) return;

    var reducedMotion = prefersReducedMotion();
    if (reducedMotion) {
      playPropImpact(data.propType, data.targetPlayerId, true);
      return;
    }

    var projectileSize = 46;
    var projectile = createPropImage(PROP_ASSETS[data.propType].projectile, 'prop-effect prop-projectile', projectileSize, start);
    if (typeof projectile.animate !== 'function') {
      removePropNode(projectile);
      playPropImpact(data.propType, data.targetPlayerId, true);
      return;
    }
    var dx = end.x - start.x;
    var dy = end.y - start.y;
    var distance = Math.sqrt(dx * dx + dy * dy);
    var arc = Math.max(68, Math.min(130, distance * 0.28));
    var projectileAnimation = runPropAnimation(projectile, [
      { transform: 'translate3d(0,0,0) scale(.72) rotate(-18deg)', opacity: 0.85 },
      { transform: 'translate3d(0,0,0) scale(1.08) rotate(8deg)', opacity: 1, offset: 0.12 },
      { transform: 'translate3d(' + (dx * 0.52) + 'px,' + (dy * 0.5 - arc) + 'px,0) scale(1) rotate(168deg)', opacity: 1, offset: 0.55 },
      { transform: 'translate3d(' + dx + 'px,' + dy + 'px,0) scale(.9) rotate(340deg)', opacity: 1 }
    ], { duration: 600, easing: 'cubic-bezier(.2,.72,.32,1)', fill: 'forwards' });

    try { await projectileAnimation.finished; } catch (e) { removePropNode(projectile); return; }
    removePropNode(projectile);
    playPropImpact(data.propType, data.targetPlayerId, false);
  }

  // ============================================================
  // Router (hash-based)
  // ============================================================

  function navigate(hash) {
    window.location.hash = hash;
  }

  function parseRoute() {
    var rawHash = window.location.hash.slice(1) || '/';
    var hash = rawHash.split('?')[0];
    var parts = hash.split('/').filter(Boolean);
    if (parts[0] === 'room' && parts[1]) {
      return { page: 'room', roomId: parts[1], isOwner: parts[2] === 'owner' };
    }
    if (parts[0] === 'result' && parts[1]) {
      return { page: 'result', roomId: parts[1] };
    }
    if (parts[0] === 'test') {
      return { page: 'test' };
    }
    if (parts[0] === 'member-highlight-preview') {
      return { page: 'member-highlight-preview' };
    }
    return { page: 'lobby' };
  }

  function handleRoute() {
    var route = parseRoute();
    var prevPage = state.currentPage;
    var prevRoomId = state.roomId;
    var prevHasRoomContext = prevPage === 'room' || prevPage === 'result';
    var nextHasRoomContext = route.page === 'room' || route.page === 'result';
    var preserveMemberBanners = prevHasRoomContext && nextHasRoomContext && route.roomId === prevRoomId;
    state.currentPage = route.page;

    if (!preserveMemberBanners) MemberBannerManager.clear('route-change');
    if (!nextHasRoomContext || !state.pendingMemberBanners ||
        state.pendingMemberBanners.roomId !== String(route.roomId || '')) {
      state.pendingMemberBanners = null;
    }

    if (prevPage === 'room' && (route.page !== 'room' || route.roomId !== prevRoomId)) {
      closePropMenu();
      clearPropAnimations();
    }
    if (prevHasRoomContext && !preserveMemberBanners) leaveSocketRoom();

    switch (route.page) {
      case 'room':
        state.roomId = route.roomId;
        state.isOwner = route.isOwner;
        state.isNavigatingToResult = false;
        state.selectedPlayers = {};
        state.selectedCount = 0;
        initRoomPage();
        break;
      case 'result':
        state.roomId = route.roomId;
        initResultPage();
        break;
      case 'test':
        initTestPage();
        break;
      case 'member-highlight-preview':
        initMemberHighlightPreviewPage();
        break;
      default:
        initLobbyPage();
        break;
    }
  }

  // ============================================================
  // Lobby Page
  // ============================================================

  function initLobbyPage() {
    var hasUser = !!state.userInfo;
    renderLobby(!hasUser);
  }

  function renderLobby(showAuth) {
    var userInfo = state.userInfo;
    var html = '<div class="lobby-container">';
    html += '<div class="lobby-title">诈金花</div>';

    if (!showAuth) {
      html += '<div class="action-panel">';
      html += '<div class="action-row swap-mode-row"><label class="swap-mode-toggle"><input type="checkbox" id="swap-mode-check"> 换牌模式（默认经典模式）</label></div>';
      html += '<div class="action-row btn-primary" onclick="App.createRoom()">创建房间</div>';
      html += '<div class="action-row btn-secondary" onclick="App.toggleJoinInput()">加入房间</div>';
      html += '<div id="join-section" style="display:none">';
      html += '<div class="action-row input-row"><input class="action-input" placeholder="请输入房间号" maxlength="10" id="join-room-input"></div>';
      html += '<div class="action-row btn-primary" onclick="App.confirmJoin()">确认加入</div>';
      html += '</div>';
      html += '</div>';
    }

    if (showAuth) {
      html += '<div class="auth-mask"><div class="auth-modal">';
      html += '<div class="auth-header">';
      html += '<span class="auth-title">设置你的游戏昵称</span>';
      html += '<span class="auth-desc">输入昵称后即可创建或加入房间</span>';
      html += '</div>';

      if (userInfo) {
        html += '<div class="profile-preview">';
        html += renderAvatar(userInfo.nickName, 60, '');
        html += '<span class="profile-name">' + escHtml(userInfo.nickName) + '</span>';
        html += '</div>';
      }

      html += '<div class="auth-action-group">';
      html += '<div class="action-row input-row"><input class="action-input" placeholder="请输入你的昵称" maxlength="12" id="nickname-input" value="' + escHtml((userInfo && userInfo.nickName) || '') + '"></div>';
      html += '<div class="action-row btn-primary" onclick="App.confirmProfile()">确认并进入大厅</div>';
      html += '</div>';
      html += '</div></div>';
    }

    html += '</div>';
    $app().innerHTML = html;
  }

  window.App = {};

  App.confirmProfile = function () {
    var input = $('#nickname-input');
    var name = (input && input.value || '').trim();
    if (!name) { showToast('请输入昵称'); return; }

    state.userInfo = { nickName: name };
    localStorage.setItem('userInfo', JSON.stringify(state.userInfo));
    showToast('已确认昵称');
    renderLobby(false);
  };

  App.createRoom = function () {
    if (!state.userInfo) return;
    var swapCheck = document.getElementById('swap-mode-check');
    var swapMode = !!(swapCheck && swapCheck.checked);
    showLoading('创建中...');
    api('createRoom', {
      nickName: state.userInfo.nickName,
      avatarUrl: '',
      swapMode: swapMode
    }).then(function (result) {
      hideLoading();
      if (!result.ok) { showToast(result.message || '创建失败'); return; }
      stageMemberBanners(result.roomId, result.memberBanners);
      navigate('/room/' + result.roomId + '/owner');
    }).catch(function () {
      hideLoading();
      showToast('创建失败');
    });
  };

  var joinInputShown = false;
  App.toggleJoinInput = function () {
    joinInputShown = !joinInputShown;
    var sec = $('#join-section');
    if (sec) sec.style.display = joinInputShown ? 'flex' : 'none';
    if (sec && !sec.style.flexDirection) {
      sec.style.flexDirection = 'column';
      sec.style.gap = '12px';
    }
  };

  App.confirmJoin = function () {
    if (!state.userInfo) return;
    var input = $('#join-room-input');
    var roomId = (input && input.value || '').trim();
    if (!roomId) { showToast('请输入房间号'); return; }

    showLoading('加入中...');
    api('joinRoom', {
      roomId: roomId,
      nickName: state.userInfo.nickName,
      avatarUrl: ''
    }).then(function (result) {
      hideLoading();
      if (!result.ok) {
        showToast(result.message || '加入失败');
        return;
      }
      if (result.spectating) {
        showToast('游戏进行中，你将观战本局', 3000);
      }
      stageMemberBanners(roomId, result.memberBanners);
      navigate('/room/' + roomId);
    }).catch(function () {
      hideLoading();
      showToast('加入失败');
    });
  };

  // ============================================================
  // Room Page
  // ============================================================

  function initRoomPage() {
    $app().innerHTML = '<div class="room-page"><div style="text-align:center;padding-top:40px;color:#9ca3af">加载中...</div></div>';
    joinSocketRoom(state.roomId);
    consumePendingMemberBanners();
    fetchRoom();
  }

  function fetchRoom() {
    var requestedRoomId = state.roomId;
    api('getRoom', { roomId: requestedRoomId }).then(function (result) {
      if (state.currentPage !== 'room' || state.roomId !== requestedRoomId) return;
      if (!result.ok) {
        showToast(result.message || '房间不存在');
        navigate('/');
        return;
      }
      updateRoomView(result.room);
    }).catch(function () {
      if (state.currentPage !== 'room' || state.roomId !== requestedRoomId) return;
      showToast('加载失败');
      navigate('/');
    });
  }

  function playerInRoom(room, openId) {
    if (!room || !room.players || !openId) return false;
    return room.players.some(function (p) { return p.openId === openId; });
  }

  /** 邀请链接直达房间时：尚未 joinRoom API，不在 players 里，需先填昵称并加入 */
  function renderPendingJoin(room) {
    closePropMenu();
    var rid = room.roomId || state.roomId;
    var html = '<div class="lobby-container pending-join-page">';
    html += '<div class="lobby-title">加入房间</div>';
    html += '<div class="auth-mask"><div class="auth-modal">';
    html += '<div class="auth-header">';
    html += '<span class="auth-title">房间号 ' + escHtml(rid) + '</span>';
    html += '<span class="auth-desc">请输入昵称后加入，加入后房主即可发牌开始</span>';
    html += '</div>';
    if (state.userInfo && state.userInfo.nickName) {
      html += '<div class="profile-preview">';
      html += renderAvatar(state.userInfo.nickName, 60, '');
      html += '<span class="profile-name">' + escHtml(state.userInfo.nickName) + '</span>';
      html += '</div>';
    }
    html += '<div class="auth-action-group">';
    html += '<div class="action-row input-row"><input class="action-input" placeholder="请输入你的昵称" maxlength="12" id="invite-nickname-input" value="' + escHtml((state.userInfo && state.userInfo.nickName) || '') + '"></div>';
    html += '<div class="action-row btn-primary" onclick="App.joinRoomFromInvite()">确认加入</div>';
    html += '<div class="action-row btn-secondary" onclick="App.backToLobbyFromInvite()">返回大厅</div>';
    html += '</div></div></div></div>';
    $app().innerHTML = html;
  }

  App.joinRoomFromInvite = function () {
    var joiningRoomId = state.roomId;
    var input = $('#invite-nickname-input');
    var nick = (input && input.value || '').trim();
    if (!nick) { showToast('请输入昵称'); return; }
    state.userInfo = { nickName: nick };
    localStorage.setItem('userInfo', JSON.stringify(state.userInfo));

    showLoading('加入中...');
    api('joinRoom', {
      roomId: joiningRoomId,
      nickName: nick,
      avatarUrl: ''
    }).then(function (result) {
      hideLoading();
      if (state.currentPage !== 'room' || state.roomId !== joiningRoomId) return;
      if (!result.ok) {
        showToast(result.message || '加入失败');
        return;
      }
      if (result.spectating) {
        showToast('游戏进行中，你将观战本局', 3000);
      }
      joinSocketRoom(joiningRoomId);
      updateRoomView(result.room);
      MemberBannerManager.enqueueMany(result.memberBanners);
    }).catch(function () {
      hideLoading();
      if (state.currentPage !== 'room' || state.roomId !== joiningRoomId) return;
      showToast('加入失败');
    });
  };

  App.backToLobbyFromInvite = function () {
    navigate('/');
  };

  function rotatePlayers(players, selfOpenId) {
    if (!selfOpenId) return players;
    var idx = players.findIndex(function (p) { return p.openId === selfOpenId; });
    if (idx === -1) return players;
    return players.slice(idx + 1).concat(players.slice(0, idx + 1));
  }

  function updateRoomView(room) {
    if (!room) return;

    if (!playerInRoom(room, state.playerId)) {
      renderPendingJoin(room);
      return;
    }

    var players = (room.players || []).map(function (p) {
      return Object.assign({}, p, {
        memberLevel: p.memberLevel || null,
        bannerTheme: p.bannerTheme || null,
        privilegeFlags: Array.isArray(p.privilegeFlags) ? p.privilegeFlags : [],
        hasDealt: p.hasDealt === true,
        card: p.card || null,
        bet: p.bet != null ? p.bet : null,
        score: p.score != null ? p.score : 0,
        spectating: p.spectating || false,
        offline: p.offline || false,
        autoBet: p.autoBet || false,
        retainedCard: p.retainedCard || false
      });
    });

    var status = room.status || 'waiting';
    var dealerOpenId = room.dealerOpenId || room.ownerOpenId || '';
    var selfOpenId = state.playerId;

    var ordered = rotatePlayers(players, selfOpenId).map(function (p) {
      return Object.assign({}, p, {
        isSelf: p.openId === selfOpenId,
        isDealer: p.openId === dealerOpenId
      });
    });

    var self = players.find(function (p) { return p.openId === selfOpenId; }) || null;
    if (self && state.userInfo) {
      self = Object.assign({}, self, { nickName: state.userInfo.nickName || self.nickName });
    }

    var isDealer = selfOpenId === dealerOpenId;
    var isSelfSpectating = !!(self && self.spectating);

    var otherPlayers = ordered.filter(function (p) { return !p.isSelf; }).map(function (p) {
      return Object.assign({}, p, {
        card: null,
        selected: !!(state.selectedPlayers && state.selectedPlayers[p.openId])
      });
    });

    var splitIndex = Math.ceil(otherPlayers.length / 2);
    var rightPlayers = otherPlayers.slice(0, splitIndex).reverse();
    var leftPlayers = otherPlayers.slice(splitIndex);

    var hasDealt = !!(self && self.hasDealt === true);
    var canDeal = isDealer && status === 'waiting' && !isSelfSpectating;
    var hasBet = !!(self && self.bet != null);
    var canBet = status === 'betting' && !isDealer && !hasBet && !isSelfSpectating;
    var canOpen = status === 'opening' && isDealer;
    var selectedCount = Object.values(state.selectedPlayers || {}).filter(Boolean).length;

    // 换牌模式
    var swap = room.swap || null;
    var swapHolderId = swap ? swap.order[swap.turn] : null;
    var isSwapFinal = !!(swap && swap.turn === 0 && swap.laps > 0);
    var canSwapChoose = status === 'swapping' && !!swap && swapHolderId === selfOpenId;
    var swapHolderName = '';
    if (swap) {
      var holderPlayer = players.find(function (p) { return p.openId === swapHolderId; });
      swapHolderName = holderPlayer ? (holderPlayer.nickName || swapHolderId) : '';
      if (swapHolderId === selfOpenId) swapHolderName = '你';
    }

    state.room = room;
    state.selfPlayer = self;
    state.otherPlayers = otherPlayers;
    state.leftPlayers = leftPlayers;
    state.rightPlayers = rightPlayers;
    state.status = status;
    state.dealerOpenId = dealerOpenId;
    state.isDealer = isDealer;
    state.hasDealt = hasDealt;
    state.canDeal = canDeal;
    state.hasBet = hasBet;
    state.canBet = canBet;
    state.canOpen = canOpen;
    state.selectedCount = selectedCount;
    state.isSelfSpectating = isSelfSpectating;
    state.swap = swap;
    state.hasDiscard = !!room.hasDiscard;
    state.swapHolderId = swapHolderId;
    state.swapHolderName = swapHolderName;
    state.isSwapFinal = isSwapFinal;
    state.canSwapChoose = canSwapChoose;

    if (status !== 'opened') state.isNavigatingToResult = false;

    if (status === 'opened' && !state.isNavigatingToResult) {
      closePropMenu();
      state.isNavigatingToResult = true;
      state.roundResult = room.roundResult || null;
      state.roomPlayers = players;
      navigate('/result/' + room.roomId);
      return;
    }

    renderRoom();
  }

  function playerStatusTags(p, status) {
    var html = '';
    if (p.offline) html += '<span class="player-tag tag-offline">离线</span>';
    if (p.spectating) html += '<span class="player-tag tag-spectating">观战</span>';
    if (p.retainedCard) html += '<span class="player-tag tag-retained">留牌</span>';
    if (p.autoBet) html += '<span class="player-tag tag-auto">托管</span>';
    if (status === 'swapping' && state.swapHolderId === p.openId) {
      html += '<span class="player-tag tag-swapping">换牌中</span>';
    }

    if (!p.spectating && !p.offline) {
      if (p.hasDealt && (status === 'dealing' || status === 'waiting' || status === 'betting')) {
        html += '<span class="deal-tag">已发牌</span>';
      } else if (!p.hasDealt && (status === 'waiting' || status === 'dealing')) {
        html += '<span class="deal-tag pending">待发牌</span>';
      }
      if (p.bet != null && status !== 'waiting') {
        html += '<span class="bet-tag">注码：' + p.bet + '</span>';
      } else if (status === 'betting' && p.openId !== state.dealerOpenId) {
        html += '<span class="bet-tag pending">待下注</span>';
      }
    }
    if (p.score > 0) html += '<span class="score-tag">🍺' + p.score + '</span>';
    return html;
  }

  function renderPlayerItem(p, status, dealerOpenId, isSelectable) {
    var avatarClass = p.isDealer ? 'avatar-dealer' : (p.hasDealt ? 'avatar-dealt' : 'avatar-pending');
    var selectedClass = p.selected ? 'player-selected' : '';
    var clickable = isSelectable && !p.spectating ? ' selectable' : '';
    var onclick = (isSelectable && !p.spectating) ? ' onclick="App.togglePlayer(\'' + p.openId + '\')"' : '';
    var offlineClass = p.offline ? ' player-offline' : '';

    var realOwnerId = state.room && state.room.ownerOpenId;
    var isRealOwner = !!realOwnerId && realOwnerId === state.playerId;
    var canKick = isRealOwner && !p.isSelf;

    var html = '<div class="other-player-item ' + selectedClass + clickable + offlineClass + '"' + onclick + '>';
    html += '<div class="seat-base"></div>';
    html += '<div class="avatar-wrap prop-avatar-target" data-player-id="' + escHtml(p.openId) + '" role="button" aria-label="向' + escHtml(p.nickName || '玩家') + '扔道具" onclick="App.togglePropMenu(event,\'' + jsAttr(p.openId) + '\')">';
    html += renderAvatar(p.nickName, 36, avatarClass);
    if (p.isDealer) html += '<span class="crown-badge">👑</span>';
    if (p.offline) html += '<span class="offline-overlay"></span>';
    if (canKick) {
      html += '<button class="kick-btn" onclick="event.stopPropagation();App.kickPlayer(\'' + jsAttr(p.openId) + '\',\'' + jsAttr(p.nickName) + '\')" title="移出 ' + escHtml(p.nickName) + '">✕</button>';
    }
    html += '</div>';
    html += '<span class="nickname">' + escHtml(p.nickName || '玩家') + '</span>';
    html += playerStatusTags(p, status);

    html += '</div>';
    return html;
  }

  function renderRoom() {
    closePropMenu();
    var self = state.selfPlayer;
    var status = state.status;
    var isDealer = state.isDealer;
    var isSelfSpectating = state.isSelfSpectating;
    var publicCard = state.room ? state.room.publicCard : null;
    var publicCardText = publicCard || '';
    var publicCardColor = getCardColorClass(publicCard);
    var selfCardColor = getCardColorClass(self && self.card);
    var isSelectable = status === 'opening' && isDealer;

    var html = '<div class="room-page">';

    // Header
    html += '<div class="room-header">';
    html += '<span class="room-id">房间号：' + escHtml(state.roomId) + '</span>';
    html += '<button class="invite-btn" onclick="App.invite()">邀请</button>';
    html += '</div>';

    if (isSelfSpectating) {
      html += '<div class="spectating-banner">你正在观战，下一局自动参与</div>';
    }

    // Table stage
    if (state.otherPlayers.length > 0 || publicCardText) {
      html += '<div class="table-stage">';

      html += '<div class="side-column left-column">';
      state.leftPlayers.forEach(function (p) { html += renderPlayerItem(p, status, state.dealerOpenId, isSelectable); });
      html += '</div>';

      html += '<div class="center-zone">';
      if (publicCard) {
        html += '<div class="center-card"><span class="center-card-label">公牌</span>';
        html += '<div class="poker-card poker-card-large"><span class="poker-card-text ' + publicCardColor + '">' + escHtml(publicCardText) + '</span></div>';
        html += '</div>';
      } else {
        html += '<div class="card-placeholder"><span class="center-card-label">等待公牌</span></div>';
      }
      if (state.hasDiscard) {
        html += '<div class="center-card"><span class="center-card-label">废牌区</span>';
        html += '<div class="poker-card poker-card-discard"><span class="poker-card-text">🂠</span></div>';
        html += '</div>';
      }
      html += '</div>';

      html += '<div class="side-column right-column">';
      state.rightPlayers.forEach(function (p) { html += renderPlayerItem(p, status, state.dealerOpenId, isSelectable); });
      html += '</div>';

      html += '</div>';
    }

    // Self block
    if (self) {
      var selfAvatarClass = isDealer ? 'avatar-dealer' : (self.hasDealt ? 'avatar-dealt' : 'avatar-pending');
      html += '<div class="self-block"><div class="self-seat-base"></div>';
      html += '<div class="avatar-wrap" data-player-id="' + escHtml(self.openId) + '">';
      html += renderAvatar(self.nickName, 50, selfAvatarClass);
      if (isDealer) html += '<span class="crown-badge crown-badge-self">👑</span>';
      html += '</div>';
      html += '<span class="self-nickname">' + escHtml(self.nickName || '我') + (isDealer ? ' (庄)' : '') + '</span>';
      if (self.score > 0) html += '<span class="score-tag score-tag-self">🍺累计：' + self.score + ' 杯</span>';
      if (self.retainedCard) html += '<span class="player-tag tag-retained">留牌中</span>';
      if (self.card) {
        html += '<div class="self-card-row"><span class="self-hand-label">手牌：</span>';
        html += '<div class="poker-card"><span class="poker-card-text ' + selfCardColor + '">' + escHtml(typeof self.card === 'string' ? self.card : self.card.text) + '</span></div>';
        html += '</div>';
      } else if (!isSelfSpectating) {
        html += '<span class="self-hand-card placeholder">手牌：未发牌</span>';
      }
      if (self.bet != null && !isDealer) {
        html += '<span class="self-bet-info">已下注：' + self.bet + '</span>';
      }
      html += '</div>';
    }

    // Bottom bar
    html += renderBottomBar(status, isDealer, self, isSelfSpectating);

    html += '</div>';
    $app().innerHTML = html;
  }

  function renderBottomBar(status, isDealer, self, isSelfSpectating) {
    var html = '';

    if (isSelfSpectating) {
      html += '<div class="bottom-bar"><span class="status-text">观战中，等待下一局...</span></div>';
      return html;
    }

    if (status === 'waiting') {
      html += '<div class="bottom-bar">';
      if (isDealer) {
        html += '<button class="btn btn-primary btn-full" onclick="App.deal()">发牌</button>';
      } else {
        html += '<span class="status-text">等待庄家发牌...</span>';
      }
      html += '</div>';
    } else if (status === 'swapping') {
      html += '<div class="bottom-bar bottom-bar-swap">';
      if (state.canSwapChoose) {
        var incoming = state.swap && state.swap.incoming;
        var isFinal = state.isSwapFinal;
        var ownCard = self && self.card;
        function swapCardHtml(card, label, keep) {
          var colorClass = getCardColorClass(card);
          var face = card
            ? '<span class="poker-card-text ' + colorClass + '">' + escHtml(card) + '</span>'
            : '<span class="poker-card-text swap-card-face-down">🂠</span>';
          var sub = isFinal
            ? (keep === 'own' ? '留手牌，弃换牌' : '留换牌，弃手牌')
            : (keep === 'own' ? '留这张，换牌传下家' : '留这张，手牌进废牌区');
          return '<button type="button" class="swap-card-option" onclick="App.swapChoose(\'' + keep + '\')">' +
            '<span class="swap-card-label">' + label + '</span>' +
            '<span class="poker-card poker-card-lg">' + face + '</span>' +
            '<span class="swap-card-sub">' + sub + '</span>' +
            '</button>';
        }
        html += '<div class="swap-panel">';
        html += '<div class="swap-panel-head">';
        html += '<span class="swap-badge">' + (isFinal ? '最终取舍' : '轮到你换牌') + '</span>';
        html += '<span class="swap-hint">' + (isFinal ? '选一张保留，另一张进废牌区' : '选一张保留，另一张传给下家') + '</span>';
        html += '</div>';
        html += '<div class="swap-cards">';
        html += swapCardHtml(ownCard, '原手牌', 'own');
        html += swapCardHtml(incoming, '上家换牌', 'incoming');
        html += '</div>';
        html += '</div>';
      } else if (isSelfSpectating) {
        html += '<div class="swap-wait"><span class="swap-wait-dot"></span><span class="swap-wait-text">换牌进行中，观战等待…</span></div>';
      } else {
        html += '<div class="swap-wait"><span class="swap-wait-dot"></span><span class="swap-wait-text">等待 <b>' + escHtml(state.swapHolderName || '其他玩家') + '</b> 选牌</span></div>';
      }
      html += '</div>';
    } else if (status === 'betting') {
      html += '<div class="bottom-bar">';
      if (isDealer) {
        html += '<div class="bet-bar"><span class="status-text">等待玩家下注...</span></div>';
      } else if (state.hasBet) {
        html += '<div class="bet-bar"><span class="status-text">已下注 ' + (self && self.bet) + ' 杯，等待其他玩家</span></div>';
      } else {
        html += '<div class="bet-picker"><span class="bet-label">选择注码</span><div class="bet-options">';
        html += '<div class="bet-chip" onclick="App.bet(1)">1</div>';
        html += '<div class="bet-chip" onclick="App.bet(2)">2</div>';
        html += '<div class="bet-chip" onclick="App.bet(3)">3</div>';
        html += '</div></div>';
      }
      html += '</div>';
    } else if (status === 'opening' && isDealer) {
      html += '<div class="bottom-bar bottom-bar-open">';
      html += '<button class="btn btn-primary btn-sm' + (state.selectedCount > 0 ? '' : ' disabled') + '" onclick="App.openSelected()">开牌(' + state.selectedCount + ')</button>';
      html += '<button class="btn btn-secondary btn-sm" onclick="App.openAll()">全开</button>';
      html += '<button class="btn btn-secondary btn-sm" onclick="App.openAllNoPass()">不过庄</button>';
      html += '</div>';
    } else if (status === 'opening' && !isDealer) {
      html += '<div class="bottom-bar"><span class="status-text">等待庄家开牌...</span></div>';
    }

    return html;
  }

  // Room actions

  App.togglePropMenu = function (event, targetPlayerId) {
    if (event) event.stopPropagation();
    if (!isPropInteractionAvailable() || !targetPlayerId || targetPlayerId === state.playerId) return;
    if (propMenuLayer && propMenuTargetId === targetPlayerId) {
      closePropMenu();
      return;
    }

    closePropMenu();
    var avatar = getRoomAvatar(targetPlayerId);
    if (!avatar) return;
    var rect = avatar.getBoundingClientRect();

    var layer = document.createElement('div');
    layer.className = 'prop-menu-layer';
    layer.onclick = function (e) {
      if (e.target === layer) closePropMenu();
    };

    var menu = document.createElement('div');
    menu.className = 'prop-menu';
    menu.onclick = function (e) { e.stopPropagation(); };

    function addButton(propType, label) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'prop-menu-button';
      button.setAttribute('aria-label', label);
      button.innerHTML = '<img src="' + PROP_ASSETS[propType].projectile + '" alt=""><span>' + label + '</span>';
      button.onclick = function (e) {
        e.stopPropagation();
        App.sendProp(targetPlayerId, propType);
      };
      menu.appendChild(button);
    }

    addButton('egg', '鸡蛋');
    addButton('tomato', '西红柿');
    layer.appendChild(menu);
    document.body.appendChild(layer);

    var menuWidth = menu.offsetWidth;
    var menuHeight = menu.offsetHeight;
    var safe = 8;
    var left = rect.left + rect.width / 2 - menuWidth / 2;
    left = Math.max(safe, Math.min(window.innerWidth - menuWidth - safe, left));
    var roomBelow = window.innerHeight - rect.bottom;
    var opensUp = roomBelow < menuHeight + 86;
    var top = opensUp ? rect.top - menuHeight - 10 : rect.bottom + 10;
    top = Math.max(safe, Math.min(window.innerHeight - menuHeight - safe, top));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    if (opensUp) menu.classList.add('prop-menu--up');

    propMenuLayer = layer;
    propMenuTargetId = targetPlayerId;
  };

  App.sendProp = function (targetPlayerId, propType) {
    closePropMenu();
    if (!socket || !socket.connected) {
      showToast('连接暂不可用');
      return;
    }

    var sendingRoomId = state.roomId;
    var settled = false;
    var timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      if (state.currentPage === 'room' && state.roomId === sendingRoomId) {
        showToast('互动发送超时');
      }
    }, 1800);

    socket.emit('throwProp', {
      roomId: sendingRoomId,
      targetPlayerId: targetPlayerId,
      propType: propType
    }, function (response) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (state.currentPage !== 'room' || state.roomId !== sendingRoomId) return;
      if (!response || response.ok || response.code === 'RATE_LIMITED') return;
      if (response.code === 'TARGET_NOT_FOUND') showToast('玩家已离开房间');
      else if (response.code === 'STALE_SOCKET' || response.code === 'SENDER_NOT_IN_ROOM') showToast('连接已更新，请重试');
    });
  };

  App.invite = function () {
    var url = window.location.origin + '/#/room/' + state.roomId;
    var overlay = document.createElement('div');
    overlay.className = 'invite-overlay';
    overlay.onclick = function (e) { if (e.target === overlay) overlay.remove(); };

    var modal = document.createElement('div');
    modal.className = 'invite-modal';

    var header = '<div class="invite-header"><span class="invite-title">邀请好友</span><span class="invite-close" onclick="this.closest(\'.invite-overlay\').remove()">✕</span></div>';
    var qrWrap = '<div class="invite-qr" id="invite-qr-container"></div>';
    var info = '<div class="invite-info">' +
      '<div class="invite-room">房间号：<span class="invite-room-id">' + escHtml(state.roomId) + '</span></div>' +
      '<div class="invite-url">' + escHtml(url) + '</div>' +
      '</div>';
    var actions = '<div class="invite-actions">' +
      '<button class="btn btn-primary invite-copy-btn" onclick="App.copyInviteLink()">复制邀请链接</button>' +
      '</div>';

    modal.innerHTML = header + qrWrap + info + actions;
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    try {
      var qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      var container = document.getElementById('invite-qr-container');
      if (container) container.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2 });
    } catch (e) {
      var container = document.getElementById('invite-qr-container');
      if (container) container.innerHTML = '<span style="color:#9ca3af;font-size:12px">二维码生成失败</span>';
    }
  };

  App.copyInviteLink = function () {
    var url = window.location.origin + '/#/room/' + state.roomId;
    copyText(url).then(function (ok) {
      if (ok) showToast('邀请链接已复制');
      else showToast('复制失败，房间号：' + state.roomId);
    });
  };

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return false; });
    }
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    ta.remove();
    return Promise.resolve(ok);
  }

  App.deal = function () {
    if (!state.canDeal) return;
    showLoading('发牌中...');
    api('deal', { roomId: state.roomId }).then(function (result) {
      hideLoading();
      if (!result.ok) { showToast(result.message || '发牌失败'); return; }
      if (result.room) updateRoomView(result.room);
    }).catch(function () { hideLoading(); showToast('发牌失败'); });
  };

  App.bet = function (amount) {
    if (!state.canBet) return;
    showLoading('下注中...');
    api('bet', { roomId: state.roomId, bet: amount }).then(function (result) {
      hideLoading();
      if (!result.ok) { showToast(result.message || '下注失败'); return; }
      if (result.room) updateRoomView(result.room);
    }).catch(function () { hideLoading(); showToast('下注失败'); });
  };

  App.swapChoose = function (keep) {
    if (!state.canSwapChoose) return;
    showLoading('换牌中...');
    api('swapChoose', { roomId: state.roomId, keep: keep }).then(function (result) {
      hideLoading();
      if (!result.ok) { showToast(result.message || '换牌失败'); return; }
      if (result.room) updateRoomView(result.room);
    }).catch(function () { hideLoading(); showToast('换牌失败'); });
  };

  App.togglePlayer = function (openId) {
    if (!state.isDealer || state.status !== 'opening') return;
    if (openId === state.playerId) return;
    var p = state.otherPlayers.find(function (x) { return x.openId === openId; });
    if (p && p.spectating) return;

    state.selectedPlayers[openId] = !state.selectedPlayers[openId];
    state.selectedCount = Object.values(state.selectedPlayers).filter(Boolean).length;

    state.otherPlayers = state.otherPlayers.map(function (p) {
      return Object.assign({}, p, { selected: !!state.selectedPlayers[p.openId] });
    });
    var splitIndex = Math.ceil(state.otherPlayers.length / 2);
    state.rightPlayers = state.otherPlayers.slice(0, splitIndex).reverse();
    state.leftPlayers = state.otherPlayers.slice(splitIndex);

    renderRoom();
  };

  App.openSelected = function () {
    if (!state.canOpen || state.selectedCount === 0) return;
    var ids = Object.keys(state.selectedPlayers).filter(function (k) { return state.selectedPlayers[k]; });
    doOpen('selectPlayers', ids);
  };

  App.openAll = function () {
    if (!state.canOpen) return;
    doOpen('openAll', []);
  };

  App.openAllNoPass = function () {
    if (!state.canOpen) return;
    doOpen('openAllNoPass', []);
  };

  function doOpen(mode, selectedOpenIds) {
    showLoading('开牌中...');
    api('open', { roomId: state.roomId, mode: mode, selectedOpenIds: selectedOpenIds }).then(function (result) {
      hideLoading();
      if (!result.ok) showToast(result.message || '开牌失败');
    }).catch(function () { hideLoading(); showToast('开牌失败'); });
  }

  App.kickPlayer = function (targetPlayerId, targetNickName) {
    if (!targetPlayerId) return;

    var overlay = document.createElement('div');
    overlay.className = 'invite-overlay';
    overlay.onclick = function (e) { if (e.target === overlay) overlay.remove(); };

    var modal = document.createElement('div');
    modal.className = 'invite-modal kick-modal';
    modal.innerHTML =
      '<div class="kick-title">移出玩家？</div>' +
      '<div class="kick-desc">将 <b>' + escHtml(targetNickName || '该玩家') + '</b> 移出房间。<br>游戏中也可移出，本局未结算的下注作废。</div>' +
      '<div class="kick-actions">' +
        '<button class="btn btn-secondary kick-cancel-btn">取消</button>' +
        '<button class="btn btn-red kick-confirm-btn">确认移出</button>' +
      '</div>';

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    modal.querySelector('.kick-cancel-btn').onclick = function () { overlay.remove(); };
    modal.querySelector('.kick-confirm-btn').onclick = function () {
      overlay.remove();
      showLoading('移出中...');
      api('kickPlayer', { roomId: state.roomId, targetPlayerId: targetPlayerId }).then(function (result) {
        hideLoading();
        if (!result.ok) { showToast(result.message || '踢人失败'); return; }
        showToast('已移出 ' + (targetNickName || '玩家'));
      }).catch(function () { hideLoading(); showToast('踢人失败'); });
    };
  };

  // ============================================================
  // Result Page
  // ============================================================

  function initResultPage() {
    joinSocketRoom(state.roomId);

    var rr = state.roundResult;
    if (!rr) {
      $app().innerHTML = '<div class="result-page"><div style="text-align:center;padding-top:40px;color:#9ca3af">加载结果中...</div></div>';
      api('getRoom', { roomId: state.roomId }).then(function (result) {
        if (result.ok && result.room && result.room.roundResult) {
          state.roundResult = result.room.roundResult;
          state.roomPlayers = result.room.players || [];
          renderResult();
        }
      });
      return;
    }
    renderResult();
  }

  function renderResultCards(cards, memberHighlightVariant) {
    var html = '';
    if (memberHighlightVariant) {
      html += '<div class="result-hand-highlight result-hand-highlight--' + escHtml(memberHighlightVariant) + '">';
      html += '<span class="result-hand-highlight-particles" aria-hidden="true">✦</span>';
    }

    html += '<div class="cards-row">';
    cards.forEach(function (c) {
      html += '<div class="card-with-label"><span class="card-label-mini">' + escHtml(c.label) + '</span>';
      html += '<div class="poker-card"><span class="poker-card-text ' + c.colorClass + '">' + escHtml(c.text) + '</span></div></div>';
    });
    html += '</div>';

    if (memberHighlightVariant) html += '</div>';
    return html;
  }

  function renderResult() {
    var rr = state.roundResult;
    var allPlayers = state.roomPlayers || [];
    if (!rr) return;

    var playersByOpenId = Object.create(null);
    allPlayers.forEach(function (player) {
      playersByOpenId[player.openId] = player;
    });

    var publicCard = rr.publicCard || null;
    var dealerFullLoss = !!rr.dealerFullLoss;
    var isDealer = state.playerId === rr.dealerOpenId || state.playerId === (state.room && state.room.dealerOpenId);
    var isOwner = state.isOwner || (state.room && state.room.ownerOpenId === state.playerId);

    var dealerPlayer = playersByOpenId[rr.dealerOpenId];
    var dealerCards = [
      { text: publicCard, label: '公', colorClass: getCardColorClass(publicCard) },
      { text: rr.dealerHandCard, label: '手', colorClass: getCardColorClass(rr.dealerHandCard) },
      { text: rr.dealerWildCard, label: '万能', colorClass: getCardColorClass(rr.dealerWildCard) }
    ];

    var dealerMemberLevel = dealerPlayer && dealerPlayer.memberLevel;
    var dealer = {
      openId: rr.dealerOpenId,
      nickName: rr.dealerNickName || (dealerPlayer && dealerPlayer.nickName) || '庄家',
      handType: rr.dealerHandType,
      handTypeName: rr.dealerHandTypeName,
      cards: dealerCards,
      drinks: rr.dealerDrinks || 0,
      totalScore: dealerPlayer ? dealerPlayer.score || 0 : 0,
      fullLoss: dealerFullLoss,
      memberLevel: dealerMemberLevel,
      memberHighlightVariant: window.ResultMemberHighlight.getResultMemberHighlightVariant(
        dealerMemberLevel,
        rr.dealerHandType
      )
    };

    var playerResults = (rr.playerResults || []).map(function (pr) {
      var p = playersByOpenId[pr.openId];
      var cards = [
        { text: publicCard, label: '公', colorClass: getCardColorClass(publicCard) },
        { text: pr.handCard, label: '手', colorClass: getCardColorClass(pr.handCard) },
        { text: pr.wildCard, label: '万能', colorClass: getCardColorClass(pr.wildCard) }
      ];

      var resultText, resultClass;
      if (dealerFullLoss) {
        if (pr.result === 'playerWin') { resultText = '玩家赢'; resultClass = 'result-win'; }
        else { resultText = '比牌胜'; resultClass = 'result-neutral'; }
      } else if (pr.result === 'dealerWin') { resultText = '庄家赢'; resultClass = 'result-lose'; }
      else if (pr.result === 'playerWin') { resultText = '玩家赢'; resultClass = 'result-win'; }
      else { resultText = '平局'; resultClass = 'result-tie'; }

      var memberLevel = p && p.memberLevel;
      return {
        openId: pr.openId,
        nickName: pr.nickName || (p && p.nickName) || '玩家',
        cards: cards,
        handType: pr.handType,
        handTypeName: pr.handTypeName,
        resultText: resultText,
        resultClass: resultClass,
        bet: pr.bet,
        drinks: pr.playerDrinks || 0,
        totalScore: p ? p.score || 0 : 0,
        memberLevel: memberLevel,
        memberHighlightVariant: window.ResultMemberHighlight.getResultMemberHighlightVariant(
          memberLevel,
          pr.handType
        )
      };
    });

    var modeMap = { selectPlayers: '选择开牌', openAll: '全开', openAllNoPass: '全开不过庄' };
    var modeText = modeMap[rr.mode] || '';
    var passDealer = !!rr.passDealer;

    var html = '<div class="result-page">';

    html += '<div class="result-header"><span>房间号：' + escHtml(state.roomId) + '</span>';
    if (modeText) html += '<span class="mode-badge">' + escHtml(modeText) + '</span>';
    html += '</div>';

    if (passDealer) html += '<div class="pass-dealer-tip">🔄 庄家全开全胜，自动过庄</div>';
    if (dealerFullLoss) html += '<div class="dealer-loss-tip">💥 庄家全开输了，所有注码合计记庄家喝酒</div>';

    // Dealer section
    html += '<div class="dealer-section ' + (dealerFullLoss ? 'dealer-section-loss' : '') + '"';
    html += ' data-player-id="' + escHtml(dealer.openId) + '" data-hand-type="' + escHtml(dealer.handType) + '"';
    if (dealer.memberHighlightVariant) {
      html += ' data-member-highlight="' + escHtml(dealer.memberHighlightVariant) + '"';
    }
    html += '>';
    html += '<div class="section-title"><span class="section-title-icon">👑</span><span>庄家</span>';
    if (dealer.fullLoss) html += '<span class="dealer-loss-badge">庄家输</span>';
    html += '</div>';
    html += '<div class="dealer-row">';
    html += '<div class="player-left"><div class="avatar-wrap-result">';
    html += renderAvatar(dealer.nickName, 36, 'avatar-dealer-result');
    html += '<span class="crown-result">👑</span></div>';
    html += '<div class="player-info"><span class="player-name">' + escHtml(dealer.nickName) + '</span>';
    html += '<span class="hand-type-tag">' + escHtml(dealer.handTypeName) + '</span></div></div>';

    html += renderResultCards(dealer.cards, dealer.memberHighlightVariant);

    html += '<div class="score-change-row">';
    if (dealer.drinks > 0) html += '<span class="drinks-tag">🍺 喝 ' + dealer.drinks + ' 杯</span>';
    else html += '<span class="drinks-tag drinks-zero">未喝酒</span>';
    html += '<span class="score-total">累计：' + dealer.totalScore + ' 杯</span>';
    html += '</div></div></div>';

    // Player results
    html += '<div class="players-section"><div class="section-title"><span>对比结果</span></div>';
    playerResults.forEach(function (pr) {
      html += '<div class="player-result-card" data-player-id="' + escHtml(pr.openId) + '"';
      html += ' data-hand-type="' + escHtml(pr.handType) + '"';
      if (pr.memberHighlightVariant) {
        html += ' data-member-highlight="' + escHtml(pr.memberHighlightVariant) + '"';
      }
      html += '>';
      html += '<div class="result-badge ' + pr.resultClass + '">' + escHtml(pr.resultText) + '</div>';
      html += '<div class="player-left">';
      html += renderAvatar(pr.nickName, 36, '');
      html += '<div class="player-info"><span class="player-name">' + escHtml(pr.nickName) + '</span>';
      html += '<span class="hand-type-tag">' + escHtml(pr.handTypeName) + '</span></div></div>';

      html += renderResultCards(pr.cards, pr.memberHighlightVariant);

      html += '<div class="settle-row">';
      html += '<span class="bet-info">注码：' + pr.bet + '</span>';
      if (pr.drinks > 0) html += '<span class="drinks-tag">🍺 喝 ' + pr.drinks + ' 杯</span>';
      else html += '<span class="drinks-tag drinks-zero">未喝酒</span>';
      html += '<span class="score-total">累计：' + pr.totalScore + ' 杯</span>';
      html += '</div></div>';
    });
    html += '</div>';

    // Bottom: only dealer/owner sees the "next round" button
    if (isDealer || isOwner) {
      html += '<button class="back-btn" onclick="App.nextRound()">下一局</button>';
    } else {
      html += '<div class="waiting-next-round">等待庄家开始下一局...</div>';
    }

    html += '</div>';
    $app().innerHTML = html;
  }

  App.nextRound = function () {
    showLoading('准备中...');
    api('resetRound', { roomId: state.roomId }).then(function (result) {
      hideLoading();
      if (!result.ok) { showToast(result.message || '重置失败'); return; }
      state.roundResult = null;
      state.roomPlayers = [];
      state.selectedPlayers = {};
      state.selectedCount = 0;

      if (result.autoPassed) showToast('牌组不足，自动过庄并洗牌', 2500);
      else if (result.passDealerShuffle) showToast('过庄并已重新洗牌（52 张）', 2500);

      navigate('/room/' + state.roomId + (state.isOwner ? '/owner' : ''));
    }).catch(function () { hideLoading(); showToast('操作失败'); });
  };

  App.backToRoom = function () {
    state.roundResult = null;
    state.roomPlayers = [];
    navigate('/room/' + state.roomId + (state.isOwner ? '/owner' : ''));
  };

  // ============================================================
  // Member Highlight Preview
  // ============================================================

  function createMemberHighlightPreviewCards(cardTexts) {
    var labels = ['公', '手', '万能'];
    return cardTexts.map(function (cardText, index) {
      return {
        text: cardText,
        label: labels[index],
        colorClass: getCardColorClass(cardText)
      };
    });
  }

  function initMemberHighlightPreviewPage() {
    renderMemberHighlightPreview(false);
  }

  function renderMemberHighlightPreview(reducedMotion) {
    var straightFlushVariant = window.ResultMemberHighlight.getResultMemberHighlightVariant('vip', 4);
    var threeOfAKindVariant = window.ResultMemberHighlight.getResultMemberHighlightVariant('vip', 5);
    var straightFlushCards = createMemberHighlightPreviewCards(['♥10', '♥J', '♥Q']);
    var threeOfAKindCards = createMemberHighlightPreviewCards(['♠A', '♥A', '♦A']);
    var systemReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    var html = '<div class="result-page member-highlight-preview"';
    if (reducedMotion) html += ' data-reduced-motion="true"';
    html += '>';
    html += '<div class="member-highlight-preview-shell">';
    html += '<div class="member-highlight-preview-header">';
    html += '<span class="member-highlight-preview-kicker">VIP RESULT EFFECTS</span>';
    html += '<h1>会员强牌效果预览</h1>';
    html += '<p>无需开房，直接查看同花顺与豹子在结果页中的环绕高亮和爆炸粒子。</p>';
    html += '</div>';

    html += '<div class="member-highlight-preview-showcase">';
    html += '<section class="member-highlight-preview-card" data-member-highlight="' + escHtml(straightFlushVariant) + '">';
    html += '<div class="member-highlight-preview-card-heading"><span class="member-highlight-preview-icon">♛</span>';
    html += '<div><h2>同花顺</h2><span>香槟白金高亮</span></div></div>';
    html += renderResultCards(straightFlushCards, straightFlushVariant);
    html += '</section>';

    html += '<section class="member-highlight-preview-card" data-member-highlight="' + escHtml(threeOfAKindVariant) + '">';
    html += '<div class="member-highlight-preview-card-heading"><span class="member-highlight-preview-icon">♛</span>';
    html += '<div><h2>豹子</h2><span>琥珀铜金高亮</span></div></div>';
    html += renderResultCards(threeOfAKindCards, threeOfAKindVariant);
    html += '</section>';
    html += '</div>';

    html += '<div class="member-highlight-preview-controls">';
    html += '<button class="btn btn-primary member-highlight-preview-button" onclick="App.replayMemberHighlightPreview()">✨ 重播粒子</button>';
    html += '<label class="member-highlight-preview-motion-toggle">';
    html += '<input type="checkbox" id="member-highlight-preview-motion" onchange="App.toggleMemberHighlightPreviewReducedMotion(this.checked)"' + (reducedMotion ? ' checked' : '') + '>';
    html += '<span><strong>模拟减少动态效果</strong><small>关闭流光和粒子，仅保留静态金色高亮</small></span>';
    html += '</label>';
    html += '<button class="btn btn-secondary member-highlight-preview-button" onclick="App.backToLobbyFromMemberHighlightPreview()">返回大厅</button>';
    html += '</div>';

    if (systemReducedMotion) {
      html += '<div class="member-highlight-preview-system-note">系统已开启“减少动态效果”，动画将始终保持静态。</div>';
    }
    html += '<div class="member-highlight-preview-footnote">此页面只展示前端视觉，不会创建房间或修改任何牌局数据。</div>';
    html += '</div></div>';
    $app().innerHTML = html;
  }

  App.replayMemberHighlightPreview = function () {
    var preview = $('.member-highlight-preview');
    var reducedMotion = !!(preview && preview.getAttribute('data-reduced-motion') === 'true');
    renderMemberHighlightPreview(reducedMotion);
  };

  App.toggleMemberHighlightPreviewReducedMotion = function (checked) {
    renderMemberHighlightPreview(!!checked);
  };

  App.backToLobbyFromMemberHighlightPreview = function () {
    navigate('/');
  };

  // ============================================================
  // Test Page
  // ============================================================

  function initTestPage() {
    var key = '';
    var searchStr = window.location.search || '';
    if (searchStr) {
      key = new URLSearchParams(searchStr).get('key') || '';
    }
    if (!key) {
      var hashQuery = (window.location.hash || '').split('?')[1] || '';
      if (hashQuery) key = new URLSearchParams(hashQuery).get('key') || '';
    }
    if (!key) {
      $app().innerHTML = '<div class="test-page"><div class="test-denied">无权访问<br><br>请使用以下格式访问：<br><code style="color:#6ee7b7;font-size:13px">http://你的IP:端口/#/test?key=密钥</code></div></div>';
      return;
    }
    window._testKey = key;
    renderTestPage();
  }

  function renderTestPage() {
    var html = '<div class="test-page">';
    html += '<div class="test-header">';
    html += '<h1 class="test-title">诈金花 自动化测试</h1>';
    html += '<button class="btn btn-primary test-run-btn" id="test-run-btn" onclick="App.runTests()">运行测试</button>';
    html += '</div>';
    html += '<div class="test-progress-wrap"><div class="test-progress-bar" id="test-progress" style="width:0%"></div></div>';
    html += '<div class="test-summary" id="test-summary"></div>';
    html += '<div id="test-results"></div>';
    html += '</div>';
    $app().innerHTML = html;
  }

  App.runTests = function () {
    if (typeof window.TestRunner === 'undefined') {
      showToast('测试模块未加载');
      return;
    }
    var btn = document.getElementById('test-run-btn');
    if (btn) { btn.disabled = true; btn.textContent = '运行中...'; }
    window.TestRunner.run(window._testKey);
  };

  // ============================================================
  // Init
  // ============================================================

  preloadPropAssets();
  initSocket();
  window.addEventListener('hashchange', handleRoute);
  handleRoute();

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    if (socket && currentSocketRoom) {
      socket.emit('joinRoom', currentSocketRoom, state.playerId);
    }
    if (state.currentPage === 'room' && state.roomId) {
      fetchRoom();
    }
  });

})();
