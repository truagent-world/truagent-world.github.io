// Keep the pixel mark still when the reader stops scrolling.
(() => {
  const marks = document.querySelectorAll('.wordmark img, .brand img');
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  let frame = 0;
  function paint() {
    frame = 0;
    const angle = motion.matches ? (window.scrollY * 0.25) % 360 : 0;
    for (const mark of marks) mark.style.rotate = angle + 'deg';
  }
  function onScroll() {
    if (!frame) frame = requestAnimationFrame(paint);
  }
  function sync() {
    if (motion.matches) window.addEventListener('scroll', onScroll, { passive: true });
    else window.removeEventListener('scroll', onScroll);
    onScroll();
  }
  motion.addEventListener('change', sync);
  sync();
})();
