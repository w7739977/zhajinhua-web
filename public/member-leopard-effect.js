(function () {
  'use strict';

  var motion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  var config = {
    info: {
      v: 2, f: 60, w: 480, h: 320, videoW: 976, videoH: 320, fps: 30, isVapx: 0,
      rgbFrame: [0, 0, 480, 320],
      aFrame: [496, 0, 480, 320]
    },
    src: [],
    frame: []
  };

  var active = new Set();
  var observer;

  function canPlay() {
    return motion && !motion.matches && window.Vap && window.Vap.canWebGL();
  }

  function playClip(layer, src, onStart, onEnd, onFailure, options) {
    if (!canPlay()) return null;
    var clipConfig = options ? options.config : config;
    var player;
    var timeout;
    var started = false;

    function stop() {
      window.clearTimeout(timeout);
      if (motion.removeEventListener) motion.removeEventListener('change', motionChanged);
      if (!player) return;
      player.pause();
      player.destroy();
      player = null;
    }

    function fail() {
      stop();
      onFailure();
    }

    function motionChanged(event) {
      if (event.matches) fail();
    }

    try {
      player = new window.Vap.default(Object.assign({ accurate: true }, options, {
        container: layer, src: src, config: clipConfig, mute: true, loop: false,
        onLoadError: fail
      }));
      timeout = window.setTimeout(fail, 4500);
      if (motion.addEventListener) motion.addEventListener('change', motionChanged);
      player.on('playing', function () {
        if (started) return;
        started = true;
        window.clearTimeout(timeout);
        var duration = clipConfig.info.f * 1000 / clipConfig.info.fps;
        timeout = window.setTimeout(fail, duration + 2000);
        onStart();
      });
      player.on('ended', function () {
        stop();
        onEnd();
      });
      return stop;
    } catch (error) {
      stop();
      return null;
    }
  }

  function play(layer) {
    var highlight = layer.parentElement;

    function stop() {
      active.delete(stop);
      if (cancel) cancel();
      highlight.classList.remove('is-leopard-playing');
      layer.hidden = true;
    }

    function fallback() {
      stop();
      highlight.classList.remove('has-leopard-effect');
    }

    var cancel = playClip(layer, '/assets/member/leopard.vap.mp4', function () {
      highlight.classList.add('is-leopard-playing');
    }, function () {
      stop();
      highlight.classList.add('is-leopard-finished');
    }, fallback);
    if (cancel) active.add(stop);
    else fallback();
  }

  function clear() {
    if (observer) observer.disconnect();
    observer = null;
    active.forEach(function (stop) { stop(); });
  }

  function mount(root) {
    if (!motion || motion.matches || root.querySelector('[data-reduced-motion="true"]')) return;
    var layers = root.querySelectorAll('.result-leopard-effect');
    if (!layers.length || !canPlay()) return;

    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(function (entries, currentObserver) {
        if (observer !== currentObserver || motion.matches) return;
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          currentObserver.unobserve(entry.target);
          play(entry.target.querySelector('.result-leopard-effect'));
        });
      }, { threshold: 0.15 });
    }

    layers.forEach(function (layer) {
      var highlight = layer.parentElement;
      layer.hidden = false;
      highlight.classList.add('has-leopard-effect');
      if (observer) observer.observe(highlight);
      else play(layer);
    });
  }

  if (motion && motion.addEventListener) {
    motion.addEventListener('change', function (event) {
      if (!event.matches) return;
      clear();
      document.querySelectorAll('.has-leopard-effect').forEach(function (highlight) {
        highlight.classList.remove('has-leopard-effect');
        highlight.querySelector('.result-leopard-effect').hidden = true;
      });
    });
  }
  window.MemberLeopardEffect = { mount: mount, clear: clear };
  window.MemberVapClip = { canPlay: canPlay, play: playClip };
})();
