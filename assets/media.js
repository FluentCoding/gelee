(() => {
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  const autoplay = () => motion.matches && !navigator.connection?.saveData;
  const mediaDirectory = new URL('img/', document.currentScript.src);
  function supportedFormats(video) {
    return [
      { extension: 'webm', type: 'video/webm; codecs="av01.0.08M.08"' },
      { extension: 'mp4', type: 'video/mp4; codecs="avc1.640020"' },
    ].filter(format => video.canPlayType(format.type));
  }

  async function videoSources(video) {
    const playable = supportedFormats(video);
    const fallback = [...playable].reverse();
    if (!navigator.mediaCapabilities?.decodingInfo) return fallback;

    let timeout;
    try {
      const capabilities = await Promise.race([
        Promise.all(playable.map(async format => {
          const info = await navigator.mediaCapabilities.decodingInfo({
            type: 'file',
            video: {
              contentType: format.type, width: video.width, height: video.height,
              bitrate: Number(video.dataset[format.extension + 'Bitrate']),
              framerate: Number(video.dataset.fps),
            },
          }).catch(() => null);
          return { format, info };
        })),
        new Promise(resolve => { timeout = setTimeout(() => resolve(null), 500); }),
      ]);
      if (!capabilities) return fallback;
      return capabilities
        .filter(({ info }) => !info || (info.supported && info.smooth))
        .sort((a, b) => score(b) - score(a))
        .map(({ format }) => format);
    } catch {
      return fallback;
    } finally {
      clearTimeout(timeout);
    }

    function score({ format, info }) {
      if (format.extension === 'webm' && info?.powerEfficient) return 3;
      if (format.extension === 'mp4') return 2;
      return 1;
    }
  }

  function still(frame) {
    let ready;
    return () => ready ??= Promise.all([...frame.querySelectorAll('template')].map(async template => {
      const picture = template.content.firstElementChild.cloneNode(true);
      const img = picture.querySelector('img');
      frame.insertBefore(picture, template);
      try {
        await img.decode();
      } catch {
        picture.querySelector('source').remove();
        await img.decode().catch(() => picture.remove());
      }
    })).then(() => frame.classList.add('ready'));
  }

  function clip(frame, video, onPlay) {
    let pending, sources = [], wanted = false;
    const loadNext = () => {
      frame.classList.remove('has-video');
      const format = sources.shift();
      if (!format) {
        video.removeAttribute('src');
        video.load();
        return;
      }
      video.preload = 'auto';
      video.src = new URL(video.dataset.clip + '.' + format.extension, mediaDirectory);
      update();
    };
    const update = () => {
      if (wanted && video.hasAttribute('src')) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    };
    video.addEventListener('error', loadNext);
    video.addEventListener('playing', () => {
      if (!wanted) return;
      frame.classList.add('has-video');
      onPlay?.(video.duration);
    });
    return {
      video,
      warm() {
        pending ??= videoSources(video).then(formats => {
          sources = formats;
          loadNext();
        });
      },
      play(active) {
        wanted = active;
        if (active) this.warm();
        update();
      },
    };
  }

  const warm = new Map(), visible = new Map();
  const proximity = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      proximity.unobserve(entry.target);
      warm.get(entry.target)();
    }
  }, { rootMargin: '320px 0px' });
  const viewport = new IntersectionObserver(entries => {
    for (const entry of entries) {
      visible.get(entry.target)(entry.isIntersecting && entry.intersectionRatio >= .15);
    }
  }, { threshold: .15 });
  const refresh = [];
  function watch(target, prepare, sync) {
    warm.set(target, prepare);
    proximity.observe(target);
    if (!sync) return;
    let on = false;
    const update = () => sync(on && !document.hidden);
    visible.set(target, value => { on = value; update(); });
    viewport.observe(target);
    refresh.push(update);
  }
  const updatePlayback = () => refresh.forEach(update => update());
  document.addEventListener('visibilitychange', updatePlayback);
  motion.addEventListener('change', updatePlayback);

  for (const frame of document.querySelectorAll('.media-frame:not(.switch-view .media-frame)')) {
    const picture = still(frame);
    const video = frame.querySelector('video');
    if (!video) {
      watch(frame, picture);
      continue;
    }
    const player = clip(frame, video);
    watch(frame, () => {
      picture();
      if (autoplay()) player.warm();
    }, visible => {
      player.play(visible && autoplay());
    });
  }

  for (const box of document.querySelectorAll('.switch')) {
    const view = box.querySelector('.switch-view');
    const tabs = [...box.querySelectorAll('[role="tab"]')];
    const frames = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
    const pictures = frames.map(still);
    let at = 0, requested = 0, active = false, started = false;
    const players = frames.map((frame, i) => clip(frame, frame.querySelector('video'), duration => {
      if (at !== i || started || !Number.isFinite(duration)) return;
      started = true;
      box.style.setProperty('--show', duration + 's');
      restartBar();
    }));

    function restartBar() {
      const bar = tabs[at].querySelector('i');
      bar.style.animation = 'none';
      bar.getBoundingClientRect();
      bar.style.animation = '';
    }
    function sync() {
      box.classList.toggle('held', !active);
      box.classList.toggle('auto', autoplay());
      players.forEach((player, i) => player.play(active && i === at && autoplay()));
    }
    async function show(i) {
      requested = i;
      if (autoplay()) players[i].warm();
      await pictures[i]();
      if (requested !== i || at === i) return;
      at = i;
      started = false;
      box.style.removeProperty('--show');
      tabs.forEach((tab, k) => {
        tab.setAttribute('aria-selected', k === i);
        frames[k].classList.toggle('on', k === i);
      });
      if (players[i].video.readyState) players[i].video.currentTime = 0;
      sync();
    }
    tabs.forEach((tab, i) => {
      const bar = tab.querySelector('i');
      const next = () => show((i + 1) % tabs.length);
      tab.addEventListener('click', () => {
        if (i !== at) return show(i);
        requested = i;
        if (players[i].video.readyState) players[i].video.currentTime = 0;
        restartBar();
        sync();
      });
      bar.addEventListener('animationend', () => { if (at === i && requested === at) next(); });
      players[i].video.addEventListener('timeupdate', () => {
        const video = players[i].video;
        if (active && at === i && autoplay() && video.duration - video.currentTime < 1) {
          pictures[(i + 1) % tabs.length]();
          players[(i + 1) % tabs.length].warm();
        }
      });
    });
    watch(view, () => {
      pictures[at]();
      if (autoplay()) players[at].warm();
    }, value => {
      active = value;
      sync();
    });
  }
})();
