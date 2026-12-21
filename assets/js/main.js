// Mobile nav toggle
const toggle = document.querySelector('.nav-toggle');
const nav = document.getElementById('site-nav');

toggle.addEventListener('click', () => {
  const open = toggle.getAttribute('aria-expanded') === 'true';
  toggle.setAttribute('aria-expanded', String(!open));
  nav.classList.toggle('open', !open);
});

nav.querySelectorAll('a').forEach((a) =>
  a.addEventListener('click', () => {
    toggle.setAttribute('aria-expanded', 'false');
    nav.classList.remove('open');
  })
);

// Highlight the nav link of the section in view
const links = new Map(
  [...nav.querySelectorAll('a')].map((a) => [a.getAttribute('href').slice(1), a])
);

const observer = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      links.forEach((a) => a.classList.remove('active'));
      const link = links.get(entry.target.id);
      if (link) link.classList.add('active');
    });
  },
  { rootMargin: '-45% 0px -50% 0px' }
);

links.forEach((_, id) => {
  const el = document.getElementById(id);
  if (el) observer.observe(el);
});

// Footer year
document.getElementById('year').textContent = new Date().getFullYear();
