const DATA_URL = 'data/projects.json';
const ISSUE_URL = 'https://github.com/eelbrethouwer-jpg/ai-ideeenradar/issues/new';
const categories = ['Alles', 'Huis', 'Energie', 'Planning', 'Lokaal AI', 'Maken', 'Data', 'BBQ', 'Kansen'];
const elements = {
  updated: document.querySelector('#updated-at'),
  count: document.querySelector('#project-count'),
  status: document.querySelector('#data-status'),
  filters: document.querySelector('#filters'),
  search: document.querySelector('#search'),
  projects: document.querySelector('#projects'),
  empty: document.querySelector('#empty-state'),
};
let allProjects = [];
let coverage = {};
let activeCategory = 'Alles';

function safeRepoUrl(url) {
  return typeof url === 'string' && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(url);
}

function parseDate(value) {
  const date = typeof value === 'string' ? new Date(value) : new Date(NaN);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value, withTime = false) {
  const date = parseDate(value);
  if (!date) return 'Datum onbekend';
  const options = { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Amsterdam' };
  if (withTime) Object.assign(options, { hour: '2-digit', minute: '2-digit' });
  return new Intl.DateTimeFormat('nl-NL', options).format(date);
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
  url.searchParams.set('body', `## Vondst\n${project.url}\n\n## Mogelijke aansluiting\n${project.target_project || 'Nog te bepalen'} — ${project.application || 'Beoordeel zelf of dit past.'}\n\n## Onderzoek\n- [ ] Werking en documentatie gecontroleerd\n- [ ] Licentie gecontroleerd\n- [ ] Onderhoud en laatste activiteit gecontroleerd\n- [ ] Privacy, kosten en systeemeisen gecontroleerd\n- [ ] Meerwaarde voor het eigen project beschreven\n\n## Besluit\nBewaren / afwijzen / uitproberen: nog te bepalen\nVolgende stap: nog te bepalen`);
  return url.href;
}

function renderCard(project) {
  const card = document.createElement('article');
  card.className = 'card';
  const top = document.createElement('div');
  top.className = 'card-top';
  const tags = document.createElement('span');
  tags.className = 'tags';
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = project.category;
  tags.append(tag);
  if (project.new) {
    const newTag = document.createElement('span');
    newTag.className = 'new-tag';
    newTag.textContent = 'Nog niet eerder getoond';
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

  const details = document.createElement('div');
  details.className = 'card-details';
  const activity = document.createElement('span');
  activity.textContent = `Laatste push: ${formatDate(project.updated_at)}`;
  const license = document.createElement('span');
  license.textContent = `GitHub-licentie: ${project.license || 'niet vermeld'}`;
  details.append(activity, license);

  const fit = document.createElement('p');
  fit.className = 'card-fit';
  const fitLabel = document.createElement('strong');
  fitLabel.textContent = `Te onderzoeken voor ${project.target_project || 'een eigen app'}: `;
  fit.append(fitLabel, document.createTextNode(project.application || 'Beoordeel zelf of dit past.'));

  const actions = document.createElement('div');
  actions.className = 'card-actions';
  actions.append(makeLink('Bekijk op GitHub', project.url), makeLink('Start onderzoeksissue', issueUrl(project), 'discuss'));
  card.append(top, title, description, details, fit, actions);
  return card;
}

function render() {
  const query = elements.search.value.trim().toLocaleLowerCase('nl-NL');
  const visible = allProjects.filter(project =>
    (activeCategory === 'Alles' || project.category === activeCategory) &&
    `${project.name} ${project.description}`.toLocaleLowerCase('nl-NL').includes(query)
  );
  elements.projects.replaceChildren(...visible.map(renderCard));
  elements.empty.textContent = activeCategory !== 'Alles' && coverage[activeCategory] === 0
    ? 'Voor dit onderwerp zijn vandaag geen geschikte projecten gevonden.'
    : 'Geen projecten gevonden. Probeer een andere zoekterm of categorie.';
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
    if (!data || !Array.isArray(data.projects)) throw new Error('Invalid data');
    allProjects = data.projects.filter(project =>
      safeRepoUrl(project.url) && typeof project.name === 'string' &&
      typeof project.description === 'string' && categories.includes(project.category)
    );
    coverage = data.coverage || {};
    elements.updated.textContent = formatDate(data.updated_at, true);
    elements.count.textContent = String(allProjects.length);
    const ageHours = (Date.now() - (parseDate(data.updated_at)?.getTime() ?? NaN)) / 3600000;
    elements.status.textContent = !Number.isFinite(ageHours) ? 'Datum onbekend'
      : ageHours > 48 ? 'Verouderd — controleer de bron' : 'Actueel';
    render();
  } catch {
    elements.updated.textContent = 'Tijdelijk niet beschikbaar';
    elements.count.textContent = '—';
    elements.status.textContent = 'Niet beschikbaar';
    elements.empty.textContent = 'De projecten konden niet worden geladen. Probeer het later opnieuw.';
    elements.empty.hidden = false;
  }
}

elements.search.addEventListener('input', render);
load();
