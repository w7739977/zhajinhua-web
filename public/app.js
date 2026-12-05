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

  var MEMBER_ARRIVAL_ASSET = '/assets/member/arrival-previews/crest';
  var MEMBER_BANKER_ASSET = '/assets/member/arrival-previews/wings';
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
  var stopBannerBanker = null;
  var stopBannerArrival = null;
  var stopPreviewArrival = null;
  var memberArrivalConfigs = new Map();
  var memberBannerActiveElement = null;
  var memberBannerCompletionTimer = null;
  var memberBannerAnimationHandler = null;
  var memberBannerDrainScheduled = false;
  var pendingMemberSeatEffects = new Map();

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
    if (stopBannerBanker) stopBannerBanker();
    stopBannerBanker = null;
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

  function memberActionEffectMarkup(type, amount) {
    var symbols = type === 'bet' ? ['✦', '✦', '✦'].slice(0, amount) : ['♠', '♦', '♣'];
    var pieces = symbols.map(function (symbol, index) {
      var shift = (index - (symbols.length - 1) / 2) * 26;
      return '<span class="member-action-piece" style="--shift:' + shift +
        'px;--delay:' + (index * 95) + 'ms">' + symbol + '</span>';
    }).join('');
    return '<div class="member-action-effect member-action-effect--' + type +
      '" aria-hidden="true"><span class="member-action-ring"></span>' + pieces + '</div>';
  }

  function playMemberBanner(event) {
    if (!isMemberBannerContextAllowed(event.roomId)) {
      memberBannerQueue.finish(event.eventId);
      scheduleMemberBannerDrain();
      return;
    }

    var layer = document.createElement('div');
    layer.className = 'member-banner-layer member-banner-layer--' + event.type;
    var banner = document.createElement('div');
    banner.className = 'member-banner member-banner--casino-spectacle member-banner--' + event.type;
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');

    var ornamentTop = document.createElement('span');
    ornamentTop.className = 'member-banner-ornament ornament-top';
    var ornamentBottom = document.createElement('span');
    ornamentBottom.className = 'member-banner-ornament ornament-bottom';
    var crown = document.createElement('span');
    crown.className = 'member-banner-crown';
    crown.textContent = { banker: '♛', bet: '✦', open_card: '♠', join: '♛' }[event.type];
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
    if (event.type === 'bet' || event.type === 'open_card') {
      layer.classList.add('member-action-playing');
      layer.insertAdjacentHTML('beforeend', memberActionEffectMarkup(event.type, event.amount));
    }
    document.body.appendChild(layer);

    memberBannerActiveNode = layer;
    memberBannerActiveElement = banner;
    if (event.type === 'join') {
      if (stopBannerArrival) stopBannerArrival();
      stopBannerArrival = playMemberArrival(document.body, event.nickname, layer);
    } else if (event.type === 'banker') {
      var wings = document.createElement('span');
      wings.className = 'member-banker-wings';
      wings.setAttribute('aria-hidden', 'true');
      layer.appendChild(wings);
      stopBannerBanker = playMemberArrival(wings, event.nickname, null, MEMBER_BANKER_ASSET);
    }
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
      if (accepted) {
        if (event.playerId && (event.type === 'join' || event.type === 'banker')) {
          pendingMemberSeatEffects.set(event.type === 'banker' ? 'banker' : 'join:' + event.playerId, event);
          playPendingMemberSeatEffects();
        }
        scheduleMemberBannerDrain();
      }
      return accepted;
    },
    enqueueMany: function (events) {
      var manager = this;
      (Array.isArray(events) ? events : []).forEach(function (event) {
        manager.enqueue(event);
      });
    },
    clear: function () {
      if (stopBannerArrival) stopBannerArrival();
      stopBannerArrival = null;
      removeActiveMemberBanner();
      memberBannerQueue.clear();
      pendingMemberSeatEffects.clear();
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
  var newRoomAwaitingSubscription = null;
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
    var hasConnected = false;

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

    // Socket.IO emits connect on the initial connection and after each reconnect.
    socket.on('connect', function () {
      var reconnecting = hasConnected;
      hasConnected = true;
      var roomId = currentSocketRoom;
      if (!roomId) return;
      subscribeSocketRoom(roomId, reconnecting);
    });
  }

  function subscribeSocketRoom(roomId, refresh) {
    var catchUp = newRoomAwaitingSubscription === roomId;
    if (!catchUp && !refresh) {
      socket.emit('joinRoom', roomId, state.playerId);
      return;
    }
    socket.emit('joinRoom', roomId, state.playerId, { catchUpArrivals: catchUp }, function (reply) {
      if (!reply || !reply.ok || currentSocketRoom !== roomId) return;
      if (catchUp && newRoomAwaitingSubscription === roomId) newRoomAwaitingSubscription = null;
      var arrivals = reply.memberBanners || [];
      if ((refresh || arrivals.length) && state.currentPage === 'room') fetchRoom();
      MemberBannerManager.enqueueMany(arrivals);
    });
  }

  function joinSocketRoom(roomId) {
    if (!socket) return;
    if (socket.connected && currentSocketRoom && currentSocketRoom !== roomId) {
      socket.emit('leaveRoom', currentSocketRoom);
    }
    currentSocketRoom = roomId;
    if (socket.connected) subscribeSocketRoom(roomId, false);
  }

  function leaveSocketRoom() {
    if (!socket || !currentSocketRoom) return;
    if (socket.connected) socket.emit('leaveRoom', currentSocketRoom);
    currentSocketRoom = null;
  }

  function memberArrivalAvatar(nickname) {
    var canvas = document.createElement('canvas');
    canvas.width = canvas.height = 66;
    var context = canvas.getContext('2d');
    context.fillStyle = hashColor(nickname);
    context.beginPath();
    context.arc(33, 33, 33, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#fff';
    context.font = 'bold 30px system-ui';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(Array.from(nickname)[0] || '?', 33, 35);
    return canvas.toDataURL();
  }

  function loadMemberArrivalConfig(assetPath) {
    if (!memberArrivalConfigs.has(assetPath)) {
      var request = fetch(assetPath + '.json').then(function (response) {
        if (!response.ok) throw new Error('Member arrival configuration failed to load');
        return response.json();
      }).catch(function (error) {
        memberArrivalConfigs.delete(assetPath);
        throw error;
      });
      memberArrivalConfigs.set(assetPath, request);
    }
    return memberArrivalConfigs.get(assetPath);
  }

  function playMemberArrival(container, nickname, bannerLayer, assetPath) {
    assetPath = assetPath || MEMBER_ARRIVAL_ASSET;
    var canPlay = window.MemberVapClip.canPlay() && !container.closest('[data-reduced-motion="true"]');
    if (!canPlay && !bannerLayer) return null;
    var stage = document.createElement('div');
    stage.className = 'member-arrival' + (bannerLayer ? ' member-arrival--live' : '') +
      (assetPath === MEMBER_ARRIVAL_ASSET ? ' member-arrival--crest' : '');
    stage.setAttribute('aria-hidden', 'true');
    if (bannerLayer) {
      stage.classList.add('has-arrival-poster');
      bannerLayer.classList.add('has-member-arrival');
      stage.innerHTML = '<img class="member-arrival-poster" src="' + assetPath + '.webp" alt="">' +
        '<div class="member-arrival-caption">' +
        renderAvatar(nickname, 22, '') + '<span>' + escHtml(nickname) + '</span></div>';
    }
    container.appendChild(stage);
    var cancel;
    var cancelled = false;
    var posterTimer;
    var expires = Date.now() + 3200;

    function fallback() {
      if (!bannerLayer) {
        stage.remove();
        return;
      }
      stage.classList.remove('is-arrival-playing');
      posterTimer = setTimeout(function () { stage.remove(); }, Math.max(0, expires - Date.now()));
    }

    if (!canPlay) fallback();
    else loadMemberArrivalConfig(assetPath).then(function (config) {
      if (cancelled || !stage.isConnected) return;
      if (bannerLayer && Date.now() >= expires) {
        fallback();
        return;
      }
      var sources = (config.src || []).map(function (source) { return Object.assign({}, source); });
      var info = config.info;
      if (!sources.length && 60 % info.fps !== 0) {
        // VAP's requestAnimationFrame fallback requires a divisor of 60.
        info = Object.assign({}, info, { fps: 30, f: info.f * 30 / info.fps });
      }
      var options = {
        accurate: !sources.length,
        config: Object.assign({}, config, { info: info, src: sources })
      };
      if (sources.length) {
        var avatar = memberArrivalAvatar(nickname);
        options.sTxt1 = options.textUser = nickname;
        options.sImg1 = options.imgUser = avatar;
        if (sources.some(function (source) { return source.srcTag === '[imgAnchor]'; })) {
          options.textAnchor = '房主阿杰';
          options.imgAnchor = memberArrivalAvatar(options.textAnchor);
        }
      }
      cancel = window.MemberVapClip.play(stage, assetPath + '.mp4', function () {
        if (bannerLayer && Date.now() >= expires) {
          if (cancel) cancel();
          fallback();
          return;
        }
        stage.classList.add('is-arrival-playing');
      }, function () {
        stage.remove();
      }, fallback, options);
      if (!cancel) fallback();
    }).catch(fallback);

    return function () {
      cancelled = true;
      clearTimeout(posterTimer);
      if (cancel) cancel();
      stage.remove();
    };
  }

  function memberSeatEffectMarkup(type) {
    if (type === 'banker') {
      return '<span class="member-seat-effect member-seat-effect--banker" aria-hidden="true">' +
        '<span class="member-seat-halo"></span><span class="member-seat-medal">♛</span></span>';
    }
    return '<span class="member-seat-effect member-seat-effect--join" aria-hidden="true">' +
      '<span class="member-seat-halo"></span><span class="member-seat-travel">' +
      '<span class="member-seat-comet"></span></span></span>';
  }

  function playMemberSeatEffect(avatar, type, table, preview) {
    var previous = avatar.querySelector('.member-seat-effect--' + type);
    if (previous) previous.remove();
    avatar.insertAdjacentHTML('beforeend', memberSeatEffectMarkup(type));
    var effect = avatar.lastElementChild;

    if (type === 'join') {
      var seat = avatar.getBoundingClientRect();
      var bounds = table.getBoundingClientRect();
      var x = seat.left + seat.width / 2;
      var y = seat.top + seat.height / 2;
      var leftSide = x < bounds.left + bounds.width / 2;
      var fromX = Math.round((leftSide ? bounds.right - 10 : bounds.left + 10) - x);
      var fromY = Math.round(Math.min(bounds.bottom - 16, Math.max(bounds.top + 24, y + 70)) - y);
      var arcX = Math.round(fromX * .7);
      var arcY = Math.round(Math.min(bounds.bottom - 13 - y, fromY + 35));
      effect.style.setProperty('--member-seat-path',
        'path("M ' + fromX + ' ' + fromY + ' C ' + arcX + ' ' + arcY + ', ' +
        Math.round(fromX * .14) + ' ' + arcY + ', 0 0")');
    }

    if (!preview) {
      window.setTimeout(function () { effect.remove(); }, 1400);
    }
  }

  function playPendingMemberSeatEffects() {
    if (state.currentPage !== 'room' || state.isNavigatingToResult || !pendingMemberSeatEffects.size) return;
    var room = $('.room-page');
    if (!room) return;
    var table = room.querySelector('.table-stage') || room;
    pendingMemberSeatEffects.forEach(function (event, key) {
      var avatar = getRoomAvatar(event.playerId);
      if (!avatar || (event.type === 'banker' && state.dealerOpenId !== event.playerId)) return;
      pendingMemberSeatEffects.delete(key);
      playMemberSeatEffect(avatar, event.type, table, false);
    });
  }

  function isPropInteractionAvailable() {
    return state.currentPage === 'room' &&
      (state.status === 'waiting' || state.status === 'betting' || state.status === 'opening');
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
    return avatar ? getElementCenter(avatar) : null;
  }

  function getElementCenter(element) {
    var rect = element.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      element: element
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

  function createPropBurst(propType, target) {
    var burst = document.createElement('div');
    burst.className = 'prop-effect prop-burst prop-burst--' + propType;
    burst.setAttribute('aria-hidden', 'true');
    burst.style.left = target.x + 'px';
    burst.style.top = target.y + 'px';
    var egg = propType === 'egg';
    var count = egg ? 16 : 20;
    var ring = document.createElement('i');
    ring.className = 'prop-burst-ring';
    burst.appendChild(ring);
    for (var index = 0; index < count; index++) {
      var spark = document.createElement('span');
      var angle = index * 2 * Math.PI / count;
      var reach = (egg ? 53 : 58) + index % 4 * 13;
      var x = Math.round(Math.cos(angle) * reach);
      var y = Math.round(Math.sin(angle) * reach);
      var fall = (egg ? 10 : 22) + index % 3 * 5;
      spark.style.setProperty('--flight-x', x + 'px');
      spark.style.setProperty('--flight-y', y + 'px');
      spark.style.setProperty('--fall-y', (y + fall) + 'px');
      spark.style.setProperty('--angle', angle + 'rad');
      spark.style.setProperty('--size', (5 + index % 4 * 3) + 'px');
      spark.style.setProperty('--delay', (index % 3 * 24) + 'ms');
      burst.appendChild(spark);
    }
    document.body.appendChild(burst);
    trackPropNode(burst);
    var animation = runPropAnimation(burst, [{ opacity: 1 }, { opacity: 1, offset: .62 }, { opacity: 0 }], {
      duration: egg ? 800 : 900
    });
    function remove() { removePropNode(burst); }
    animation.finished.then(remove, remove);
  }

  async function playPropImpact(propType, resolveTarget, reducedMotion) {
    var assets = PROP_ASSETS[propType];
    var target = resolveTarget();
    if (!target) return;

    if (!reducedMotion) createPropBurst(propType, target);
    var egg = propType === 'egg';
    var impact = createPropImage(assets.impact, 'prop-effect prop-impact', reducedMotion ? 82 : (egg ? 128 : 144), target);
    var impactKeyframes = reducedMotion ? [{ opacity: 0.85 }, { opacity: 0.85 }] : [
      { transform: 'scale(.38) rotate(-14deg)', opacity: 0 },
      { transform: 'scale(1.16) rotate(6deg)', opacity: 1, offset: 0.47 },
      { transform: 'scale(1)', opacity: 0.9 }
    ];
    var impactAnimation = runPropAnimation(impact, impactKeyframes, {
      duration: reducedMotion ? 150 : 240, easing: 'cubic-bezier(.2,.85,.35,1)', fill: 'forwards'
    });

    if (!reducedMotion && target.element.animate) {
      var recoil = egg ? -9 : 11;
      trackPropAnimation(target.element.animate([
        { transform: 'translateX(0) scale(1)' },
        { transform: 'translateX(' + recoil + 'px) scale(.9)' },
        { transform: 'translateX(' + -recoil / 2 + 'px) scale(.97)' },
        { transform: 'translateX(0) scale(1)' }
      ], { duration: 265, easing: 'ease-out' }));
    }

    try { await impactAnimation.finished; } catch (e) { removePropNode(impact); return; }
    removePropNode(impact);

    target = resolveTarget();
    if (!target) return;
    var splat = createPropImage(assets.splat, 'prop-effect prop-splat', reducedMotion ? 88 : (egg ? 116 : 138), target);
    var splatKeyframes = reducedMotion ? [{ opacity: .9 }, { opacity: 0 }] : [
      { transform: 'scale(.76)', opacity: 0 },
      { transform: 'scale(1)', opacity: .97, offset: .2 },
      { transform: 'translateY(4px) scale(1.05)', opacity: .89, offset: .48 },
      { transform: 'translateY(' + (egg ? 7 : 21) + 'px) scale(1.09)', opacity: 0 }
    ];
    var splatAnimation = runPropAnimation(splat, splatKeyframes, {
      duration: reducedMotion ? 260 : (egg ? 570 : 690), easing: 'ease-out', fill: 'forwards'
    });
    try { await splatAnimation.finished; } catch (e) { /* cancelled */ }
    removePropNode(splat);
  }

  async function playPropFlight(propType, start, resolveTarget, reducedMotion) {
    var end = resolveTarget();
    if (!start || !end) return;
    if (reducedMotion || typeof start.element.animate !== 'function') {
      playPropImpact(propType, resolveTarget, true);
      return;
    }

    var projectile = createPropImage(PROP_ASSETS[propType].projectile,
      'prop-effect prop-projectile prop-projectile--' + propType, 44, start);
    var dx = end.x - start.x;
    var dy = end.y - start.y;
    var arc = Math.min(Math.max(18, Math.min(start.y, end.y) - 25), Math.max(35, Math.min(120, Math.hypot(dx, dy) * .29)));
    var spin = (dx < 0 ? -1 : 1) * (propType === 'egg' ? 240 : 385);
    var flight = [0, .16, .33, .5, .67, .84, 1].map(function (progress) {
      var x = dx * progress;
      var y = dy * progress - 4 * arc * progress * (1 - progress);
      var scale = .83 + .19 * Math.sin(Math.PI * progress);
      return {
        offset: progress,
        transform: 'translate3d(' + x + 'px,' + y + 'px,0) rotate(' + spin * progress + 'deg) scale(' + scale + ')',
        opacity: progress === 0 ? .75 : 1
      };
    });
    var projectileAnimation = runPropAnimation(projectile, flight, {
      duration: propType === 'egg' ? 560 : 485, easing: 'cubic-bezier(.23,.63,.69,1)', fill: 'forwards'
    });

    try { await projectileAnimation.finished; } catch (e) { removePropNode(projectile); return; }
    removePropNode(projectile);
    playPropImpact(propType, resolveTarget, false);
  }

  function playPropThrown(data) {
    if (!data || !Object.prototype.hasOwnProperty.call(PROP_ASSETS, data.propType)) return;
    if (!isPropInteractionAvailable() || data.roomId !== state.roomId) return;
    if (!data.senderPlayerId || !data.targetPlayerId || data.senderPlayerId === data.targetPlayerId) return;

    playPropFlight(data.propType, getAvatarCenter(data.senderPlayerId), function () {
      if (!isPropInteractionAvailable() || data.roomId !== state.roomId) return null;
      return getAvatarCenter(data.targetPlayerId);
    }, prefersReducedMotion());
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
    if (stopPreviewArrival) stopPreviewArrival();
    stopPreviewArrival = null;
    window.MemberLeopardEffect.clear();
    var route = parseRoute();
    var prevPage = state.currentPage;
    var prevRoomId = state.roomId;
    var prevHasRoomContext = prevPage === 'room' || prevPage === 'result';
    var nextHasRoomContext = route.page === 'room' || route.page === 'result';
    var preserveMemberBanners = prevHasRoomContext && nextHasRoomContext && route.roomId === prevRoomId;
    state.currentPage = route.page;

    if (!preserveMemberBanners) MemberBannerManager.clear('route-change');
    if (newRoomAwaitingSubscription && route.roomId !== newRoomAwaitingSubscription) {
      newRoomAwaitingSubscription = null;
    }
    if (!nextHasRoomContext || !state.pendingMemberBanners ||
        state.pendingMemberBanners.roomId !== String(route.roomId || '')) {
      state.pendingMemberBanners = null;
    }

    if (prevPage === 'member-highlight-preview') clearPropAnimations();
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
    showLoading('创建中...');
    api('createRoom', {
      nickName: state.userInfo.nickName,
      avatarUrl: ''
    }).then(function (result) {
      hideLoading();
      if (!result.ok) { showToast(result.message || '创建失败'); return; }
      newRoomAwaitingSubscription = result.roomId;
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
        previousBet: [1, 2, 3].includes(p.previousBet) ? p.previousBet : null,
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
    playPendingMemberSeatEffects();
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
    } else if (status === 'betting') {
      html += '<div class="bottom-bar">';
      if (isDealer) {
        html += '<div class="bet-bar"><span class="status-text">等待玩家下注...</span></div>';
      } else if (state.hasBet) {
        html += '<div class="bet-bar"><span class="status-text">已下注 ' + (self && self.bet) + ' 杯，等待其他玩家</span></div>';
      } else if (state.canBet) {
        var previousBet = self.previousBet;
        var betLabel = previousBet == null ? '选择注码' : '上次下注 ' + previousBet + ' 杯，请选其他杯数';
        html += '<div class="bet-picker"><span class="bet-label">' + betLabel + '</span><div class="bet-options">';
        [1, 2, 3].forEach(function (amount) {
          var action = amount === previousBet ? ' disabled' : ' onclick="App.bet(' + amount + ')"';
          html += '<button type="button" class="bet-chip" aria-label="下注 ' + amount + ' 杯"' + action + '>' + amount + '</button>';
        });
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

  function straightFlushReveal(cards) {
    var ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
    var values = cards.map(function (card) {
      return ranks.indexOf(String(card.text || '').slice(1));
    });
    var aceLow = values.includes(0) && values.includes(1);
    var order = values.map(function (value, index) {
      return { value: aceLow && value === 12 ? -1 : value, index: index };
    }).sort(function (a, b) { return a.value - b.value; });
    return {
      suit: String(cards[order[0].index].text || '').charAt(0),
      delays: cards.map(function (card, index) {
        return order.findIndex(function (item) { return item.index === index; }) * 180;
      })
    };
  }

  function renderResultCards(cards, memberHighlightVariant, enhancedEffect) {
    var reveal = enhancedEffect && memberHighlightVariant === 'straight-flush' ? straightFlushReveal(cards) : null;
    var html = '';
    if (memberHighlightVariant) {
      html += '<div class="result-hand-highlight result-hand-highlight--' + escHtml(memberHighlightVariant) +
        (reveal ? ' result-hand-highlight--suit-reveal' : '') + '">';
      if (reveal) {
        html += '<span class="member-suit-mark" aria-hidden="true">' + escHtml(reveal.suit) + '</span>';
      } else {
        html += '<span class="result-hand-highlight-particles" aria-hidden="true">✦</span>';
      }
      if (enhancedEffect && memberHighlightVariant === 'three-of-a-kind') {
        html += '<div class="result-leopard-effect" aria-hidden="true" hidden></div>';
      }
    }

    html += '<div class="cards-row">';
    cards.forEach(function (c, index) {
      var delay = reveal ? ' style="--member-suit-delay:' + reveal.delays[index] + 'ms"' : '';
      html += '<div class="card-with-label"' + delay + '><span class="card-label-mini">' + escHtml(c.label) + '</span>';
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

    html += renderResultCards(dealer.cards, dealer.memberHighlightVariant, true);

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

      html += renderResultCards(pr.cards, pr.memberHighlightVariant, true);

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
    window.MemberLeopardEffect.clear();
    $app().innerHTML = html;
    window.MemberLeopardEffect.mount($app());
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

  function renderMemberSeatPreview(type, title, description, icon, nickname) {
    return '<section class="member-highlight-preview-card member-seat-preview" data-preview-effect="' + type + '">' +
      '<div class="member-highlight-preview-card-heading"><span class="member-highlight-preview-icon">' + icon +
      '</span><div><h2>' + title + '</h2><span>' + description + '</span></div></div>' +
      '<div class="member-seat-preview-table"><div class="member-seat-preview-seat">' +
      '<div class="avatar-wrap">' + renderAvatar(nickname, 44, type === 'banker' ? 'avatar-dealer' : 'avatar-dealt') + '</div>' +
      '<span class="nickname">' + nickname + '</span></div></div>' +
      memberPreviewReplayButton(type, title) + '</section>';
  }

  function renderMemberArrivalPreviews() {
    var comparisonPath = '/assets/member/arrival-previews/';
    var demos = [
      { id: 'wings', title: '白金羽翼', detail: '1 秒 · 双翼展开', asset: comparisonPath + 'wings' },
      { id: 'crest', title: '蓝紫徽章', detail: '3.2 秒 · 神豪降临', asset: comparisonPath + 'crest' },
      { id: 'car', title: '粉色跑车', detail: '10 秒 · 星空与爱心', asset: comparisonPath + 'car' },
      { id: 'arrival', title: '黄金铠甲', detail: '12 秒 · 黄金王座',
        asset: '/assets/member/arrival.vap', poster: '/assets/member/arrival-poster.webp' }
    ];
    return '<h2 class="member-preview-comparison-title">会员入房素材对比</h2>' +
      '<div class="member-arrival-gallery">' + demos.map(function (demo) {
        return '<section class="member-highlight-preview-card member-arrival-preview" data-preview-effect="' + demo.id +
          '" data-preview-asset="' + demo.asset + '">' +
          '<div class="member-highlight-preview-card-heading"><div><h3>' + demo.title +
          '</h3><span>' + demo.detail + (demo.asset === MEMBER_ARRIVAL_ASSET ? ' · 房间在用' : '') + '</span></div></div>' +
          '<div class="member-arrival-preview-stage"><img class="member-arrival-poster" src="' +
          (demo.poster || demo.asset + '.webp') + '" alt=""></div>' +
          memberPreviewReplayButton(demo.id, demo.title) + '</section>';
      }).join('') + '</div>';
  }

  function renderTableEffectPreviews() {
    var demos = [
      { type: 'bet', title: '会员下注', note: '筹码按注码数量落桌' },
      { type: 'open_card', title: '主动开牌', note: '金边牌背依次翻起' },
      { type: 'egg', title: '鸡蛋命中', note: '爆壳、双层金波与蛋黄飞溅' },
      { type: 'tomato', title: '西红柿命中', note: '红色爆浆、飞滴与下坠残迹' }
    ];
    return '<h2 class="member-preview-comparison-title">下注、开牌与道具</h2>' +
      '<div class="member-arrival-gallery table-effect-gallery">' + demos.map(function (demo) {
        var prop = PROP_ASSETS[demo.type];
        var stage = prop
          ? '<span class="table-effect-source"><img src="' + prop.projectile +
            '" alt=""></span><span class="table-effect-target">' + renderAvatar('玩家', 34, '') + '</span>'
          : memberActionEffectMarkup(demo.type, 3);
        return '<section class="member-highlight-preview-card member-arrival-preview" data-preview-effect="' + demo.type +
          '" data-table-effect><div class="member-highlight-preview-card-heading"><div><h3>' + demo.title +
          '</h3><span>' + demo.note + '</span></div></div>' +
          '<div class="table-effect-preview-stage">' + stage + '</div>' +
          memberPreviewReplayButton(demo.type, demo.title) + '</section>';
      }).join('') + '</div>';
  }

  function memberPreviewReplayButton(effect, title) {
    return '<button type="button" class="member-preview-replay" aria-label="重播' + title +
      '" onclick="App.replayMemberEffect(\'' + effect + '\')">重播</button>';
  }

  function playMemberPreviewEffect(section) {
    var type = section.dataset.previewEffect;
    if (section.hasAttribute('data-table-effect')) {
      var stage = section.querySelector('.table-effect-preview-stage');
      if (PROP_ASSETS[type]) {
        clearPropAnimations();
        var target = stage.querySelector('.table-effect-target');
        playPropFlight(type, getElementCenter(stage.querySelector('.table-effect-source')), function () {
          return target.isConnected ? getElementCenter(target) : null;
        }, prefersReducedMotion() || !!section.closest('[data-reduced-motion="true"]'));
      } else {
        stage.innerHTML = memberActionEffectMarkup(type, 3);
        stage.classList.add('member-action-playing');
      }
    } else if (section.dataset.previewAsset) {
      if (stopPreviewArrival) stopPreviewArrival();
      var stage = section.querySelector('.member-arrival-preview-stage');
      stopPreviewArrival = playMemberArrival(stage, '会员小林', null, section.dataset.previewAsset);
    } else if (type === 'suit' || type === 'legacy' || type === 'leopard') {
      var highlight = section.querySelector('.result-hand-highlight');
      if (type === 'leopard') window.MemberLeopardEffect.clear();
      highlight.replaceWith(highlight.cloneNode(true));
      if (type === 'leopard') {
        var replacement = section.querySelector('.result-hand-highlight');
        replacement.classList.remove('is-leopard-playing', 'is-leopard-finished', 'has-leopard-effect');
        replacement.querySelector('.result-leopard-effect').hidden = true;
        window.MemberLeopardEffect.mount($app());
      }
    } else {
      var seatTable = section.querySelector('.member-seat-preview-table');
      playMemberSeatEffect(section.querySelector('.avatar-wrap'), type, seatTable, true);
      if (type === 'banker') {
        if (stopPreviewArrival) stopPreviewArrival();
        var wings = seatTable.querySelector('.member-banker-wings');
        if (!wings) {
          wings = document.createElement('span');
          wings.className = 'member-banker-wings';
          seatTable.appendChild(wings);
        }
        stopPreviewArrival = playMemberArrival(wings, '庄家阿杰', null, MEMBER_BANKER_ASSET);
      }
    }
  }

  App.replayMemberEffect = function (type) {
    var section = Array.from(document.querySelectorAll('.member-highlight-preview [data-preview-effect]'))
      .find(function (item) { return item.dataset.previewEffect === type; });
    if (section) playMemberPreviewEffect(section);
  };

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
    html += '<h1>会员特效预览</h1>';
    html += '</div>';

    html += renderTableEffectPreviews();
    html += renderMemberArrivalPreviews();

    html += '<div class="member-highlight-preview-showcase member-highlight-preview-new">';
    html += '<section class="member-highlight-preview-card" data-preview-effect="suit" data-member-highlight="' + escHtml(straightFlushVariant) + '">';
    html += '<div class="member-highlight-preview-card-heading"><span class="member-highlight-preview-icon">♥</span>';
    html += '<div><h2>同花顺 · 花色流光</h2><span>按牌序点亮，最后显出花色</span></div></div>';
    html += '<div class="member-suit-preview-stage">' + renderResultCards(straightFlushCards, straightFlushVariant, true) + '</div>';
    html += memberPreviewReplayButton('suit', '同花顺') + '</section>';
    html += renderMemberSeatPreview('banker', '升庄 · 金徽落位', '白金双翼展开，金徽落到庄家头像旁', '♛', '庄家阿杰');
    html += renderMemberSeatPreview('join', '入座 · 沿桌追光', '金光跑过桌沿，点亮头像和昵称', '✦', '会员小林');
    html += '</div>';

    html += '<h2 class="member-preview-comparison-title">豹子效果对比</h2>';
    html += '<div class="member-highlight-preview-showcase member-highlight-preview-comparison">';
    html += '<section class="member-highlight-preview-card member-highlight-preview-leopard" data-preview-effect="leopard" data-member-highlight="' + escHtml(threeOfAKindVariant) + '">';
    html += '<div class="member-highlight-preview-card-heading"><span class="member-highlight-preview-icon">♛</span>';
    html += '<div><h2>豹子 · VAP</h2><span>逐张亮牌、金色豹影与冲击波</span></div></div>';
    html += renderResultCards(threeOfAKindCards, threeOfAKindVariant, true);
    html += memberPreviewReplayButton('leopard', 'VAP豹子') + '</section>';

    html += '<section class="member-highlight-preview-card" data-preview-effect="legacy" data-member-highlight="' + escHtml(threeOfAKindVariant) + '">';
    html += '<div class="member-highlight-preview-card-heading"><span class="member-highlight-preview-icon">♛</span>';
    html += '<div><h2>豹子 · 原版</h2><span>琥珀铜金高亮</span></div></div>';
    html += renderResultCards(threeOfAKindCards, threeOfAKindVariant);
    html += memberPreviewReplayButton('legacy', '原版豹子') + '</section>';

    html += '</div>';

    html += '<div class="member-highlight-preview-controls">';
    html += '<button class="btn btn-primary member-highlight-preview-button" onclick="App.replayMemberHighlightPreview()">重播特效</button>';
    html += '<label class="member-highlight-preview-motion-toggle">';
    html += '<input type="checkbox" id="member-highlight-preview-motion" onchange="App.toggleMemberHighlightPreviewReducedMotion(this.checked)"' + (reducedMotion ? ' checked' : '') + '>';
    html += '<span><strong>模拟减少动态效果</strong><small>关闭动画，仅保留静态金色高亮</small></span>';
    html += '</label>';
    html += '<button class="btn btn-secondary member-highlight-preview-button" onclick="App.backToLobbyFromMemberHighlightPreview()">返回大厅</button>';
    html += '</div>';

    if (systemReducedMotion) {
      html += '<div class="member-highlight-preview-system-note">系统已开启“减少动态效果”，动画将始终保持静态。</div>';
    }
    html += '<div class="member-highlight-preview-footnote">此页面只展示前端视觉，不会创建房间或修改任何牌局数据。</div>';
    html += '</div></div>';
    if (stopPreviewArrival) stopPreviewArrival();
    stopPreviewArrival = null;
    window.MemberLeopardEffect.clear();
    clearPropAnimations();
    $app().innerHTML = html;
    $app().querySelectorAll('.member-seat-preview').forEach(playMemberPreviewEffect);
    window.MemberLeopardEffect.mount($app());
  }

  App.replayMemberHighlightPreview = function () {
    var preview = $('.member-highlight-preview');
    var reducedMotion = !!(preview && preview.getAttribute('data-reduced-motion') === 'true');
    renderMemberHighlightPreview(reducedMotion);
    var firstArrival = $('.member-arrival-preview');
    firstArrival.scrollIntoView({ block: 'start' });
    playMemberPreviewEffect(firstArrival);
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

  var runningVersion = $('meta[name="app-version"]');
  var versionCheckInProgress = false;

  function checkAppVersion() {
    if (!runningVersion || versionCheckInProgress || document.visibilityState !== 'visible') return;
    versionCheckInProgress = true;
    fetch('/app-version.json', { cache: 'no-store' }).then(function (response) {
      return response.ok ? response.json() : null;
    }).then(function (release) {
      if (!release || !release.version || release.version === runningVersion.content) return;
      if (state.currentPage === 'room' && ['dealing', 'betting', 'opening'].includes(state.status)) return;
      window.location.reload();
    }).catch(function () {
      // A transient connection error should leave the current page usable.
    }).finally(function () {
      versionCheckInProgress = false;
    });
  }

  preloadPropAssets();
  initSocket();
  window.addEventListener('hashchange', handleRoute);
  handleRoute();
  window.setInterval(checkAppVersion, 30000);
  window.addEventListener('focus', checkAppVersion);
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) checkAppVersion();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    checkAppVersion();
    if (currentSocketRoom) joinSocketRoom(currentSocketRoom);
    if (state.currentPage === 'room' && state.roomId) {
      fetchRoom();
    }
  });

})();
