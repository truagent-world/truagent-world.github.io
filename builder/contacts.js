// Touch users can inspect an address before opening a mail app.
if (matchMedia('(hover: none)').matches) {
  const list = document.querySelector('.team-list');
  let active;
  function closeContact() {
    if (!active) return;
    active.setAttribute('aria-expanded', 'false');
    active.nextElementSibling.hidden = true;
    active = null;
  }
  for (const [i, link] of list.querySelectorAll('a').entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.append(link.querySelector('.member-name'));
    link.textContent = link.querySelector('.member-email').textContent;
    link.className = 'member-email';
    link.id = 'contact-' + i;
    link.hidden = true;
    button.setAttribute('aria-controls', link.id);
    button.setAttribute('aria-expanded', 'false');
    link.before(button);
    button.addEventListener('click', () => {
      const open = active === button;
      closeContact();
      if (open) return;
      active = button;
      button.setAttribute('aria-expanded', 'true');
      link.hidden = false;
    });
  }
  document.addEventListener('pointerdown', e => {
    if (!list.contains(e.target)) closeContact();
  });
  list.addEventListener('keydown', e => {
    if (e.key === 'Escape' && active) {
      active.focus();
      closeContact();
    }
  });
}
