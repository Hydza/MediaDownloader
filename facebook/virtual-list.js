// Both Facebook lists keep selection in their model. Only mounted rows own
// thumbnails. Two overscan rows absorb small scrolls without keeping a second cache.
globalThis.createMediaDownloaderList = function createMediaDownloaderList(list, grid = false) {
  const nodes = new Map();
  let items = [], renderItem, step = 0, columns = 1, gap = 0, frame = 0;
  let start = -1, end = -1, measured = false;
  const spacer = () => {
    const el = document.createElement('div');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'grid-column:1/-1;pointer-events:none';
    return el;
  };
  const before = spacer(), after = spacer();
  list.style.overflowAnchor = 'none';
  function remove(index, el) {
    el.remove();
    for (const img of el.querySelectorAll('img')) img.removeAttribute('src');
    nodes.delete(index);
  }
  function release() {
    for (const [index, el] of nodes) remove(index, el);
    start = end = -1;
  }
  function node(i) {
    if (!nodes.has(i)) {
      const el = renderItem(items[i]);
      el.setAttribute('aria-setsize', items.length);
      el.setAttribute('aria-posinset', i + 1);
      nodes.set(i, el);
    }
    return nodes.get(i);
  }
  function paint() {
    if (!items.length) return;
    if (document.hidden || !list.clientWidth) {
      release();
      measured = false;
      return;
    }
    if (!measured) {
      const style = getComputedStyle(list);
      columns = grid ? Math.max(1, style.gridTemplateColumns.split(/\s+/).length) : 1;
      gap = parseFloat(style.rowGap) || 0;
      let sample = nodes.values().next().value;
      if (!sample) {
        sample = node(0);
        list.insertBefore(sample, after);
      }
      step = sample.getBoundingClientRect().height + gap;
      if (step <= gap) return;
      measured = true;
      start = end = -1;
    }
    const count = Math.ceil(items.length / columns);
    const row = Math.max(0, Math.floor(list.scrollTop / step) - 2);
    const first = Math.min(row, Math.max(0, count - Math.ceil(list.clientHeight / step) - 2));
    const last = Math.min(count, Math.ceil((list.scrollTop + list.clientHeight) / step) + 2);
    const a = first * columns, b = Math.min(items.length, last * columns);
    if (a === start && b === end) return;
    start = a;
    end = b;
    before.hidden = !first;
    after.hidden = last === count;
    before.style.height = Math.max(0, first * step - gap) + 'px';
    after.style.height = Math.max(0, (count - last) * step - gap) + 'px';
    for (const [i, el] of nodes) if (i < a || i >= b) remove(i, el);
    let next = after;
    for (let i = b - 1; i >= a; --i) {
      const el = node(i);
      if (el.nextSibling !== next) list.insertBefore(el, next);
      next = el;
    }
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(); });
  }
  function resize() {
    measured = false;
    schedule();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(list);
  list.addEventListener('scroll', schedule, {passive:true});
  document.addEventListener('visibilitychange', paint);
  return {
    set(data, render, reset = false) {
      let scroll = reset ? 0 : list.scrollTop;
      // New files enter above the ones on screen. Keep the first visible card in place.
      if (scroll > 0 && step) {
        const row = Math.floor(scroll / step);
        const anchor = items[row * columns]?.id;
        const moved = anchor == null ? -1 : data.findIndex(item => item.id === anchor);
        if (moved >= 0) scroll += (Math.floor(moved / columns) - row) * step;
      }
      release();
      items = data;
      renderItem = render;
      measured = false;
      if (!data.length) {
        list.replaceChildren();
        return;
      }
      // Reserve the scroll range before measuring the first tile after a refresh.
      before.hidden = true;
      after.hidden = false;
      after.style.height = (Math.ceil(data.length / columns) * (step || 84)) + 'px';
      list.replaceChildren(before, after);
      list.scrollTop = scroll;
      paint();
    },
    resize,
    reveal(index) {
      if (!nodes.has(index) && step) {
        list.scrollTop = Math.floor(index / columns) * step;
        paint();
      }
      return nodes.get(index);
    },
    dispose() {
      observer.disconnect();
      list.removeEventListener('scroll', schedule);
      document.removeEventListener('visibilitychange', paint);
      cancelAnimationFrame(frame);
      this.set([]);
    }
  };
};
