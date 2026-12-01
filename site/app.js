const DATA_URL = 'data/projects.json';
const ISSUE_URL = 'https://github.com/eelbrethouwer-jpg/ai-ideeenradar/issues/new';
const categories = ['Alles', 'Huis', 'Energie', 'Planning', 'Lokaal AI', 'Maken'];
const elements = {
  updated: document.querySelector('#updated-at'),
  count: document.querySelector('#project-count'),
  filters: document.querySelector('#filters'),
  search: document.querySelector('#search'),
  projects: document.querySelector('#projects'),
  empty: document.querySelector('#empty-state'),
};
let allProjects = [];
let activeCategory = 'Alles';

function safeRepoUrl(url) {
  return /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(url);
}

function formatDate(value) {
  if (!value) return 'Nog niet bijgewerkt';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Datum onbekend' : new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Amsterdam' }).format(date);
}

function makeLink(label, url, className = '') {
  const link = document.createElement('a');
  link.textContent = label;
  link.href = url;
  link.className = className;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function issueUrl(project) {
  const url = new URL(ISSUE_URL);
  url.searchParams.set('title', `Idee onderzoeken: ${project.name}`);
  url.searchParams.set('body', `Project: ${project.url}\n\nWat spreekt je aan?\n\nVoor welke app wil je dit onderzoeken?`);
  return url.href;
}

function renderCard(project) {
  const card = document.createElement('article');
  card.className = 'card';
  const top = document.createElement('div');
  top.className = 'card-top';
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = project.category;
  const tags = document.createElement('span');
  tags.className = 'tags';
  tags.append(tag);
  if (project.new) {
    const newTag = document.createElement('span');
    newTag.className = 'new-tag';
    newTag.textContent = 'Nieuw op radar';
    tags.append(newTag);
  }
  const stars = document.createElement('span');
  stars.className = 'stars';
  stars.setAttribute('aria-label', `${Number(project.stars).toLocaleString('nl-NL')} sterren op GitHub`);
  stars.textContent = Number(project.stars).toLocaleString('nl-NL');
  top.append(tags, stars);
  const title = document.createElement('h3');
  title.textContent = project.name;
  const description = document.createElement('p');
  description.textContent = project.description;
  const actions = document.createElement('div');
  actions.className = 'card-actions';
  actions.append(makeLink('Bekijk op GitHub', project.url), makeLink('Bespreek dit idee', issueUrl(project), 'discuss'));
  card.append(top, title, description, actions);
  return card;
}

function render() {
  const query = elements.search.value.trim().toLocaleLowerCase('nl-NL');
  const visible = allProjects.filter(project =>
    (activeCategory === 'Alles' || project.category === activeCategory) &&
    `${project.name} ${project.description}`.toLocaleLowerCase('nl-NL').includes(query)
  );
  elements.projects.replaceChildren(...visible.map(renderCard));
  elements.empty.hidden = visible.length > 0;
}

function renderFilters() {
  elements.filters.replaceChildren(...categories.map(category => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'filter';
    button.textContent = category;
    button.setAttribute('aria-pressed', String(category === activeCategory));
    button.addEventListener('click', () => {
      activeCategory = category;
      renderFilters();
      render();
    });
    return button;
  }));
}

async function load() {
  renderFilters();
  try {
    const response = await fetch(DATA_URL, { cache: 'no-store' });
    if (!response.ok) throw new Error('Data unavailable');
    const data = await response.json();
    allProjects = (Array.isArray(data.projects) ? data.projects : []).filter(project =>
      safeRepoUrl(project.url) && typeof project.name === 'string' && typeof project.description === 'string' && categories.includes(project.category)
    );
    elements.updated.textContent = formatDate(data.updated_at);
    elements.count.textContent = String(allProjects.length);
    render();
  } catch {
    elements.updated.textContent = 'Tijdelijk niet beschikbaar';
    elements.count.textContent = '—';
    elements.empty.textContent = 'De projecten konden niet worden geladen. Probeer het later opnieuw.';
    elements.empty.hidden = false;
  }
}

elements.search.addEventListener('input', render);
load();

